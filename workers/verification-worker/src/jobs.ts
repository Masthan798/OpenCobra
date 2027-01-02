import { z } from "zod";
import type { VerificationLevel, VerificationReport } from "@opencobra/verification";

/**
 * A verification job pulled from a job source.
 */
export const VerificationJobSchema = z.object({
  id: z.string().min(1),
  workspaceRoot: z.string().min(1),
  levels: z.array(z.enum([
    "build",
    "lint",
    "typecheck",
    "unit",
    "integration",
    "e2e"
  ])).optional(),
  maxAttempts: z.number().int().positive().default(3),
  timeoutMs: z.number().int().positive().optional()
});
export type VerificationJob = z.infer<typeof VerificationJobSchema>;

/**
 * An emitted job result.
 */
export const VerificationJobResultSchema = z.object({
  jobId: z.string().min(1),
  ok: z.boolean(),
  report: z.record(z.string(), z.unknown())
});
export type VerificationJobResult = z.infer<typeof VerificationJobResultSchema>;

/**
 * Minimal job source contract consumed by the worker (implemented inline,
 * with no external broker dependency).
 */
export interface JobSource {
  /** Waits for the next job, or returns undefined when drained. */
  next(): Promise<VerificationJob | undefined>;
  /** Emits a completed job result. */
  emit(result: VerificationJobResult): Promise<void>;
}

/**
 * Simple in-memory job source with a queue and a captured-results list,
 * useful for embedding and for tests.
 */
export class InlineJobSource implements JobSource {
  private readonly queue: VerificationJob[];
  private readonly results: VerificationJobResult[] = [];

  constructor(jobs: Iterable<VerificationJob> = []) {
    this.queue = [...jobs];
  }

  async next(): Promise<VerificationJob | undefined> {
    return this.queue.shift();
  }

  async emit(result: VerificationJobResult): Promise<void> {
    this.results.push(result);
  }

  /** Returns all results emitted so far. */
  getResults(): readonly VerificationJobResult[] {
    return this.results;
  }
}
