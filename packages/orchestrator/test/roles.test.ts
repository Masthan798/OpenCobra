import { describe, expect, it } from "vitest";
import { getRoleSpec, roleAllowsPath, roleAllowsTool, ALL_ROLE_IDS } from "../src/index.js";

describe("role registry", () => {
  it("has a spec for every role", () => {
    for (const role of ALL_ROLE_IDS) {
      const spec = getRoleSpec(role);
      expect(spec.allowedTools.length).toBeGreaterThan(0);
      expect(spec.systemPromptHint.length).toBeGreaterThan(0);
    }
  });

  it("restricts tools per role", () => {
    expect(roleAllowsTool("reviewer", "write")).toBe(false);
    expect(roleAllowsTool("backend", "write")).toBe(true);
    expect(roleAllowsTool("security", "write")).toBe(false);
  });

  it("restricts paths per role", () => {
    expect(roleAllowsPath("qa", "packages/core/test/foo.test.ts")).toBe(true);
    expect(roleAllowsPath("qa", "packages/core/src/index.ts")).toBe(false);
    expect(roleAllowsPath("database", "packages/storage/src/db/schema.ts")).toBe(true);
    expect(roleAllowsPath("frontend", "apps/cli/src/ui/App.tsx")).toBe(true);
  });
});
