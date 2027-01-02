import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  RecoveryEngine,
  VerificationPipeline,
  classifyFailure,
  suggestActions,
  type CommandSpec,
  type VerificationLevel,
  type VerificationReport,
  type VerificationResult
} from "../src/index.js";
import { createFixtureWorkspace, disposeFixtureWorkspace, nodeCommand } from "./fixtures.js";

function resultFor(overrides: Partial<VerificationResult>): VerificationResult {
  return {
    level: "typecheck",
    ok: false,
    durationMs: 10,
    summary: "typecheck failed (exit 2)",
    ...overrides
  };
}

describe("classifyFailure", () => {
  it("classifies typecheck TS errors as type_error", () => {
    const r = resultFor({ logExcerpt: "src/index.ts:12:5 - error TS2322: Type 'string'..." });
    expect(classifyFailure(r)).toBe("type_error");
  });

  it("classifies test failures", () => {
    const r = resultFor({ level: "unit", logExcerpt: "Tests  4 failed | 10 passed" });
    expect(classifyFailure(r)).toBe("test_failure");
  });

  it("classifies syntax errors", () => {
    const r = resultFor({ logExcerpt: "Unexpected token '}'" });
    expect(classifyFailure(r)).toBe("syntax_error");
  });

  it("classifies unknown failures", () => {
    const r = resultFor({ logExcerpt: "something odd happened" });
    expect(classifyFailure(r)).toBe("unknown");
  });
});

describe("suggestActions", () => {
  const emptyReport = { commandsRun: [], testsPassed: 0, testsFailed: 0 };

  it("suggests an edit listing the file for TS errors", () => {
    const actions = suggestActions({
      attempt: 0,
      allPassed: false,
      results: [resultFor({ logExcerpt: "src/foo.ts:1:1 - error TS1005" })],
      completionEvidence: emptyReport
    });
    expect(actions).toHaveLength(1);
    expect(actions[0]?.kind).toBe("edit");
    expect(actions[0]?.description).toContain("src/foo.ts");
  });

  it("suggests a scoped re-run command for test failures", () => {
    const actions = suggestActions({
      attempt: 0,
      allPassed: false,
      results: [resultFor({ level: "unit", logExcerpt: "test/a.test.ts:5:3\nTests  1 failed" })],
      completionEvidence: { ...emptyReport, testsFailed: 1 }
    });
    expect(actions[0]?.kind).toBe("command");
    expect(actions[0]?.description).toContain("test/a.test.ts");
  });

  it("suggests abort after repeated build failures", () => {
    const actions = suggestActions({
      attempt: 1,
      allPassed: false,
      results: [{ level: "build", ok: false, durationMs: 5, summary: "build failed (exit 1)" }],
      completionEvidence: emptyReport
    });
    expect(actions[0]?.kind).toBe("abort");
  });
});

/** A pipeline stub with programmable per-attempt behavior. */
class ScriptedPipeline {
  /** When true, the pipeline fails on every attempt. */
  failAlways = false;
  /** When true, the pipeline fails only on attempt 0. */
  failFirst = false;
  real = new VerificationPipeline();
  attempts = 0;

  run(root: string, opts: { levels?: VerificationLevel[]; attempt?: number }): Promise<VerificationReport> {
    this.attempts += 1;
    const shouldFail = this.failAlways || (this.failFirst && this.attempts === 1);
    const registryOverride: Partial<Record<VerificationLevel, CommandSpec>> = {
      unit: shouldFail
        ? nodeCommand("process.stderr.write('src/foo.ts:5:1 error TS2345'); process.exit(2)")
        : nodeCommand("process.exit(0)")
    };
    return this.real.run(root, {
      levels: opts.levels,
      attempt: opts.attempt ?? 0,
      registryOverride
    });
  }
}

describe("RecoveryEngine", () => {
  let root: string;

  beforeEach(() => {
    root = createFixtureWorkspace(true);
  });
  afterEach(() => {
    disposeFixtureWorkspace(root);
  });

  it("stops with passed on the first attempt", async () => {
    const pipeline = new ScriptedPipeline();
    const engine = new RecoveryEngine({ levels: ["unit"], maxAttempts: 3, pipeline });
    const outcome = await engine.run(root);
    expect(outcome.stoppedReason).toBe("passed");
    expect(outcome.report.allPassed).toBe(true);
    expect(outcome.attempt).toBe(0);
  }, 30_000);

  it("succeeds on the second attempt via applyAction", async () => {
    const pipeline = new ScriptedPipeline();
    pipeline.failFirst = true;
    const applied: string[] = [];
    const engine = new RecoveryEngine({
      levels: ["unit"],
      maxAttempts: 3,
      pipeline,
      applyAction: async (action) => {
        applied.push(action.description);
        return true;
      }
    });
    const outcome = await engine.run(root);
    expect(outcome.stoppedReason).toBe("passed");
    expect(applied.length).toBeGreaterThan(0);
    expect(applied[0]).toContain("src/foo.ts");
    expect(outcome.report.attempt).toBe(1);
    expect(pipeline.attempts).toBe(2);
  }, 30_000);

  it("is bounded: stops with max_attempts_exhausted when fixes never work", async () => {
    const pipeline = new ScriptedPipeline();
    pipeline.failAlways = true;
    const engine = new RecoveryEngine({
      levels: ["unit"],
      maxAttempts: 2,
      pipeline,
      applyAction: async () => true
    });
    const outcome = await engine.run(root);
    expect(outcome.stoppedReason).toBe("max_attempts_exhausted");
    expect(pipeline.attempts).toBe(2);
    expect(outcome.report.allPassed).toBe(false);
  }, 30_000);

  it("stops with apply_action_failed when the applier declines", async () => {
    const pipeline = new ScriptedPipeline();
    pipeline.failAlways = true;
    const engine = new RecoveryEngine({
      levels: ["unit"],
      maxAttempts: 5,
      pipeline,
      applyAction: async () => false
    });
    const outcome = await engine.run(root);
    expect(outcome.stoppedReason).toBe("apply_action_failed");
    expect(pipeline.attempts).toBe(1);
  }, 30_000);
});
