import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { SqliteSessionStore } from "../src/sqlite.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "oc-sqlite-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("SqliteSessionStore", () => {
  it("persists sessions, messages, instruction entries, usage, and checkpoints", () => {
    const dir = makeTempDir();
    const store = SqliteSessionStore.open({ storageDir: dir });

    store.createSession({
      id: "sess-1",
      workspaceRoot: "C:\\work\\app",
      projectId: "proj-1",
      provider: "openai",
      model: "gpt-5",
      agent: "build",
      title: "Landing page",
      permissions: [{ action: "edit", resource: "/locked/**", effect: "deny" }]
    });

    store.appendMessage({ sessionId: "sess-1", role: "user", content: "Build hero" });
    store.appendMessage({ sessionId: "sess-1", role: "assistant", content: "Done" });

    // Upserting the same session id preserves existing messages
    store.createSession({
      id: "sess-1",
      workspaceRoot: "C:\\work\\app",
      provider: "openai",
      model: "gpt-5"
    });

    const session = store.getSession("sess-1");
    expect(session?.title).toBe("Landing page");
    expect(session?.projectId).toBe("proj-1");
    expect(session?.permissions).toEqual([
      { action: "edit", resource: "/locked/**", effect: "deny" }
    ]);
    expect(session?.messageCount).toBe(2);

    const msgs = store.getMessages("sess-1");
    expect(msgs.map((m) => m.content)).toEqual(["Build hero", "Done"]);

    store.putInstructionEntry("sess-1", "deploy-target", { env: "production" });
    expect(store.listInstructionEntries("sess-1").map((e) => e.key)).toEqual(["deploy-target"]);
    expect(store.removeInstructionEntry("sess-1", "deploy-target")).toBe(true);
    expect(store.listInstructionEntries("sess-1")).toHaveLength(0);

    store.recordUsage({
      sessionId: "sess-1",
      usage: { inputTokens: 120, outputTokens: 80 },
      estimatedCostUsd: 0.015
    });
    expect(store.getUsage("sess-1")).toEqual({
      inputTokens: 120,
      outputTokens: 80,
      estimatedCostUsd: 0.015
    });

    store.createCheckpoint({
      sessionId: "sess-1",
      label: "step-1",
      messageCount: 2,
      summary: "Built hero section"
    });
    expect(store.listCheckpoints("sess-1")).toHaveLength(1);

    const listed = store.listSessions("C:\\work\\app", 10);
    expect(listed).toHaveLength(1);
    expect(listed[0]?.id).toBe("sess-1");
    expect(listed[0]?.messageCount).toBe(2);

    store.close();
  });

  it("forks sessions with inherited permissions, instruction entries, and messages", () => {
    const dir = makeTempDir();
    const store = SqliteSessionStore.open({ storageDir: dir });

    store.createSession({
      id: "parent-1",
      workspaceRoot: "/repo",
      provider: "anthropic",
      model: "claude-sonnet",
      title: "Original",
      permissions: [{ action: "shell", resource: "*", effect: "ask" }]
    });
    store.appendMessage({ sessionId: "parent-1", role: "user", content: "Inspect bug" });
    store.putInstructionEntry("parent-1", "mode", "strict");

    expect(store.forkSession("parent-1", "child-1")).toBe(true);

    const child = store.getSession("child-1");
    expect(child?.parentId).toBe("parent-1");
    expect(child?.title).toBe("Original (fork)");
    expect(child?.permissions).toEqual([{ action: "shell", resource: "*", effect: "ask" }]);
    expect(store.getMessages("child-1").map((m) => m.content)).toEqual(["Inspect bug"]);
    expect(store.listInstructionEntries("child-1")[0]?.value).toBe("strict");

    expect(store.deleteSession("parent-1")).toBe(true);
    expect(store.getSession("parent-1")).toBeUndefined();
    expect(store.getMessages("parent-1")).toHaveLength(0);

    store.close();
  });
});
