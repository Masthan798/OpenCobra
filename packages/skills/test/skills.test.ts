import os from "node:os";
import path from "node:path";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { discoverSkills, formatSkillPrompt, parseFrontmatter } from "../src/index.js";

let root: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "opencobra-skills-"));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("parseFrontmatter", () => {
  it("parses simple key: value frontmatter", () => {
    const { frontmatter, body } = parseFrontmatter(
      "---\nname: my-skill\ndescription: \"Does a thing\"\n---\n\nStep 1"
    );
    expect(frontmatter.name).toBe("my-skill");
    expect(frontmatter.description).toBe("Does a thing");
    expect(body.trim()).toBe("Step 1");
  });

  it("returns empty frontmatter when no marker present", () => {
    const { frontmatter, body } = parseFrontmatter("just body");
    expect(frontmatter).toEqual({});
    expect(body).toBe("just body");
  });

  it("handles unterminated frontmatter gracefully", () => {
    const { frontmatter } = parseFrontmatter("---\nname: x");
    expect(frontmatter).toEqual({});
  });
});

describe("discoverSkills", () => {
  it("discovers skills with valid frontmatter in .agents/skills", async () => {
    const dir = path.join(root, ".agents", "skills", "my-skill");
    await mkdir(dir, { recursive: true });
    await writeFile(
      path.join(dir, "SKILL.md"),
      "---\nname: my-skill\ndescription: A test skill\n---\nDo the thing."
    );

    const skills = await discoverSkills(root);
    expect(skills).toHaveLength(1);
    expect(skills[0]?.name).toBe("my-skill");
    expect(skills[0]?.description).toBe("A test skill");
  });

  it("skips skills with missing frontmatter fields", async () => {
    const dir = path.join(root, ".agents", "skills", "bad");
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, "SKILL.md"), "no frontmatter here");
    const skills = await discoverSkills(root);
    expect(skills).toHaveLength(0);
  });

  it("returns empty when no skill directories exist", async () => {
    const skills = await discoverSkills(root);
    expect(skills).toEqual([]);
  });
});

describe("formatSkillPrompt", () => {
  it("formats a prompt fragment for discovered skills", async () => {
    const dir = path.join(root, ".agents", "skills", "s1");
    await mkdir(dir, { recursive: true });
    await writeFile(
      path.join(dir, "SKILL.md"),
      "---\nname: s1\ndescription: first\n---\nbody"
    );
    const skills = await discoverSkills(root);
    const prompt = formatSkillPrompt(skills);
    expect(prompt).toContain("s1");
    expect(prompt).toContain("first");
    expect(prompt).toContain("read_file");
  });

  it("returns empty string for no skills", () => {
    expect(formatSkillPrompt([])).toBe("");
  });
});
