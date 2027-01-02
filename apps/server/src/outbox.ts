import { randomUUID } from "node:crypto";
import { AgentEventSchema, type AgentEvent } from "@opencobra/protocol";

/**
 * An `AgentEvent` plus its durable outbox cursor and storage metadata.
 */
export interface OutboxEvent {
  /** Monotonically increasing cursor used by clients for replay/dedup. */
  cursor: number;
  /** Wall-clock timestamp (ISO string) of when the event was appended. */
  createdAt: string;
  event: AgentEvent;
}

/**
 * Result of appending an event to the outbox.
 */
export interface OutboxAppendResult {
  /** Assigned durable cursor for the event. */
  cursor: number;
}

/**
 * Durable event outbox contract.
 *
 * Events are persisted (validated with `AgentEventSchema`) BEFORE they are
 * published to live subscribers. This is the classic transactional-outbox
 * pattern: clients can detect gaps, deduplicate by cursor, and replay missed
 * events on reconnect by passing their last seen cursor as `since`.
 *
 * The default implementation below is in-memory and single-process. The
 * interface is intentionally minimal so it can be swapped for a
 * PostgreSQL-backed implementation later:
 *
 * - `append` → `INSERT INTO event_outbox (cursor, created_at, payload) ...`
 *   with `cursor` from a Postgres sequence (or `BIGSERIAL`).
 * - `list(sinceCursor)` → `SELECT ... WHERE cursor > $1 ORDER BY cursor`.
 * - `cursorOf(evt)` reads back the assigned row id.
 *
 * A BullMQ-based publisher could poll `list(lastPublished)` and fan out to
 * the in-process bus; the REST/WS layer never needs to change.
 */
export interface EventOutbox {
  /** Validates and persists an event; returns its assigned cursor. */
  append(evt: AgentEvent): Promise<OutboxAppendResult>;
  /** Returns all events with cursor strictly greater than `sinceCursor`. */
  list(sinceCursor?: number): Promise<OutboxEvent[]>;
  /** Returns the cursor assigned to a previously appended event. */
  cursorOf(evt: OutboxEvent): number;
}

/**
 * Structured error thrown when an event fails `AgentEventSchema` validation.
 */
export class InvalidEventError extends Error {
  readonly issues: string;

  constructor(issues: string) {
    super(`Event failed AgentEventSchema validation: ${issues}`);
    this.name = "InvalidEventError";
    this.issues = issues;
  }
}

/**
 * In-memory `EventOutbox` implementation (default for local single-process use).
 *
 * Not durable across restarts; use a Postgres-backed implementation for
 * multi-process deployments (see `EventOutbox` docs).
 */
export class InMemoryEventOutbox implements EventOutbox {
  private readonly events: OutboxEvent[] = [];
  private nextCursor = 1;

  /** Appends an event after validating it; returns the assigned cursor. */
  async append(evt: AgentEvent): Promise<OutboxAppendResult> {
    const parsed = AgentEventSchema.safeParse(evt);
    if (!parsed.success) {
      throw new InvalidEventError(parsed.error.message);
    }
    const cursor = this.nextCursor;
    this.nextCursor += 1;
    this.events.push({
      cursor,
      createdAt: new Date().toISOString(),
      event: parsed.data
    });
    return { cursor };
  }

  /** Lists events with cursor strictly greater than `sinceCursor` (default 0). */
  async list(sinceCursor = 0): Promise<OutboxEvent[]> {
    return this.events.filter((e) => e.cursor > sinceCursor).map((e) => ({ ...e }));
  }

  /** Returns the cursor of an outbox event. */
  cursorOf(evt: OutboxEvent): number {
    return evt.cursor;
  }
}
