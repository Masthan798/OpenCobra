import { describe, expect, it } from "vitest";
import { buildDag, DagScheduler } from "../src/index.js";
import type { TaskInput } from "../src/planner.js";

function task(input: Partial<TaskInput> & { id: string; role: TaskInput["role"] }): TaskInput {
  return { title: input.id, description: "", ...input } as TaskInput;
}

describe("DagScheduler", () => {
  it("picks only root tasks first and respects maxParallel", () => {
    const dag = buildDag([
      task({ id: "a", role: "backend" }),
      task({ id: "b", role: "frontend" }),
      task({ id: "c", role: "qa", dependsOn: ["a", "b"] })
    ]);
    const scheduler = new DagScheduler(dag, { maxParallel: 1 });
    expect(scheduler.step().map((t) => t.id)).toEqual(["a"]);
    expect(scheduler.step()).toEqual([]); // global limit reached
    scheduler.onTaskDone("a");
    expect(scheduler.step().map((t) => t.id)).toEqual(["b"]);
  });

  it("unblocks dependents when dependencies complete", () => {
    const dag = buildDag([
      task({ id: "a", role: "backend" }),
      task({ id: "c", role: "qa", dependsOn: ["a"] })
    ]);
    const scheduler = new DagScheduler(dag, { maxParallel: 2 });
    scheduler.step();
    expect(scheduler.statusOf("c")).toBe("pending");
    scheduler.onTaskDone("a");
    expect(scheduler.step().map((t) => t.id)).toEqual(["c"]);
  });

  it("propagates failure to transitive dependents", () => {
    const dag = buildDag([
      task({ id: "a", role: "backend" }),
      task({ id: "b", role: "qa", dependsOn: ["a"] }),
      task({ id: "c", role: "reviewer", dependsOn: ["b"] })
    ]);
    const scheduler = new DagScheduler(dag, { maxParallel: 2 });
    scheduler.onTaskFailed("a");
    expect(scheduler.statusOf("a")).toBe("failed");
    expect(scheduler.statusOf("b")).toBe("failed");
    expect(scheduler.statusOf("c")).toBe("failed");
    expect(scheduler.step()).toEqual([]);
  });

  it("honors per-role concurrency limits", () => {
    const dag = buildDag([
      task({ id: "a1", role: "backend" }),
      task({ id: "a2", role: "backend" }),
      task({ id: "f1", role: "frontend" })
    ]);
    const scheduler = new DagScheduler(dag, {
      maxParallel: 4,
      roleConcurrency: { backend: 1 }
    });
    const picked = scheduler.step().map((t) => t.id);
    expect(picked).toEqual(["a1", "f1"]);
    expect(scheduler.runningTaskIds()).toEqual(["a1", "f1"]);
  });

  it("rejects unknown task ids on transitions", () => {
    const dag = buildDag([task({ id: "a", role: "qa" })]);
    const scheduler = new DagScheduler(dag, { maxParallel: 1 });
    expect(() => scheduler.onTaskDone("missing")).toThrowError(/unknown task/i);
  });
});
