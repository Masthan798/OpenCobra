export { AgentWorker, type AgentWorkerOptions } from "./worker.js";
export {
  CollectingEventSink,
  ConsoleEventSink,
  InlineJobQueue,
  type EventSink,
  type JobSource,
  type TurnJob
} from "./jobs.js";

/**
 * Standalone entry point: runs the worker with the console sink until
 * interrupted. Side-effect free on import.
 */
export async function main(): Promise<void> {
  const { AgentWorker } = await import("./worker.js");
  const worker = new AgentWorker();
  process.stdout.write("agent-worker started (console sink)\n");
  const stop = (): void => worker.stop();
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  await worker.run();
}

if (process.argv[1]?.includes("agent-worker")) {
  void main();
}
