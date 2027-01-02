import { describe, expect, it } from "vitest";
import { MessageBus, validateMessage } from "../src/index.js";
import type { AgentMessage } from "../src/types.js";

describe("MessageBus", () => {
  it("delivers direct messages only to the target subscriber", () => {
    const bus = new MessageBus();
    const received: AgentMessage[] = [];
    bus.subscribe("agent-2", (m) => received.push(m));
    bus.subscribe("agent-3", () => {
      throw new Error("should not be called");
    });
    bus.publish({
      fromAgent: "agent-1",
      toAgent: "agent-2",
      kind: "result",
      payload: { ok: true }
    });
    expect(received).toHaveLength(1);
    expect(received[0]?.kind).toBe("result");
  });

  it("broadcasts to all subscribers except the sender", () => {
    const bus = new MessageBus();
    const hits: string[] = [];
    bus.subscribe("a", () => hits.push("a"));
    bus.subscribe("b", () => hits.push("b"));
    bus.publish({ fromAgent: "a", toAgent: "broadcast", kind: "plan", payload: null });
    expect(hits).toEqual(["b"]);
  });

  it("validates messages against the schema and keeps history", () => {
    const bus = new MessageBus();
    bus.publish({
      fromAgent: "a",
      toAgent: "b",
      kind: "blocker",
      taskId: "t1",
      payload: "blocked on review"
    });
    expect(() =>
      bus.publish({ fromAgent: "", toAgent: "b", kind: "plan", payload: null })
    ).toThrow();
    expect(bus.query({ taskId: "t1" })).toHaveLength(1);
    expect(bus.query({ kind: "plan" })).toHaveLength(0);
    expect(bus.size()).toBe(1);
  });

  it("validateMessage rejects invalid raw objects with a structured error", () => {
    expect(() => validateMessage({ id: "x" })).toThrowError(/invalid agent message/i);
  });

  it("supports unsubscribe", () => {
    const bus = new MessageBus();
    let count = 0;
    const unsub = bus.subscribe("b", () => {
      count += 1;
    });
    unsub();
    bus.publish({ fromAgent: "a", toAgent: "b", kind: "handoff", payload: {} });
    expect(count).toBe(0);
  });
});
