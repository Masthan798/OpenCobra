import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import {
  VerificationPipeline,
  detectPackageManager,
  runCommand,
  type CommandSpec
} from "../src/index.js";
import { createFixtureWorkspace, disposeFixtureWorkspace, nodeCommand } from "./fixtures.js";

describe("detectPackageManager", () => {
  it("detects pnpm from pnpm-lock.yaml", () => {
    const root = createFixtureWorkspace(true);
    expect(detectPackageManager(root)).toBe("pnpm");
    disposeFixtureWorkspace(root);
  });

  it("falls back to npm without a lockfile", () => {
    const root = createFixtureWorkspace(false);
    expect(detectPackageManager(root)).toBe("npm");
    disposeFixtureWorkspace(root);
  });
});

describe("runCommand", () => {
  it("captures stdout tail and exit code", async () => {
    const result = await runCommand(nodeCommand("process.stdout.write('hello from node')"));
    expect(result.ok).toBe(true);
    expect(result.exitCode).toBe(0);
    expect(result.stdoutTail).toContain("hello from node");
  });

  it("returns a structured failure result on non-zero exit", async () => {
    const result = await runCommand(nodeCommand("process.exit(3)"));
    expect(result.ok).toBe(false);
    expect(result.exitCode).toBe(3);
    expect(result.errorCode).toBe("NON_ZERO_EXIT");
  });

  it("returns TIMEOUT when the command exceeds its timeout", async () => {
    const spec: CommandSpec = {
      argv: [process.execPath, "-e", "setTimeout(() => {}, 5000)"],
      timeoutMs: 150
    };
    const result = await runCommand(spec);
    expect(result.ok).toBe(false);
    expect(result.errorCode).toBe("TIMEOUT");
  }, 10_000);

  it("returns SPAWN_FAILED for a nonexistent binary", async () => {
    const result = await runCommand({ argv: ["opencobra-definitely-not-a-binary"] });
    expect(result.ok).toBe(false);
    expect(result.errorCode).toBe("SPAWN_FAILED");
  });
});

describe("VerificationPipeline", () => {
  let root: string;

  beforeEach(() => {
    root = createFixtureWorkspace(true);
  });
  afterEach(() => {
    disposeFixtureWorkspace(root);
  });

  it("runs levels in fixed order regardless of the requested order", async () => {
    const pipeline = new VerificationPipeline();
    const order: string[] = [];
    const levels = ["unit", "build", "typecheck"] as const;
    const registryOverride: Partial<Record<string, CommandSpec>> = {};
    for (const level of levels) {
      registryOverride[level] = nodeCommand(
        `process.stdout.write(${JSON.stringify(level + "\n")})`
      );
    }
    // Track invocation order via a side-effecting wrapper: simplest is to run
    // each with a distinct stdout and verify report ordering instead.
    const report = await pipeline.run(root, {
      levels: ["unit", "build", "typecheck"],
      registryOverride
    });
    for (const result of report.results) {
      order.push(result.level);
    }
    expect(order).toEqual(["build", "typecheck", "unit"]);
    expect(report.allPassed).toBe(true);
    expect(report.completionEvidence.commandsRun).toHaveLength(3);
  }, 20_000);

  it("marks optional lint level skipped-ok without config", async () => {
    const pipeline = new VerificationPipeline();
    const report = await pipeline.run(root, {
      levels: ["lint"],
      registryOverride: {}
    });
    const lint = report.results[0];
    expect(lint?.ok).toBe(true);
    expect(lint?.summary).toContain("skipped");
    expect(report.allPassed).toBe(true);
  });

  it("marks required level failed when no command is registered", async () => {
    const pipeline = new VerificationPipeline();
    const report = await pipeline.run(root, {
      levels: ["integration"],
      registryOverride: {}
    });
    const integration = report.results[0];
    expect(integration?.ok).toBe(false);
    expect(integration?.errorCode).toBe("NO_COMMAND");
    expect(report.allPassed).toBe(false);
    expect(report.completionEvidence.artifacts).toBeDefined();
  });

  it("captures failure log excerpts and propagates attempt/sessionId", async () => {
    const pipeline = new VerificationPipeline();
    const report = await pipeline.run(root, {
      levels: ["unit"],
      attempt: 2,
      sessionId: "sess-1",
      registryOverride: {
        unit: nodeCommand(
          "process.stderr.write('Tests  2 failed'); process.exit(1)"
        )
      }
    });
    expect(report.attempt).toBe(2);
    expect(report.sessionId).toBe("sess-1");
    expect(report.allPassed).toBe(false);
    expect(report.results[0]?.logExcerpt).toContain("Tests  2 failed");
    expect(report.completionEvidence.testsFailed).toBe(2);
  }, 20_000);
});

describe("cross-platform: cwd resolution", () => {
  it("resolves a nested workspace path on this platform", () => {
    const nested = path.join(createFixtureWorkspace(true), "sub");
    mkdirSync(nested, { recursive: true });
    expect(path.isAbsolute(nested)).toBe(true);
    rmSync(nested, { recursive: true, force: true });
    disposeFixtureWorkspace(path.dirname(nested));
  });
});
