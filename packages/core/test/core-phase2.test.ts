import os from "node:os";
import path from "node:path";
import { mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CheckpointManager, loadProjectInstructions } from "../src/index.js";

let root: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "opencobra-core-"));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("CheckpointManager undo", () => {
  it("undo(count) restores only the most recent mutations in reverse order", async () => {
    const cm = new CheckpointManager(root);
    await writeFile(path.join(root, "a.txt"), "A0");
    await writeFile(path.join(root, "b.txt"), "B0");
    await cm.capture("a.txt");
    await writeFile(path.join(root, "a.txt"), "A1");
    await cm.capture("b.txt");
    await writeFile(path.join(root, "b.txt"), "B1");

    expect(cm.pendingCount).toBe(2);

    const restored = await cm.undo(1);
    expect(restored).toEqual(["b.txt"]);
    expect(await readFile(path.join(root, "b.txt"), "utf8")).toBe("B0");
    expect(await readFile(path.join(root, "a.txt"), "utf8")).toBe("A1");
    expect(cm.pendingCount).toBe(1);

    const restored2 = await cm.undo(1);
    expect(restored2).toEqual(["a.txt"]);
    expect(await readFile(path.join(root, "a.txt"), "utf8")).toBe("A0");
    expect(cm.pendingCount).toBe(0);
  });

  it("undo removes files that were created new", async () => {
    const cm = new CheckpointManager(root);
    await cm.capture("created.txt");
    await writeFile(path.join(root, "created.txt"), "new");
    const restored = await cm.undo(1);
    expect(restored).toEqual(["created.txt"]);
    await expect(readFile(path.join(root, "created.txt"))).rejects.toThrow();
  });

  it("rollback() restores everything remaining", async () => {
    const cm = new CheckpointManager(root);
    await writeFile(path.join(root, "x.txt"), "X0");
    await cm.capture("x.txt");
    await writeFile(path.join(root, "x.txt"), "X1");
    const restored = await cm.rollback();
    expect(restored).toEqual(["x.txt"]);
    expect(await readFile(path.join(root, "x.txt"), "utf8")).toBe("X0");
  });

  it("pendingFiles returns workspace-relative paths", async () => {
    const cm = new CheckpointManager(root);
    await writeFile(path.join(root, "p.txt"), "P");
    await cm.capture("p.txt");
    expect(cm.pendingFiles()).toEqual(["p.txt"]);
  });
});

describe("loadProjectInstructions", () => {
  it("prefers OPENCOBRA.md over AGENTS.md and CLAUDE.md", async () => {
    await writeFile(path.join(root, "AGENTS.md"), "# agents");
    await writeFile(path.join(root, "OPENCOBRA.md"), "# opencobra rules");
    const result = await loadProjectInstructions(root);
    expect(result?.file).toBe("OPENCOBRA.md");
    expect(result?.content).toContain("opencobra rules");
  });

  it("falls back to AGENTS.md when OPENCOBRA.md missing", async () => {
    await writeFile(path.join(root, "AGENTS.md"), "# agents");
    const result = await loadProjectInstructions(root);
    expect(result?.file).toBe("AGENTS.md");
  });

  it("returns undefined when no instruction files exist", async () => {
    const result = await loadProjectInstructions(root);
    expect(result).toBeUndefined();
  });

  it("truncates very large instruction files", async () => {
    await writeFile(
      path.join(root, "OPENCOBRA.md"),
      `${"x".repeat(25_000)}`
    );
    const result = await loadProjectInstructions(root);
    expect(result!.content.length).toBeLessThan(21_000);
    expect(result!.content).toContain("truncated");
  });
});
