import fs from "node:fs/promises";
import path from "node:path";
import { assertWithinWorkspace } from "@opencobra/permissions";

interface FileSnapshot {
  existed: boolean;
  content: string;
}

/**
 * Tracks pre-edit file snapshots within a workspace so agent changes
 * can be rolled back cleanly, in reverse mutation order.
 */
export class CheckpointManager {
  private readonly snapshots = new Map<string, FileSnapshot>();
  private readonly order: string[] = [];
  private readonly workspaceRoot: string;

  constructor(workspaceRoot: string) {
    this.workspaceRoot = workspaceRoot;
  }

  /**
   * Captures the original state of `targetPath` before the first mutation
   * in this checkpoint batch.
   */
  async capture(targetPath: string): Promise<void> {
    const resolved = assertWithinWorkspace(targetPath, this.workspaceRoot);
    if (this.snapshots.has(resolved)) {
      return;
    }
    try {
      const content = await fs.readFile(resolved, "utf8");
      this.snapshots.set(resolved, { existed: true, content });
    } catch {
      this.snapshots.set(resolved, { existed: false, content: "" });
    }
    this.order.push(resolved);
  }

  /**
   * Restores all captured files to their original state.
   */
  async rollback(): Promise<string[]> {
    return this.undo(this.order.length);
  }

  /**
   * Restores the `count` most recently mutated files to their pre-edit state,
   * removing them from the checkpoint set.
   */
  async undo(count: number): Promise<string[]> {
    const restored: string[] = [];
    const targets = this.order.splice(Math.max(0, this.order.length - count));
    for (const filePath of targets.reverse()) {
      const snap = this.snapshots.get(filePath);
      this.snapshots.delete(filePath);
      if (!snap) continue;
      if (snap.existed) {
        await fs.mkdir(path.dirname(filePath), { recursive: true });
        await fs.writeFile(filePath, snap.content, "utf8");
      } else {
        await fs.rm(filePath, { force: true });
      }
      restored.push(path.relative(this.workspaceRoot, filePath).replace(/\\/g, "/"));
    }
    return restored;
  }

  /**
   * Number of files with pending (un-undone) snapshots.
   */
  get pendingCount(): number {
    return this.order.length;
  }

  /**
   * Lists workspace-relative paths of files with pending snapshots,
   * oldest mutation first.
   */
  pendingFiles(): string[] {
    return this.order.map((p) => path.relative(this.workspaceRoot, p).replace(/\\/g, "/"));
  }
}
