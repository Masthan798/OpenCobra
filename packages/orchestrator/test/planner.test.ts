import { describe, expect, it } from "vitest";
import { buildDag, readyTaskIds, blockedTaskIds, topoSort } from "../src/index.js";
import type { TaskInput } from "../src/planner.js";

function task(input: Partial<TaskInput> & { id: string; role: TaskInput["role"] }): TaskInput {
  return {
    title: input.id,
    description: "",
    ...input
  } as TaskInput;
}

describe("buildDag", () => {
  it("builds a DAG and marks root tasks pending, dependents blocked", () => {
    const dag = buildDag([
      task({ id: "a", role: "architect" }),
      task({ id: "b", role: "backend", dependsOn: ["a"] })
    ]);
    const statuses = Object.fromEntries(dag.tasks.map((t) => [t.id, t.status]));
    expect(statuses["a"]).toBe("pending");
    expect(statuses["b"]).toBe("blocked");
    expect(readyTaskIds(dag)).toEqual(["a"]);
    expect(blockedTaskIds(dag)).toEqual(["b"]);
  });

  it("rejects unknown dependencies with a structured error", () => {
    expect(() =>
      buildDag([task({ id: "a", role: "qa", dependsOn: ["nope"] })])
    ).toThrowError(/unknown/i);
  });

  it("rejects duplicate task ids", () => {
    expect(() =>
      buildDag([
        task({ id: "a", role: "qa" }),
        task({ id: "a", role: "qa" })
      ])
    ).toThrowError(/duplicate/i);
  });

  it("detects dependency cycles", () => {
    expect(() =>
      buildDag([
        task({ id: "a", role: "qa", dependsOn: ["b"] }),
        task({ id: "b", role: "qa", dependsOn: ["a"] })
      ])
    ).toThrowError(/cycle/i);
  });

  it("topologically sorts with stable insertion order", () => {
    const dag = buildDag([
      task({ id: "c", role: "qa", dependsOn: ["a", "b"] }),
      task({ id: "b", role: "qa", dependsOn: ["a"] }),
      task({ id: "a", role: "qa" })
    ]);
    expect(topoSort(dag.tasks).map((t) => t.id)).toEqual(["a", "b", "c"]);
  });
});
