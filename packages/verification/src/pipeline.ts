import { buildCommandRegistry, runCommand } from "./commands.js";
import type { CommandSpec, CompletionEvidence, VerificationLevel, VerificationReport, VerificationResult } from "./types.js";

/**
 * Fixed execution order for verification levels (fast/cheap first).
 */
export const LEVEL_ORDER: readonly VerificationLevel[] = [
  "build",
  "lint",
  "typecheck",
  "unit",
  "integration",
  "e2e"
];

/** Optional levels that are skipped-ok when unconfigured. */
const OPTIONAL_LEVELS: ReadonlySet<VerificationLevel> = new Set(["lint", "e2e"]);

/** Options for a pipeline run. */
export interface PipelineOptions {
  /** Restrict execution to these levels (still run in fixed order). */
  levels?: VerificationLevel[] | undefined;
  /** Monotonic attempt counter for the recovery loop. */
  attempt?: number | undefined;
  /** Timeout per command in milliseconds. */
  timeoutMs?: number | undefined;
  /** Overrides the command registry (used in tests and workers). */
  registryOverride?: Partial<Record<VerificationLevel, CommandSpec>> | undefined;
  /** Writes commands into completion evidence. */
  sessionId?: string | undefined;
}

/**
 * Runs verification levels in fixed order against a workspace root and
 * aggregates a report with completion evidence. Levels without a
 * registered command (lint / e2e when unconfigured) are marked ok with a
 * "skipped" reason instead of failing.
 */
export class VerificationPipeline {
  /**
   * Runs the pipeline and returns the aggregated {@link VerificationReport}.
   */
  async run(
    workspaceRoot: string,
    options: PipelineOptions = {}
  ): Promise<VerificationReport> {
    const attempt = options.attempt ?? 0;
    const requested = options.levels ?? [...LEVEL_ORDER];
    const ordered = LEVEL_ORDER.filter((level) => requested.includes(level));
    const registry = { ...buildCommandRegistry(workspaceRoot), ...options.registryOverride };

    const results: VerificationResult[] = [];
    const commandsRun: string[] = [];
    let testsPassed = 0;
    let testsFailed = 0;
    let allPassed = true;

    for (const level of ordered) {
      const spec = registry[level];
      if (!spec) {
        if (OPTIONAL_LEVELS.has(level)) {
          results.push({
            level,
            ok: true,
            durationMs: 0,
            summary: `skipped: no configuration found for level "${level}"`
          });
        } else {
          allPassed = false;
          results.push({
            level,
            ok: false,
            durationMs: 0,
            summary: `failed: no command registered for required level "${level}"`,
            errorCode: "NO_COMMAND"
          });
        }
        continue;
      }

      commandsRun.push(spec.argv.join(" "));
      const run = await runCommand(
        { ...spec, ...(spec.timeoutMs ?? options.timeoutMs) !== undefined ? { timeoutMs: spec.timeoutMs ?? options.timeoutMs } : {} },
        { cwd: workspaceRoot }
      );
      const summary = describe(level, run.ok, run.exitCode, run.errorCode);
      const logExcerpt = [run.stdoutTail, run.stderrTail]
        .filter((s) => s.length > 0)
        .join("\n") || undefined;

      results.push({
        level,
        ok: run.ok,
        durationMs: run.durationMs,
        summary,
        ...(logExcerpt !== undefined ? { logExcerpt } : {}),
        ...(run.errorCode !== undefined ? { errorCode: run.errorCode } : {})
      });
      if (!run.ok) {
        allPassed = false;
      }

      if (level === "unit" || level === "integration" || level === "e2e") {
        const counts = extractTestCounts(run.stdoutTail + "\n" + run.stderrTail);
        testsPassed += counts.passed;
        testsFailed += counts.failed;
      }
    }

    const evidence: CompletionEvidence = {
      commandsRun,
      testsPassed,
      testsFailed
    };
    if (!allPassed) {
      evidence.artifacts = results.filter((r) => !r.ok).map((r) => `${r.level}:${r.errorCode ?? "failed"}`);
    }

    const report: VerificationReport = {
      attempt,
      results,
      allPassed,
      completionEvidence: evidence,
      ...(options.sessionId !== undefined ? { sessionId: options.sessionId } : {})
    };
    return report;
  }
}

/** Human-readable one-line summary for a level result. */
function describe(
  level: VerificationLevel,
  ok: boolean,
  exitCode: number | null,
  errorCode: string | undefined
): string {
  if (ok) return `${level} passed (exit 0)`;
  if (errorCode === "TIMEOUT") return `${level} timed out`;
  if (errorCode === "SPAWN_FAILED") return `${level} command could not be spawned`;
  return `${level} failed (exit ${exitCode ?? "unknown"})`;
}

/**
 * Best-effort extraction of Vitest/Jest style test counts from output.
 */
function extractTestCounts(output: string): { passed: number; failed: number } {
  const passing = /Tests?\s+\d+ passed/gi;
  const failing = /Tests?\s+\d+ failed/gi;
  let passed = 0;
  let failed = 0;
  for (const match of output.matchAll(/\bTests?\s+(\d+)\s+passed/gi)) {
    passed += Number(match[1] ?? 0);
  }
  for (const match of output.matchAll(/\bTests?\s+(\d+)\s+failed/gi)) {
    failed += Number(match[1] ?? 0);
  }
  void passing;
  void failing;
  return { passed, failed };
}
