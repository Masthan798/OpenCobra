import { EventBus } from "./bus.js";
import { InMemoryEventOutbox, type EventOutbox } from "./outbox.js";
import { TurnQueue } from "./turnQueue.js";
import { SessionStore } from "@opencobra/storage";

/**
 * Dependencies injected into `buildApp`. Everything has a working default,
 * so tests can construct a fully self-contained app.
 */
export interface AppOptions {
  /** Directory used by the JSON session store. Default: platform temp dir. */
  storageDir?: string;
  /** Durable event outbox; in-memory by default. */
  outbox?: EventOutbox;
  /** Live event bus for WebSocket fan-out. Default: new `EventBus`. */
  bus?: EventBus;
}

/**
 * Fully wired application dependencies, exposed for the worker/tests.
 */
export interface AppDeps {
  store: SessionStore;
  outbox: EventOutbox;
  bus: EventBus;
  queue: TurnQueue;
}

/**
 * Creates the default dependency set (in-memory outbox + JSON file storage).
 */
export function createDefaultDeps(storageDir: string): AppDeps {
  const opened = SessionStore.open({ storageDir });
  if (!opened.store) {
    throw new Error(
      `Failed to open session storage in "${storageDir}": ${opened.warnings.join("; ")}`
    );
  }
  return {
    store: opened.store,
    outbox: new InMemoryEventOutbox(),
    bus: new EventBus(),
    queue: new TurnQueue()
  };
}
