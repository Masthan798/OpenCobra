import { mkdtemp, writeFile, readFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { JsonFileBackend, MemoryStore } from "../src/index.js";
import type { MemoryRecord } from "../src/index.js";

let dir: string;
let backend: JsonFileBackend;
let store: MemoryStore;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "opencobra-memory-"));
  backend = new JsonFileBackend({ storageDir: dir });
  store = new MemoryStore(backend);
});

afterEach(async () => {
  await store.close();
});

async function record(input: Parameters<MemoryStore["record"]>[0]): Promise<MemoryRecord> {
  const res = await store.record(input);
  if (res.status !== "recorded") throw new Error(`unexpected conflict: ${res.conflict.reason}`);
  return res.record;
}

describe("round-trip", () => {
  it("stores and retrieves a record", async () => {
    const r = await record({
      scope: "project",
      kind: "decision",
      title: "Use pnpm workspaces",
      content: "Monorepo managed with pnpm + Turborepo.",
      tags: ["tooling"]
    });
    const fetched = await store.get(r.id);
    expect(fetched?.title).toBe("Use pnpm workspaces");
    expect(fetched?.provenance.timestamp).toBeTypeOf("string");
    const all = await store.list();
    expect(all).toHaveLength(1);
  });

  it("persists across backend instances", async () => {
    const r = await record({
      scope: "project",
      kind: "convention",
      title: "ESM imports use .js suffix",
      content: "Relative imports must end with .js."
    });
    await store.close();
    const store2 = new MemoryStore(new JsonFileBackend({ storageDir: dir }));
    expect((await store2.get(r.id))?.content).toContain(".js");
    await store2.close();
  });
});

describe("scoping", () => {
  it("separates session and project records in queries", async () => {
    await record({ scope: "session", kind: "insight", title: "User prefers tabs", content: "Editor uses tabs." });
    await record({ scope: "project", kind: "decision", title: "Tabs everywhere", content: "Indentation is tabs." });

    const sessions = await store.list("session");
    const projects = await store.list("project");
    expect(sessions).toHaveLength(1);
    expect(projects).toHaveLength(1);
    expect(sessions[0]?.scope).toBe("session");
    expect(projects[0]?.scope).toBe("project");
  });
});

describe("conflict detection", () => {
  it("returns ConflictInfo instead of overwriting", async () => {
    await record({ scope: "project", kind: "decision", title: "Use Zod for validation", content: "Zod v3 everywhere." });
    const res = await store.record({
      scope: "project",
      kind: "decision",
      title: "use zod for validation!",
      content: "Something different."
    });
    expect(res.status).toBe("conflict");
    if (res.status === "conflict") {
      expect(res.conflict.existingId).toBeTypeOf("string");
      expect(res.conflict.incomingTitle).toBe("use zod for validation!");
      expect(res.conflict.reason).toContain("decision");
    }
    const all = await store.list();
    expect(all).toHaveLength(1);
  });

  it("force supersedes the existing record", async () => {
    const first = await record({ scope: "project", kind: "convention", title: "Tabs for indentation", content: "Use tabs." });
    const res = await store.record({
      scope: "project",
      kind: "convention",
      title: "tabs  for  indentation",
      content: "Actually use spaces.",
      force: true
    });
    expect(res.status).toBe("recorded");
    const old = await store.get(first.id);
    expect(old?.supersededBy).toBe(res.status === "recorded" ? res.record.id : "");
    // The original is superseded, but the forced replacement is now active
    // with a matching title, so a third write still conflicts against it.
    const conflict = await store.record({
      scope: "project",
      kind: "convention",
      title: "Tabs for indentation",
      content: "Third version."
    });
    expect(conflict.status).toBe("conflict");
    if (conflict.status === "conflict") {
      expect(conflict.conflict.existingId).toBe(res.status === "recorded" ? res.record.id : "");
    }
  });

  it("same title in different kinds does not conflict", async () => {
    await record({ scope: "project", kind: "decision", title: "Storage layout", content: "Use JSON files." });
    const res = await store.record({ scope: "project", kind: "insight", title: "Storage layout", content: "JSON is fast enough." });
    expect(res.status).toBe("recorded");
  });
});

describe("supersession", () => {
  it("supersede links records and refuses cycles", async () => {
    const a = await record({ scope: "project", kind: "bug", title: "Crash on start", content: "Fixed later." });
    const b = await record({ scope: "project", kind: "bug", title: "Crash on startup", content: "Was the same bug." });
    expect(await store.supersede(a.id, b.id)).toBe(true);
    expect((await store.get(a.id))?.supersededBy).toBe(b.id);
    // Cycle refusal.
    expect(await store.supersede(b.id, a.id)).toBe(false);
    expect(await store.supersede(a.id, a.id)).toBe(false);
    expect(await store.supersede("missing", b.id)).toBe(false);
  });
});

describe("corruption recovery", () => {
  it("recovers from garbage JSON by starting fresh", async () => {
    const file = path.join(dir, "memory.json");
    await writeFile(file, "{ not valid json !!!", "utf8");
    const backend2 = new JsonFileBackend({ storageDir: dir });
    expect(await backend2.list()).toEqual([]);
    expect(backend2.warnings.length).toBeGreaterThan(0);
    // Recovers: writes work again.
    const store2 = new MemoryStore(backend2);
    const res = await store2.record({ scope: "project", kind: "insight", title: "Recovered", content: "After corruption." });
    expect(res.status).toBe("recorded");
    await store2.close();
    const entries = await readdir(dir);
    expect(entries.some((e) => e.includes(".corrupt-"))).toBe(true);
  });

  it("throws when recovery is disabled", async () => {
    const file = path.join(dir, "memory.json");
    await writeFile(file, "garbage", "utf8");
    const backend2 = new JsonFileBackend({ storageDir: dir, recoverFromCorruption: false });
    await expect(backend2.list()).rejects.toThrow();
  });

  it("rejects an unsupported format version", async () => {
    const file = path.join(dir, "memory.json");
    await writeFile(file, JSON.stringify({ formatVersion: 999, records: [] }), "utf8");
    const backend2 = new JsonFileBackend({ storageDir: dir });
    expect(await backend2.list()).toEqual([]);
    expect(backend2.warnings.length).toBeGreaterThan(0);
  });
});

describe("query", () => {
  it("filters by text (case-insensitive substring)", async () => {
    await record({ scope: "project", kind: "insight", title: "Vitest is fast", content: "Tests run offline." });
    await record({ scope: "project", kind: "bug", title: "Windows path bug", content: "Used POSIX separator in core." });
    const hits = await store.query({ text: "vitest" });
    expect(hits).toHaveLength(1);
    expect(hits[0]?.title).toBe("Vitest is fast");
    const none = await store.query({ text: "nonexistent" });
    expect(none).toHaveLength(0);
  });

  it("filters by tags (case-insensitive, all required)", async () => {
    await record({ scope: "project", kind: "preference", title: "Dark theme", content: "UI is dark.", tags: ["ui", "theme"] });
    await record({ scope: "session", kind: "preference", title: "Concise replies", content: "Keep answers short.", tags: ["ui"] });

    const ui = await store.query({ tags: ["UI"] });
    expect(ui).toHaveLength(2);
    const both = await store.query({ tags: ["ui", "theme"] });
    expect(both).toHaveLength(1);
    expect(both[0]?.title).toBe("Dark theme");
  });

  it("filters by kind, scope, and limit", async () => {
    for (let i = 0; i < 5; i++) {
      await record({ scope: "session", kind: "insight", title: `Insight ${i}`, content: "x" });
    }
    const kinds = await store.query({ kinds: ["insight"] });
    expect(kinds).toHaveLength(5);
    const limited = await store.query({ scope: "session", limit: 2 });
    expect(limited).toHaveLength(2);
    expect(new Set(limited.map((r) => r.scope))).toEqual(new Set(["session"]));
  });

  it("rejects invalid queries via zod", async () => {
    await expect(store.query({ limit: -1 } as never)).rejects.toThrow();
  });
});

describe("delete", () => {
  it("deletes an existing record and reports missing ones", async () => {
    const r = await record({ scope: "session", kind: "bug", title: "Typo", content: "Fixed." });
    expect(await store.delete(r.id)).toBe(true);
    expect(await store.get(r.id)).toBeUndefined();
    expect(await store.delete(r.id)).toBe(false);
  });
});

describe("atomic writes", () => {
  it("leaves no temp file behind after writes", async () => {
    await record({ scope: "project", kind: "decision", title: "Atomic", content: "tmp+rename." });
    const entries = await readdir(dir);
    expect(entries.filter((e) => e.endsWith(".tmp"))).toEqual([]);
    const raw = JSON.parse(await readFile(path.join(dir, "memory.json"), "utf8")) as {
      formatVersion: number;
    };
    expect(raw.formatVersion).toBe(1);
  });
});
