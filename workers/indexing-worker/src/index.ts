import { promises as fs } from "node:fs";
import * as path from "node:path";
import {
  buildFileGraph,
  extractDependencies,
  extractSymbols,
  languageForFile,
  mergeGraph,
  saveSnapshot,
  scanWorkspace,
  emptyGraph,
  type DependencyEdge,
  type IndexSnapshot,
  type SymbolGraph
} from "@opencobra/intelligence";
import { IndexJobSchema, type IndexJob, type JobResult, type JobSource } from "./jobs.js";

/** Directory (inside the workspace index dir) for graph persistence. */
const GRAPH_FILE = "graph.json";

/** Persist a full indexing result for a workspace. */
export interface IndexingOutcome {
  readonly snapshot: IndexSnapshot;
  readonly graph: SymbolGraph;
}

/** Resolve the graph persistence path for a workspace root. */
export function graphPath(workspaceRoot: string): string {
  return path.join(workspaceRoot, ".opencobra", GRAPH_FILE);
}

/**
 * Run the full indexing pipeline for one job: incremental scan, per-file
 * symbol and dependency extraction, file graph build, and persistence.
 */
export async function runIndexing(job: IndexJob): Promise<IndexingOutcome> {
  const scan = await scanWorkspace(job.workspaceRoot, undefined, false);
  const rawEdges: DependencyEdge[] = [];
  const graph = emptyGraph();

  for (const file of Object.keys(scan.snapshot.files)) {
    const language = languageForFile(file);
    if (language === null) continue;
    const abs = path.join(job.workspaceRoot, file);
    let content: string;
    try {
      content = await fs.readFile(abs, "utf8");
    } catch {
      continue;
    }
    for (const symbol of extractSymbols(content, file, language)) {
      if (graph.symbols[file] === undefined) graph.symbols[file] = [];
      graph.symbols[file]?.push(symbol);
    }
    rawEdges.push(...extractDependencies(content, file));
  }

  const fileGraph = buildFileGraph(Object.keys(scan.snapshot.files), rawEdges);
  mergeGraph(fileGraph, graph);

  await saveSnapshot(job.workspaceRoot, scan.snapshot);
  const target = graphPath(job.workspaceRoot);
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(
    target,
    JSON.stringify({ adjacency: fileGraph.adjacency, reverseAdjacency: fileGraph.reverseAdjacency, symbols: fileGraph.symbols }),
    "utf8"
  );

  return { snapshot: scan.snapshot, graph: fileGraph };
}

/**
 * Validate and process a single job payload, returning a structured result
 * instead of throwing.
 */
export async function processJob(raw: unknown): Promise<JobResult> {
  const parsed = IndexJobSchema.safeParse(raw);
  if (!parsed.success) {
    return { jobId: "unknown", ok: false, added: 0, changed: 0, removed: 0, errorCode: "invalid_job" };
  }
  const job = parsed.data;
  try {
    const outcome = await runIndexing(job);
    const added = Object.keys(outcome.snapshot.files).length;
    return { jobId: job.id, ok: true, added, changed: 0, removed: 0 };
  } catch (err) {
    return {
      jobId: job.id,
      ok: false,
      added: 0,
      changed: 0,
      removed: 0,
      errorCode: err instanceof Error ? "indexing_failed" : "unknown_error"
    };
  }
}

/**
 * Simple in-memory polling job source; jobs are pushed into an internal
 * FIFO queue and consumed by `next()`.
 */
export class MemoryJobSource implements JobSource {
  private readonly queue: IndexJob[] = [];
  private readonly pollIntervalMs: number;
  private closed = false;

  constructor(options?: { pollIntervalMs?: number }) {
    this.pollIntervalMs = options?.pollIntervalMs ?? 10;
  }

  /** Enqueue a job for consumption. */
  push(job: IndexJob): void {
    this.queue.push(job);
  }

  async next(): Promise<IndexJob | null> {
    while (!this.closed) {
      const job = this.queue.shift();
      if (job !== undefined) return job;
      await new Promise((r) => setTimeout(r, this.pollIntervalMs));
    }
    return null;
  }

  async complete(_result: JobResult): Promise<void> {
    // In-memory source requires no acknowledgement.
  }

  async close(): Promise<void> {
    this.closed = true;
  }
}

/**
 * Create a job source from configuration. BullMQ is not bundled; the env
 * flag `OPENCOBRA_QUEUE=bullmq` is reserved for a lazy optional adapter.
 */
export function createJobSource(env: Readonly<Record<string, string | undefined>>): JobSource {
  if (env["OPENCOBRA_QUEUE"] === "bullmq") {
    throw new Error("bullmq_job_source_not_available: use OPENCOBRA_QUEUE=memory");
  }
  return new MemoryJobSource({ pollIntervalMs: Number(env["OPENCOBRA_POLL_MS"] ?? 10) });
}

/**
 * Worker main loop: consume jobs from `source` until `next()` returns null.
 * Returns the processed results.
 */
export async function runWorker(
  source: JobSource,
  handler: (job: IndexJob) => Promise<JobResult> = processJob
): Promise<JobResult[]> {
  const results: JobResult[] = [];
  for (;;) {
    const job = await source.next();
    if (job === null) break;
    const result = await handler(job);
    await source.complete(result);
    results.push(result);
  }
  return results;
}

/** CLI entry: run the worker with the default in-memory source. */
export async function main(): Promise<void> {
  const env = { ...process.env } as Record<string, string | undefined>;
  const source = createJobSource(env);
  await runWorker(source);
  await source.close();
}
