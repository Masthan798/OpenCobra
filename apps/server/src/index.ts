import { buildApp } from "./app.js";
export { buildApp } from "./app.js";
export { EventBus } from "./bus.js";
export {
  InMemoryEventOutbox,
  InvalidEventError,
  type EventOutbox,
  type OutboxAppendResult,
  type OutboxEvent
} from "./outbox.js";
export { TurnQueue, type TurnJob, type TurnStatus } from "./turnQueue.js";
export { createDefaultDeps, type AppDeps, type AppOptions } from "./deps.js";

/**
 * Entry point: starts the API server on `PORT` (default 3000).
 * Kept side-effect free on import so tests can use `buildApp` directly.
 */
export async function main(): Promise<void> {
  const { app } = buildApp();
  const port = Number.parseInt(process.env.PORT ?? "3000", 10);
  await app.listen({ port, host: "0.0.0.0" });
  process.stdout.write(`@opencobra/server listening on port ${port}\n`);

  const shutdown = async (): Promise<void> => {
    await app.close();
    process.exit(0);
  };
  process.once("SIGINT", () => void shutdown());
  process.once("SIGTERM", () => void shutdown());
}

// Run only when executed directly (node dist/index.js), not on import.
if (process.argv[1]?.includes("server")) {
  void main();
}
