import { describe, expect, it } from "vitest";
import { detectMergeConflicts, patchSetsOverlap } from "../src/index.js";
import type { PatchSet } from "../src/types.js";

function patch(
  taskId: string,
  files: { path: string; beforeHash: string; afterHash: string }[]
): PatchSet {
  return { taskId, files };
}

describe("detectMergeConflicts", () => {
  it("reports no conflict for disjoint files", () => {
    const conflicts = detectMergeConflicts([
      patch("t1", [{ path: "a.ts", beforeHash: "h1", afterHash: "h2" }]),
      patch("t2", [{ path: "b.ts", beforeHash: "h3", afterHash: "h4" }])
    ]);
    expect(conflicts).toEqual([]);
  });

  it("flags two tasks editing the same base of one file", () => {
    const conflicts = detectMergeConflicts([
      patch("t1", [{ path: "shared.ts", beforeHash: "base", afterHash: "x1" }]),
      patch("t2", [{ path: "shared.ts", beforeHash: "base", afterHash: "x2" }])
    ]);
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]?.path).toBe("shared.ts");
    expect(conflicts[0]?.taskIds).toEqual(["t1", "t2"]);
  });

  it("allows sequential edits chained on the same file (different bases)", () => {
    const conflicts = detectMergeConflicts([
      patch("t1", [{ path: "shared.ts", beforeHash: "base", afterHash: "x1" }]),
      patch("t2", [{ path: "shared.ts", beforeHash: "x1", afterHash: "x2" }])
    ]);
    expect(conflicts).toEqual([]);
  });

  it("allows identical results on the same base (no real divergence)", () => {
    const conflicts = detectMergeConflicts([
      patch("t1", [{ path: "same.ts", beforeHash: "base", afterHash: "x1" }]),
      patch("t2", [{ path: "same.ts", beforeHash: "base", afterHash: "x1" }])
    ]);
    expect(conflicts).toEqual([]);
  });

  it("patchSetsOverlap detects shared paths", () => {
    expect(
      patchSetsOverlap(
        patch("t1", [{ path: "a.ts", beforeHash: "1", afterHash: "2" }]),
        patch("t2", [{ path: "a.ts", beforeHash: "1", afterHash: "3" }])
      )
    ).toBe(true);
    expect(
      patchSetsOverlap(
        patch("t1", [{ path: "a.ts", beforeHash: "1", afterHash: "2" }]),
        patch("t2", [{ path: "b.ts", beforeHash: "1", afterHash: "3" }])
      )
    ).toBe(false);
  });
});
