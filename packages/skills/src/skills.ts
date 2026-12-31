import fs from "node:fs/promises";
import path from "node:path";

/**
 * A discovered repository skill parsed from a `SKILL.md` file.
 */
export interface Skill {
  name: string;
  description: string;
  /** Absolute path of the SKILL.md file. */
  file: string;
  /** The body content after frontmatter (may be large; not injected by default). */
  body: string;
}

/**
 * Locations searched for skills, in order.
 */
const SKILL_DIRS = [path.join(".agents", "skills"), path.join(".opencobra", "skills")];

const MAX_SKILLS = 60;

/**
 * Parses YAML-ish frontmatter from a SKILL.md document without a full
 * YAML dependency: only simple `key: value` pairs are supported.
 */
export function parseFrontmatter(raw: string): {
  frontmatter: Record<string, string>;
  body: string;
} {
  const normalized = raw.replace(/^\uFEFF/, "");
  if (!normalized.startsWith("---")) {
    return { frontmatter: {}, body: raw };
  }
  const endMatch = /\r?\n---\s*(\r?\n|$)/.exec(normalized.slice(3));
  if (!endMatch) {
    return { frontmatter: {}, body: raw };
  }
  const frontmatterText = normalized.slice(3, 3 + endMatch.index);
  const body = normalized.slice(3 + endMatch.index + endMatch[0].length);

  const frontmatter: Record<string, string> = {};
  for (const line of frontmatterText.split(/\r?\n/)) {
    const match = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line.trim());
    if (match) {
      frontmatter[match[1]!] = match[2]!.trim().replace(/^['"]|['"]$/g, "");
    }
  }
  return { frontmatter, body };
}

/**
 * Discovers skills under `<workspaceRoot>/.agents/skills/<name>/SKILL.md`
 * and `<workspaceRoot>/.opencobra/skills/<name>/SKILL.md`.
 * Skills missing valid frontmatter are skipped.
 */
export async function discoverSkills(workspaceRoot: string): Promise<Skill[]> {
  const skills: Skill[] = [];
  for (const dir of SKILL_DIRS) {
    const base = path.join(workspaceRoot, dir);
    let entries: import("node:fs").Dirent[];
    try {
      entries = await fs.readdir(base, { withFileTypes: true }) as import("node:fs").Dirent[];
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || skills.length >= MAX_SKILLS) continue;
      const skillDir = path.join(base, entry.name);
      const file = path.join(skillDir, "SKILL.md");
      try {
        const raw = await fs.readFile(file, "utf8");
        const { frontmatter, body } = parseFrontmatter(raw);
        if (!frontmatter.name || !frontmatter.description) continue;
        skills.push({
          name: frontmatter.name,
          description: frontmatter.description,
          file,
          body: body.trim()
        });
      } catch {
        // unreadable SKILL.md: skip
      }
    }
  }
  return skills;
}

/**
 * Formats a system-prompt fragment advertising available skills so the
 * model knows what playbooks exist in this repository.
 */
export function formatSkillPrompt(skills: readonly Skill[]): string {
  if (skills.length === 0) return "";
  const lines = skills.map(
    (s) => `- ${s.name}: ${s.description} (${path.basename(path.dirname(s.file))}/SKILL.md)`
  );
  return [
    "The following skills (task playbooks) are available in this repository.",
    "When a task matches one, read that SKILL.md file with the read_file tool before starting.",
    "",
    ...lines
  ].join("\n");
}
