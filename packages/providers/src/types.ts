import type { ProviderId, TokenUsage, ToolCall } from "@opencobra/protocol";

/**
 * Role of a message in the normalized conversation history.
 */
export type MessageRole = "system" | "user" | "assistant" | "tool";

/**
 * Normalized message passed to LLM providers.
 */
export interface ChatMessage {
  role: MessageRole;
  content: string;
  toolCallId?: string;
  toolName?: string;
  toolCalls?: ToolCall[];
}

/**
 * JSON-Schema description of a tool exposed to the model.
 */
export interface ToolSchemaSpec {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

/**
 * Request payload sent to a `ProviderAdapter`.
 */
export interface ChatRequest {
  model: string;
  messages: ChatMessage[];
  tools?: ToolSchemaSpec[];
  temperature?: number;
  maxTokens?: number;
}

/**
 * Normalized streaming chunks emitted by all provider adapters.
 */
export type NormalizedStreamChunk =
  | { type: "text_delta"; delta: string }
  | { type: "reasoning_delta"; delta: string }
  | { type: "tool_call"; toolCall: ToolCall }
  | { type: "usage"; usage: TokenUsage };

/**
 * Standardized provider error codes for retry and UX handling.
 */
export type ProviderErrorCode =
  | "AUTH_ERROR"
  | "RATE_LIMIT"
  | "CONTEXT_LENGTH"
  | "NETWORK_ERROR"
  | "PROVIDER_ERROR";

/**
 * Structured error thrown by provider adapters.
 */
export class ProviderError extends Error {
  readonly code: ProviderErrorCode;
  readonly retryable: boolean;
  readonly statusCode: number | undefined;

  constructor(
    message: string,
    code: ProviderErrorCode,
    retryable = false,
    statusCode?: number
  ) {
    super(message);
    this.name = "ProviderError";
    this.code = code;
    this.retryable = retryable;
    this.statusCode = statusCode;
  }
}

/**
 * Unified interface implemented by every LLM provider adapter.
 */
export interface ProviderAdapter {
  readonly id: ProviderId;
  streamChat(
    request: ChatRequest,
    signal?: AbortSignal
  ): AsyncIterable<NormalizedStreamChunk>;
}
