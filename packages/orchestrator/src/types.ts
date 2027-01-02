import { z } from "zod";

/**
 * A single unit of work in the multi-agent task DAG.
 */
export const TaskStatusSchema = z.enum([
  "pending",
  "blocked",
  "in_progress",
  "done",
  "failed"
]);
export type TaskStatus = z.infer<typeof TaskStatusSchema>;

/**
 * Specialized agent roles (see SKILL.md role separation rules).
 */
export const AgentRoleIdSchema = z.enum([
  "architect",
  "frontend",
  "backend",
  "database",
  "debugger",
  "qa",
  "security",
  "reviewer"
]);
export type AgentRoleId = z.infer<typeof AgentRoleIdSchema>;

export const PlanTaskSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  description: z.string(),
  role: AgentRoleIdSchema,
  dependsOn: z.array(z.string().min(1)).default([]),
  files: z.array(z.string().min(1)).default([]),
  status: TaskStatusSchema.default("pending"),
  assignedAgentId: z.string().min(1).optional()
});
export type PlanTask = z.infer<typeof PlanTaskSchema>;

export const TaskDagSchema = z.object({
  tasks: z.array(PlanTaskSchema),
  createdAt: z.string()
});
export type TaskDag = z.infer<typeof TaskDagSchema>;

/**
 * Tool/path restrictions applied to a role by the permission engine.
 */
export const RoleSpecSchema = z.object({
  allowedTools: z.array(z.string().min(1)),
  allowedPathPrefixes: z.array(z.string().min(1)),
  systemPromptHint: z.string()
});
export type RoleSpec = z.infer<typeof RoleSpecSchema>;

/**
 * Typed inter-agent message contract.
 */
export const AgentMessageKindSchema = z.enum([
  "plan",
  "result",
  "blocker",
  "handoff",
  "conflict"
]);
export type AgentMessageKind = z.infer<typeof AgentMessageKindSchema>;

export const AgentMessageSchema = z.object({
  id: z.string().min(1),
  fromAgent: z.string().min(1),
  toAgent: z.string().min(1),
  kind: AgentMessageKindSchema,
  taskId: z.string().min(1).optional(),
  payload: z.unknown(),
  timestamp: z.string()
});
export type AgentMessage = z.infer<typeof AgentMessageSchema>;

/**
 * A per-task set of file changes, expressed as hashes (no git dependency).
 */
export const PatchedFileSchema = z.object({
  path: z.string().min(1),
  beforeHash: z.string().min(1),
  afterHash: z.string().min(1),
  diff: z.string().optional()
});
export type PatchedFile = z.infer<typeof PatchedFileSchema>;

export const PatchSetSchema = z.object({
  taskId: z.string().min(1),
  files: z.array(PatchedFileSchema)
});
export type PatchSet = z.infer<typeof PatchSetSchema>;

export const MergeConflictSchema = z.object({
  path: z.string().min(1),
  reason: z.string().min(1),
  taskIds: z.array(z.string().min(1))
});
export type MergeConflict = z.infer<typeof MergeConflictSchema>;

/**
 * Structured error carrying a machine-readable code (never a bare throw string).
 */
export class OrchestratorError extends Error {
  /** Machine-readable error code, e.g. `unknown_dependency`. */
  readonly code: string;
  /** Contextual details for recovery/reporting. */
  readonly details: Readonly<Record<string, string[]>>;

  constructor(code: string, message: string, details: Record<string, string[]> = {}) {
    super(message);
    this.name = "OrchestratorError";
    this.code = code;
    this.details = details;
  }
}
