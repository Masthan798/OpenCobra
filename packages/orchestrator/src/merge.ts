import { type MergeConflict, type PatchSet } from "./types.js";

/** Per-path aggregation of the tasks and base hashes that touched it. */
interface FileTouches {
  taskIds: string[];
  beforeHashes: string[];
}

/**
 * Three-way conflict detection across patch sets, based on paths and hashes
 * only (no git dependency).
 *
 * For each file touched by multiple tasks:
 * - If all tasks saw the **same** `beforeHash` and produced divergent
 *   `afterHash` values, they edited the same base in parallel → conflict.
 * - If they saw different `beforeHash` values, they were serialized edits
 *   chained on each other's output → OK (no conflict).
 * - Identical `afterHash` values on the same base are treated as the same
 *   change → no conflict.
 */
export function detectMergeConflicts(patchSets: PatchSet[]): MergeConflict[] {
  const touches = new Map<string, FileTouches>();

  for (const patchSet of patchSets) {
    for (const file of patchSet.files) {
      const entry = touches.get(file.path) ?? { taskIds: [], beforeHashes: [] };
      if (!entry.taskIds.includes(patchSet.taskId)) {
        entry.taskIds.push(patchSet.taskId);
      }
      if (!entry.beforeHashes.includes(file.beforeHash)) {
        entry.beforeHashes.push(file.beforeHash);
      }
      touches.set(file.path, entry);
    }
  }

  // Also capture afterHash divergence per (path, beforeHash) group.
  const outcomes = new Map<string, Map<string, Set<string>>>(); // path -> beforeHash -> afterHashes
  for (const patchSet of patchSets) {
    for (const file of patchSet.files) {
      const byBase = outcomes.get(file.path) ?? new Map<string, Set<string>>();
      const after = byBase.get(file.beforeHash) ?? new Set<string>();
      after.add(file.afterHash);
      byBase.set(file.beforeHash, after);
      outcomes.set(file.path, byBase);
    }
  }

  const conflicts: MergeConflict[] = [];
  for (const [path, byBase] of outcomes) {
    for (const [beforeHash, afterHashes] of byBase) {
      if (afterHashes.size > 1) {
        const taskIds = patchSets
          .filter((patchSet) =>
            patchSet.files.some(
              (file) => file.path === path && file.beforeHash === beforeHash
            )
          )
          .map((patchSet) => patchSet.taskId);
        conflicts.push({
          path,
          reason:
            `Tasks ${taskIds.join(", ")} edited the same base content ` +
            `(beforeHash ${beforeHash}) and produced divergent results`,
          taskIds
        });
      }
    }
  }
  return conflicts;
}

/**
 * True when two patch sets touch at least one common file path.
 * Useful for worktree placement decisions before deeper hash analysis.
 */
export function patchSetsOverlap(a: PatchSet, b: PatchSet): boolean {
  const paths = new Set(a.files.map((file) => file.path));
  return b.files.some((file) => paths.has(file.path));
}
