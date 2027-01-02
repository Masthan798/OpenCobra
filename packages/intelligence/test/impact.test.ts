import { describe, expect, it } from "vitest";
import { buildFileGraph, emptyGraph, addEdge } from "../src/graph.js";
import { analyzeImpact } from "../src/impact.js";
import type { DependencyEdge } from "../src/types.js";

const FILES = ["src/a.ts", "src/b.ts", "src/c.ts", "src/d.test.ts"];

const EDGES: DependencyEdge[] = [
  { from: "src/b.ts", to: "./a.js", kind: "import" },
  { from: "src/c.ts", to: "./b.js", kind: "import" },
  { from: "src/d.test.ts", to: "./c.js", kind: "import" }
];

describe("impact analysis", () => {
  it("computes direct and transitive impact with suggested tests", () => {
    const g = buildFileGraph(FILES, EDGES);
    const report = analyzeImpact(g, ["src/a.ts"]);
    expect(report.changedFiles).toEqual(["src/a.ts"]);
    expect(report.directlyAffected).toEqual(["src/b.ts"]);
    expect(report.transitivelyAffected.sort()).toEqual([
      "src/b.ts",
      "src/c.ts",
      "src/d.test.ts"
    ]);
    expect(report.suggestedTests).toEqual(["src/d.test.ts"]);
    expect(report.riskScore).toBeGreaterThan(0);
    expect(report.riskScore).toBeLessThanOrEqual(1);
  });

  it("returns empty report for a leaf file", () => {
    const g = buildFileGraph(FILES, EDGES);
    const report = analyzeImpact(g, ["src/d.test.ts"]);
    expect(report.directlyAffected).toEqual([]);
    expect(report.transitivelyAffected).toEqual([]);
    expect(report.riskScore).toBe(0);
  });

  it("penalizes changes involved in cycles", () => {
    const g = emptyGraph();
    addEdge(g, { from: "a.ts", to: "b.ts", kind: "import" });
    addEdge(g, { from: "b.ts", to: "a.ts", kind: "import" });
    addEdge(g, { from: "x.ts", to: "b.ts", kind: "import" });
    const report = analyzeImpact(g, ["a.ts"]);
    expect(report.riskScore).toBeGreaterThan(0);
    expect(report.transitivelyAffected).toContain("b.ts");
    expect(report.transitivelyAffected).toContain("x.ts");
  });
});
