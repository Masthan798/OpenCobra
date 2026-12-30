import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createDefaultToolRegistry } from "../src/index.js";

describe("@opencobra/tools", () => {
  it("writes, edits, reads, and globs files inside workspace", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "oc-tools-"));
    const registry = createDefaultToolRegistry();
    const ctx = { workspaceRoot: tmp };

    try {
      const writeRes = await registry
        .get("write_file")!
        .execute({ path: "src/app.ts", content: "const x = 1;\n" }, ctx);
      expect(writeRes.ok).toBe(true);

      const editRes = await registry
        .get("edit_file")!
        .execute(
          { path: "src/app.ts", target: "const x = 1;", replacement: "const x = 42;" },
          ctx
        );
      expect(editRes.ok).toBe(true);

      const readRes = await registry
        .get("read_file")!
        .execute({ path: "src/app.ts", startLine: 1, endLine: 1 }, ctx);
      expect(readRes.ok).toBe(true);
      expect(readRes.output).toContain("1: const x = 42;");

      const globRes = await registry
        .get("glob")!
        .execute({ directory: ".", extension: ".ts", maxResults: 50 }, ctx);
      expect(globRes.ok).toBe(true);
      expect(globRes.output).toBe("src/app.ts");
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("blocks reading files outside workspace", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "oc-tools-"));
    const registry = createDefaultToolRegistry();
    try {
      const res = await registry
        .get("read_file")!
        .execute({ path: "../secret.txt" }, { workspaceRoot: tmp });
      expect(res.ok).toBe(false);
      expect(res.errorCode).toBe("WORKSPACE_BOUNDARY_VIOLATION");
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
