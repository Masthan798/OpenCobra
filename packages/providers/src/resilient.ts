import type { ProviderId, TokenUsage } from "@opencobra/protocol";
import { ProviderError, type ChatRequest, type NormalizedStreamChunk, type ProviderAdapter } from "./types.js";

/**
 * Options for the resilient provider wrapper.
 */
export interface ResilientProviderOptions {
  adapter: ProviderAdapter;
  /** Total attempts including the first (default 3). */
  maxAttempts?: number;
  /** Base delay for exponential backoff in ms (default 500). */
  baseDelayMs?: number;
  /** Hard cap per request in ms; enforced via AbortSignal.timeout. */
  requestTimeoutMs?: number;
}

const DEFAULT_MAX_ATTEMPTS = 3;
const DEFAULT_BASE_DELAY = 500;

/**
 * Wraps a `ProviderAdapter` with request timeout, retry with exponential
 * backoff on retryable errors (rate limits, 5xx, network), and API-key
 * redaction in all surfaced error messages.
 */
export class ResilientProvider implements ProviderAdapter {
  readonly id: ProviderId;
  private readonly adapter: ProviderAdapter;
  private readonly maxAttempts: number;
  private readonly baseDelayMs: number;
  private readonly requestTimeoutMs: number | undefined;
  private readonly secretValues: string[] = [];

  constructor(options: ResilientProviderOptions) {
    this.adapter = options.adapter;
    this.id = options.adapter.id;
    this.maxAttempts = Math.max(1, options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS);
    this.baseDelayMs = options.baseDelayMs ?? DEFAULT_BASE_DELAY;
    this.requestTimeoutMs = options.requestTimeoutMs;
  }

  /**
   * Registers secret values (e.g. an API key) that must never appear in errors.
   */
  registerSecret(...values: Array<string | undefined>): void {
    for (const v of values) {
      if (v && v.length > 8) this.secretValues.push(v);
    }
  }

  async *streamChat(
    request: ChatRequest,
    signal?: AbortSignal
  ): AsyncIterable<NormalizedStreamChunk> {
    let lastError: ProviderError | undefined;

    for (let attempt = 1; attempt <= this.maxAttempts; attempt += 1) {
      let timedOut = false;
      let stream: AsyncIterable<NormalizedStreamChunk> | undefined;

      try {
        const timeoutSignal = this.requestTimeoutMs
          ? AbortSignal.any?.([
              ...(signal ? [signal] : []),
              AbortSignal.timeout(this.requestTimeoutMs)
            ])
          : signal;

        stream = this.adapter.streamChat(request, timeoutSignal);
        for await (const chunk of stream) {
          yield chunk;
        }
        return;
      } catch (err) {
        const isTimeout =
          err instanceof Error &&
          (err.name === "TimeoutError" || err.name === "AbortError") &&
          !signal?.aborted;
        timedOut = isTimeout && this.requestTimeoutMs !== undefined;

        const providerErr = this.toProviderError(err, timedOut);
        lastError = providerErr;

        const canRetry =
          attempt < this.maxAttempts &&
          (providerErr.retryable || timedOut) &&
          !signal?.aborted;

        if (!canRetry) {
          throw providerErr;
        }
        await delay(this.baseDelayMs * 2 ** (attempt - 1), signal);
      }
    }

    if (lastError) throw lastError;
  }

  private toProviderError(err: unknown, timedOut: boolean): ProviderError {
    if (err instanceof ProviderError) {
      return new ProviderError(
        this.redact(err.message),
        err.code,
        err.retryable,
        err.statusCode
      );
    }
    if (timedOut) {
      return new ProviderError(
        `Request timed out after ${this.requestTimeoutMs}ms.`,
        "NETWORK_ERROR",
        true
      );
    }
    if (err instanceof Error && err.name === "AbortError") {
      return new ProviderError("Request cancelled by user.", "NETWORK_ERROR", false);
    }
    const message = err instanceof Error ? err.message : String(err);
    return new ProviderError(this.redact(message), "NETWORK_ERROR", true);
  }

  private redact(message: string): string {
    let result = message;
    for (const secret of this.secretValues) {
      result = result.split(secret).join("[REDACTED]");
    }
    return result;
  }
}

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new ProviderError("Request cancelled by user.", "NETWORK_ERROR", false));
    };
    if (signal?.aborted) {
      clearTimeout(timer);
      onAbort();
      return;
    }
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}
