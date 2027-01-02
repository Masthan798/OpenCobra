import { describe, expect, it } from "vitest";
import {
  addEdge,
  buildFileGraph,
  detectCycles,
  directDependents,
  emptyGraph,
  mergeGraph,
  resolveImport,
  topologicalSort,
  transitiveDependents
} from "../src/graph.js";
import type { DependencyEdge } from "../src/types.js";

const FILES = ["src/a.ts", "src/b.ts", "src/c.ts", "src/index.ts"];

const RAW_EDGES: DependencyEdge[] = [
  { from: "src/index.ts", to: "./a.js", kind: "import" },
  { from: "src/a.ts", to: "./b.js", kind: "import" },
  { from: "src/b.ts", to: "./c.js", kind: "import" },
  { from: "src/c.ts", to: "external-pkg", kind: "import" }
];

describe("graph", () => {
  it("resolves relative imports to known files", () => {
    const known = new Set(FILES);
    expect(resolveImport("src/index.ts", "./a.js", known)).toBe("src/a.ts");
    expect(resolveImport("src/index.ts", "./a", known)).toBe("src/a.ts");
    expect(resolveImport("src/a.ts", "external", known)).toBeNull();
  });

  it("builds forward and reverse adjacency", () => {
    const g = buildFileGraph(FILES, RAW_EDGES);
    expect(g.adjacency["src/index.ts"]?.map((e) => e.to)).toEqual(["src/a.ts"]);
    expect(directDependents(g, ["src/b.ts"])).toEqual(["src/a.ts"]);
    expect(g.reverseAdjacency["src/b.ts"]?.[0]?.from).toBe("src/a.ts");
  });

  it("computes transitive dependents across multiple hops", () => {
    const g = buildFileGraph(FILES, RAW_EDGES);
    expect(directDependents(g, ["src/c.ts"])).toEqual(["src/b.ts"]);
    expect(transitiveDependents(g, ["src/c.ts"]).sort()).toEqual([
      "src/a.ts",
      "src/b.ts",
      "src/index.ts"
    ]);
  });

  it("merges graphs without duplicating edges", () => {
    const a = emptyGraph();
    addEdge(a, { from: "x.ts", to: "y.ts", kind: "import" });
    const b = emptyGraph();
    addEdge(b, { from: "x.ts", to: "y.ts", kind: "import" });
    addEdge(b, { from: "y.ts", to: "z.ts", kind: "import" });
    mergeGraph(a, b);
    expect(a.adjacency["x.ts"]).toHaveLength(1);
    expect(a.adjacency["y.ts"]?.map((e) => e.to)).toEqual(["z.ts"]);
  });

  it("sorts topologically and detects cycles", () => {
    const g = emptyGraph();
    addEdge(g, { from: "a.ts", to: "b.ts", kind: "import" });
    addEdge(g, { from: "b.ts", to: "c.ts", kind: "import" });
    expect(topologicalSort(g)).toEqual(["c.ts", "b.ts", "a.ts"]);
    expect(detectCycles(g)).toEqual([]);

    const cyc = emptyGraph();
    addEdge(cyc, { from: "a.ts", to: "b.ts", kind: "import" });
    addEdge(cyc, { from: "b.ts", to: "a.ts", kind: "import" });
    expect(detectCycles(cyc)).toEqual([["a.ts", "b.ts"]]);
  });
});
