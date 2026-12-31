import { describe, expect, it } from "vitest";
import {
  groupModelsByOwner,
  MockProvider,
  ProviderRegistry
} from "../src/index.js";

describe("@opencobra/providers", () => {
  it("registers and retrieves provider adapters", () => {
    const registry = new ProviderRegistry();
    const mock = new MockProvider([], "anthropic");
    registry.register(mock);

    expect(registry.has("anthropic")).toBe(true);
    expect(registry.get("anthropic")).toBe(mock);
    expect(registry.list()).toEqual(["anthropic"]);
  });

  it("streams chunks from MockProvider", async () => {
    const mock = new MockProvider([
      [
        { type: "text_delta", delta: "Checking " },
        { type: "text_delta", delta: "files..." },
        { type: "usage", usage: { inputTokens: 10, outputTokens: 5 } }
      ]
    ]);

    const chunks = [];
    for await (const chunk of mock.streamChat({ model: "mock", messages: [] })) {
      chunks.push(chunk);
    }

    expect(chunks).toHaveLength(3);
    expect(chunks[0]).toEqual({ type: "text_delta", delta: "Checking " });
  });

  it("groups remote models by prefix or ownedBy", () => {
    const grouped = groupModelsByOwner([
      { id: "anthropic/claude-sonnet-4", ownedBy: "system" },
      { id: "openai/gpt-4o", ownedBy: "system" },
      { id: "llama3.1", ownedBy: "meta" }
    ]);

    expect(Array.from(grouped.keys())).toEqual(["anthropic", "meta", "openai"]);
    expect(grouped.get("anthropic")?.[0]?.id).toBe("anthropic/claude-sonnet-4");
  });
});
