import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  MemoryJobSource,
  processJob,
  runWorker
} from "../src/index.js";
import type { IndexJob, JobResult } from "../src/jobs.js";

let root: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "ocobra-worker-"));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("indexing worker", () => {
  it("processes a valid job and persists index + graph", async () => {
    await writeFile(
      path.join(root, "a.ts"),
      'import { b } from "./b.js";\nexport const a = b;\n'
    );
    await writeFile(path.join(root, "b.ts"), "export const b = 1;\n");

    const job: IndexJob = { id: "job-1", workspaceRoot: root };
    const result = await processJob(job);
    expect(result).toMatchObject({ jobId: "job-1", ok: true, added: 2 });

    const snapshot = JSON.parse(
      await readFile(path.join(root, ".opencobra", "index.json"), "utf8")
    );
    expect(Object.keys(snapshot.files).sort()).toEqual(["a.ts", "b.ts"]);

    const graph = JSON.parse(
      await readFile(path.join(root, ".opencobra", "graph.json"), "utf8")
    );
    expect(graph.adjacency["a.ts"]?.[0]?.to).toBe("b.ts");
    expect(graph.reverseAdjacency["b.ts"]?.[0]?.from).toBe("a.ts");
  });

  it("returns structured error for invalid jobs", async () => {
    const result = await processJob({ nope: true });
    expect(result.ok).toBe(false);
    expect(result.errorCode).toBe("invalid_job");
  });

  it("runs the polling worker loop until source is closed", async () => {
    await writeFile(path.join(root, "x.ts"), "export const x = 1;\n");
    const source = new MemoryJobSource();
    source.push({ id: "j1", workspaceRoot: root });
    // Drain asynchronously; close after first result via handler wrapper.
    const results: JobResult[] = [];
    const drain = runWorker(source, async (job) => {
      const r = await processJob(job);
      results.push(r);
      await source.close();
      return r;
    });
    await drain;
    expect(results).toHaveLength(1);
    expect(results[0]?.ok).toBe(true);
  });
});
