import { afterEach, describe, expect, it } from "vitest";
import { InlineJobSource, VerificationWorker, type VerificationJob } from "../src/index.js";
import { createWorkerFixture, disposeWorkerFixture } from "./fixtures.js";

describe("VerificationWorker", () => {
  const roots: string[] = [];

  afterEach(() => {
    for (const root of roots) disposeWorkerFixture(root);
    roots.length = 0;
  });

  it("runs a passing verification job and emits a result", async () => {
    const root = createWorkerFixture(0);
    roots.push(root);
    const job: VerificationJob = {
      id: "job-1",
      workspaceRoot: root,
      levels: ["unit"],
      maxAttempts: 2
    };
    const source = new InlineJobSource([job]);
    const worker = new VerificationWorker(source);
    const processed = await worker.run();

    expect(processed).toBe(1);
    const results = source.getResults();
    expect(results).toHaveLength(1);
    expect(results[0]?.jobId).toBe("job-1");
    expect(results[0]?.ok).toBe(true);
    const report = results[0]?.report as Record<string, unknown>;
    expect(report["stoppedReason"]).toBe("passed");
  }, 30_000);

  it("reports failure without looping forever for a broken job", async () => {
    const root = createWorkerFixture(1);
    roots.push(root);
    const job: VerificationJob = {
      id: "job-2",
      workspaceRoot: root,
      levels: ["unit"],
      maxAttempts: 2
    };
    const source = new InlineJobSource([job]);
    const worker = new VerificationWorker(source, { maxDurationMs: 30_000 });
    const processed = await worker.run();

    expect(processed).toBe(1);
    const results = source.getResults();
    expect(results[0]?.ok).toBe(false);
    const report = results[0]?.report as Record<string, unknown>;
    expect(report["stoppedReason"]).toBe("max_attempts_exhausted");
    expect(Array.isArray(report["actions"])).toBe(true);
  }, 60_000);

  it("emits a structured error for an invalid job", async () => {
    const source = new InlineJobSource([
      { id: "", workspaceRoot: "C:\\nope" } as unknown as VerificationJob
    ]);
    const worker = new VerificationWorker(source);
    const processed = await worker.run();

    expect(processed).toBe(1);
    const results = source.getResults();
    expect(results[0]?.ok).toBe(false);
    const report = results[0]?.report as Record<string, unknown>;
    expect(report["error"]).toBe("INVALID_JOB");
  });

  it("returns 0 when the source is drained", async () => {
    const source = new InlineJobSource();
    const worker = new VerificationWorker(source);
    const processed = await worker.run();
    expect(processed).toBe(0);
  });
});
