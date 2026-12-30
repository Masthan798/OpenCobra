import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  assertWithinWorkspace,
  evaluatePermission,
  WorkspaceBoundaryError
} from "../src/index.js";

describe("@opencobra/permissions", () => {
  it("allows paths inside the workspace", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "oc-perm-"));
    try {
      const resolved = assertWithinWorkspace("src/index.ts", tmp);
      expect(resolved).toBe(path.join(fs.realpathSync(tmp), "src", "index.ts"));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("blocks parent directory traversal outside the workspace", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "oc-perm-"));
    try {
      expect(() => assertWithinWorkspace("../outside.txt", tmp)).toThrow(
        WorkspaceBoundaryError
      );
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("evaluates permission policy by tool risk level", () => {
    const result = evaluatePermission(
      { id: "1", name: "shell", arguments: { command: "echo hi" } },
      "execute",
      { fileRead: "allow", fileWrite: "ask", shell: "ask", network: "deny" }
    );
    expect(result.decision).toBe("ask");
  });
});
