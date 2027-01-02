import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

/**
 * Reads a UTF-8 text file relative to the app root.
 * Files are read (not imported) so this test works offline
 * before `pnpm install` provides @tauri-apps/api etc.
 */
function readText(rel: string): string {
  return readFileSync(join(root, rel), "utf-8");
}

describe("tauri.conf.json", () => {
  const conf = JSON.parse(readText("src-tauri/tauri.conf.json")) as Record<string, unknown>;

  it("parses and has required keys", () => {
    expect(conf["productName"]).toBe("opencobra");
    expect(conf["identifier"]).toBe("com.opencobra.app");
    const build = conf["build"] as Record<string, unknown>;
    expect(build["beforeDevCommand"]).toBe("pnpm dev");
    expect(build["devUrl"]).toBe("http://localhost:5173");
    expect(build["frontendDist"]).toBe("../dist");
    const windows = (conf["app"] as Record<string, unknown>)["windows"] as Array<Record<string, unknown>>;
    const win = windows[0];
    if (!win) throw new Error("no window configured");
    expect(win["width"]).toBe(1200);
    expect(win["height"]).toBe(800);
    expect(win["minWidth"]).toBe(800);
    expect(win["minHeight"]).toBe(600);
  });
});

describe("src/lib/ipc.ts exports", () => {
  const src = readText("src/lib/ipc.ts");

  it("exports the typed bridge functions", () => {
    for (const name of ["invoke", "fetchSessions", "fetchHealth", "connectEventStream"]) {
      const kind = name === "connectEventStream" ? "function" : "async function";
      expect(src).toContain(`export ${kind} ${name}`);
    }
    expect(src).toContain("AgentEventSchema");
    expect(src).toContain('@tauri-apps/api/core');
  });
});
