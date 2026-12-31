import fs from "node:fs/promises";
import path from "node:path";
import { discoverSkills, formatSkillPrompt } from "@opencobra/skills";

/**
 * Builds the workspace system prompt by loading `AGENTS.md` (if present)
 * and progressive-disclosure skill metadata from `.agents/skills/`.
 */
export async function buildWorkspaceSystemPrompt(
  workspaceRoot: string
): Promise<string> {
  const sections: string[] = [
    `You are OpenCobra, an autonomous AI coding agent working in "${workspaceRoot}" on ${process.platform}.`,
    "Inspect files before editing, use exact tool arguments, and verify changes with tests/builds when appropriate."
  ];

  const agentsMdPath = path.join(workspaceRoot, "AGENTS.md");
  try {
    const agentsContent = (await fs.readFile(agentsMdPath, "utf8")).trim();
    if (agentsContent) {
      const capped =
        agentsContent.length > 8_000
          ? `${agentsContent.slice(0, 8_000)}\n...[truncated]`
          : agentsContent;
      sections.push(`\n# Project Instructions (AGENTS.md)\n${capped}`);
    }
  } catch {
    // No AGENTS.md in workspace
  }

  try {
    const skills = await discoverSkills(workspaceRoot);
    if (skills.length > 0) {
      sections.push(`\n${formatSkillPrompt(skills)}`);
    }
  } catch {
    // Ignore skill discovery errors
  }

  return sections.join("\n");
}

const FILE_MENTION_RE = /(?:^|\s)@([A-Za-z0-9_./\\-]+)/g;

/**
 * Expands `@path/to/file` mentions in a user prompt by appending hints
 * for any referenced files that exist in `workspaceRoot`.
 */
export function expandFileMentions(prompt: string): {
  prompt: string;
  mentions: string[];
} {
  const mentions: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = FILE_MENTION_RE.exec(prompt)) !== null) {
    const fileRef = match[1];
    if (fileRef && !mentions.includes(fileRef)) {
      mentions.push(fileRef);
    }
  }

  if (mentions.length === 0) {
    return { prompt, mentions };
  }

  const hint = `\n\n[Referenced workspace files: ${mentions.join(", ")}. Read them with read_file if needed.]`;
  return { prompt: `${prompt}${hint}`, mentions };
}
