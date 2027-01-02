import { VerificationPipeline } from "./pipeline.js";
import type {
  ApplyAction,
  FailureClass,
  RecoveryAction,
  RecoveryOutcome,
  StoppedReason,
  VerificationLevel,
  VerificationReport,
  VerificationResult
} from "./types.js";

/** Options controlling the bounded recovery loop. */
export interface RecoveryOptions {
  /** Maximum pipeline attempts (default 3). */
  maxAttempts?: number;
  /** Levels to verify. Defaults to all levels. */
  levels?: VerificationLevel[] | undefined;
  /** Per-command timeout in milliseconds. */
  timeoutMs?: number | undefined;
  /** Injected action applier; defaults to "do nothing". */
  applyAction?: ApplyAction | undefined;
  /** Pipeline override for tests. */
  pipeline?: VerificationPipeline | undefined;
  /** Session identifier propagated into reports. */
  sessionId?: string | undefined;
}

/** After how many failed attempts a build failure escalates to abort. */
const ABORT_AFTER_BUILD_FAILURES = 2;

/**
 * Classifies a failed verification result from its error code, summary and
 * log excerpt, following the taxonomy in the verification-and-recovery
 * skill (type_error, test_failure, dependency_issue, ...).
 */
export function classifyFailure(result: VerificationResult): FailureClass {
  const haystack = `${result.summary}\n${result.logExcerpt ?? ""}`;
  const rules: Array<{ pattern: RegExp; klass: FailureClass }> = [
    { pattern: /\bTS\d{4,}\b|error TS|type error|cannot find (?:module|name)/i, klass: "type_error" },
    { pattern: /unexpected (?:token|identifier)|syntax error|parsing error/i, klass: "syntax_error" },
    { pattern: /\d+ (?:failed|failing)\b|test[s]? failed|✕|×/i, klass: "test_failure" },
    { pattern: /ERR_(?:MODULE_NOT_FOUND|WRONG_TYPE)|module not found|Cannot find package|resolution failed/i, klass: "dependency_issue" },
    { pattern: /ENOENT|EACCES|command not found|spawn .* ENOENT/i, klass: "environment_issue" },
    { pattern: /unhandled (?:rejection|promise)|segmentation fault|fatal error/i, klass: "runtime_failure" }
  ];
  for (const rule of rules) {
    if (rule.pattern.test(haystack)) return rule.klass;
  }
  return "unknown";
}

/**
 * Extracts source file paths mentioned in a failure log excerpt.
 */
function extractFiles(logExcerpt: string | undefined): string[] {
  if (!logExcerpt) return [];
  const files = new Set<string>();
  for (const match of logExcerpt.matchAll(/([\w./\\-]+\.(?:ts|tsx|js|jsx|mjs|cjs)):\d+/g)) {
    files.add(match[1] ?? "");
  }
  return [...files].filter((f) => f.length > 0);
}

/**
 * Produces recovery action suggestions for the first failed result in a
 * report, based on failure classification.
 */
export function suggestActions(report: VerificationReport): RecoveryAction[] {
  const failed = report.results.find((r) => !r.ok);
  if (!failed) return [];
  const klass = classifyFailure(failed);
  const files = extractFiles(failed.logExcerpt);

  switch (klass) {
    case "type_error":
    case "syntax_error":
      return [
        {
          kind: "edit",
          description:
            files.length > 0
              ? `Fix ${klass === "type_error" ? "type" : "syntax"} errors in: ${files.join(", ")}`
              : `Fix ${klass === "type_error" ? "type" : "syntax"} errors reported by ${failed.level}`,
          rationale: `${failed.level} failed with a ${klass} (${failed.errorCode ?? "non-zero exit"}).`
        }
      ];
    case "test_failure":
      return [
        {
          kind: "command",
          description: files.length > 0
            ? `Re-run the failing tests scoped to: ${files.join(", ")}`
            : "Re-run the failing test file in isolation to inspect the assertion diff",
          rationale: `${failed.level} reported failing tests; scope the run before editing code.`
        }
      ];
    case "dependency_issue":
      return [
        {
          kind: "command",
          description: "Install or repair the missing dependency, then re-run verification",
          rationale: `${failed.level} failed due to a missing/invalid dependency (${failed.errorCode ?? "dependency"}).`
        }
      ];
    case "environment_issue":
      return [
        {
          kind: "abort",
          description: "Halt: verification environment is broken (missing tool or file)",
          rationale: "Environment issues cannot be fixed by source edits; require operator intervention."
        }
      ];
    default:
      if (failed.level === "build" && report.attempt >= ABORT_AFTER_BUILD_FAILURES - 1) {
        return [
          {
            kind: "abort",
            description: "Abort: build keeps failing after repeated attempts",
            rationale: `Build failed on attempt ${report.attempt + 1}; escalation avoids unbounded retries.`
          }
        ];
      }
      return [
        {
          kind: "edit",
          description: "Inspect and fix the failure reported by the " + failed.level + " step",
          rationale: `Unclassified failure (${klass}) at level ${failed.level}.`
        }
      ];
  }
}

/**
 * Bounded self-healing recovery engine. Runs the verification pipeline,
 * suggests (but never applies) recovery actions, lets an injected
 * {@link ApplyAction} callback apply them, and re-verifies until the
 * pipeline passes or attempts are exhausted.
 */
export class RecoveryEngine {
  private readonly pipeline: VerificationPipeline;
  private readonly maxAttempts: number;
  private readonly levels?: VerificationLevel[] | undefined;
  private readonly timeoutMs?: number | undefined;
  private readonly applyAction: ApplyAction;
  private readonly sessionId?: string | undefined;

  constructor(options: RecoveryOptions = {}) {
    this.pipeline = options.pipeline ?? new VerificationPipeline();
    this.maxAttempts = options.maxAttempts ?? 3;
    this.levels = options.levels;
    this.timeoutMs = options.timeoutMs;
    this.applyAction = options.applyAction ?? (async () => false);
    this.sessionId = options.sessionId;
  }

  /**
   * Runs the bounded recovery loop and returns the terminal outcome.
   */
  async run(workspaceRoot: string): Promise<RecoveryOutcome> {
    let lastReport: VerificationReport | undefined;
    const actions: RecoveryAction[] = [];
    let attempt = 0;

    while (attempt < this.maxAttempts) {
      lastReport = await this.pipeline.run(workspaceRoot, {
        ...(this.levels !== undefined ? { levels: this.levels } : {}),
        attempt,
        ...(this.timeoutMs !== undefined ? { timeoutMs: this.timeoutMs } : {}),
        ...(this.sessionId !== undefined ? { sessionId: this.sessionId } : {})
      });

      if (lastReport.allPassed) {
        return { attempt, actions, report: lastReport, stoppedReason: "passed" };
      }

      const suggested = suggestActions(lastReport);
      actions.push(...suggested);
      const abort = suggested.find((a): a is RecoveryAction & { kind: "abort" } => a.kind === "abort");
      if (abort) {
        return { attempt, actions, report: lastReport, stoppedReason: "abort_action" };
      }

      let appliedSomething = false;
      for (const action of suggested) {
        const ok = await this.applyAction(action);
        if (!ok) {
          return { attempt, actions, report: lastReport, stoppedReason: "apply_action_failed" };
        }
        appliedSomething = true;
      }
      if (!appliedSomething && suggested.length === 0) {
        // No suggestion possible; nothing to fix, avoid a spin loop.
        return { attempt, actions, report: lastReport, stoppedReason: "apply_action_failed" };
      }

      attempt += 1;
    }

    const report = lastReport;
    if (!report) {
      // Unreachable when maxAttempts >= 1, but kept for exhaustive typing.
      throw new Error("RecoveryEngine ran zero attempts");
    }
    return { attempt, actions, report, stoppedReason: "max_attempts_exhausted" };
  }
}

/** Re-exported for callers wanting the reason type without importing types.js. */
export type { StoppedReason };
