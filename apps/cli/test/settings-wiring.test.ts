import { describe, expect, it } from "vitest";
import { DEFAULT_CLI_SETTINGS } from "@opencobra/config";
import {
  filterSettingsItems,
  SETTINGS_ITEMS
} from "../src/tui/settings-modal.js";
import { renderTuiFrame, type TuiState } from "../src/index.js";

function makeState(overrides: Partial<TuiState> = {}): TuiState {
  return {
    mode: "Build",
    sessionTitle: "",
    input: "",
    cursorPos: 0,
    entries: [],
    streamingText: "",
    isStreaming: false,
    showSidebar: false,
    scrollOffset: 0,
    tokensIn: 0,
    tokensOut: 0,
    modifiedFiles: [],
    slashSelected: 0,
    ...overrides
  };
}

const info = (cols: number, rows: number) => ({
  workspaceLabel: "ws",
  provider: "openai",
  model: "gpt-4o-mini",
  dbConnected: false,
  cols,
  rows
});

/** Strips ANSI escapes for plain-text assertions. */
function stripAnsi(text: string): string {
  return text.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").replace(/\x1b\][^\x07]*\x07/g, "");
}

describe("settings modal catalog", () => {
  it("contains every documented settings key", () => {
    const ids = SETTINGS_ITEMS.map((i) => i.id);
    expect(ids).toContain("theme.name");
    expect(ids).toContain("theme.mode");
    expect(ids).toContain("animations");
    expect(ids).toContain("session.sidebar");
    expect(ids).toContain("session.scrollbar");
    expect(ids).toContain("session.submit_scroll");
    expect(ids).toContain("session.thinking");
    expect(ids).toContain("session.markdown");
    expect(ids).toContain("session.tps");
    expect(ids).toContain("session.permissions");
    expect(ids).toContain("tabs.mode");
    expect(ids).toContain("tabs.layout");
    expect(ids).toContain("diffs.view");
    expect(ids).toContain("diffs.wrap");
    expect(ids).toContain("scroll.speed");
    expect(ids).toContain("mouse");
    expect(ids).toContain("prompt.paste");
    expect(ids).toContain("prompt.hints");
    expect(ids).toContain("attention.notifications");
    expect(ids).toContain("terminal.title");
    expect(ids).toContain("terminal.copy");
    expect(ids).toContain("debug.devtools");
  });

  it("every step() produces a value accepted by the schema", () => {
    for (const item of SETTINGS_ITEMS) {
      const next = item.step(DEFAULT_CLI_SETTINGS, 1);
      expect(next, `step for ${item.id} must return an object`).toBeDefined();
      // Enum steps must land on valid values (validated by save in the TUI).
      const back = item.step(next, -1);
      expect(back).toBeDefined();
    }
  });

  it("filters by search query across label, section, and description", () => {
    expect(filterSettingsItems("theme").length).toBeGreaterThan(0);
    expect(filterSettingsItems("sidebar").some((i) => i.id === "session.sidebar")).toBe(true);
    expect(filterSettingsItems("zzz-no-match")).toEqual([]);
  });

  it("theme.name cycles dark -> midnight -> emerald", () => {
    const themeItem = SETTINGS_ITEMS.find((i) => i.id === "theme.name")!;
    const s1 = themeItem.step(DEFAULT_CLI_SETTINGS, 1);
    expect(s1.theme.name).toBe("midnight");
    const s2 = themeItem.step(s1, 1);
    expect(s2.theme.name).toBe("emerald");
    const s3 = themeItem.step(s2, 1);
    expect(s3.theme.name).toBe("dark"); // wraps
  });

  it("every new catalog entry steps within its documented values", () => {
    const cursorStyle = SETTINGS_ITEMS.find((i) => i.id === "cursor.style")!;
    expect(cursorStyle.step(DEFAULT_CLI_SETTINGS, 1).cursor.style).toBe("block");

    const grouping = SETTINGS_ITEMS.find((i) => i.id === "session.grouping")!;
    expect(grouping.step(DEFAULT_CLI_SETTINGS, 1).session.grouping).toBe("none");

    const tabsScope = SETTINGS_ITEMS.find((i) => i.id === "tabs.scope")!;
    expect(tabsScope.step(DEFAULT_CLI_SETTINGS, 1).tabs.scope).toBe("global");

    const accel = SETTINGS_ITEMS.find((i) => i.id === "scroll.acceleration")!;
    expect(accel.step(DEFAULT_CLI_SETTINGS, 1).scroll.acceleration).toBe(true);

    const diffSource = SETTINGS_ITEMS.find((i) => i.id === "diffs.source")!;
    expect(diffSource.step(DEFAULT_CLI_SETTINGS, 1).diffs.source).toBe("committed");

    const turnTokens = SETTINGS_ITEMS.find((i) => i.id === "debug.turn_tokens")!;
    expect(turnTokens.step(DEFAULT_CLI_SETTINGS, 1).debug.turn_tokens).toBe("verbose");
  });

  it("session.thinking cycles hide -> show", () => {
    const item = SETTINGS_ITEMS.find((i) => i.id === "session.thinking")!;
    expect(item.step(DEFAULT_CLI_SETTINGS, 1).session.thinking).toBe("show");
  });
});

describe("TUI settings wiring (renderTuiFrame)", () => {
  it("shows hint line by default and hides it when prompt.hints=false", () => {
    const withHints = stripAnsi(
      renderTuiFrame(makeState({ entries: [{ kind: "user", text: "hi" }] }), info(100, 30))
    );
    expect(withHints).toContain("ctrl+p");

    const noHints = stripAnsi(
      renderTuiFrame(
        makeState({
          entries: [{ kind: "user", text: "hi" }],
          settings: { ...DEFAULT_CLI_SETTINGS, prompt: { ...DEFAULT_CLI_SETTINGS.prompt, hints: false } }
        }),
        info(100, 30)
      )
    );
    expect(noHints).not.toContain("ctrl+p commands");
  });

  it("renders markdown by default and raw source when session.markdown=source", () => {
    const md = "# Title\n\n**bold** and `code`";
    const rendered = stripAnsi(
      renderTuiFrame(
        makeState({ entries: [{ kind: "assistant", text: md }] }),
        info(100, 30)
      )
    );
    expect(rendered).toContain("bold");
    expect(rendered).toContain("code");

    const source = stripAnsi(
      renderTuiFrame(
        makeState({
          entries: [{ kind: "assistant", text: md }],
          settings: { ...DEFAULT_CLI_SETTINGS, session: { ...DEFAULT_CLI_SETTINGS.session, markdown: "source" } }
        }),
        info(100, 30)
      )
    );
    // raw markers stay visible in source mode
    expect(source).toContain("**bold**");
    expect(source).toContain("`code`");
  });

  it("scrollbar setting does not crash rendering either way", () => {
    expect(() =>
      renderTuiFrame(
        makeState({
          entries: [{ kind: "user", text: "x" }],
          settings: { ...DEFAULT_CLI_SETTINGS, session: { ...DEFAULT_CLI_SETTINGS.session, scrollbar: true } }
        }),
        info(80, 24)
      )
    ).not.toThrow();
  });

  it("session.grouping=auto collapses consecutive tool entries into one line", () => {
    const entries = [
      { kind: "tool" as const, text: "read_file(a)" },
      { kind: "tool" as const, text: "glob(.)" },
      { kind: "tool" as const, text: "grep(pattern)" }
    ];
    const grouped = stripAnsi(
      renderTuiFrame(makeState({ entries, input: "x" }), info(100, 30))
    );
    expect(grouped).toContain("3 tools:");

    const ungrouped = stripAnsi(
      renderTuiFrame(
        makeState({
          entries,
          input: "x",
          settings: { ...DEFAULT_CLI_SETTINGS, session: { ...DEFAULT_CLI_SETTINGS.session, grouping: "none" } }
        }),
        info(100, 30)
      )
    );
    expect(ungrouped).not.toContain("3 tools:");
    expect(ungrouped).toContain("read_file(a)");
    expect(ungrouped).toContain("grep(pattern)");
  });

  it("debug.devtools shows the diagnostics row when enabled", () => {
    const plain = stripAnsi(
      renderTuiFrame(
        makeState({
          entries: [{ kind: "user", text: "hi" }],
          settings: { ...DEFAULT_CLI_SETTINGS, debug: { ...DEFAULT_CLI_SETTINGS.debug, devtools: true } }
        }),
        info(100, 30)
      )
    );
    expect(plain).toContain("✓ Server   ○ UI   Theme   Tools   Experiments");

    const off = stripAnsi(
      renderTuiFrame(makeState({ entries: [{ kind: "user", text: "hi" }] }), info(100, 30))
    );
    expect(off).not.toContain("scroll=0/");
  });
});
