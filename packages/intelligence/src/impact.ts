import {
  directDependents,
  transitiveDependents,
  type SymbolGraph
} from "./graph.js";
import type { DependencyEdge, ImpactReport } from "./types.js";

/** Heuristic weights used for the risk score. */
const WEIGHTS = {
  perDirectFile: 0.25,
  perTransitiveFile: 0.08,
  cyclePenalty: 0.15,
  perTest: -0.02
} as const;

/**
 * Compute a change impact report for the given changed files against a
 * file-level dependency graph.
 *
 * riskScore is a 0..1 heuristic: more affected dependents and cycles increase
 * risk; presence of affected tests reduces it slightly.
 */
export function analyzeImpact(
  graph: SymbolGraph,
  changedFiles: readonly string[]
): ImpactReport {
  const direct = directDependents(graph, changedFiles).sort();
  const transitive = transitiveDependents(graph, changedFiles).sort();
  const directSet = new Set(direct);
  const deeper = transitive.filter((f) => !directSet.has(f));

  // Files affected by a changed file that itself participates in a cycle.
  const adjacencyOfChanged = changedFiles.flatMap((f) => graph.adjacency[f] ?? []);
  const cycleAffected = adjacencyOfChanged.filter((edge: DependencyEdge) =>
    graph.adjacency[edge.to]?.some((e: DependencyEdge) =>
      changedFiles.includes(e.to) || deeper.includes(e.to)
    )
  ).length;

  const testMatcher = /\.(test|spec)\.[cm]?[jt]sx?$/;
  const suggestedTests = [...direct, ...transitive]
    .filter((f) => testMatcher.test(f))
    .sort();

  let score =
    direct.length * WEIGHTS.perDirectFile +
    deeper.length * WEIGHTS.perTransitiveFile +
    cycleAffected * WEIGHTS.cyclePenalty +
    suggestedTests.length * WEIGHTS.perTest;
  score = Math.max(0, Math.min(1, score));

  return {
    changedFiles: [...changedFiles],
    directlyAffected: direct,
    transitivelyAffected: transitive,
    riskScore: Number(score.toFixed(4)),
    suggestedTests
  };
}
