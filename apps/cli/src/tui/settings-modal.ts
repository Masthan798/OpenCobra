import type { CliSettings } from "@opencobra/config";

export interface SettingItemDef {
  id: string;
  section: string;
  label: string;
  description: string;
  kind: "enum" | "bool" | "number";
  getDisplay(s: CliSettings): string;
  step(s: CliSettings, dir: -1 | 1): CliSettings;
}

function cycleEnum<T extends string>(current: T, values: readonly T[], dir: -1 | 1): T {
  const idx = values.indexOf(current);
  const next = (idx + dir + values.length) % values.length;
  return values[next]!;
}

/**
 * Complete catalog of TUI settings grouped by section, matching OpenCode's Settings modal.
 */
export const SETTINGS_ITEMS: readonly SettingItemDef[] = [
  {
    id: "theme.name",
    section: "Appearance",
    label: "Theme",
    description: "Color theme used across the interface",
    kind: "enum",
    getDisplay: (s) => `${s.theme.name} ↵`,
    step: (s, d) => ({
      ...s,
      theme: { ...s.theme, name: cycleEnum(s.theme.name, ["dark", "midnight", "emerald"], d) }
    })
  },
  {
    id: "theme.mode",
    section: "Appearance",
    label: "Color mode",
    description: "Follows terminal appearance or locks light/dark mode",
    kind: "enum",
    getDisplay: (s) => s.theme.mode,
    step: (s, d) => ({
      ...s,
      theme: { ...s.theme, mode: cycleEnum(s.theme.mode, ["system", "dark", "light"], d) }
    })
  },
  {
    id: "animations",
    section: "Appearance",
    label: "Animations",
    description: "Enables interface animations",
    kind: "bool",
    getDisplay: (s) => (s.animations ? "on" : "off"),
    step: (s) => ({ ...s, animations: !s.animations })
  },
  {
    id: "cursor.style",
    section: "Appearance",
    label: "Cursor style",
    description: "Terminal cursor shape; default preserves the terminal cursor",
    kind: "enum",
    getDisplay: (s) => s.cursor.style,
    step: (s, d) => ({
      ...s,
      cursor: { ...s.cursor, style: cycleEnum(s.cursor.style, ["default", "block", "underline", "line"], d) }
    })
  },
  {
    id: "cursor.blinking",
    section: "Appearance",
    label: "Cursor blinking",
    description: "Controls cursor blinking; no effect when style is default",
    kind: "bool",
    getDisplay: (s) => (s.cursor.blinking ? "on" : "off"),
    step: (s) => ({ ...s, cursor: { ...s.cursor, blinking: !s.cursor.blinking } })
  },
  {
    id: "session.sidebar",
    section: "Session",
    label: "Sidebar",
    description: "Shows the right context sidebar when space permits or hides it",
    kind: "enum",
    getDisplay: (s) => s.session.sidebar,
    step: (s, d) => ({
      ...s,
      session: { ...s.session, sidebar: cycleEnum(s.session.sidebar, ["auto", "hide"], d) }
    })
  },
  {
    id: "session.scrollbar",
    section: "Session",
    label: "Scrollbar",
    description: "Shows the transcript scrollbar",
    kind: "bool",
    getDisplay: (s) => (s.session.scrollbar ? "on" : "off"),
    step: (s) => ({ ...s, session: { ...s.session, scrollbar: !s.session.scrollbar } })
  },
  {
    id: "session.submit_scroll",
    section: "Session",
    label: "Scroll on send",
    description: "Jumps to latest message on send or keeps scroll position",
    kind: "enum",
    getDisplay: (s) => (s.session.submit_scroll === "bottom" ? "jump to latest" : "keep"),
    step: (s, d) => ({
      ...s,
      session: {
        ...s.session,
        submit_scroll: cycleEnum(s.session.submit_scroll, ["bottom", "keep"], d)
      }
    })
  },
  {
    id: "session.thinking",
    section: "Session",
    label: "Thinking",
    description: "Shows or hides model reasoning by default",
    kind: "enum",
    getDisplay: (s) => s.session.thinking,
    step: (s, d) => ({
      ...s,
      session: { ...s.session, thinking: cycleEnum(s.session.thinking, ["hide", "show"], d) }
    })
  },
  {
    id: "session.grouping",
    section: "Session",
    label: "Grouping",
    description: "Groups related transcript items or renders each separately",
    kind: "enum",
    getDisplay: (s) => s.session.grouping,
    step: (s, d) => ({
      ...s,
      session: { ...s.session, grouping: cycleEnum(s.session.grouping, ["auto", "none"], d) }
    })
  },
  {
    id: "session.markdown",
    section: "Session",
    label: "Markdown",
    description: "Shows rendered Markdown or raw syntax markers",
    kind: "enum",
    getDisplay: (s) => s.session.markdown,
    step: (s, d) => ({
      ...s,
      session: { ...s.session, markdown: cycleEnum(s.session.markdown, ["rendered", "source"], d) }
    })
  },
  {
    id: "session.tps",
    section: "Session",
    label: "TPS",
    description: "Shows output tokens per second in assistant footers",
    kind: "bool",
    getDisplay: (s) => (s.session.tps ? "on" : "off"),
    step: (s) => ({ ...s, session: { ...s.session, tps: !s.session.tps } })
  },
  {
    id: "session.permissions",
    section: "Session",
    label: "Permissions",
    description: "Prompts for tool approvals or auto-accepts inside workspace",
    kind: "enum",
    getDisplay: (s) => s.session.permissions,
    step: (s, d) => ({
      ...s,
      session: {
        ...s.session,
        permissions: cycleEnum(s.session.permissions, ["prompt", "autoaccept"], d)
      }
    })
  },
  {
    id: "tabs.mode",
    section: "Tabs",
    label: "Mode",
    description: "Uses session tabs automatically, always, or never",
    kind: "enum",
    getDisplay: (s) => s.tabs.mode,
    step: (s, d) => ({
      ...s,
      tabs: { ...s.tabs, mode: cycleEnum(s.tabs.mode, ["auto", "on", "off"], d) }
    })
  },
  {
    id: "tabs.scope",
    section: "Tabs",
    label: "Scope",
    description: "Keeps separate tabs per working directory or shares them globally",
    kind: "enum",
    getDisplay: (s) => s.tabs.scope,
    step: (s, d) => ({
      ...s,
      tabs: { ...s.tabs, scope: cycleEnum(s.tabs.scope, ["cwd", "global"], d) }
    })
  },
  {
    id: "tabs.layout",
    section: "Tabs",
    label: "Layout",
    description: "Whether tabs run along the top or down the side",
    kind: "enum",
    getDisplay: (s) => s.tabs.layout,
    step: (s, d) => ({
      ...s,
      tabs: { ...s.tabs, layout: cycleEnum(s.tabs.layout, ["horizontal", "vertical"], d) }
    })
  },
  {
    id: "diffs.source",
    section: "Diffs",
    label: "Scope",
    description: "Initial review scope for /diff (branch, committed, working)",
    kind: "enum",
    getDisplay: (s) => s.diffs.source,
    step: (s, d) => ({
      ...s,
      diffs: { ...s.diffs, source: cycleEnum(s.diffs.source, ["branch", "committed", "working"], d) }
    })
  },
  {
    id: "diffs.tree",
    section: "Diffs",
    label: "File tree",
    description: "Shows the changed-file tree above the patch",
    kind: "bool",
    getDisplay: (s) => (s.diffs.tree ? "on" : "off"),
    step: (s) => ({ ...s, diffs: { ...s.diffs, tree: !s.diffs.tree } })
  },
  {
    id: "diffs.view",
    section: "Diffs",
    label: "Layout",
    description: "Diff view layout (auto, split, or unified)",
    kind: "enum",
    getDisplay: (s) => s.diffs.view,
    step: (s, d) => ({
      ...s,
      diffs: { ...s.diffs, view: cycleEnum(s.diffs.view, ["auto", "split", "unified"], d) }
    })
  },
  {
    id: "diffs.wrap",
    section: "Diffs",
    label: "Wrapping",
    description: "Wraps long diff lines at words or leaves them unwrapped",
    kind: "enum",
    getDisplay: (s) => s.diffs.wrap,
    step: (s, d) => ({
      ...s,
      diffs: { ...s.diffs, wrap: cycleEnum(s.diffs.wrap, ["word", "none"], d) }
    })
  },
  {
    id: "scroll.speed",
    section: "Input",
    label: "Scroll speed",
    description: "Lines scrolled per mouse wheel tick",
    kind: "number",
    getDisplay: (s) => s.scroll.speed.toFixed(2),
    step: (s, d) => ({
      ...s,
      scroll: {
        ...s.scroll,
        speed: Math.max(1, Math.min(10, Math.round(s.scroll.speed + d)))
      }
    })
  },
  {
    id: "scroll.acceleration",
    section: "Input",
    label: "Scroll acceleration",
    description: "Accelerates repeated scrolling; takes precedence over speed",
    kind: "bool",
    getDisplay: (s) => (s.scroll.acceleration ? "on" : "off"),
    step: (s) => ({ ...s, scroll: { ...s.scroll, acceleration: !s.scroll.acceleration } })
  },
  {
    id: "mouse",
    section: "Input",
    label: "Mouse",
    description: "Enables terminal mouse wheel capture",
    kind: "bool",
    getDisplay: (s) => (s.mouse ? "on" : "off"),
    step: (s) => ({ ...s, mouse: !s.mouse })
  },
  {
    id: "prompt.paste",
    section: "Input",
    label: "Large pastes",
    description: "Whether large pastes are summarized or shown in full",
    kind: "enum",
    getDisplay: (s) => s.prompt.paste,
    step: (s, d) => ({
      ...s,
      prompt: { ...s.prompt, paste: cycleEnum(s.prompt.paste, ["compact", "full"], d) }
    })
  },
  {
    id: "prompt.hints",
    section: "Input",
    label: "Shortcut hints",
    description: "Shows agent and command shortcut hints under the prompt input",
    kind: "bool",
    getDisplay: (s) => (s.prompt.hints ? "on" : "off"),
    step: (s) => ({ ...s, prompt: { ...s.prompt, hints: !s.prompt.hints } })
  },
  {
    id: "attention.notifications",
    section: "Alerts",
    label: "Notifications",
    description: "Shows system notifications when a turn completes",
    kind: "bool",
    getDisplay: (s) => (s.attention.notifications ? "on" : "off"),
    step: (s) => ({
      ...s,
      attention: { ...s.attention, notifications: !s.attention.notifications }
    })
  },
  {
    id: "terminal.title",
    section: "Terminal",
    label: "Window title",
    description: "Updates the terminal window title",
    kind: "bool",
    getDisplay: (s) => (s.terminal.title ? "on" : "off"),
    step: (s) => ({ ...s, terminal: { ...s.terminal, title: !s.terminal.title } })
  },
  {
    id: "terminal.copy",
    section: "Terminal",
    label: "Copy behavior",
    description: "Whether selecting text copies it",
    kind: "enum",
    getDisplay: (s) => s.terminal.copy,
    step: (s, d) => ({
      ...s,
      terminal: {
        ...s.terminal,
        copy: cycleEnum(s.terminal.copy, ["manual", "select", "primary", "both"], d)
      }
    })
  },
  {
    id: "debug.devtools",
    section: "Debug",
    label: "Developer tools",
    description: "Shows the diagnostics row above the bottom bar",
    kind: "bool",
    getDisplay: (s) => (s.debug.devtools ? "on" : "off"),
    step: (s) => ({ ...s, debug: { ...s.debug, devtools: !s.debug.devtools } })
  },
  {
    id: "debug.turn_tokens",
    section: "Debug",
    label: "Turn tokens",
    description: "Shows per-turn token usage; verbose includes tool results",
    kind: "enum",
    getDisplay: (s) => (s.debug.turn_tokens === "verbose" ? "verbose" : s.debug.turn_tokens ? "on" : "off"),
    step: (s) => ({
      ...s,
      debug: {
        ...s.debug,
        turn_tokens:
          s.debug.turn_tokens === true ? "verbose" : s.debug.turn_tokens === "verbose" ? false : true
      }
    })
  }
];

/**
 * Filters `SETTINGS_ITEMS` by search query.
 */
export function filterSettingsItems(query: string): SettingItemDef[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...SETTINGS_ITEMS];
  return SETTINGS_ITEMS.filter(
    (item) =>
      item.label.toLowerCase().includes(q) ||
      item.section.toLowerCase().includes(q) ||
      item.description.toLowerCase().includes(q)
  );
}
