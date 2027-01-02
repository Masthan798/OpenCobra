import { describe, expect, it } from "vitest";
import { AgentWorker } from "../src/worker.js";
import { CollectingEventSink, InlineJobQueue } from "../src/jobs.js";
import { MockProvider } from "@opencobra/providers";
import type { AgentEvent } from "@opencobra/protocol";

function makeJob(prompt: string) {
  return {
    turnId: "turn-1",
    sessionId: "session-1",
    prompt,
    config: {
      workspaceRoot: process.cwd(),
      provider: "openai",
      model: "mock-model",
      maxSteps: 5,
      permissions: { fileRead: "allow", fileWrite: "ask", shell: "ask", network: "ask" }
    },
    createdAt: new Date().toISOString()
  };
}

describe("AgentWorker", () => {
  it("runs a turn with the MockProvider and emits events to the sink", async () => {
    const queue = new InlineJobQueue();
    queue.push(makeJob("Say hello"));
    const sink = new CollectingEventSink();

    const worker = new AgentWorker({
      source: queue,
      sink,
      providers: [
        new MockProvider([[{ type: "text_delta", delta: "Hello " }, { type: "text_delta", delta: "world" }]])
      ]
    });

    const processed = await worker.drainOnce();
    expect(processed).toBe(1);

    const types = sink.events.map((e: AgentEvent) => e.type);
    expect(types).toContain("text_delta");
    expect(types[types.length - 1]).toBe("turn_complete");
  });

  it("marks the job complete and yields no further jobs", async () => {
    const queue = new InlineJobQueue();
    queue.push(makeJob("done"));
    const worker = new AgentWorker({
      source: queue,
      sink: new CollectingEventSink(),
      providers: [new MockProvider([[{ type: "text_delta", delta: "ok" }]])]
    });
    await worker.drainOnce();
    const again = await worker.drainOnce();
    expect(again).toBe(0);
  });
});
