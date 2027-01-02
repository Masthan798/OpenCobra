import { z } from "zod";
import { McpClient } from "./client.js";
import {
  McpServerConfigSchema,
  type McpError,
  type McpResult,
  type McpServerConfig,
  type McpServerStatus,
  type McpToolDefinition
} from "./types.js";

/**
 * Structurally-compatible subset of `@opencobra/tools`' `ToolDefinition`.
 *
 * We deliberately do NOT import `@opencobra/tools` here: the MCP package
 * keeps a zero-workspace-dependency footprint, and any object produced by
 * `toToolDefinitions()` satisfies `ToolDefinition` structurally (name,
 * description, riskLevel, inputSchema, jsonSchema, execute). Consumers can
 * register these directly into `ToolRegistry.register()`.
 */
export interface McpBridgedTool {
  /** Namespaced tool name: `mcp_<server>_<tool>`. */
  name: string;
  description: string;
  /** MCP tools execute in an external process or over the network. */
  riskLevel: "execute" | "network";
  inputSchema: z.ZodTypeAny;
  jsonSchema: Record<string, unknown>;
  execute(
    input: Record<string, unknown>,
    ctx: { workspaceRoot: string; signal?: AbortSignal }
  ): Promise<{ ok: boolean; output: string; errorCode?: string }>;
}

/** Per-server state tracked by the registry. */
interface ServerEntry {
  config: McpServerConfig;
  client: McpClient;
}

/** Outcome of connecting a set of servers. */
export interface McpDiscoveryReport {
  connected: string[];
  failed: Array<{ serverName: string; error: McpError }>;
  tools: McpBridgedTool[];
}

/**
 * Sanitizes a server or tool name for use inside a namespaced tool name.
 * Replaces anything outside [A-Za-z0-9_-] with underscores.
 */
export function sanitizeName(name: string): string {
  return name.replace(/[^A-Za-z0-9_-]/g, "_");
}

/**
 * Builds the namespaced tool name `mcp_<server>_<tool>`.
 */
export function namespacedToolName(
  serverName: string,
  toolName: string
): string {
  return `mcp_${sanitizeName(serverName)}_${sanitizeName(toolName)}`;
}

/**
 * Manages multiple named MCP servers: lifecycle, aggregate tool discovery,
 * and bridging MCP tools into the OpenCobra tool shape.
 */
export class McpServerRegistry {
  private readonly servers = new Map<string, ServerEntry>();
  private readonly listeners = new Map<
    string,
    Array<(status: McpServerStatus) => void>
  >();

  /** Registers a server config. Does not connect. Idempotent by name. */
  register(config: McpServerConfig): void {
    const parsed = McpServerConfigSchema.parse(config);
    const existing = this.servers.get(parsed.name);
    if (existing) {
      existing.config = parsed;
      return;
    }
    const client = new McpClient(parsed);
    const entry: ServerEntry = { config: parsed, client };
    this.servers.set(parsed.name, entry);
    const name = parsed.name;
    client.onStatusChange((status) => {
      for (const listener of this.listeners.get(name) ?? []) {
        listener(status);
      }
    });
  }

  /** Removes and closes a server by name. */
  async unregister(name: string): Promise<null> {
    const entry = this.servers.get(name);
    if (entry) {
      this.servers.delete(name);
      await entry.client.close();
    }
    return null;
  }

  /** Closes every connected server. Never throws. */
  async closeAll(): Promise<null> {
    for (const [, entry] of this.servers) {
      await entry.client.close().catch(() => null);
    }
    return null;
  }

  /** Gets the client for a registered server, if present. */
  getClient(name: string): McpClient | undefined {
    return this.servers.get(name)?.client;
  }

  /** Lists all registered server names. */
  listServerNames(): string[] {
    return Array.from(this.servers.keys());
  }

  /**
   * Connects all enabled servers, then discovers their tools.
   * Failing servers are isolated: they appear in `failed` and never
   * break the rest of the discovery.
   */
  async connectAndDiscover(): Promise<McpDiscoveryReport> {
    const report: McpDiscoveryReport = {
      connected: [],
      failed: [],
      tools: []
    };
    for (const [name, entry] of this.servers) {
      if (!entry.config.enabled) {
        continue;
      }
      const connected = await entry.client.connect();
      if (!connected.ok) {
        report.failed.push({ serverName: name, error: connected.error });
        continue;
      }
      report.connected.push(name);
      const tools = await entry.client.listTools();
      if (!tools.ok) {
        report.failed.push({ serverName: name, error: tools.error });
        continue;
      }
      for (const tool of tools.value) {
        report.tools.push(this.bridgeTool(name, entry.client, tool));
      }
    }
    return report;
  }

  /**
   * Produces OpenCobra-compatible tool definitions for all currently
   * discovered tools of a set of servers (default: all enabled servers).
   */
  async toToolDefinitions(): Promise<McpBridgedTool[]> {
    const report = await this.connectAndDiscover();
    return report.tools;
  }

  /**
   * Invokes a namespaced tool (`mcp_<server>_<tool>`) on its owning server.
   */
  async callNamespaced(
    namespacedName: string,
    args: Record<string, unknown>
  ): Promise<McpResult<Record<string, unknown>>> {
    const { serverName, toolName } = splitNamespacedTool(namespacedName);
    const entry = this.servers.get(serverName);
    if (!entry) {
      return {
        ok: false,
        error: {
          code: "MCP_SERVER_ERROR",
          message: `Unknown MCP server "${serverName}"`
        }
      };
    }
    if (entry.client.initializeResult === null) {
      const connected = await entry.client.connect();
      if (!connected.ok) {
        return { ok: false, error: connected.error };
      }
    }
    return entry.client.callTool(toolName, args);
  }

  /**
   * Bridges a single MCP tool into the OpenCobra tool shape.
   */
  bridgeTool(
    serverName: string,
    client: McpClient,
    tool: McpToolDefinition
  ): McpBridgedTool {
    const namespaced = namespacedToolName(serverName, tool.name);
    const jsonSchema =
      tool.inputSchema && typeof tool.inputSchema === "object"
        ? (tool.inputSchema as Record<string, unknown>)
        : { type: "object", properties: {} };
    // stdio servers execute in a local child process; http/sse servers
    // cross the network, so their bridged tools carry a network risk level.
    const riskLevel: McpBridgedTool["riskLevel"] =
      client.transportKind === "stdio" ? "execute" : "network";
    return {
      name: namespaced,
      description:
        tool.description ??
        `MCP tool "${tool.name}" from server "${serverName}"`,
      riskLevel,
      inputSchema: z.object({}).passthrough(),
      jsonSchema,
      execute: async (input) => {
        const res = await client.callTool(tool.name, input);
        if (!res.ok) {
          return {
            ok: false,
            output: `MCP error ${res.error.code}: ${res.error.message}`,
            errorCode: res.error.code
          };
        }
        return {
          ok: true,
          output: JSON.stringify(res.value)
        };
      }
    };
  }
}

/**
 * Splits `mcp_<server>_<tool>` back into its parts.
 */
export function splitNamespacedTool(
  namespaced: string
): { serverName: string; toolName: string } {
  if (!namespaced.startsWith("mcp_")) {
    return { serverName: "", toolName: namespaced };
  }
  const rest = namespaced.slice("mcp_".length);
  const underscore = rest.indexOf("_");
  if (underscore === -1) {
    return { serverName: rest, toolName: "" };
  }
  return {
    serverName: rest.slice(0, underscore),
    toolName: rest.slice(underscore + 1)
  };
}
