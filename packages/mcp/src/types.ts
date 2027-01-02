import { z } from "zod";

/**
 * Transport kinds supported for connecting to MCP servers.
 * - `stdio`: local child-process server speaking JSON-RPC over stdin/stdout.
 * - `http`: Streamable HTTP transport using global fetch.
 * - `sse`: server-sent-events style HTTP transport.
 */
export const McpTransportKindSchema = z.enum(["stdio", "http", "sse"]);
export type McpTransportKind = z.infer<typeof McpTransportKindSchema>;

/**
 * stdio transport configuration: spawns a local MCP server process.
 */
export const StdioTransportConfigSchema = z.object({
  transport: z.literal("stdio"),
  command: z.string().min(1),
  args: z.array(z.string()).default([]),
  env: z.record(z.string(), z.string()).optional()
});
export type StdioTransportConfig = z.infer<typeof StdioTransportConfigSchema>;

/**
 * http/sse transport configuration: connects to a remote MCP endpoint.
 */
export const HttpTransportConfigSchema = z.object({
  transport: z.enum(["http", "sse"]),
  url: z.string().url(),
  headers: z.record(z.string(), z.string()).optional()
});
export type HttpTransportConfig = z.infer<typeof HttpTransportConfigSchema>;

/**
 * Full configuration for a single named MCP server.
 */
export const McpServerConfigSchema = z.intersection(
  z.union([StdioTransportConfigSchema, HttpTransportConfigSchema]),
  z.object({
    name: z.string().min(1),
    enabled: z.boolean().default(true),
    requestTimeoutMs: z.number().int().positive().optional()
  })
);
export type McpServerConfig = z.infer<typeof McpServerConfigSchema>;

/**
 * An MCP tool as reported by a server after `tools/list`.
 */
export const McpToolDefinitionSchema = z.object({
  name: z.string().min(1),
  description: z.string().optional(),
  inputSchema: z.record(z.string(), z.unknown()).optional()
});
export type McpToolDefinition = z.infer<typeof McpToolDefinitionSchema>;

/**
 * An MCP resource as reported by a server after `resources/list`.
 */
export const McpResourceSchema = z.object({
  uri: z.string().min(1),
  name: z.string().optional(),
  description: z.string().optional(),
  mimeType: z.string().optional()
});
export type McpResource = z.infer<typeof McpResourceSchema>;

/**
 * Runtime status of a connected MCP server.
 */
export const McpServerStatusSchema = z.enum([
  "disconnected",
  "connecting",
  "connected",
  "error"
]);
export type McpServerStatus = z.infer<typeof McpServerStatusSchema>;

/**
 * Structured, non-throwing error object used across the MCP package.
 * Secrets are never included in `message`; use `redact()` before
 * constructing errors from raw transport data.
 */
export const McpErrorSchema = z.object({
  code: z.enum([
    "MCP_TIMEOUT",
    "MCP_TRANSPORT_ERROR",
    "MCP_PROTOCOL_ERROR",
    "MCP_TOOL_NOT_FOUND",
    "MCP_INVALID_ARGUMENTS",
    "MCP_SERVER_ERROR",
    "MCP_SERVER_CLOSED"
  ]),
  message: z.string(),
  serverName: z.string().optional(),
  toolName: z.string().optional(),
  cause: z.string().optional()
});
export type McpError = z.infer<typeof McpErrorSchema>;

/** Result wrapper: structured success or McpError, never a throw. */
export type McpResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: McpError };

/**
 * Creates a failed {@link McpResult} from partial error fields.
 */
export function mcpError(
  code: McpError["code"],
  message: string,
  extra: Partial<Omit<McpError, "code" | "message">> = {}
): McpResult<never> {
  return {
    ok: false,
    error: McpErrorSchema.parse({ code, message, ...extra })
  };
}
