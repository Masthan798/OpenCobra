import { describe, expect, it, vi } from "vitest";
import { ProviderError, type ChatRequest, type NormalizedStreamChunk, type ProviderAdapter } from "../src/types.js";
import { ResilientProvider } from "../src/resilient.js";

function fakeAdapter(
  run: () => AsyncIterable<NormalizedStreamChunk>
): ProviderAdapter {
  return {
    id: "openai",
    async *streamChat(_request: ChatRequest): AsyncIterable<NormalizedStreamChunk> {
      yield* run();
    }
  };
}

function textStream(text: string): AsyncIterable<NormalizedStreamChunk> {
  return (async function* () {
    yield { type: "text_delta", delta: text };
  })();
}

describe("ResilientProvider", () => {
  const request: ChatRequest = { model: "m", messages: [{ role: "user", content: "hi" }] };

  it("passes through a successful stream untouched", async () => {
    const wrapper = new ResilientProvider({
      adapter: fakeAdapter(() => textStream("ok")),
      maxAttempts: 3
    });
    const chunks: string[] = [];
    for await (const c of wrapper.streamChat(request)) {
      if (c.type === "text_delta") chunks.push(c.delta);
    }
    expect(chunks.join("")).toBe("ok");
  });

  it("retries a retryable error and succeeds", async () => {
    let calls = 0;
    const adapter = fakeAdapter(async function* () {
      calls += 1;
      if (calls === 1) throw new ProviderError("boom", "RATE_LIMIT", true, 429);
      yield { type: "text_delta", delta: "recovered" };
    });
    const wrapper = new ResilientProvider({ adapter, maxAttempts: 3, baseDelayMs: 1 });
    const chunks: string[] = [];
    for await (const c of wrapper.streamChat(request)) {
      if (c.type === "text_delta") chunks.push(c.delta);
    }
    expect(calls).toBe(2);
    expect(chunks.join("")).toBe("recovered");
  });

  it("gives up after maxAttempts on persistent retryable errors", async () => {
    let calls = 0;
    const adapter = fakeAdapter(async function* () {
      calls += 1;
      throw new ProviderError("down", "PROVIDER_ERROR", true, 503);
    });
    const wrapper = new ResilientProvider({ adapter, maxAttempts: 2, baseDelayMs: 1 });
    await expect(async () => {
      for await (const _ of wrapper.streamChat(request)) {
        // consume
      }
    }).rejects.toThrow(/down/);
    expect(calls).toBe(2);
  });

  it("does not retry non-retryable errors like AUTH_ERROR", async () => {
    let calls = 0;
    const adapter = fakeAdapter(async function* () {
      calls += 1;
      throw new ProviderError("bad key", "AUTH_ERROR", false, 401);
    });
    const wrapper = new ResilientProvider({ adapter, maxAttempts: 3, baseDelayMs: 1 });
    await expect(async () => {
      for await (const _ of wrapper.streamChat(request)) {
        // consume
      }
    }).rejects.toThrow(/bad key/);
    expect(calls).toBe(1);
  });

  it("redacts registered secrets from error messages", async () => {
    const adapter = fakeAdapter(async function* () {
      throw new ProviderError("auth failed with key sk-secret-secret-secret", "AUTH_ERROR", false, 401);
    });
    const wrapper = new ResilientProvider({ adapter, maxAttempts: 1 });
    wrapper.registerSecret("sk-secret-secret-secret");
    await expect(async () => {
      for await (const _ of wrapper.streamChat(request)) {
        // consume
      }
    }).rejects.toThrow(/\[REDACTED\]/);
    await expect(async () => {
      for await (const _ of wrapper.streamChat(request)) {
        // consume
      }
    }).rejects.not.toThrow(/sk-secret-secret-secret/);
  });
});
