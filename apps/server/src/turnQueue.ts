import { randomUUID } from "node:crypto";
import { SessionConfigSchema, type SessionConfig } from "@opencobra/protocol";
import { z } from "zod";

/**
 * A queued agent turn job. The worker package consumes this shape via its
 * `JobSource` interface; the fields are kept framework-free (plain JSON) so
 * the same contract can be backed by BullMQ/Postgres later.
 */
export interface TurnJob {
  turnId: string;
  sessionId: string;
  prompt: string;
  config: SessionConfig;
  /** ISO timestamp of enqueue. */
  createdAt: string;
}

/**
 * Lifecycle status of a queued/processed turn.
 */
export type TurnStatus = "queued" | "running" | "completed" | "failed";

/** Body schema for `POST /sessions/:id/turns`. */
export const CreateTurnSchema = z.object({
  prompt: z.string().min(1)
});

/**
 * In-memory durable-ish turn queue shared between the REST API (producer)
 * and the agent worker (consumer via its `JobSource` adapter).
 *
 * For Postgres/BullMQ deployments, replace this class with a queue backed by
 * a jobs table while keeping the same producer/consumer contract.
 */
export class TurnQueue {
  private readonly jobs: TurnJob[] = [];
  private readonly statuses = new Map<string, TurnStatus>();

  /**
   * Enqueues a turn; validates the session config snapshot first.
   */
  enqueue(sessionId: string, prompt: string, config: SessionConfig): TurnJob {
    const parsed = SessionConfigSchema.parse(config);
    const turnId = randomUUID();
    const job: TurnJob = {
      turnId,
      sessionId,
      prompt,
      config: parsed,
      createdAt: new Date().toISOString()
    };
    this.jobs.push(job);
    this.statuses.set(turnId, "queued");
    return job;
  }

  /**
   * Removes and returns the oldest queued job, or undefined when idle.
   */
  dequeue(): TurnJob | undefined {
    const index = this.jobs.findIndex((j) => this.statuses.get(j.turnId) === "queued");
    if (index === -1) return undefined;
    const [job] = this.jobs.splice(index, 1);
    if (job) this.statuses.set(job.turnId, "running");
    return job;
  }

  /**
   * Marks a turn as completed or failed.
   */
  complete(turnId: string, status: "completed" | "failed"): void {
    this.statuses.set(turnId, status);
  }

  /**
   * Returns the current status of a turn, or undefined when unknown.
   */
  status(turnId: string): TurnStatus | undefined {
    return this.statuses.get(turnId);
  }
}
