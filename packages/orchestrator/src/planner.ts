import {
  OrchestratorError,
  TaskDagSchema,
  type PlanTask,
  type TaskDag
} from "./types.js";

/**
 * Input shape accepted by {@link buildDag}: a raw task description
 * (ids/roles/dependencies) without runtime status defaults.
 */
export type TaskInput = Omit<PlanTask, "status" | "dependsOn" | "files"> & {
  dependsOn?: string[];
  files?: string[];
};

/** Options for {@link buildDag}. */
export interface BuildDagOptions {
  /** Timestamp for the created DAG (injected for determinism in tests). */
  createdAt?: string;
}

/**
 * Build a validated task DAG from a raw task list.
 * - Rejects unknown dependencies and duplicate task ids.
 * - Rejects dependency cycles with a structured `dependency_cycle` error.
 * - Marks tasks whose dependencies are not yet done as `blocked`,
 *   others as `pending`.
 */
export function buildDag(inputs: TaskInput[], options: BuildDagOptions = {}): TaskDag {
  const tasks: PlanTask[] = inputs.map((input) => ({
    ...input,
    dependsOn: input.dependsOn ?? [],
    files: input.files ?? [],
    status: "pending"
  }));

  const byId = new Map<string, PlanTask>();
  for (const task of tasks) {
    if (byId.has(task.id)) {
      throw new OrchestratorError("duplicate_task", `Duplicate task id: ${task.id}`);
    }
    byId.set(task.id, task);
  }

  const unknown: string[] = [];
  for (const task of tasks) {
    for (const dep of task.dependsOn) {
      if (!byId.has(dep)) {
        unknown.push(`${task.id} -> ${dep}`);
      }
    }
  }
  if (unknown.length > 0) {
    throw new OrchestratorError(
      "unknown_dependency",
      "One or more tasks depend on unknown task ids",
      { tasks: unknown }
    );
  }

  assertAcyclic(tasks);

  const dag: TaskDag = {
    tasks: tasks.map((task) => ({
      ...task,
      status: task.dependsOn.length > 0 ? "blocked" : "pending"
    })),
    createdAt: options.createdAt ?? new Date().toISOString()
  };
  return TaskDagSchema.parse(dag);
}

/**
 * Throw a structured error if the dependency graph contains a cycle.
 */
export function assertAcyclic(tasks: PlanTask[]): void {
  const WHITE = 0;
  const GRAY = 1;
  const BLACK = 2;
  const color = new Map<string, number>();
  for (const task of tasks) color.set(task.id, WHITE);

  const path: string[] = [];
  const visit = (id: string): void => {
    const state = color.get(id);
    if (state === GRAY) {
      throw new OrchestratorError(
        "dependency_cycle",
        `Dependency cycle detected: ${[...path, id].join(" -> ")}`,
        { tasks: [id] }
      );
    }
    if (state === BLACK) return;
    color.set(id, GRAY);
    path.push(id);
    const task = tasks.find((candidate) => candidate.id === id);
    for (const dep of task?.dependsOn ?? []) visit(dep);
    path.pop();
    color.set(id, BLACK);
  };

  for (const task of tasks) visit(task.id);
}

/**
 * Topologically sort tasks (stable: preserves insertion order within levels).
 */
export function topoSort(tasks: PlanTask[]): PlanTask[] {
  const byId = new Map<string, PlanTask>();
  tasks.forEach((task) => byId.set(task.id, task));

  const indegree = new Map<string, number>();
  const dependents = new Map<string, string[]>();
  const order = new Map<string, number>();
  tasks.forEach((task, index) => {
    order.set(task.id, index);
    indegree.set(task.id, task.dependsOn.length);
    for (const dep of task.dependsOn) {
      const list = dependents.get(dep) ?? [];
      list.push(task.id);
      dependents.set(dep, list);
    }
  });

  // Min-heap by insertion index for determinism.
  const ready = tasks
    .filter((task) => (indegree.get(task.id) ?? 0) === 0)
    .map((task) => task.id);
  const sortedReady = (): string[] =>
    ready.sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0));

  const result: PlanTask[] = [];
  while (ready.length > 0) {
    const id = sortedReady().shift();
    if (id === undefined) break;
    const task = byId.get(id);
    if (task) result.push(task);
    for (const dependent of dependents.get(id) ?? []) {
      const remaining = (indegree.get(dependent) ?? 1) - 1;
      indegree.set(dependent, remaining);
      if (remaining === 0) ready.push(dependent);
    }
  }
  return result;
}

/**
 * Ids of tasks whose dependencies are all `done`.
 */
export function readyTaskIds(dag: TaskDag): string[] {
  const statusById = new Map(dag.tasks.map((task) => [task.id, task.status] as const));
  return dag.tasks
    .filter(
      (task) =>
        task.status === "pending" &&
        task.dependsOn.every((dep) => statusById.get(dep) === "done")
    )
    .map((task) => task.id);
}

/**
 * Ids of pending/in-progress tasks that are not currently ready.
 */
export function blockedTaskIds(dag: TaskDag): string[] {
  const ready = new Set(readyTaskIds(dag));
  return dag.tasks
    .filter((task) => !ready.has(task.id))
    .filter((task) => task.status === "pending" || task.status === "blocked")
    .map((task) => task.id);
}
