import { AgentHarness } from "@opencobra/core";
import type { AgentEvent, SessionConfig } from "@opencobra/protocol";
import { MockProvider, ProviderRegistry, type ProviderAdapter } from "@opencobra/providers";
import { createDefaultToolRegistry } from "@opencobra/tools";
import {
  CollectingEventSink,
  ConsoleEventSink,
  InlineJobQueue,
  type EventSink,
  type JobSource,
  type TurnJob
} from "./jobs.js";

/** Options for constructing an `AgentWorker`. */
export interface AgentWorkerOptions {
  /** Where queued turn jobs come from. Default: inline in-memory queue. */
  source?: JobSource;
  /** Where AgentEvents are emitted. Default: console (one JSON line each). */
  sink?: EventSink;
  /** Provider adapters available to the worker. Default: MockProvider only. */
  providers?: ProviderAdapter[];
  /** Poll interval in ms when the queue is empty. Default: 250. */
  pollIntervalMs?: number;
}

/**
 * Turn-processing worker: consumes `TurnJob`s from a `JobSource`, runs each
 * turn through the core `AgentHarness`, and forwards every `AgentEvent` to
 * an `EventSink` (the server bus/outbox in production, console standalone).
 *
 * The default configuration is fully self-contained (MockProvider + builtin
 * tools) so the worker runs offline; swap `providers` for real adapters in
 * production.
 */
export class AgentWorker {
  private readonly source: JobSource;
  private readonly sink: EventSink;
  private readonly registry = new ProviderRegistry();
  private readonly pollIntervalMs: number;
  private running = false;

  constructor(options: AgentWorkerOptions = {}) {
    this.source = options.source ?? new InlineJobQueue();
    this.sink = options.sink ?? new ConsoleEventSink();
    this.pollIntervalMs = options.pollIntervalMs ?? 250;
    for (const adapter of options.providers ?? [new MockProvider([])]) {
      this.registry.register(adapter);
    }
  }

  /**
   * Runs a single turn job end-to-end, emitting all events to the sink.
   * Returns true when the turn finished without an `error` event.
   */
  async processJob(job: TurnJob): Promise<boolean> {
    const config: SessionConfig = {
      workspaceRoot: job.config.workspaceRoot,
      provider: job.config.provider as SessionConfig["provider"],
      model: job.config.model,
      maxSteps: job.config.maxSteps,
      permissions: job.config.permissions as SessionConfig["permissions"]
    };

    const harness = new AgentHarness({
      sessionId: job.sessionId,
      config,
      providers: this.registry,
      tools: createDefaultToolRegistry(),
      loadInstructions: false
    });

    let ok = true;
    for await (const evt of harness.runTurn(job.prompt)) {
      if (evt.type === "error") ok = false;
      await this.emitEvent(evt);
    }
    return ok;
  }

  private async emitEvent(evt: AgentEvent): Promise<void> {
    await this.sink.emit(evt);
  }

  /**
   * Processes every currently queued job once (no polling loop).
   * Useful in tests and serverless-style invocations.
   */
  async drainOnce(): Promise<number> {
    let processed = 0;
    for (;;) {
      const job = await this.source.next();
      if (!job) break;
      let ok = true;
      try {
        ok = await this.processJob(job);
      } catch {
        ok = false;
      }
      await this.source.complete(job, ok);
      processed += 1;
    }
    return processed;
  }

  /**
   * Starts the poller loop; resolves when `stop()` is called.
   * Inline poller design (no external queue dependency): poll
   * `source.next()`; when idle, sleep `pollIntervalMs`.
   */
  async run(): Promise<void> {
    this.running = true;
    while (this.running) {
      const job = await this.source.next();
      if (!job) {
        await sleep(this.pollIntervalMs);
        continue;
      }
      let ok = true;
      try {
        ok = await this.processJob(job);
      } catch {
        ok = false;
      }
      await this.source.complete(job, ok);
    }
  }

  /**
   * Stops the poller loop started by `run()`.
   */
  stop(): void {
    this.running = false;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export {
  CollectingEventSink,
  ConsoleEventSink,
  InlineJobQueue,
  type EventSink,
  type JobSource,
  type TurnJob
} from "./jobs.js";
