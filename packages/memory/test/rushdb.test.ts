import { describe, expect, it } from "vitest";
import { RushDbBackend } from "../src/rushdb.js";
import type { MemoryRecord } from "../src/types.js";

function createMockFetch() {
  const store = new Map<string, { __id: string; data: Record<string, unknown> }>();
  let seq = 1;

  const mockFetch: typeof globalThis.fetch = async (input, init) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;

    if (url.endsWith("/api/v1/records/find") && method === "POST") {
      const where = (body?.where as Record<string, unknown>) ?? {};
      const results = [...store.values()].filter((row) => {
        for (const [k, v] of Object.entries(where)) {
          if (v && typeof v === "object" && "$in" in v) {
            const arr = (v as { $in: unknown[] }).$in;
            if (!arr.includes(row.data[k])) return false;
          } else if (row.data[k] !== v) {
            return false;
          }
        }
        return true;
      });
      return new Response(JSON.stringify({ data: results }), { status: 200 });
    }

    if (url.endsWith("/api/v1/records") && method === "POST") {
      const id = `rdb-${seq++}`;
      store.set(id, { __id: id, data: (body?.data as Record<string, unknown>) ?? {} });
      return new Response(JSON.stringify({ data: { __id: id } }), { status: 200 });
    }

    if (url.includes("/api/v1/records/") && method === "PUT") {
      const id = decodeURIComponent(url.split("/api/v1/records/")[1] ?? "");
      if (!store.has(id)) return new Response("Not found", { status: 404 });
      store.set(id, { __id: id, data: (body?.data as Record<string, unknown>) ?? {} });
      return new Response(JSON.stringify({ data: { __id: id } }), { status: 200 });
    }

    if (url.includes("/api/v1/records/") && method === "DELETE") {
      const id = decodeURIComponent(url.split("/api/v1/records/")[1] ?? "");
      const existed = store.delete(id);
      return new Response(JSON.stringify({ deleted: existed }), { status: existed ? 200 : 404 });
    }

    if (url.endsWith("/api/v1/ai/schema-markdown") && method === "POST") {
      return new Response(JSON.stringify({ data: "# Graph Schema\n## `MEMORY_RECORD`" }), { status: 200 });
    }

    return new Response("Unhandled", { status: 500 });
  };

  return mockFetch;
}

describe("RushDbBackend", () => {
  it("supports upsert, get, list, query, delete, and schema markdown", async () => {
    const backend = new RushDbBackend({
      engineUrl: "http://127.0.0.1:3000/",
      token: "local-token",
      fetch: createMockFetch()
    });

    const record: MemoryRecord = {
      id: "mem-1",
      scope: "project",
      kind: "convention",
      title: "Use node:sqlite for local sessions",
      content: "Store local CLI sessions in ~/.opencobra/opencobra.db",
      tags: ["sqlite", "storage"],
      provenance: {
        sessionId: "sess-1",
        file: "packages/storage/src/sqlite.ts",
        line: 120,
        timestamp: "2027-01-02T00:00:00.000Z"
      },
      createdAt: "2027-01-02T00:00:00.000Z",
      updatedAt: "2027-01-02T00:00:00.000Z"
    };

    await backend.upsert(record);
    const fetched = await backend.get("mem-1");
    expect(fetched?.title).toBe("Use node:sqlite for local sessions");
    expect(fetched?.provenance.file).toBe("packages/storage/src/sqlite.ts");

    await backend.upsert({ ...record, title: "Updated SQLite convention" });
    expect((await backend.list())).toHaveLength(1);
    expect((await backend.get("mem-1"))?.title).toBe("Updated SQLite convention");

    const queried = await backend.query({
      scope: "project",
      kinds: ["convention"],
      tags: ["SQLITE"],
      text: "opencobra.db",
      limit: 5
    });
    expect(queried).toHaveLength(1);

    const schema = await backend.getSchemaMarkdown(["MEMORY_RECORD"]);
    expect(schema).toContain("# Graph Schema");

    expect(await backend.delete("mem-1")).toBe(true);
    expect(await backend.delete("mem-1")).toBe(false);
    expect(await backend.get("mem-1")).toBeUndefined();
    await backend.close();
  });
});
