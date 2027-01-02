import { z } from "zod";
import {
  makeRequest,
  type JsonRpcResponse,
  type JsonValue
} from "./jsonrpc.js";
import { HttpTransport } from "./http-transport.js";
import { StdioTransport } from "./stdio-transport.js";
import type { McpTransport, McpTransportEvent } from "./transport.js";
import { describeRedacted } from "./redact.js";
import {
  McpResourceSchema,
  McpToolDefinitionSchema,
  type McpError,
  type McpResource,
  type McpResult,
  type McpServerConfig,
  type McpServerStatus,
  type McpToolDefinition
} from "./types.js";

/** MCP protocol version this client negotiates. */
export const SUPPORTED_PROTOCOL_VERSION = "2025-06-18";
const DEFAULT_TIMEOUT_MS = 30_000;

/** Result of the MCP `initialize` handshake. */
export interface McpInitializeResult {
  protocolVersion: string;
  serverInfo: { name: string; version?: string };
  capabilities: Record<string, unknown>;
}

/**
 * High-level MCP client: owns one transport, performs the initialize
 * handshake with protocol-version negotiation, and offers tool/resource/ping
 * helpers. All methods return structured {@link McpResult} values.
 */
export class McpClient {
  private transport: McpTransport | null = null;
  private status: McpServerStatus = "disconnected";
  private serverInfo: McpInitializeResult | null = null;
  private readonly listeners: Array<(status: McpServerStatus) => void> = [];

  /**
   * @param config Full configuration of the server to connect to.
   */
  constructor(private readonly config: McpServerConfig) {}

  /** Current connection status. */
  get serverName(): string {
    return this.config.name;
  }

  /** Info reported by the server during the handshake, if initialized. */
  get initializeResult(): McpInitializeResult | null {
    return this.serverInfo;
  }

  /** Transport kind this server is configured with. */
  get transportKind(): McpServerConfig["transport"] {
    return this.config.transport;
  }

  /**
   * Starts the transport and performs the initialize handshake.
   * Negotiates the highest mutually supported protocol version.
   */
  async connect(): Promise<McpResult<McpInitializeResult>> {
    if (this.status === "connected" && this.serverInfo) {
      return { ok: true, value: this.serverInfo };
    }
    this.setStatus("connecting");
    const transport =
      this.config.transport === "stdio"
        ? new StdioTransport(this.config)
        : new HttpTransport(this.config);
    transport.onEvent((event) => this.handleTransportEvent(event));
    const started = await transport.start();
    if (!started.ok) {
      this.setStatus("error");
      return { ok: false, error: started.error };
    }
    this.transport = transport;

    const initResult = await this.doInitialize(transport);
    if (!initResult.ok) {
      this.setStatus("error");
      await transport.close().catch(() => null);
      this.transport = null;
      return { ok: false, error: initResult.error };
    }
    this.serverInfo = initResult.value;
    this.setStatus("connected");
    return initResult;
  }

  /** Lists tools exposed by the server. */
  async listTools(): Promise<McpResult<McpToolDefinition[]>> {
    const res = await this.rpc("tools/list");
    if (!res.ok) {
      return res;
    }
    const tools = ((res.value.result as { tools?: unknown } | null) ?? {}).tools;
    const parsed = z
      .array(McpToolDefinitionSchema)
      .safeParse(tools ?? []);
    if (!parsed.success) {
      return {
        ok: false,
        error: {
          code: "MCP_PROTOCOL_ERROR",
          message: "Server returned malformed tools/list result"
        }
      };
    }
    return { ok: true, value: parsed.data };
  }

  /** Lists resources exposed by the server. */
  async listResources(): Promise<McpResult<McpResource[]>> {
    const res = await this.rpc("resources/list");
    if (!res.ok) {
      return res;
    }
    const resources = ((res.value.result as { resources?: unknown } | null) ?? {}).resources;
    const parsed = z.array(McpResourceSchema).safeParse(resources ?? []);
    if (!parsed.success) {
      return {
        ok: false,
        error: {
          code: "MCP_PROTOCOL_ERROR",
          message: "Server returned malformed resources/list result"
        }
      };
    }
    return { ok: true, value: parsed.data };
  }

  /**
   * Calls a tool by name, validating the arguments object with the given
   * Zod schema. The validated input is sent as `arguments`.
   */
  async callTool(
    toolName: string,
    args: Record<string, unknown>,
    argSchema?: z.ZodTypeAny
  ): Promise<McpResult<Record<string, unknown>>> {
    let argumentsToSend: Record<string, unknown> = args;
    if (argSchema) {
      const parsed = argSchema.safeParse(args);
      if (!parsed.success) {
        return {
          ok: false,
          error: {
            code: "MCP_INVALID_ARGUMENTS",
            message: `Invalid arguments for tool "${toolName}": ${parsed.error.message}`,
            toolName
          }
        };
      }
      argumentsToSend = parsed.data as Record<string, unknown>;
    }
    const res = await this.rpc("tools/call", {
      name: toolName,
      arguments: argumentsToSend as unknown as Record<string, JsonValue>
    });
    if (!res.ok) {
      return {
        ok: false,
        error: { ...res.error, toolName: res.error.toolName ?? toolName }
      };
    }
    const content = ((res.value.result as { content?: unknown } | null) ?? {}).content;
    if (!Array.isArray(content)) {
      return {
        ok: false,
        error: {
          code: "MCP_PROTOCOL_ERROR",
          message: `Tool "${toolName}" returned malformed content`,
          toolName
        }
      };
    }
    return { ok: true, value: { content } };
  }

  /** Sends a health-check ping. Resolves ok when the server answers. */
  async ping(): Promise<McpResult<null>> {
    const res = await this.rpc("ping");
    return res.ok ? { ok: true, value: null } : res;
  }

  /** Closes the connection. Idempotent. */
  async close(): Promise<null> {
    if (this.transport) {
      await this.transport.close();
      this.transport = null;
    }
    this.serverInfo = null;
    this.setStatus("disconnected");
    return null;
  }

  /** Subscribes to status changes. */
  onStatusChange(listener: (status: McpServerStatus) => void): void {
    this.listeners.push(listener);
  }

  private async doInitialize(
    transport: McpTransport
  ): Promise<McpResult<McpInitializeResult>> {
    const request = makeRequest("initialize", {
      protocolVersion: SUPPORTED_PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: "opencobra-mcp", version: "0.1.0" }
    });
    const res = await transport.request(
      request,
      this.config.requestTimeoutMs ?? DEFAULT_TIMEOUT_MS
    );
    if (!res.ok) {
      return {
        ok: false,
        error: {
          ...res.error,
          serverName: res.error.serverName ?? this.config.name
        }
      };
    }
    const raw =
      "result" in res.value
        ? (res.value.result as Record<string, unknown> | null)
        : null;
    const info = McpInitializeResultSchema.safeParse(raw ?? {});
    if (!info.success) {
      return {
        ok: false,
        error: {
          code: "MCP_PROTOCOL_ERROR",
          message: `Server "${this.config.name}" returned malformed initialize result (${describeRedacted(
            raw
          )})`,
          serverName: this.config.name
        }
      };
    }
    const version =
      info.data.protocolVersion === SUPPORTED_PROTOCOL_VERSION
        ? info.data.protocolVersion
        : SUPPORTED_PROTOCOL_VERSION;
    const negotiated = {
      ...info.data,
      protocolVersion: version,
      serverInfo: {
        name: info.data.serverInfo.name,
        ...(info.data.serverInfo.version !== undefined
          ? { version: info.data.serverInfo.version }
          : {})
      }
    } satisfies McpInitializeResult;
    // Acknowledge initialization so the server enters normal operation.
    const notified = await transport.notify(
      // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
      { jsonrpc: "2.0", method: "notifications/initialized" }
    );
    if (!notified.ok) {
      return { ok: false, error: notified.error };
    }
    return { ok: true, value: negotiated };
  }

  private async rpc(
    method: string,
    params?: Record<string, JsonValue>
  ): Promise<McpResult<{ result: unknown }>> {
    const transport = this.transport;
    if (!transport || this.status !== "connected") {
      return {
        ok: false,
        error: {
          code: "MCP_SERVER_CLOSED",
          message: `Server "${this.config.name}" is not connected`,
          serverName: this.config.name
        }
      };
    }
    const request = makeRequest(method, params);
    const res = await transport.request(
      request,
      this.config.requestTimeoutMs ?? DEFAULT_TIMEOUT_MS
    );
    if (!res.ok) {
      return {
        ok: false,
        error: { ...res.error, serverName: res.error.serverName ?? this.config.name }
      };
    }
    const value = {
      result: "result" in res.value ? res.value.result : undefined
    };
    if (
      value.result !== null &&
      typeof value.result === "object" &&
      "isError" in value.result &&
      (value.result as { isError: unknown }).isError === true
    ) {
      return {
        ok: false,
        error: {
          code: "MCP_SERVER_ERROR",
          message: `Server "${this.config.name}" reported an error for "${method}"`,
          serverName: this.config.name
        }
      };
    }
    return { ok: true, value };
  }

  private handleTransportEvent(event: McpTransportEvent): void {
    if (event.kind === "close") {
      this.setStatus("disconnected");
    } else if (event.kind === "error") {
      this.setStatus("error");
    }
  }

  private setStatus(status: McpServerStatus): void {
    if (this.status !== status) {
      this.status = status;
      for (const listener of this.listeners) {
        listener(status);
      }
    }
  }
}

const McpInitializeResultSchema = z.object({
  protocolVersion: z.string().min(1),
  capabilities: z.record(z.string(), z.unknown()).default({}),
  serverInfo: z.object({
    name: z.string().min(1),
    version: z.string().optional()
  })
});

/**
 * Convenience: builds a Zod schema validating a tool result's content blocks
 * (text items) returned from `tools/call`.
 */
export function textContentSchema(): z.ZodTypeAny {
  return z.array(
    z.object({
      type: z.string(),
      text: z.string().optional()
    })
  );
}
