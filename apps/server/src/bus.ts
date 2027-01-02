import { EventEmitter } from "node:events";

/**
 * Live in-process event bus that fans out `AgentEvent`s (wrapped with outbox
 * cursors) to all connected subscribers (e.g. WebSocket clients).
 *
 * In production the agent worker publishes into this bus after each event is
 * durably appended to the `EventOutbox`.
 */
export class EventBus extends EventEmitter {
  constructor() {
    super();
    this.setMaxListeners(0);
  }

  /**
   * Publishes an outboxed event to all subscribers.
   */
  publish(evt: { cursor: number; createdAt: string; event: unknown }): void {
    this.emit("event", evt);
  }

  /**
   * Subscribes to published events; returns an unsubscribe function.
   */
  subscribe(listener: (evt: { cursor: number; createdAt: string; event: unknown }) => void): () => void {
    this.on("event", listener);
    return () => {
      this.off("event", listener);
    };
  }
}
