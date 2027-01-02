import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadSnapshot, scanWorkspace } from "../src/scanner.js";

let root: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "ocobra-scan-"));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("scanner", () => {
  it("detects added files on first scan and persists snapshot", async () => {
    await writeFile(path.join(root, "a.ts"), "export const a = 1;\n");
    const result = await scanWorkspace(root);
    expect(result.added).toEqual(["a.ts"]);
    expect(result.removed).toEqual([]);
    const persisted = await loadSnapshot(root);
    expect(Object.keys(persisted.files)).toEqual(["a.ts"]);
    expect(persisted.files["a.ts"]?.symbolCount).toBe(1);
  });

  it("detects changed and removed files incrementally", async () => {
    await writeFile(path.join(root, "a.ts"), "export const a = 1;\n");
    await writeFile(path.join(root, "b.ts"), "export const b = 2;\n");
    const first = await scanWorkspace(root);

    await writeFile(path.join(root, "a.ts"), "export const a = 42;\n");
    await rm(path.join(root, "b.ts"));
    await writeFile(path.join(root, "c.ts"), "export const c = 3;\n");

    const second = await scanWorkspace(root, first.snapshot);
    expect(second.added).toEqual(["c.ts"]);
    expect(second.changed).toEqual(["a.ts"]);
    expect(second.removed).toEqual(["b.ts"]);
  });

  it("skips node_modules, .git, .opencobra and binary files", async () => {
    await mkdir(path.join(root, "node_modules", "pkg"), { recursive: true });
    await mkdir(path.join(root, ".git"), { recursive: true });
    await mkdir(path.join(root, "src"), { recursive: true });
    await writeFile(path.join(root, "node_modules", "pkg", "x.ts"), "export const x = 1;\n");
    await writeFile(path.join(root, ".git", "y.ts"), "export const y = 1;\n");
    await writeFile(path.join(root, "logo.png"), "binary");
    await writeFile(path.join(root, "src", "main.ts"), "export const m = 1;\n");

    const result = await scanWorkspace(root);
    expect(result.added).toEqual(["src/main.ts"]);
  });
});
