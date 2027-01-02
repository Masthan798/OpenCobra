import { z } from "zod";

/**
 * Kinds of source symbols extracted by the parser registry.
 */
export const SymbolKindSchema = z.enum([
  "function",
  "class",
  "method",
  "const",
  "let",
  "var",
  "interface",
  "type",
  "enum",
  "module",
  "other"
]);
export type SymbolKind = z.infer<typeof SymbolKindSchema>;

/**
 * A single symbol (function/class/etc.) defined in a workspace file.
 */
export const SymbolInfoSchema = z.object({
  name: z.string().min(1),
  kind: SymbolKindSchema,
  /** Workspace-relative file path with normalized separators. */
  file: z.string().min(1),
  line: z.number().int().positive(),
  endLine: z.number().int().positive(),
  signature: z.string().optional()
});
export type SymbolInfo = z.infer<typeof SymbolInfoSchema>;

/**
 * Typed relationships between symbols or files.
 */
export const DependencyKindSchema = z.enum(["import", "call", "reference"]);
export type DependencyKind = z.infer<typeof DependencyKindSchema>;

/**
 * A directed dependency edge (file-level or symbol-level).
 */
export const DependencyEdgeSchema = z.object({
  from: z.string().min(1),
  to: z.string().min(1),
  kind: DependencyKindSchema
});
export type DependencyEdge = z.infer<typeof DependencyEdgeSchema>;

/**
 * Symbol graph with forward and reverse adjacency maps keyed by
 * node id (file path or `file#symbol`).
 */
export const SymbolGraphSchema = z.object({
  /** Node id -> outgoing edges. */
  adjacency: z.record(z.string(), z.array(DependencyEdgeSchema)),
  /** Node id -> incoming edges. */
  reverseAdjacency: z.record(z.string(), z.array(DependencyEdgeSchema)),
  /** Node id -> defined symbols in that node. */
  symbols: z.record(z.string(), z.array(SymbolInfoSchema))
});
export type SymbolGraph = z.infer<typeof SymbolGraphSchema>;

/**
 * One indexed file in the workspace snapshot.
 */
export const FileIndexEntrySchema = z.object({
  /** Workspace-relative path with normalized separators. */
  path: z.string().min(1),
  mtimeMs: z.number().nonnegative(),
  hash: z.string().length(64),
  language: z.string().min(1),
  symbolCount: z.number().int().nonnegative()
});
export type FileIndexEntry = z.infer<typeof FileIndexEntrySchema>;

/**
 * Persisted workspace index snapshot.
 */
export const IndexSnapshotSchema = z.object({
  version: z.literal(1),
  files: z.record(z.string(), FileIndexEntrySchema)
});
export type IndexSnapshot = z.infer<typeof IndexSnapshotSchema>;

/**
 * Result of an incremental scan pass.
 */
export const ScanResultSchema = z.object({
  added: z.array(z.string()),
  changed: z.array(z.string()),
  removed: z.array(z.string()),
  /** Updated snapshot including all currently present files. */
  snapshot: IndexSnapshotSchema
});
export type ScanResult = z.infer<typeof ScanResultSchema>;

/**
 * Change impact analysis report.
 */
export const ImpactReportSchema = z.object({
  changedFiles: z.array(z.string()),
  /** Files/symbols immediately depending on changed files. */
  directlyAffected: z.array(z.string()),
  /** Files/symbols reachable via reverse dependency closure. */
  transitivelyAffected: z.array(z.string()),
  /** Heuristic risk score in [0, 1]. */
  riskScore: z.number().min(0).max(1),
  suggestedTests: z.array(z.string())
});
export type ImpactReport = z.infer<typeof ImpactReportSchema>;
