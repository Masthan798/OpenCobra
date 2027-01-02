import {
  RecoveryEngine,
  type VerificationLevel
} from "@opencobra/verification";
import { VerificationJobSchema, type JobSource, type VerificationJobResult } from "./jobs.js";

/** Options for the worker loop. */
export interface WorkerOptions {
  /** How long to wait between polls when the source is drained. */
  idleDelayMs?: number;
  /** Maximum time to spend polling before returning. */
  maxDurationMs?: number;
}

/**
 * Thin worker entry: polls a {@link JobSource}, validates each job with
 * Zod, runs the verification + bounded recovery pipeline on the job's
 * workspace root, and emits a structured result.
 */
export class VerificationWorker {
  private readonly source: JobSource;
  private readonly idleDelayMs: number;
  private readonly maxDurationMs: number;

  constructor(source: JobSource, options: WorkerOptions = {}) {
    this.source = source;
    this.idleDelayMs = options.idleDelayMs ?? 50;
    this.maxDurationMs = options.maxDurationMs ?? 30_000;
  }

  /**
   * Processes queued jobs until the source is drained or the time budget
   * is exhausted. Returns the number of jobs processed.
   */
  async run(): Promise<number> {
    const deadline = Date.now() + this.maxDurationMs;
    let processed = 0;

    for (;;) {
      if (Date.now() >= deadline) break;
      const raw = await this.source.next();
      if (raw === undefined) break;

      const parsed = VerificationJobSchema.safeParse(raw);
      if (!parsed.success) {
        await this.source.emit({
          jobId: typeof (raw as { id?: unknown })?.id === "string"
            ? (raw as { id: string }).id
            : "unknown",
          ok: false,
          report: {
            error: "INVALID_JOB",
            issues: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`)
          }
        });
        processed += 1;
        continue;
      }

      const job = parsed.data;
      const levels = job.levels as VerificationLevel[] | undefined;
      const engine = new RecoveryEngine({
        ...(levels !== undefined ? { levels } : {}),
        maxAttempts: job.maxAttempts,
        timeoutMs: job.timeoutMs,
        // The worker cannot itself edit source files; it accepts every
        // suggested action so the bounded loop re-verifies up to maxAttempts,
        // and the emitted actions let the agent loop apply real fixes.
        applyAction: async () => true
      });
      const outcome = await engine.run(job.workspaceRoot);

      const result: VerificationJobResult = {
        jobId: job.id,
        ok: outcome.stoppedReason === "passed",
        report: {
          attempt: outcome.attempt,
          allPassed: outcome.report.allPassed,
          stoppedReason: outcome.stoppedReason ?? null,
          results: outcome.report.results,
          completionEvidence: outcome.report.completionEvidence,
          actions: outcome.actions
        }
      };
      await this.source.emit(result);
      processed += 1;
    }
    return processed;
  }
}
