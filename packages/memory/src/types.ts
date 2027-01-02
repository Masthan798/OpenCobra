import { z } from "zod";

/** Scope of a memory record: per-session scratch or durable project truth. */
export const MemoryScope = z.enum(["session", "project"]);
export type MemoryScope = z.infer<typeof MemoryScope>;

/** Kind of knowledge stored in a memory record. */
export const MemoryKind = z.enum(["decision", "convention", "bug", "insight", "preference"]);
export type MemoryKind = z.infer<typeof MemoryKind>;

/** Provenance for a memory record: where it came from and when. */
export const MemoryProvenance = z.object({
  sessionId: z.string().min(1).optional(),
  gitCommit: z.string().min(1).optional(),
  file: z.string().min(1).optional(),
  line: z.number().int().positive().optional(),
  timestamp: z.string().min(1)
});
export type MemoryProvenance = z.infer<typeof MemoryProvenance>;

/** A single persisted memory record. */
export const MemoryRecord = z.object({
  id: z.string().min(1),
  scope: MemoryScope,
  kind: MemoryKind,
  title: z.string().min(1),
  content: z.string().min(1),
  tags: z.array(z.string().min(1)),
  provenance: MemoryProvenance,
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
  supersededBy: z.string().min(1).optional()
});
export type MemoryRecord = z.infer<typeof MemoryRecord>;

/** Query filter for memory records. */
export const MemoryQuery = z.object({
  scope: MemoryScope.optional(),
  kinds: z.array(MemoryKind).optional(),
  tags: z.array(z.string().min(1)).optional(),
  text: z.string().min(1).optional(),
  limit: z.number().int().positive().optional()
});
export type MemoryQuery = z.infer<typeof MemoryQuery>;

/** Conflict detected when a candidate record collides with existing project truth. */
export const ConflictInfo = z.object({
  existingId: z.string().min(1),
  incomingTitle: z.string().min(1),
  reason: z.string().min(1)
});
export type ConflictInfo = z.infer<typeof ConflictInfo>;

/**
 * Result of recording a memory: either the stored record, or a conflict
 * that the caller must resolve explicitly (e.g. via the `force` flag).
 */
export type RecordResult =
  | { status: "recorded"; record: MemoryRecord }
  | { status: "conflict"; conflict: ConflictInfo };

/** Normalizes a title for conflict comparison (case, whitespace, punctuation). */
export function normalizeTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}
