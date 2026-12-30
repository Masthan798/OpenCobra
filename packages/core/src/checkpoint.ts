import fs from "node:fs/promises";
import path from "node:path";
import { assertWithinWorkspace } from "@opencobra/permissions";

interface FileSnapshot {
  existed: boolean;
  content: string;
}

/**
 * Tracks pre-edit file snapshots within a workspace so agent changes
 * can be rolled back cleanly.
 */
export class CheckpointManager {
  private readonly snapshots = new Map<string, FileSnapshot>();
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
  }

  /**
   * Restores all captured files to their original state.
   */
  async rollback(): Promise<string[]> {
    const restored: string[] = [];
    for (const [filePath, snap] of this.snapshots.entries()) {
      if (snap.existed) {
        await fs.mkdir(path.dirname(filePath), { recursive: true });
        await fs.writeFile(filePath, snap.content, "utf8");
      } else {
        await fs.rm(filePath, { force: true });
      }
      restored.push(filePath);
    }
    this.snapshots.clear();
    return restored;
  }
}
