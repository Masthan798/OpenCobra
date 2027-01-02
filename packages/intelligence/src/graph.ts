import * as path from "node:path";
import type { DependencyEdge, SymbolGraph, SymbolInfo } from "./types.js";

export type { SymbolGraph } from "./types.js";

/** Create an empty symbol graph. */
export function emptyGraph(): SymbolGraph {
  return { adjacency: {}, reverseAdjacency: {}, symbols: {} };
}

/** Add a symbol definition to the graph under its file node. */
export function addSymbol(graph: SymbolGraph, symbol: SymbolInfo): void {
  const list = graph.symbols[symbol.file] ?? [];
  list.push(symbol);
  graph.symbols[symbol.file] = list;
}

/** Add a dependency edge, maintaining both adjacency maps. */
export function addEdge(graph: SymbolGraph, edge: DependencyEdge): void {
  const out = graph.adjacency[edge.from] ?? [];
  if (!out.some((e) => e.to === edge.to && e.kind === edge.kind)) out.push(edge);
  graph.adjacency[edge.from] = out;

  const inc = graph.reverseAdjacency[edge.to] ?? [];
  if (!inc.some((e) => e.from === edge.from && e.kind === edge.kind)) inc.push(edge);
  graph.reverseAdjacency[edge.to] = inc;
}

/** Merge edges and symbols from another graph into `target` (mutating). */
export function mergeGraph(target: SymbolGraph, other: SymbolGraph): SymbolGraph {
  for (const [file, symbols] of Object.entries(other.symbols)) {
    for (const s of symbols) addSymbol(target, s);
  }
  for (const edges of Object.values(other.adjacency)) {
    for (const e of edges) addEdge(target, e);
  }
  return target;
}

/**
 * Resolve a raw import specifier (from a dependency edge) to a workspace file
 * key present in the graph, handling relative paths and extension elision.
 */
export function resolveImport(
  fromFile: string,
  specifier: string,
  knownFiles: ReadonlySet<string>
): string | null {
  if (!specifier.startsWith(".")) return null;
  const baseDir = path.posix.dirname(fromFile);
  const joined = path.posix.normalize(path.posix.join(baseDir, specifier));
  const candidates = [joined];
  // TypeScript ESM convention: `./a.js` in source usually targets `a.ts`.
  if (joined.endsWith(".js")) {
    candidates.push(`${joined.slice(0, -3)}.ts`, `${joined.slice(0, -3)}.tsx`);
  }
  candidates.push(
    `${joined}.ts`,
    `${joined}.tsx`,
    `${joined}.js`,
    `${joined}.jsx`,
    `${joined}.mjs`,
    `${joined}.cjs`,
    `${joined}.json`,
    `${joined}/index.ts`,
    `${joined}/index.js`,
    `${joined}/index.tsx`
  );
  for (const c of candidates) {
    if (knownFiles.has(c)) return c;
  }
  return null;
}

/**
 * Build a resolved file-level graph from raw dependency edges, dropping edges
 * whose import specifiers cannot be resolved to a known file.
 */
export function buildFileGraph(
  files: readonly string[],
  rawEdges: readonly DependencyEdge[]
): SymbolGraph {
  const graph = emptyGraph();
  for (const f of files) {
    graph.adjacency[f] = graph.adjacency[f] ?? [];
    graph.reverseAdjacency[f] = graph.reverseAdjacency[f] ?? [];
  }
  const known = new Set(files);
  for (const edge of rawEdges) {
    const resolved = resolveImport(edge.from, edge.to, known);
    if (resolved === null) continue;
    addEdge(graph, { from: edge.from, to: resolved, kind: edge.kind });
  }
  return graph;
}

/** Files (nodes) that directly depend on any of the given files. */
export function directDependents(
  graph: SymbolGraph,
  files: readonly string[]
): string[] {
  const out = new Set<string>();
  for (const f of files) {
    for (const edge of graph.reverseAdjacency[f] ?? []) out.add(edge.from);
  }
  return [...out];
}

/**
 * Reverse-dependency closure: all nodes reachable from `files` by following
 * reverse edges (i.e., everything affected by changes in `files`).
 */
export function transitiveDependents(
  graph: SymbolGraph,
  files: readonly string[]
): string[] {
  const seen = new Set<string>();
  const queue = [...files];
  while (queue.length > 0) {
    const node = queue.pop();
    if (node === undefined || seen.has(node)) continue;
    seen.add(node);
    for (const edge of graph.reverseAdjacency[node] ?? []) {
      if (!seen.has(edge.from)) queue.push(edge.from);
    }
  }
  return [...seen].filter((n) => !files.includes(n));
}

/**
 * Topological order of graph nodes (files with no dependents first).
 * Nodes involved in cycles are appended deterministically.
 */
export function topologicalSort(graph: SymbolGraph): string[] {
  // Include every node, including those that only appear as edge targets.
  const nodes = new Set<string>(Object.keys(graph.adjacency));
  for (const edges of Object.values(graph.adjacency)) {
    for (const e of edges) nodes.add(e.to);
  }
  const indegree = new Map<string, number>();
  for (const n of nodes) indegree.set(n, 0);
  for (const edges of Object.values(graph.adjacency)) {
    for (const e of edges) {
      // `from` imports `to`, so `from` has an unmet dependency on `to`.
      const cur = indegree.get(e.from);
      if (cur !== undefined) indegree.set(e.from, cur + 1);
    }
  }
  const nodeList = [...nodes];
  const ready = nodeList.filter((n) => (indegree.get(n) ?? 0) === 0).sort();
  const order: string[] = [];
  const remaining = new Map(indegree);
  while (ready.length > 0) {
    const node = ready.shift();
    if (node === undefined) break;
    order.push(node);
    for (const e of graph.reverseAdjacency[node] ?? []) {
      const cur = remaining.get(e.from);
      if (cur !== undefined) {
        remaining.set(e.from, cur - 1);
        if (cur - 1 === 0) {
          ready.push(e.from);
          ready.sort();
        }
      }
    }
  }
  // Cycle participants: anything not emitted.
  const cyclic = nodeList.filter((n) => !order.includes(n)).sort();
  return [...order, ...cyclic];
}

/**
 * Detect dependency cycles using Tarjan's algorithm. Returns an array of
 * strongly-connected components with more than one node (or self-loops).
 */
export function detectCycles(graph: SymbolGraph): string[][] {
  const nodes = Object.keys(graph.adjacency);
  let index = 0;
  const indices = new Map<string, number>();
  const lowlink = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const components: string[][] = [];

  const strongconnect = (v: string): void => {
    indices.set(v, index);
    lowlink.set(v, index);
    index += 1;
    stack.push(v);
    onStack.add(v);
    for (const e of graph.adjacency[v] ?? []) {
      const w = e.to;
      if (!indices.has(w)) {
        strongconnect(w);
        const lw = lowlink.get(w);
        const lv = lowlink.get(v);
        if (lw !== undefined && lv !== undefined && lw < lv) lowlink.set(v, lw);
      } else if (onStack.has(w)) {
        const iw = indices.get(w);
        const lv = lowlink.get(v);
        if (iw !== undefined && lv !== undefined && iw < lv) lowlink.set(v, iw);
      }
    }
    if (lowlink.get(v) === indices.get(v)) {
      const comp: string[] = [];
      let w: string | undefined;
      do {
        w = stack.pop();
        if (w !== undefined) {
          onStack.delete(w);
          comp.push(w);
        }
      } while (w !== undefined && w !== v);
      if (comp.length > 1 || graph.adjacency[v]?.some((e) => e.to === v)) {
        components.push(comp.sort());
      }
    }
  };

  for (const v of nodes) {
    if (!indices.has(v)) strongconnect(v);
  }
  return components;
}
