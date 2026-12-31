import { z } from "zod";

/**
 * Risk classification for tools, used by the permission policy engine.
 */
export const ToolRiskLevelSchema = z.enum(["read", "write", "execute", "network"]);
export type ToolRiskLevel = z.infer<typeof ToolRiskLevelSchema>;

/**
 * Permission decision returned by the policy engine or user prompt.
 */
export const PermissionDecisionSchema = z.enum(["allow", "ask", "deny"]);
export type PermissionDecision = z.infer<typeof PermissionDecisionSchema>;

/**
 * Supported LLM provider identifiers.
 */
export const ProviderIdSchema = z.enum([
  "anthropic",
  "openai",
  "gemini",
  "openrouter",
  "ollama",
  "custom"
]);
export type ProviderId = z.infer<typeof ProviderIdSchema>;

/**
 * Token usage accounting for a single LLM turn.
 */
export const TokenUsageSchema = z.object({
  inputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  cacheReadTokens: z.number().int().nonnegative().optional(),
  cacheWriteTokens: z.number().int().nonnegative().optional()
});
export type TokenUsage = z.infer<typeof TokenUsageSchema>;

/**
 * A structured tool call requested by the model.
 */
export const ToolCallSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  arguments: z.record(z.string(), z.unknown())
});
export type ToolCall = z.infer<typeof ToolCallSchema>;

/**
 * Structured result returned from executing a tool.
 */
export const ToolResultSchema = z.object({
  toolCallId: z.string().min(1),
  name: z.string().min(1),
  ok: z.boolean(),
  output: z.string(),
  truncated: z.boolean().default(false),
  errorCode: z.string().optional()
});
export type ToolResult = z.infer<typeof ToolResultSchema>;

/**
 * Discriminated union of events emitted by the OpenCobra core runtime
 * to CLI and Desktop surfaces.
 */
export const AgentEventSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("text_delta"),
    sessionId: z.string().min(1),
    delta: z.string()
  }),
  z.object({
    type: z.literal("reasoning_delta"),
    sessionId: z.string().min(1),
    delta: z.string()
  }),
  z.object({
    type: z.literal("tool_call_start"),
    sessionId: z.string().min(1),
    toolCall: ToolCallSchema
  }),
  z.object({
    type: z.literal("approval_required"),
    sessionId: z.string().min(1),
    requestId: z.string().min(1),
    toolCall: ToolCallSchema,
    riskLevel: ToolRiskLevelSchema,
    reason: z.string()
  }),
  z.object({
    type: z.literal("tool_result"),
    sessionId: z.string().min(1),
    result: ToolResultSchema
  }),
  z.object({
    type: z.literal("turn_complete"),
    sessionId: z.string().min(1),
    usage: TokenUsageSchema
  }),
  z.object({
    type: z.literal("error"),
    sessionId: z.string().min(1),
    code: z.string(),
    message: z.string(),
    retryable: z.boolean().default(false)
  })
]);
export type AgentEvent = z.infer<typeof AgentEventSchema>;

/**
 * Workspace session configuration validated at runtime.
 */
export const SessionConfigSchema = z.object({
  workspaceRoot: z.string().min(1),
  provider: ProviderIdSchema,
  model: z.string().min(1),
  maxSteps: z.number().int().positive().max(200).default(50),
  permissions: z
    .object({
      fileRead: PermissionDecisionSchema.default("allow"),
      fileWrite: PermissionDecisionSchema.default("ask"),
      shell: PermissionDecisionSchema.default("ask"),
      network: PermissionDecisionSchema.default("ask")
    })
    .default({})
});
export type SessionConfig = z.infer<typeof SessionConfigSchema>;
