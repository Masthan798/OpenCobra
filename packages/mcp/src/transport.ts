import type {
  JsonRpcNotification,
  JsonRpcRequest,
  JsonRpcResponse
} from "./jsonrpc.js";
import type { McpError, McpResult } from "./types.js";

/**
 * An inbound server->client message: a JSON-RPC response, request, or
 * notification (e.g. tools/list_changed, sampling requests).
 */
export type McpTransportEvent =
  | { kind: "response"; message: JsonRpcResponse }
  | { kind: "notification"; method: string; params?: unknown }
  | { kind: "close"; code?: number; reason?: string }
  | { kind: "error"; error: McpError };

/**
 * Transport contract shared by the stdio and http/sse transports.
 * All methods return structured errors via {@link McpResult} instead of
 * throwing (except programmer errors like using an unstarted transport).
 */
export interface McpTransport {
  /** Starts the transport (spawn process / open connection). Idempotent. */
  start(): Promise<McpResult<null>>;
  /**
   * Sends a JSON-RPC request and resolves with the matching response,
   * or a structured error (timeout, transport failure, server error).
   */
  request(
    message: JsonRpcRequest,
    timeoutMs: number
  ): Promise<McpResult<JsonRpcResponse>>;
  /** Sends a fire-and-forget notification. */
  notify(message: JsonRpcNotification): Promise<McpResult<null>>;
  /** Closes the transport and releases all resources. Idempotent. */
  close(): Promise<null>;
  /** Registers a handler for transport lifecycle and server messages. */
  onEvent(handler: (event: McpTransportEvent) => void): void;
}

/**
 * Serializes a JSON-RPC error response into a structured {@link McpError}.
 */
export function jsonRpcErrorToMcpError(
  message: JsonRpcResponse,
  context: Partial<Pick<McpError, "code" | "serverName">> = {}
): McpError {
  if (
    "error" in message &&
    message.error &&
    typeof message.error === "object" &&
    "code" in message.error
  ) {
    const err = message.error as { code: number; message: string };
    return {
      code: message.error && "result" in message ? "MCP_SERVER_ERROR" : "MCP_SERVER_ERROR",
      message: err.message,
      ...context
    };
  }
  return { code: "MCP_SERVER_ERROR", message: "Unknown server error", ...context };
}
