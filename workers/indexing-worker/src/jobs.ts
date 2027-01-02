import { z } from "zod";

/**
 * A unit of work for the indexing worker: scan a workspace and update its
 * digital-twin index snapshot.
 */
export const IndexJobSchema = z.object({
  id: z.string().min(1),
  /** Absolute path of the workspace to index. */
  workspaceRoot: z.string().min(1)
});
export type IndexJob = z.infer<typeof IndexJobSchema>;

/**
 * Outcome of processing a single job.
 */
export const JobResultSchema = z.object({
  jobId: z.string().min(1),
  ok: z.boolean(),
  added: z.number().int().nonnegative(),
  changed: z.number().int().nonnegative(),
  removed: z.number().int().nonnegative(),
  errorCode: z.string().optional()
});
export type JobResult = z.infer<typeof JobResultSchema>;

/**
 * Abstract source of indexing jobs. Implementations may poll an in-memory
 * queue, a BullMQ queue (lazy-imported, optional), or any other transport.
 */
export interface JobSource {
  /** Wait for and return the next job, or null if shut down. */
  next(): Promise<IndexJob | null>;
  /** Acknowledge successful or failed processing of a job. */
  complete(result: JobResult): Promise<void>;
  /** Stop consuming further jobs. */
  close(): Promise<void>;
}

/** Options for the polling in-memory job source. */
export interface MemoryJobSourceOptions {
  /** Milliseconds between polls when the queue is empty. */
  readonly pollIntervalMs?: number;
}
