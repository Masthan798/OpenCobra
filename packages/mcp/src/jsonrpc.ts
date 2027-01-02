import { z } from "zod";

/**
 * JSON value permitted inside JSON-RPC params/results.
 */
export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue };

const JsonRpcIdSchema = z.union([z.string(), z.number().int(), z.null()]);

const JsonValueSchema: z.ZodType<JsonValue> = z.lazy(() =>
  z.union([
    z.string(),
    z.number(),
    z.boolean(),
    z.null(),
    z.array(JsonValueSchema),
    z.record(z.string(), JsonValueSchema)
  ])
);

/**
 * A JSON-RPC 2.0 request object.
 */
export const JsonRpcRequestSchema = z.object({
  jsonrpc: z.literal("2.0"),
  id: JsonRpcIdSchema,
  method: z.string().min(1),
  params: z.record(z.string(), JsonValueSchema).optional()
});
export type JsonRpcRequest = z.infer<typeof JsonRpcRequestSchema>;

/**
 * A JSON-RPC 2.0 notification (no id, no response expected).
 */
export const JsonRpcNotificationSchema = z.object({
  jsonrpc: z.literal("2.0"),
  method: z.string().min(1),
  params: z.record(z.string(), JsonValueSchema).optional()
});
export type JsonRpcNotification = z.infer<typeof JsonRpcNotificationSchema>;

/**
 * Successful JSON-RPC response payload.
 */
export const JsonRpcSuccessSchema = z
  .object({
    jsonrpc: z.literal("2.0"),
    id: JsonRpcIdSchema,
    result: z.unknown()
  })
  .passthrough()
  // `z.unknown()` alone marks the key optional, which would let error
  // responses validate as successes; require the `result` key explicitly.
  .refine((value) => "result" in value);

/**
 * Failing JSON-RPC response payload.
 */
export const JsonRpcFailureSchema = z.object({
  jsonrpc: z.literal("2.0"),
  id: JsonRpcIdSchema,
  error: z.object({
    code: z.number().int(),
    message: z.string(),
    data: z.unknown().optional()
  })
});

/**
 * A JSON-RPC 2.0 response (success or failure).
 */
export const JsonRpcResponseSchema = z.union([
  JsonRpcSuccessSchema,
  JsonRpcFailureSchema
]);
export type JsonRpcResponse = z.infer<typeof JsonRpcResponseSchema>;

/**
 * Any inbound JSON-RPC message.
 */
export const JsonRpcMessageSchema = z.union([
  JsonRpcRequestSchema,
  JsonRpcNotificationSchema,
  JsonRpcResponseSchema
]);
export type JsonRpcMessage = z.infer<typeof JsonRpcMessageSchema>;

/**
 * Parses a raw line/buffer into a validated JSON-RPC message.
 * Returns null when the payload is not valid JSON-RPC 2.0.
 */
export function decodeJsonRpcMessage(raw: string): JsonRpcMessage | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
  const result = JsonRpcMessageSchema.safeParse(parsed);
  return result.success ? result.data : null;
}

/**
 * Encodes a message to a single-line JSON-RPC wire string.
 */
export function encodeJsonRpcMessage(
  message: JsonRpcRequest | JsonRpcNotification | JsonRpcResponse
): string {
  return `${JSON.stringify(message)}\n`;
}

let nextRequestId = 1;

/**
 * Builds a JSON-RPC request object with a fresh numeric id.
 */
export function makeRequest(
  method: string,
  params?: Record<string, JsonValue>
): JsonRpcRequest {
  return { jsonrpc: "2.0", id: nextRequestId++, method, ...(params !== undefined ? { params } : {}) };
}

/**
 * Builds a JSON-RPC notification object (no id).
 */
export function makeNotification(
  method: string,
  params?: Record<string, JsonValue>
): JsonRpcNotification {
  return { jsonrpc: "2.0", method, ...(params !== undefined ? { params } : {}) };
}

/**
 * Builds a JSON-RPC success response for the given request id.
 */
export function makeResponse(
  id: JsonRpcRequest["id"],
  result: unknown
): JsonRpcResponse {
  return { jsonrpc: "2.0", id, result };
}

/**
 * Builds a JSON-RPC error response for the given request id.
 */
export function makeErrorResponse(
  id: JsonRpcRequest["id"],
  code: number,
  message: string
): JsonRpcResponse {
  return { jsonrpc: "2.0", id, error: { code, message } };
}

/**
 * Checks whether an inbound message is a response matching the given id.
 */
export function isResponseFor(
  message: JsonRpcMessage,
  id: JsonRpcRequest["id"]
): boolean {
  return (
    "id" in message &&
    message.id === id &&
    ("result" in message || "error" in message)
  );
}
