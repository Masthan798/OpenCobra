import { OrchestratorError, type AgentRoleId, type TaskDag, type TaskStatus } from "./types.js";

/** Scheduler configuration. */
export interface SchedulerConfig {
  /** Global cap on tasks running simultaneously. */
  maxParallel: number;
  /** Per-role caps on simultaneously running tasks. Defaults to 1. */
  roleConcurrency?: Partial<Record<AgentRoleId, number>>;
}

/** A picked task plus its role, returned by {@link DagScheduler.step}. */
export interface ScheduledTask {
  id: string;
  role: AgentRoleId;
}

/**
 * Synchronous DAG scheduler. Picks ready tasks honoring per-role and global
 * concurrency limits; transitions tasks deterministically (stable by
 * insertion index within the DAG). No clock or filesystem access.
 */
export class DagScheduler {
  private readonly config: SchedulerConfig;
  private readonly tasks: Map<string, { role: AgentRoleId; dependsOn: string[] }>;
  private readonly order: Map<string, number>;
  private statuses: Map<string, TaskStatus>;

  constructor(dag: TaskDag, config: SchedulerConfig) {
    if (config.maxParallel < 1) {
      throw new OrchestratorError("invalid_config", "maxParallel must be at least 1");
    }
    this.config = config;
    this.tasks = new Map(
      dag.tasks.map((task) => [task.id, { role: task.role, dependsOn: task.dependsOn }] as const)
    );
    this.order = new Map(dag.tasks.map((task, index) => [task.id, index] as const));
    // The scheduler tracks readiness dynamically from dependencies, so all
    // not-yet-started tasks are normalized to `pending` (including any the
    // planner pre-marked as `blocked`).
    this.statuses = new Map(
      dag.tasks.map((task) => [task.id, task.status === "blocked" ? "pending" : task.status] as const)
    );
  }

  /**
   * Pick the next batch of ready tasks (deps all `done`, status `pending`),
   * honoring `maxParallel` and per-role concurrency. Selected tasks become
   * `in_progress`. Deterministic: ordered by insertion index.
   */
  step(): ScheduledTask[] {
    const picked: ScheduledTask[] = [];
    const roleRunning = new Map<AgentRoleId, number>();
    let running = 0;
    for (const [id, status] of this.statuses) {
      if (status === "in_progress") {
        running += 1;
        const role = this.tasks.get(id)?.role;
        if (role) roleRunning.set(role, (roleRunning.get(role) ?? 0) + 1);
      }
    }

    for (const id of this.readyTaskIds()) {
      if (running + picked.length >= this.config.maxParallel) break;
      const task = this.tasks.get(id);
      if (!task) continue;
      const limit = this.config.roleConcurrency?.[task.role] ?? 1;
      if ((roleRunning.get(task.role) ?? 0) >= limit) continue;
      roleRunning.set(task.role, (roleRunning.get(task.role) ?? 0) + 1);
      this.statuses.set(id, "in_progress");
      picked.push({ id, role: task.role });
    }
    return picked;
  }

  /** Ids of pending tasks whose dependencies are all `done`. */
  readyTaskIds(): string[] {
    return [...this.statuses.entries()]
      .filter(([id, status]) => status === "pending" && this.depsDone(id))
      .map(([id]) => id)
      .sort((a, b) => (this.order.get(a) ?? 0) - (this.order.get(b) ?? 0));
  }

  /** Ids of pending tasks that cannot run yet (deps unfinished). */
  blockedTaskIds(): string[] {
    return [...this.statuses.entries()]
      .filter(([id, status]) => status === "pending" && !this.depsDone(id))
      .map(([id]) => id)
      .sort((a, b) => (this.order.get(a) ?? 0) - (this.order.get(b) ?? 0));
  }

  /** Ids of currently `in_progress` tasks (insertion order). */
  runningTaskIds(): string[] {
    return this.filterByStatus("in_progress");
  }

  /** Current status of a task, or undefined if unknown. */
  statusOf(taskId: string): TaskStatus | undefined {
    return this.statuses.get(taskId);
  }

  /** True when no task can make progress: nothing pending, in progress or blocked. */
  isFinished(): boolean {
    return (
      this.filterByStatus("pending").length === 0 &&
      this.filterByStatus("in_progress").length === 0 &&
      this.filterByStatus("blocked").length === 0
    );
  }

  /**
   * Mark a task `done`; dependents whose deps are all done become eligible.
   */
  onTaskDone(taskId: string): void {
    this.transition(taskId, "done");
  }

  /**
   * Mark a task `failed`; every transitive dependent becomes `failed` too
   * (dependency failure propagation).
   */
  onTaskFailed(taskId: string): void {
    this.transition(taskId, "failed");
    this.propagateFailure(taskId);
  }

  private transition(taskId: string, status: "done" | "failed"): void {
    if (!this.tasks.has(taskId)) {
      throw new OrchestratorError("unknown_task", `Unknown task id: ${taskId}`);
    }
    this.statuses.set(taskId, status);
  }

  private propagateFailure(failedId: string): void {
    const dependents = [...this.tasks.entries()]
      .filter(([, task]) => task.dependsOn.includes(failedId))
      .map(([id]) => id);
    for (const id of dependents) {
      const current = this.statuses.get(id);
      if (current === "done" || current === "failed") continue;
      this.statuses.set(id, "failed");
      this.propagateFailure(id);
    }
  }

  private depsDone(taskId: string): boolean {
    const task = this.tasks.get(taskId);
    if (!task) return false;
    return task.dependsOn.every((dep) => this.statuses.get(dep) === "done");
  }

  private filterByStatus(status: TaskStatus): string[] {
    return [...this.statuses.entries()]
      .filter(([, current]) => current === status)
      .map(([id]) => id)
      .sort((a, b) => (this.order.get(a) ?? 0) - (this.order.get(b) ?? 0));
  }
}
