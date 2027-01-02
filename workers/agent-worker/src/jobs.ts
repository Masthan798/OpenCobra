/**
 * A queued agent turn job consumed by the worker (mirrors the server's
 * durable-outbox producer contract; plain JSON so BullMQ/Postgres can back
 * it later without changing this interface).
 */
export interface TurnJob {
  turnId: string;
  sessionId: string;
  prompt: string;
  /** Serialized `SessionConfig` snapshot taken at enqueue time. */
  config: {
    workspaceRoot: string;
    provider: string;
    model: string;
    maxSteps: number;
    permissions: {
      fileRead: string;
      fileWrite: string;
      shell: string;
      network: string;
    };
  };
  createdAt: string;
}

/**
 * Source of queued turn jobs. Implementations: the in-process poller below
 * (default), a BullMQ worker, or a Postgres `FOR UPDATE SKIP LOCKED` poller.
 */
export interface JobSource {
  /** Removes and returns the next queued job, or undefined when idle. */
  next(): Promise<TurnJob | undefined>;
  /** Marks a job as finished (success or failure). */
  complete(job: TurnJob, ok: boolean): Promise<void>;
}

/**
 * Sink where the worker emits `AgentEvent`s. In production this appends to
 * the server's durable `EventOutbox` and publishes on the live bus; in
 * standalone mode it logs to the console.
 */
export interface EventSink {
  emit(evt: import("@opencobra/protocol").AgentEvent): Promise<void>;
}

/**
 * Simple in-memory `JobSource` used for tests and single-process mode.
 */
export class InlineJobQueue implements JobSource {
  private readonly jobs: Array<{ job: TurnJob; done: boolean }> = [];

  /** Enqueues a job for processing. */
  push(job: TurnJob): void {
    this.jobs.push({ job, done: false });
  }

  /** Returns the oldest not-yet-started job. */
  async next(): Promise<TurnJob | undefined> {
    const entry = this.jobs.find((j) => !j.done);
    return entry?.job;
  }

  /** Marks a job done. */
  async complete(job: TurnJob, _ok: boolean): Promise<void> {
    const entry = this.jobs.find((j) => j.job.turnId === job.turnId);
    if (entry) entry.done = true;
  }
}

/**
 * Console-based `EventSink` for standalone worker runs.
 */
export class ConsoleEventSink implements EventSink {
  /** Logs one JSON line per event. */
  async emit(evt: import("@opencobra/protocol").AgentEvent): Promise<void> {
    process.stdout.write(`${JSON.stringify(evt)}\n`);
  }
}

/**
 * Collecting `EventSink` for tests and in-process consumers.
 */
export class CollectingEventSink implements EventSink {
  readonly events: import("@opencobra/protocol").AgentEvent[] = [];

  /** Buffers the event in memory. */
  async emit(evt: import("@opencobra/protocol").AgentEvent): Promise<void> {
    this.events.push(evt);
  }
}
