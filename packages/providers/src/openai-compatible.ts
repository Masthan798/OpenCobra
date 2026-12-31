import type { ProviderId, ToolCall } from "@opencobra/protocol";
import {
  ProviderError,
  type ChatRequest,
  type NormalizedStreamChunk,
  type ProviderAdapter
} from "./types.js";

/**
 * Configuration for OpenAI-compatible chat completion endpoints
 * (OpenAI, OpenRouter, Ollama, vLLM, etc.).
 */
export interface OpenAICompatibleConfig {
  id?: ProviderId | undefined;
  baseUrl: string;
  apiKey?: string | undefined;
}

interface PendingToolCall {
  id: string;
  name: string;
  argumentsJson: string;
}

/**
 * Streaming adapter for OpenAI-compatible `/chat/completions` APIs.
 */
export class OpenAICompatibleProvider implements ProviderAdapter {
  readonly id: ProviderId;
  private readonly baseUrl: string;
  private readonly apiKey: string | undefined;

  constructor(config: OpenAICompatibleConfig) {
    this.id = config.id ?? "openai";
    this.baseUrl = config.baseUrl.replace(/\/+$/, "");
    this.apiKey = config.apiKey;
  }

  async *streamChat(
    request: ChatRequest,
    signal?: AbortSignal
  ): AsyncIterable<NormalizedStreamChunk> {
    const headers: Record<string, string> = {
      "content-type": "application/json"
    };
    if (this.apiKey) {
      headers.authorization = `Bearer ${this.apiKey}`;
    }

    const body = {
      model: request.model,
      stream: true,
      stream_options: { include_usage: true },
      temperature: request.temperature,
      max_tokens: request.maxTokens,
      messages: request.messages.map((m) => ({
        role: m.role,
        content: m.content,
        ...(m.toolCallId ? { tool_call_id: m.toolCallId } : {}),
        ...(m.toolCalls
          ? {
              tool_calls: m.toolCalls.map((tc) => ({
                id: tc.id,
                type: "function",
                function: {
                  name: tc.name,
                  arguments: JSON.stringify(tc.arguments)
                }
              }))
            }
          : {})
      })),
      ...(request.tools && request.tools.length > 0
        ? {
            tools: request.tools.map((t) => ({
              type: "function",
              function: {
                name: t.name,
                description: t.description,
                parameters: t.parameters
              }
            }))
          }
        : {})
    };

    const response = await fetch(`${this.baseUrl}/chat/completions`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      ...(signal ? { signal } : {})
    });

    if (!response.ok) {
      throw classifyHttpError(response.status, await response.text());
    }
    if (!response.body) {
      throw new ProviderError("Empty response stream", "NETWORK_ERROR", true);
    }

    const pendingTools = new Map<number, PendingToolCall>();
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? "";

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith("data:")) continue;
        const payload = trimmed.slice(5).trim();
        if (payload === "[DONE]") continue;

        const parsed = JSON.parse(payload) as Record<string, unknown>;
        const usage = parsed.usage as
          | { prompt_tokens?: number; completion_tokens?: number }
          | undefined;
        if (usage) {
          yield {
            type: "usage",
            usage: {
              inputTokens: usage.prompt_tokens ?? 0,
              outputTokens: usage.completion_tokens ?? 0
            }
          };
        }

        const choices = parsed.choices as
          | Array<{ delta?: Record<string, unknown> }>
          | undefined;
        const delta = choices?.[0]?.delta;
        if (!delta) continue;

        if (typeof delta.content === "string" && delta.content.length > 0) {
          yield { type: "text_delta", delta: delta.content };
        }

        const toolCalls = delta.tool_calls as
          | Array<{
              index?: number;
              id?: string;
              function?: { name?: string; arguments?: string };
            }>
          | undefined;

        if (toolCalls) {
          for (const tc of toolCalls) {
            const idx = tc.index ?? 0;
            const current = pendingTools.get(idx) ?? {
              id: tc.id ?? `call_${idx}`,
              name: tc.function?.name ?? "",
              argumentsJson: ""
            };
            if (tc.id) current.id = tc.id;
            if (tc.function?.name) current.name = tc.function.name;
            if (tc.function?.arguments) {
              current.argumentsJson += tc.function.arguments;
            }
            pendingTools.set(idx, current);
          }
        }
      }
    }

    for (const pending of pendingTools.values()) {
      const toolCall: ToolCall = {
        id: pending.id,
        name: pending.name,
        arguments: safeParseJsonObject(pending.argumentsJson)
      };
      yield { type: "tool_call", toolCall };
    }
  }
}

function safeParseJsonObject(raw: string): Record<string, unknown> {
  if (!raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : { value: parsed };
  } catch {
    return { _raw: raw };
  }
}

function classifyHttpError(status: number, body: string): ProviderError {
  if (status === 401 || status === 403) {
    return new ProviderError(
      `Authentication failed (${status}): ${body}`,
      "AUTH_ERROR",
      false,
      status
    );
  }
  if (status === 429) {
    return new ProviderError(
      `Rate limit exceeded (429): ${body}`,
      "RATE_LIMIT",
      true,
      status
    );
  }
  if (status === 400 && body.toLowerCase().includes("context")) {
    return new ProviderError(
      `Context length exceeded: ${body}`,
      "CONTEXT_LENGTH",
      false,
      status
    );
  }
  return new ProviderError(
    `Provider HTTP ${status}: ${body}`,
    "PROVIDER_ERROR",
    status >= 500,
    status
  );
}
