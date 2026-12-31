import os from "node:os";
import path from "node:path";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SessionStore } from "../src/index.js";

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "opencobra-store-"));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function newStore(): Promise<SessionStore> {
  const { store } = SessionStore.open({ storageDir: dir });
  expect(store).toBeDefined();
  return store!;
}

describe("SessionStore", () => {
  it("creates, lists, renames, and deletes sessions", async () => {
    const store = await newStore();
    const id = randomUUID();
    await store.createSession({ id, workspaceRoot: "C:\\ws", provider: "openai", model: "gpt-4o" });

    let list = await store.listSessions();
    expect(list).toHaveLength(1);
    expect(list[0]?.workspaceRoot).toBe("C:\\ws");
    expect(list[0]?.title).toBeNull();

    expect(await store.renameSession(id, "my session")).toBe(true);
    expect(await store.renameSession("missing", "x")).toBe(false);

    list = await store.listSessions();
    expect(list[0]?.title).toBe("my session");

    expect(await store.hasSession(id)).toBe(true);
    expect(await store.deleteSession(id)).toBe(true);
    expect(await store.hasSession(id)).toBe(false);
  });

  it("lists sessions most-recently-updated first and filters by workspace", async () => {
    const store = await newStore();
    const a = randomUUID();
    const b = randomUUID();
    await store.createSession({ id: a, workspaceRoot: "/ws1", provider: "openai", model: "m" });
    await store.createSession({ id: b, workspaceRoot: "/ws2", provider: "openai", model: "m" });
    await store.appendMessage({ sessionId: b, role: "user", content: "hi" });

    const all = await store.listSessions();
    expect(all[0]?.id).toBe(b);
    const filtered = await store.listSessions("/ws1");
    expect(filtered.map((s) => s.id)).toEqual([a]);
  });

  it("appends and loads messages in order", async () => {
    const store = await newStore();
    const id = randomUUID();
    await store.createSession({ id, workspaceRoot: "/ws", provider: "ollama", model: "llama3.1" });
    await store.appendMessage({ sessionId: id, role: "user", content: "hello" });
    await store.appendMessage({ sessionId: id, role: "assistant", content: "hi" });
    await store.appendMessage({
      sessionId: id,
      role: "tool",
      content: "output",
      toolCallId: "tc1",
      toolName: "read_file"
    });

    const msgs = await store.loadMessages(id);
    expect(msgs.map((m) => m.role)).toEqual(["user", "assistant", "tool"]);
    expect(msgs[2]?.toolName).toBe("read_file");

    const list = await store.listSessions();
    expect(list.find((s) => s.id === id)?.messageCount).toBe(3);

    await store.clearMessages(id);
    expect(await store.loadMessages(id)).toEqual([]);
  });

  it("survives store reload from disk (persistence round-trip)", async () => {
    const id = randomUUID();
    {
      const store = await newStore();
      await store.createSession({ id, workspaceRoot: "/ws", provider: "openai", model: "m" });
      await store.appendMessage({ sessionId: id, role: "user", content: "persist me" });
    }
    {
      const { store } = SessionStore.open({ storageDir: dir });
      const msgs = await store!.loadMessages(id);
      expect(msgs).toHaveLength(1);
      expect(msgs[0]?.content).toBe("persist me");
    }
  });

  it("aggregates usage and computes cost when pricing provided", async () => {
    const store = await newStore();
    const id = randomUUID();
    await store.createSession({ id, workspaceRoot: "/ws", provider: "openai", model: "m" });
    await store.recordUsage(id, { inputTokens: 100, outputTokens: 50 });
    await store.recordUsage(id, { inputTokens: 10, outputTokens: 5 });

    const noCost = await store.sessionUsage(id);
    expect(noCost.inputTokens).toBe(110);
    expect(noCost.outputTokens).toBe(55);
    expect(noCost.estimatedCostUsd).toBeNull();

    const withCost = await store.sessionUsage(id, 3 / 1_000_000, 15 / 1_000_000);
    expect(withCost.estimatedCostUsd).not.toBeNull();
    expect(withCost.estimatedCostUsd!).toBeGreaterThan(0);
  });

  it("saves and loads checkpoints keeping latest per file", async () => {
    const store = await newStore();
    const id = randomUUID();
    await store.createSession({ id, workspaceRoot: "/ws", provider: "openai", model: "m" });
    await store.saveCheckpoint({ sessionId: id, filePath: "a.ts", existed: true, content: "v1" });
    await store.saveCheckpoint({ sessionId: id, filePath: "a.ts", existed: true, content: "v2" });
    await store.saveCheckpoint({ sessionId: id, filePath: "b.ts", existed: false, content: "" });

    const cps = await store.latestCheckpoints(id);
    expect(cps).toHaveLength(2);
    const a = cps.find((c) => c.filePath === "a.ts");
    expect(a?.content).toBe("v2");
  });

  it("recovers from a corrupted session file with a warning", async () => {
    const store = await newStore();
    const id = randomUUID();
    await store.createSession({ id, workspaceRoot: "/ws", provider: "openai", model: "m" });
    const file = path.join(dir, "sessions", `${id}.json`);
    await rm(file);
    await writeFile(file, "{not json", "utf8");

    const fresh = SessionStore.open({ storageDir: dir }).store!;
    expect(await fresh.hasSession(id)).toBe(false);
    expect(fresh.warnings.some((w) => w.includes("Corrupt"))).toBe(true);
  });

  it("exports a session without inline checkpoint contents", async () => {
    const store = await newStore();
    const id = randomUUID();
    await store.createSession({ id, workspaceRoot: "/ws", provider: "openai", model: "m", title: "t" });
    await store.saveCheckpoint({ sessionId: id, filePath: "a.ts", existed: true, content: "SECRET-LONG-CONTENT" });
    const exported = await store.exportSession(id);
    expect(exported).toContain("SECRET-LONG-CONTENT".length.toString());
    expect(exported).not.toContain("SECRET-LONG-CONTENT");
  });
});
