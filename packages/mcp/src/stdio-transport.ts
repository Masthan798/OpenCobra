import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import {
  decodeJsonRpcMessage,
  encodeJsonRpcMessage,
  type JsonRpcNotification,
  type JsonRpcRequest,
  type JsonRpcResponse
} from "./jsonrpc.js";
import { describeRedacted } from "./redact.js";
import { jsonRpcErrorToMcpError } from "./transport.js";
import type {
  McpError,
  McpResult,
  McpServerConfig,
  StdioTransportConfig
} from "./types.js";
import type { McpTransport, McpTransportEvent } from "./transport.js";

/**
 * Newline-delimited JSON-RPC over a spawned child process.
 * Cross-platform: no shell is used, `args` is passed as an array, and
 * `windowsHide` suppresses console windows on Windows.
 */
export class StdioTransport implements McpTransport {
  private child: ChildProcessWithoutNullStreams | null = null;
  private buffer = "";
  private closed = false;
  private nextId = 1;
  private readonly pending = new Map<
    number,
    {
      resolve: (value: McpResult<JsonRpcResponse>) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  private handlers: Array<(event: McpTransportEvent) => void> = [];

  /**
   * @param config The stdio portion of the server config (command/args/env).
   */
  constructor(private readonly config: StdioTransportConfig) {}

  async start(): Promise<McpResult<null>> {
    if (this.child) {
      return { ok: true, value: null };
    }
    this.closed = false;
    try {
      this.child = spawn(this.config.command, this.config.args ?? [], {
        shell: false,
        windowsHide: true,
        env: this.config.env
          ? { ...this.config.env }
          : process.env
      }) as ChildProcessWithoutNullStreams;
    } catch (err) {
      return {
        ok: false,
        error: {
          code: "MCP_TRANSPORT_ERROR",
          message: `Failed to spawn "${this.config.command}": ${errMessage(err)}`
        }
      };
    }

    this.child.stdout.setEncoding("utf8");
    this.child.stdout.on("data", (chunk: string) => {
      this.buffer += chunk;
      this.drainBuffer();
    });
    this.child.stderr.setEncoding("utf8");
    this.child.stderr.on("data", () => {
      /* server diagnostics on stderr are ignored by design */
    });
    this.child.on("error", (err) => {
      this.emit({
        kind: "error",
        error: {
          code: "MCP_TRANSPORT_ERROR",
          message: errMessage(err)
        }
      });
      this.failAllPending("MCP_TRANSPORT_ERROR", "Process error");
    });
    this.child.on("close", (code) => {
      this.closed = true;
      this.failAllPending("MCP_SERVER_CLOSED", "Server process exited");
      this.emit(code !== null && code !== undefined ? { kind: "close", code } : { kind: "close" });
      this.child = null;
    });
    return { ok: true, value: null };
  }

  async request(
    message: JsonRpcRequest,
    timeoutMs: number
  ): Promise<McpResult<JsonRpcResponse>> {
    const child = this.child;
    if (!child || this.closed) {
      return {
        ok: false,
        error: {
          code: "MCP_SERVER_CLOSED",
          message: "Server process is not running"
        }
      };
    }
    // Assign our own id so concurrent callers can't collide.
    const id = this.nextId++;
    const wire: JsonRpcRequest = { ...message, id };
    return new Promise<McpResult<JsonRpcResponse>>((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        resolve({
          ok: false,
          error: {
            code: "MCP_TIMEOUT",
            message: `Request "${message.method}" timed out after ${timeoutMs}ms`
          }
        });
      }, timeoutMs);
      this.pending.set(id, { resolve, timer });
      child.stdin.write(encodeJsonRpcMessage(wire), (err) => {
        if (err) {
          this.pending.delete(id);
          clearTimeout(timer);
          resolve({
            ok: false,
            error: {
              code: "MCP_TRANSPORT_ERROR",
              message: `Failed to write request: ${errMessage(err)}`
            }
          });
        }
      });
    });
  }

  async notify(message: JsonRpcNotification): Promise<McpResult<null>> {
    const child = this.child;
    if (!child || this.closed) {
      return {
        ok: false,
        error: {
          code: "MCP_SERVER_CLOSED",
          message: "Server process is not running"
        }
      };
    }
    return new Promise<McpResult<null>>((resolve) => {
      child.stdin.write(encodeJsonRpcMessage(message), (err) => {
        if (err) {
          resolve({
            ok: false,
            error: {
              code: "MCP_TRANSPORT_ERROR",
              message: `Failed to write notification: ${errMessage(err)}`
            }
          });
        } else {
          resolve({ ok: true, value: null });
        }
      });
    });
  }

  async close(): Promise<null> {
    this.closed = true;
    this.failAllPending("MCP_SERVER_CLOSED", "Client closed transport");
    const child = this.child;
    this.child = null;
    if (child && !child.killed) {
      child.kill();
      // Give the process a moment to exit gracefully.
      await new Promise<void>((resolve) => {
        const t = setTimeout(resolve, 250);
        child.once("close", () => {
          clearTimeout(t);
          resolve();
        });
      });
      if (!child.killed || child.exitCode === null) {
        child.kill("SIGKILL");
      }
    }
    this.emit({ kind: "close" });
    return null;
  }

  onEvent(handler: (event: McpTransportEvent) => void): void {
    this.handlers.push(handler);
  }

  private drainBuffer(): void {
    let newline = this.buffer.indexOf("\n");
    while (newline !== -1) {
      const line = this.buffer.slice(0, newline).trim();
      this.buffer = this.buffer.slice(newline + 1);
      if (line.length > 0) {
        this.handleLine(line);
      }
      newline = this.buffer.indexOf("\n");
    }
  }

  private handleLine(line: string): void {
    const message = decodeJsonRpcMessage(line);
    if (!message) {
      return; // ignore non-JSON-RPC output
    }
    if ("id" in message && ("result" in message || "error" in message)) {
      const id = typeof message.id === "number" ? message.id : null;
      if (id !== null && this.pending.has(id)) {
        const entry = this.pending.get(id);
        if (entry) {
          this.pending.delete(id);
          clearTimeout(entry.timer);
          if ("error" in message) {
            entry.resolve({
              ok: false,
              error: jsonRpcErrorToMcpError(message)
            });
          } else {
            entry.resolve({ ok: true, value: message });
          }
        }
      } else {
        this.emit({ kind: "response", message });
      }
      return;
    }
    if (!("id" in message) && "method" in message) {
      this.emit({
        kind: "notification",
        method: message.method,
        params: message.params
      });
    }
  }

  private failAllPending(code: McpError["code"], reason: string): void {
    for (const [, entry] of this.pending) {
      clearTimeout(entry.timer);
      entry.resolve({
        ok: false,
        error: { code, message: reason }
      });
    }
    this.pending.clear();
  }

  private emit(event: McpTransportEvent): void {
    for (const handler of this.handlers) {
      handler(event);
    }
  }
}

/**
 * Builds a StdioTransport from a full server config (validates transport kind).
 */
export function stdioTransportFromConfig(
  config: McpServerConfig
): StdioTransport {
  if (config.transport !== "stdio") {
    throw new Error(
      `Expected stdio transport, got "${config.transport}" (${describeRedacted(
        config.name
      )})`
    );
  }
  return new StdioTransport(config);
}

function errMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
