import fs from "node:fs/promises";
import path from "node:path";

/**
 * Candidate project instruction files, in priority order.
 */
const INSTRUCTION_FILES = ["OPENCOBRA.md", "AGENTS.md", "CLAUDE.md"] as const;

const MAX_INSTRUCTION_CHARS = 20_000;

/**
 * Loads project-level instructions from the workspace root.
 * Returns the first existing file's content, truncated to a sane limit.
 */
export async function loadProjectInstructions(
  workspaceRoot: string
): Promise<{ content: string; file: string } | undefined> {
  for (const name of INSTRUCTION_FILES) {
    const file = path.join(workspaceRoot, name);
    try {
      const stat = await fs.stat(file);
      if (!stat.isFile()) continue;
      const raw = await fs.readFile(file, "utf8");
      if (raw.trim().length === 0) continue;
      const truncated =
        raw.length > MAX_INSTRUCTION_CHARS
          ? `${raw.slice(0, MAX_INSTRUCTION_CHARS)}\n...[instructions truncated]`
          : raw;
      return { content: truncated, file: path.relative(workspaceRoot, file).replace(/\\/g, "/") };
    } catch {
      // try next candidate
    }
  }
  return undefined;
}
