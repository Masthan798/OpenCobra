/**
 * @opencobra/mcp — Model Context Protocol client library.
 *
 * Public API surface:
 * - Types & Zod schemas for MCP server configuration, tools, resources,
 *   status, and structured errors (`types.ts`).
 * - JSON-RPC 2.0 framing helpers (`jsonrpc.ts`).
 * - Transports: stdio (child process) and http/sse (global fetch) implementing
 *   the shared `McpTransport` contract.
 * - `McpClient`: initialize handshake with protocol-version negotiation,
 *   tool/resource discovery, validated tool calls, ping, and redaction-safe
 *   error handling.
 * - `McpServerRegistry`: multi-server lifecycle management, aggregate tool
 *   discovery, and OpenCobra-`ToolDefinition`-compatible bridging.
 */
export * from "./types.js";
export * from "./jsonrpc.js";
export * from "./redact.js";
export * from "./transport.js";
export * from "./stdio-transport.js";
export * from "./http-transport.js";
export * from "./client.js";
export * from "./registry.js";
