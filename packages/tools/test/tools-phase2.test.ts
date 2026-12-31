import os from "node:os";
import path from "node:path";
import { mkdtemp, rm, writeFile, readFile, mkdir } from "node:fs/promises";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  createDefaultToolRegistry,
  grepTool,
  deleteFileTool,
  writeFileTool,
  editFileTool,
  unifiedDiff
} from "../src/index.js";

let root: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "opencobra-tools-"));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const ctx = () => ({ workspaceRoot: root });

describe("grep tool", () => {
  it("finds matches with file:line prefixes", async () => {
    await mkdir(path.join(root, "src"), { recursive: true });
    await writeFile(path.join(root, "src", "a.ts"), "hello\nworld\nhello again");
    await writeFile(path.join(root, "b.txt"), "nothing here");
    const result = await grepTool.execute({ pattern: "hello" }, ctx());
    expect(result.ok).toBe(true);
    expect(result.output).toContain("src/a.ts:1:");
    expect(result.output).toContain("src/a.ts:3:");
    expect(result.output).not.toContain("b.txt");
  });

  it("supports case-insensitive search", async () => {
    await writeFile(path.join(root, "x.ts"), "function Hello() {}");
    const ci = await grepTool.execute({ pattern: "hello", ignoreCase: true }, ctx());
    expect(ci.output).toContain("x.ts:1:");
    const cs = await grepTool.execute({ pattern: "hello", ignoreCase: false }, ctx());
    expect(cs.output).toContain("No matches");
  });

  it("falls back to literal matching on invalid regex", async () => {
    await writeFile(path.join(root, "x.ts"), "a[b");
    const result = await grepTool.execute({ pattern: "a[b" }, ctx());
    expect(result.ok).toBe(true);
    expect(result.output).toContain("x.ts:1:");
  });

  it("is registered in the default registry", () => {
    const registry = createDefaultToolRegistry();
    expect(registry.get("grep")).toBeDefined();
    expect(registry.get("delete_file")).toBeDefined();
  });
});

describe("delete_file tool", () => {
  it("deletes an existing file", async () => {
    const file = path.join(root, "temp.txt");
    await writeFile(file, "x");
    const result = await deleteFileTool.execute({ path: "temp.txt" }, ctx());
    expect(result.ok).toBe(true);
    await expect(readFile(file)).rejects.toThrow();
  });

  it("refuses to delete directories", async () => {
    await mkdir(path.join(root, "adir"));
    const result = await deleteFileTool.execute({ path: "adir" }, ctx());
    expect(result.ok).toBe(false);
    expect(result.errorCode).toBe("IS_DIRECTORY");
  });

  it("reports missing files clearly", async () => {
    const result = await deleteFileTool.execute({ path: "ghost.txt" }, ctx());
    expect(result.ok).toBe(false);
    expect(result.errorCode).toBe("NOT_FOUND");
  });

  it("rejects path traversal", async () => {
    const result = await deleteFileTool.execute({ path: "../outside.txt" }, ctx());
    expect(result.ok).toBe(false);
    expect(result.output).toContain("workspace");
  });
});

describe("unified diffs in write/edit tools", () => {
  it("write_file emits a unified diff including new file content", async () => {
    const result = await writeFileTool.execute(
      { path: "new.ts", content: "line1\nline2" },
      ctx()
    );
    expect(result.ok).toBe(true);
    expect(result.output).toContain("--- a/new.ts");
    expect(result.output).toContain("+++ b/new.ts");
    expect(result.output).toContain("+line1");
  });

  it("edit_file emits a unified diff of the change", async () => {
    await writeFile(path.join(root, "e.ts"), "const a = 1;\nconst b = 2;\n");
    const result = await editFileTool.execute(
      { path: "e.ts", target: "const b = 2;", replacement: "const b = 99;" },
      ctx()
    );
    expect(result.ok).toBe(true);
    expect(result.output).toContain("-const b = 2;");
    expect(result.output).toContain("+const b = 99;");
    expect(result.output).toContain("@@");
  });
});

describe("unifiedDiff", () => {
  it("returns empty string for identical content", () => {
    expect(unifiedDiff("a\nb", "a\nb", "f")).toBe("");
  });

  it("marks pure insertions and deletions", () => {
    const diff = unifiedDiff("a\nb\nc", "a\nx\nc", "f.txt");
    expect(diff).toContain("-b");
    expect(diff).toContain("+x");
  });
});
