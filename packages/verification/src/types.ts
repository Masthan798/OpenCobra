import { z } from "zod";

/**
 * Verification levels, ordered from fastest/cheapest to slowest.
 */
export const VerificationLevelSchema = z.enum([
  "build",
  "lint",
  "typecheck",
  "unit",
  "integration",
  "e2e"
]);
export type VerificationLevel = z.infer<typeof VerificationLevelSchema>;

/**
 * Result of running a single verification level.
 */
export const VerificationResultSchema = z.object({
  level: VerificationLevelSchema,
  ok: z.boolean(),
  durationMs: z.number().int().nonnegative(),
  summary: z.string(),
  logExcerpt: z.string().optional(),
  errorCode: z.string().optional()
});
export type VerificationResult = z.infer<typeof VerificationResultSchema>;

/**
 * Aggregated report for one verification attempt.
 */
export const CompletionEvidenceSchema = z.object({
  commandsRun: z.array(z.string()),
  testsPassed: z.number().int().nonnegative(),
  testsFailed: z.number().int().nonnegative(),
  artifacts: z.array(z.string()).optional()
});
export type CompletionEvidence = z.infer<typeof CompletionEvidenceSchema>;

export const VerificationReportSchema = z.object({
  sessionId: z.string().optional(),
  attempt: z.number().int().nonnegative(),
  results: z.array(VerificationResultSchema),
  allPassed: z.boolean(),
  completionEvidence: CompletionEvidenceSchema
});
export type VerificationReport = z.infer<typeof VerificationReportSchema>;

/**
 * A suggested recovery action. The recovery engine never applies these
 * itself; the agent loop (or an injected callback) does.
 */
export const RecoveryActionSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("edit"),
    description: z.string().min(1),
    rationale: z.string().min(1)
  }),
  z.object({
    kind: z.literal("command"),
    description: z.string().min(1),
    rationale: z.string().min(1)
  }),
  z.object({
    kind: z.literal("abort"),
    description: z.string().min(1),
    rationale: z.string().min(1)
  })
]);
export type RecoveryAction = z.infer<typeof RecoveryActionSchema>;

/**
 * Why a bounded recovery loop stopped.
 */
export const StoppedReasonSchema = z.enum([
  "passed",
  "max_attempts_exhausted",
  "abort_action",
  "apply_action_failed"
]);
export type StoppedReason = z.infer<typeof StoppedReasonSchema>;

/**
 * Outcome of a bounded recovery run: per-attempt actions plus the final
 * report and the reason the loop terminated.
 */
export const RecoveryOutcomeSchema = z.object({
  attempt: z.number().int().nonnegative(),
  actions: z.array(RecoveryActionSchema),
  report: VerificationReportSchema,
  stoppedReason: StoppedReasonSchema.optional()
});
export type RecoveryOutcome = z.infer<typeof RecoveryOutcomeSchema>;

/**
 * Classification of a verification failure, used to pick recovery actions.
 */
export const FailureClassSchema = z.enum([
  "syntax_error",
  "type_error",
  "test_failure",
  "dependency_issue",
  "runtime_failure",
  "environment_issue",
  "unknown"
]);
export type FailureClass = z.infer<typeof FailureClassSchema>;

/** Options for one command execution. */
export interface CommandSpec {
  /** Command argv. Never a shell string. */
  argv: string[];
  /** Wall-clock timeout in milliseconds. */
  timeoutMs?: number | undefined;
  /** Environment variable overrides. */
  env?: Record<string, string> | undefined;
}

/** Result of running a command. */
export interface CommandRunResult {
  ok: boolean;
  exitCode: number | null;
  durationMs: number;
  stdoutTail: string;
  stderrTail: string;
  errorCode?: string | undefined;
}

/** Callback that applies a recovery action; used by the agent loop or tests. */
export type ApplyAction = (action: RecoveryAction) => Promise<boolean>;
