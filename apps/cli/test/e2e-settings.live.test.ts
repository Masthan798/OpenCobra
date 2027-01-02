import { describe, expect, it, beforeAll } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  loadCliSettings,
  saveCliSettings,
  cliSettingsFilePath,
  DEFAULT_CLI_SETTINGS
} from "@opencobra/config";
import {
  filterSettingsItems,
  SETTINGS_ITEMS,
  type SettingItemDef
} from "../src/tui/settings-modal.js";
import { renderTuiFrame, type TuiState } from "../src/index.js";

let xdg: string;

beforeAll(() => {
  xdg = fs.mkdtempSync(path.join(os.tmpdir(), "oc-e2e-settings-"));
});

function stripAnsi(t: string): string {
  return t.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").replace(/\x1b\][^\x07]*\x07/g, "");
}

function makeState(settings: NonNullable<TuiState["settings"]>, entries: TuiState["entries"]): TuiState {
  return {
    mode: "Build",
    theme: settings.theme.name,
    sessionTitle: "",
    input: "",
    cursorPos: 0,
    entries,
    streamingText: "",
    isStreaming: false,
    showSidebar: false,
    scrollOffset: 0,
    tokensIn: 0,
    tokensOut: 0,
    modifiedFiles: [],
    slashSelected: 0,
    settings
  };
}

describe("end-to-end: settings page -> file -> live behavior", () => {
  it("simulates a user changing settings in the modal and sees the TUI change", async () => {
    // --- simulate modal interaction: user steps 4 items then presses enter ---
    let current = await loadCliSettings(xdg).then((r) => r.settings);

    const step = (id: string, dir: -1 | 1 = 1) => {
      const item: SettingItemDef | undefined =
        filterSettingsItems("").find((i) => i.id === id);
      expect(item, `catalog contains ${id}`).toBeDefined();
      current = item!.step(current, dir);
    };

    // user toggles: theme -> emerald (two steps), grouping -> none,
    // devtools -> on, hints -> off, markdown -> source
    step("theme.name");
    step("theme.name");
    step("session.grouping");
    step("debug.devtools");
    step("prompt.hints");
    step("session.markdown");

    // modal saves on every change (as the TUI does)
    const saved = await saveCliSettings(current, xdg);
    expect(saved.warnings).toEqual([]);

    // --- verify the file on disk reflects every change ---
    const doc = JSON.parse(
      fs.readFileSync(cliSettingsFilePath(xdg), "utf8")
    ) as Record<string, unknown>;
    expect(doc.$schema).toBe("https://opencobra.dev/v1/cli.json");
    expect((doc.theme as Record<string, unknown>).name).toBe("emerald");
    expect((doc.session as Record<string, unknown>).grouping).toBe("none");
    expect((doc.debug as Record<string, unknown>).devtools).toBe(true);
    expect((doc.prompt as Record<string, unknown>).hints).toBe(false);
    expect((doc.session as Record<string, unknown>).markdown).toBe("source");

    // --- verify a fresh load (next TUI launch) applies them ---
    const reloaded = await loadCliSettings(xdg);
    expect(reloaded.warnings).toEqual([]);
    expect(reloaded.settings.theme.name).toBe("emerald");
    expect(reloaded.settings.session.grouping).toBe("none");

    // --- verify live rendering honors them ---
    const entries: TuiState["entries"] = [
      { kind: "tool", text: "read_file(src/a.ts)" },
      { kind: "tool", text: "glob(src)" },
      { kind: "assistant", text: "**bold** and `code`" }
    ];
    const frame = renderTuiFrame(
      makeState(reloaded.settings, entries),
      { workspaceLabel: "ws", provider: "openai", model: "gpt-4o-mini", dbConnected: false, cols: 100, rows: 30 }
    );
    const plain = stripAnsi(frame);

    expect(frame).toContain("\x1b[38;5;78m");          // emerald theme
    expect(plain).not.toContain("2 tools:");           // grouping=none -> separate lines
    expect(plain).toContain("read_file(src/a.ts)");
    expect(plain).toContain("**bold**");                // markdown=source -> raw markers
    expect(plain).toContain("✓ Server   ○ UI   Theme   Tools   Experiments"); // devtools row visible
    expect(plain).not.toContain("ctrl+p commands");    // hints hidden

    // --- and the defaults path still works (grouping=auto groups) ---
    const defaultFrame = stripAnsi(
      renderTuiFrame(makeState(DEFAULT_CLI_SETTINGS, entries), {
        workspaceLabel: "ws", provider: "openai", model: "gpt-4o-mini", dbConnected: false, cols: 100, rows: 30
      })
    );
    expect(defaultFrame).toContain("2 tools:");
    expect(defaultFrame).not.toContain("✓ Server");
  });

  it("catalog and schema stay in sync (no orphan ids)", () => {
    const known = JSON.stringify(DEFAULT_CLI_SETTINGS);
    for (const item of SETTINGS_ITEMS) {
      const root = item.id.split(".")[0]!;
      expect(known).toContain(`"${root}"`);
    }
  });
});
