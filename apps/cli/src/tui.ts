import { execSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import {
  loadCliSettings,
  saveCliSettings,
  type CliSettings
} from "@opencobra/config";
import { AgentHarness, compactMessages } from "@opencobra/core";
import type { ApprovalHandler } from "@opencobra/permissions";
import type { AgentEvent, ProviderId } from "@opencobra/protocol";
import { discoverSkills } from "@opencobra/skills";
import { createDefaultToolRegistry } from "@opencobra/tools";
import type { CliOptions } from "./args.js";
import { buildWorkspaceSystemPrompt, expandFileMentions } from "./context.js";
import { openPostgresStore } from "./db-cmd.js";
import {
  collectProviderTargets,
  fetchAndFormatModels,
  saveActiveModel,
  type SelectableModel
} from "./models-cmd.js";
import type { ResolvedProviderSettings } from "./provider-cmd.js";
import { createCliProviders } from "./runner.js";
import {
  filterSettingsItems,
  type SettingItemDef
} from "./settings-modal.js";
import { filterSlashCommands, SLASH_COMMANDS } from "./slash-commands.js";

export type AgentMode = "Build" | "Plan";
export type TuiTheme = "dark" | "midnight" | "emerald";

const THEMES: Record<TuiTheme, { build: string; plan: string; select: string }> = {
  dark: { build: "\x1b[38;5;75m", plan: "\x1b[38;5;214m", select: "\x1b[48;5;24m" },
  midnight: { build: "\x1b[38;5;111m", plan: "\x1b[38;5;177m", select: "\x1b[48;5;54m" },
  emerald: { build: "\x1b[38;5;78m", plan: "\x1b[38;5;220m", select: "\x1b[48;5;22m" }
};

export interface TuiEntry {
  kind: "user" | "assistant" | "tool" | "error" | "info";
  text: string;
  meta?: string;
}

export interface TuiTabSummary {
  id: string;
  title: string;
  isActive: boolean;
  isWorking: boolean;
}

export interface TuiState {
  mode: AgentMode;
  theme?: TuiTheme;
  sessionTitle: string;
  tabs?: TuiTabSummary[];
  input: string;
  cursorPos: number;
  entries: TuiEntry[];
  streamingText: string;
  isStreaming: boolean;
  showSidebar: boolean;
  scrollOffset: number;
  tokensIn: number;
  tokensOut: number;
  tokensCached?: number;
  modifiedFiles: string[];
  slashSelected: number;
  pendingApproval?:
    | {
        toolName: string;
        riskLevel: string;
        reason: string;
        resolve: (approved: boolean) => void;
      }
    | undefined;
  overlay?:
    | { type: "commands"; selected: number }
    | {
        type: "models";
        items: SelectableModel[];
        selected: number;
        query: string;
        loading: boolean;
        error?: string;
      }
    | {
        type: "sessions";
        items: Array<{ id: string; title: string; model: string; messageCount: number }>;
        selected: number;
        loading: boolean;
        error?: string;
      }
    | {
        type: "skills";
        items: Array<{ name: string; description: string; file: string }>;
        selected: number;
        query: string;
      }
    | {
        type: "settings";
        selected: number;
        query: string;
      }
    | undefined;
  settings?: CliSettings;
}

const ANSI = {
  altOn: "\x1b[?1049h",
  altOff: "\x1b[?1049l",
  bracketPasteOn: "\x1b[?2004h",
  bracketPasteOff: "\x1b[?2004l",
  mouseOn: "\x1b[?1000h\x1b[?1006h",
  mouseOff: "\x1b[?1006l\x1b[?1000l",
  hideCursor: "\x1b[?25l",
  showCursor: "\x1b[?25h",
  cursorBlock: "\x1b[2 q",
  cursorUnderline: "\x1b[4 q",
  cursorLine: "\x1b[6 q",
  cursorDefault: "\x1b[0 q",
  cursorBlinkOn: "\x1b[?12h",
  cursorBlinkOff: "\x1b[?12l",
  home: "\x1b[H",
  clearEol: "\x1b[K",
  clear: "\x1b[2J\x1b[H",
  reset: "\x1b[0m",
  fgReset: "\x1b[39m",
  bold: "\x1b[1m",
  boldOff: "\x1b[22m",
  dim: "\x1b[2m",
  gray: "\x1b[38;5;244m",
  white: "\x1b[38;5;255m",
  blue: "\x1b[38;5;75m",
  amber: "\x1b[38;5;214m",
  green: "\x1b[38;5;114m",
  purple: "\x1b[38;5;141m",
  red: "\x1b[38;5;203m",
  bgPanel: "\x1b[48;5;235m",
  bgCard: "\x1b[48;5;235m",
  bgSelect: "\x1b[48;5;24m"
};

export interface TabHitbox {
  index: number;
  startCol: number;
  endCol: number;
  closeCol: number;
}

const lastTabHitboxes: TabHitbox[] = [];
let lastNewBtnStartCol = 9999;
let lastNewBtnEndCol = 9999;
let lastJumpRow = -1;
let lastJumpStartCol = 9999;
let lastJumpEndCol = 9999;

function renderTabStrip(
  state: TuiState,
  cols: number,
  accent: string
): string | undefined {
  lastTabHitboxes.length = 0;
  const tabMode = state.settings?.tabs.mode ?? "auto";
  if (tabMode === "off") return undefined;

  const tabs: TuiTabSummary[] =
    state.tabs && state.tabs.length > 0
      ? state.tabs
      : [
          {
            id: "current",
            title: state.sessionTitle || "New session",
            isActive: true,
            isWorking: state.isStreaming
          }
        ];

  const showNumbers = state.settings?.tabs.indicators === "numbers";
  const newBtn = `${ANSI.bgCard}${ANSI.white}${ANSI.bold} + ${ANSI.reset}`;
  const newBtnLen = visibleLength(newBtn);
  const maxTabsWidth = Math.max(20, cols - newBtnLen - 4);

  const renderedTabs: string[] = [];
  let usedWidth = 0;
  let cursorCol = 2; // 1-based column after leading space

  for (let i = 0; i < tabs.length; i += 1) {
    const t = tabs[i]!;
    const labelRaw = (t.title || "New session").slice(0, 20);
    const prefix = showNumbers ? `${i + 1} ` : t.isWorking ? "● " : "";
    const tabPlain = ` ${prefix}${labelRaw} × `;
    if (usedWidth + tabPlain.length > maxTabsWidth) break;

    const closeCol = cursorCol + tabPlain.length - 2;
    lastTabHitboxes.push({
      index: i,
      startCol: cursorCol,
      endCol: cursorCol + tabPlain.length - 1,
      closeCol
    });
    cursorCol += tabPlain.length + 1;

    const tabStyled = t.isActive
      ? `${ANSI.bgCard}${t.isWorking ? accent : ANSI.white}${ANSI.bold} ${prefix}${ANSI.white}${labelRaw} ${ANSI.gray}× ${ANSI.reset}`
      : `${t.isWorking ? accent : ANSI.gray} ${prefix}${labelRaw} × ${ANSI.reset}`;
    renderedTabs.push(tabStyled);
    usedWidth += tabPlain.length + 1;
  }

  lastNewBtnStartCol = cursorCol;
  lastNewBtnEndCol = cursorCol + newBtnLen - 1;
  return ` ${renderedTabs.join(" ")} ${newBtn}`;
}

function renderModelModal(
  overlay: Extract<NonNullable<TuiState["overlay"]>, { type: "models" }>,
  currentModel: string,
  accent: string,
  width: number
): string[] {
  const modalW = Math.max(44, width - 2);
  const rows: string[] = [];
  const bg = ANSI.bgCard;

  rows.push(`${bg}${padRight("", modalW)}${ANSI.reset}`);
  const searchLeft = overlay.query
    ? `  ${ANSI.white}${overlay.query}\x1b[7m \x1b[27m${ANSI.fgReset}`
    : `  \x1b[7mS\x1b[27m${ANSI.gray}earch models${ANSI.fgReset}`;
  const escRight = `${ANSI.gray}esc  ${ANSI.fgReset}`;
  const searchGap = Math.max(1, modalW - visibleLength(searchLeft) - visibleLength(escRight));
  rows.push(`${bg}${searchLeft}${" ".repeat(searchGap)}${escRight}${ANSI.reset}`);
  rows.push(`${bg}${padRight("", modalW)}${ANSI.reset}`);

  if (overlay.loading) {
    rows.push(`${bg}${padRight(`  ${ANSI.gray}Fetching models...`, modalW)}${ANSI.reset}`);
  } else if (overlay.error) {
    rows.push(`${bg}${padRight(`  ${ANSI.red}${overlay.error}`, modalW)}${ANSI.reset}`);
  } else {
    const q = overlay.query.trim().toLowerCase();
    const filtered = q
      ? overlay.items.filter(
          (m) =>
            m.modelId.toLowerCase().includes(q) ||
            m.providerName.toLowerCase().includes(q)
        )
      : overlay.items;

    if (filtered.length === 0) {
      rows.push(`${bg}${padRight(`  ${ANSI.gray}No matching models`, modalW)}${ANSI.reset}`);
    } else {
      const clamped = Math.max(0, Math.min(overlay.selected, filtered.length - 1));
      const maxItems = 10;
      const start = Math.max(0, Math.min(clamped - 4, filtered.length - maxItems));
      const visible = filtered.slice(start, start + maxItems);
      let lastProvider = "";

      visible.forEach((m, idx) => {
        const globalIdx = start + idx;
        if (m.providerName !== lastProvider) {
          lastProvider = m.providerName;
          rows.push(`${bg}${padRight(`  ${ANSI.gray}${m.providerName}`, modalW)}${ANSI.reset}`);
        }
        const isSel = globalIdx === clamped;
        const isCur = m.modelId === currentModel;
        const rowBg = isSel ? ANSI.bgSelect : bg;
        const prefix = isSel ? `${accent}┃${rowBg} ` : isCur ? ` ${accent}•${rowBg}` : "  ";
        const labelColor = isSel ? `${ANSI.white}${ANSI.bold}` : ANSI.white;
        const line = `${prefix}${labelColor}${m.modelId}${ANSI.boldOff}`;
        rows.push(`${rowBg}${padRight(line, modalW)}${ANSI.reset}`);
      });
    }
  }

  rows.push(`${bg}${padRight("", modalW)}${ANSI.reset}`);
  const footer = `  ${ANSI.white}enter${ANSI.gray} select   ${ANSI.white}↑/↓${ANSI.gray} navigate   ${ANSI.white}type${ANSI.gray} search`;
  rows.push(`${bg}${padRight(footer, modalW)}${ANSI.reset}`);
  return rows.map((r) => ` ${r}`);
}

function renderSkillsModal(
  overlay: Extract<NonNullable<TuiState["overlay"]>, { type: "skills" }>,
  accent: string,
  width: number
): string[] {
  const modalW = Math.max(52, width - 2);
  const rows: string[] = [];
  const bg = ANSI.bgCard;

  rows.push(`${bg}${padRight("", modalW)}${ANSI.reset}`);
  const titleLeft = `  ${ANSI.bold}${ANSI.white}Skills${ANSI.boldOff}`;
  const escRight = `${ANSI.gray}esc  ${ANSI.fgReset}`;
  const titleGap = Math.max(1, modalW - visibleLength(titleLeft) - visibleLength(escRight));
  rows.push(`${bg}${titleLeft}${" ".repeat(titleGap)}${escRight}${ANSI.reset}`);
  rows.push(`${bg}${padRight("", modalW)}${ANSI.reset}`);

  const searchLine = overlay.query
    ? `  ${ANSI.white}${overlay.query}\x1b[7m \x1b[27m${ANSI.fgReset}`
    : `  \x1b[7mS\x1b[27m${ANSI.gray}earch${ANSI.fgReset}`;
  rows.push(`${bg}${padRight(searchLine, modalW)}${ANSI.reset}`);
  rows.push(`${bg}${padRight("", modalW)}${ANSI.reset}`);

  const q = overlay.query.trim().toLowerCase();
  const filtered = q
    ? overlay.items.filter(
        (s) =>
          s.name.toLowerCase().includes(q) ||
          s.description.toLowerCase().includes(q)
      )
    : overlay.items;

  if (filtered.length === 0) {
    rows.push(`${bg}${padRight(`  ${ANSI.gray}No matching skills`, modalW)}${ANSI.reset}`);
  } else {
    const clamped = Math.max(0, Math.min(overlay.selected, filtered.length - 1));
    const maxItems = 10;
    const start = Math.max(0, Math.min(clamped - 4, filtered.length - maxItems));
    const visible = filtered.slice(start, start + maxItems);
    const nameCol = 28;
    const descCol = Math.max(14, modalW - nameCol - 6);

    visible.forEach((s, idx) => {
      const globalIdx = start + idx;
      const isSel = globalIdx === clamped;
      const rowBg = isSel ? ANSI.bgSelect : bg;
      const prefix = isSel ? `${accent}┃${rowBg} ` : "  ";
      const nameTxt = s.name.slice(0, nameCol).padEnd(nameCol);
      const descTxt = s.description.slice(0, descCol);
      const nameColor = isSel ? `${ANSI.white}${ANSI.bold}` : ANSI.white;
      const descColor = isSel ? ANSI.white : ANSI.gray;
      const line = `${prefix}${nameColor}${nameTxt}${ANSI.boldOff} ${descColor}${descTxt}`;
      rows.push(`${rowBg}${padRight(line, modalW)}${ANSI.reset}`);
    });

    const selectedSkill = filtered[clamped];
    if (selectedSkill) {
      rows.push(`${bg}${padRight("", modalW)}${ANSI.reset}`);
      for (const dl of wrapText(selectedSkill.description, modalW - 4).slice(0, 4)) {
        rows.push(`${bg}${padRight(`  ${ANSI.gray}${dl}`, modalW)}${ANSI.reset}`);
      }
    }
  }

  rows.push(`${bg}${padRight("", modalW)}${ANSI.reset}`);
  const footer = `  ${ANSI.white}enter${ANSI.gray} insert   ${ANSI.white}↑/↓${ANSI.gray} navigate   ${ANSI.white}type${ANSI.gray} search`;
  rows.push(`${bg}${padRight(footer, modalW)}${ANSI.reset}`);
  return rows.map((r) => ` ${r}`);
}

function renderSettingsModal(
  overlay: Extract<NonNullable<TuiState["overlay"]>, { type: "settings" }>,
  settings: CliSettings,
  accent: string,
  width: number
): string[] {
  const modalW = Math.max(52, width - 2);
  const rows: string[] = [];
  const bg = ANSI.bgCard;

  rows.push(`${bg}${padRight("", modalW)}${ANSI.reset}`);
  const searchLeft = overlay.query
    ? `  ${ANSI.white}${overlay.query}\x1b[7m \x1b[27m${ANSI.fgReset}`
    : `  \x1b[7mS\x1b[27m${ANSI.gray}earch settings${ANSI.fgReset}`;
  const escRight = `${ANSI.gray}esc  ${ANSI.fgReset}`;
  const searchGap = Math.max(1, modalW - visibleLength(searchLeft) - visibleLength(escRight));
  rows.push(`${bg}${searchLeft}${" ".repeat(searchGap)}${escRight}${ANSI.reset}`);
  rows.push(`${bg}${padRight("", modalW)}${ANSI.reset}`);

  const filtered: SettingItemDef[] = filterSettingsItems(overlay.query);
  if (filtered.length === 0) {
    rows.push(`${bg}${padRight(`  ${ANSI.gray}No matching settings`, modalW)}${ANSI.reset}`);
  } else {
    const clamped = Math.max(0, Math.min(overlay.selected, filtered.length - 1));
    const maxItems = 10;
    const start = Math.max(0, Math.min(clamped - 4, filtered.length - maxItems));
    const visible = filtered.slice(start, start + maxItems);
    let lastSection = "";

    visible.forEach((item, idx) => {
      const globalIdx = start + idx;
      if (item.section !== lastSection) {
        if (lastSection !== "") {
          rows.push(`${bg}${padRight("", modalW)}${ANSI.reset}`);
        }
        lastSection = item.section;
        rows.push(`${bg}${padRight(`  ${ANSI.gray}${item.section}`, modalW)}${ANSI.reset}`);
      }
      const isSel = globalIdx === clamped;
      const rowBg = isSel ? ANSI.bgSelect : bg;
      const prefix = isSel ? `${accent}┃${rowBg} ` : "  ";
      const valRaw = item.getDisplay(settings);
      const valDisplay =
        isSel && item.kind === "enum" && !valRaw.includes("↵")
          ? `< ${valRaw} >`
          : valRaw;
      const leftPart = `${prefix}${isSel ? `${ANSI.white}${ANSI.bold}` : ANSI.white}${item.label}${ANSI.boldOff}`;
      const rightPart = `${isSel ? ANSI.white : ANSI.gray}${valDisplay}  ${ANSI.fgReset}`;
      const gap = Math.max(1, modalW - visibleLength(leftPart) - visibleLength(rightPart));
      rows.push(`${rowBg}${leftPart}${" ".repeat(gap)}${rightPart}${ANSI.reset}`);
    });

    const activeItem = filtered[clamped];
    if (activeItem) {
      rows.push(`${bg}${padRight("", modalW)}${ANSI.reset}`);
      rows.push(`${bg}${padRight(`  ${ANSI.gray}${activeItem.description}`, modalW)}${ANSI.reset}`);
    }
  }

  rows.push(`${bg}${padRight("", modalW)}${ANSI.reset}`);
  return rows.map((r) => ` ${r}`);
}

function renderSlashDropdown(
  input: string,
  selected: number,
  width: number
): string[] {
  const matches = filterSlashCommands(input);
  if (matches.length === 0) return [];

  const maxVisible = 10;
  const clamped = Math.max(0, Math.min(selected, matches.length - 1));
  const start = Math.max(
    0,
    Math.min(clamped - Math.floor(maxVisible / 2), matches.length - maxVisible)
  );
  const windowItems = matches.slice(start, start + maxVisible);

  return windowItems.map((item, idx) => {
    const isSel = start + idx === clamped;
    const bg = isSel ? ANSI.bgSelect : ANSI.bgCard;
    const cmdColor = isSel ? `${ANSI.white}${ANSI.bold}` : ANSI.white;
    const descColor = isSel ? ANSI.white : ANSI.gray;
    const line = `  ${cmdColor}${item.cmd.padEnd(14)}${ANSI.boldOff}${descColor}${item.desc.slice(0, Math.max(10, width - 18))}`;
    return `${bg}${padRight(line, width)}${ANSI.reset}`;
  });
}

function getGitBranch(cwd: string): string | undefined {
  try {
    return execSync("git rev-parse --abbrev-ref HEAD", {
      cwd,
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 1500
    })
      .toString("utf8")
      .trim();
  } catch {
    return undefined;
  }
}

/**
 * Best-effort cross-platform OS notification for `attention.notifications`.
 * Failures are silently ignored — notifications never break the TUI.
 */
function notifyOs(message: string): void {
  try {
    if (process.platform === "win32") {
      execSync(
        `powershell -NoProfile -NonInteractive -Command "$null = [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime]; Write-Output '${message.replace(/'/g, "''")}'"`,
        { stdio: "ignore", timeout: 3000 }
      );
    } else if (process.platform === "darwin") {
      execSync(
        `osascript -e 'display notification "${message.replace(/"/g, '\\"')}" with title "OpenCobra"'`,
        { stdio: "ignore", timeout: 3000 }
      );
    } else {
      execSync(`notify-send OpenCobra "${message.replace(/"/g, '\\"')}"`, {
        stdio: "ignore",
        timeout: 3000
      });
    }
  } catch {
    // No notification backend available: ignore.
  }
}

/**
 * Pure layout helper returning wrapped lines for a given width.
 */
export function wrapText(text: string, width: number): string[] {
  const safeWidth = Math.max(10, width);
  const out: string[] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    if (rawLine.length === 0) {
      out.push("");
      continue;
    }
    let idx = 0;
    while (idx < rawLine.length) {
      out.push(rawLine.slice(idx, idx + safeWidth));
      idx += safeWidth;
    }
  }
  return out;
}

function visibleLength(text: string): number {
  return text.replace(/\x1b\[[0-9;]*m/g, "").length;
}

function padRight(text: string, width: number): string {
  const diff = Math.max(0, width - visibleLength(text));
  return text + " ".repeat(diff);
}

function cardLine(bar: string, content: string, innerWidth: number): string {
  // 1-col black gap between the left accent bar and the dark card surface
  return `${bar} ${ANSI.bgCard}${padRight(content, innerWidth)}${ANSI.reset}`;
}

function renderInputWithCursor(input: string, cursorPos: number, placeholder: string): string {
  if (!input) {
    return `  \x1b[7m${placeholder[0] ?? " "}\x1b[27m${ANSI.gray}${placeholder.slice(1)}${ANSI.fgReset}`;
  }
  const pos = Math.max(0, Math.min(cursorPos, input.length));
  const before = input.slice(0, pos);
  const at = input[pos] ?? " ";
  const after = input.slice(pos + 1);
  return `  ${ANSI.white}${before}\x1b[7m${at}\x1b[27m${after}${ANSI.fgReset}`;
}

function formatMarkdownLines(text: string, width: number): string[] {
  const out: string[] = [];
  let inCodeBlock = false;
  for (const rawLine of text.split(/\r?\n/)) {
    if (rawLine.trimStart().startsWith("```")) {
      inCodeBlock = !inCodeBlock;
      out.push(`  ${ANSI.gray}${"─".repeat(Math.min(48, Math.max(12, width - 6)))}${ANSI.reset}`);
      continue;
    }
    for (const wl of wrapText(rawLine, width - 4)) {
      if (inCodeBlock) {
        out.push(`  ${ANSI.bgCard}${padRight(` ${ANSI.green}${wl}${ANSI.fgReset}`, width - 4)}${ANSI.reset}`);
      } else {
        out.push(`  ${ANSI.white}${formatMarkdownLine(wl)}${ANSI.reset}`);
      }
    }
  }
  return out;
}
function formatMarkdownLine(line: string): string {
  const trimmed = line.trimStart();
  if (/^#{1,6}\s+/.test(trimmed)) {
    return `${ANSI.purple}${ANSI.bold}${line}${ANSI.reset}`;
  }
  const bulletMatch = /^(\s*)([-*]|\d+\.)(\s+)(.*)$/.exec(line);
  let formatted = line;
  if (bulletMatch) {
    formatted = `${bulletMatch[1]}${ANSI.amber}${bulletMatch[2]}${ANSI.white}${bulletMatch[3]}${bulletMatch[4]}`;
  }
  return formatted
    .replace(/\*\*([^*]+)\*\*/g, `${ANSI.bold}${ANSI.white}$1${ANSI.boldOff}`)
    .replace(/`([^`]+)`/g, `${ANSI.green}$1${ANSI.white}`);
}

function finalizeFrame(lines: string[], cols: number, rows: number): string {
  const out: string[] = [];
  for (let i = 0; i < rows; i += 1) {
    const raw = lines[i] ?? "";
    // Never exceed cols - 1 to prevent Windows Terminal auto-wrap scrolling
    const visible = visibleLength(raw);
    const safe = visible >= cols ? raw : raw;
    out.push(`${safe}${ANSI.clearEol}`);
  }
  return `${ANSI.home}${out.join("\n")}`;
}

/**
 * Renders the current `TuiState` into a terminal frame string.
 */
export function renderTuiFrame(
  state: TuiState,
  info: {
    workspaceLabel: string;
    provider: string;
    model: string;
    dbConnected: boolean;
    cols: number;
    rows: number;
  }
): string {
  const cols = Math.max(60, info.cols);
  const rows = Math.max(16, info.rows);
  const themeColors = THEMES[state.theme ?? "dark"];
  const accent = state.mode === "Build" ? themeColors.build : themeColors.plan;
  const bar = `${accent}┃${ANSI.reset}`;
  const isHome =
    state.entries.length === 0 &&
    !state.isStreaming &&
    !state.overlay &&
    !state.input.startsWith("/");

  const lines: string[] = [];

  // Top session tab strip
  const tabStrip = renderTabStrip(state, cols, accent);
  if (tabStrip !== undefined) {
    lines.push(tabStrip);
  }

  if (isHome) {
    const g = ANSI.gray;
    const w = ANSI.white + ANSI.bold;
    const d = "\x1b[38;5;238m";
    const r = ANSI.reset;
    const logo = [
      `${g}█▀▀█ █▀▀█ █▀▀█ █▀▀▄${r} ${w}█▀▀█ █▀▀█ █▀▀▄ █▀▀█ █▀▀█${r}`,
      `${g}█${d}▄▄${g}█ █${d}▄▄${g}█ █▀▀▀ █  █${r} ${w}█${d}▄▄▄${w} █${d}▄▄${w}█ █▀▀▄ █▄▄▀ █▄▄█${r}`,
      `${g}▀▀▀▀ █▀▀▀ ▀▀▀▀ ▀  ▀${r} ${w}▀▀▀▀ ▀▀▀▀ ▀▀▀  ▀ ▀▀ ▀  ▀${r}`
    ];
    const boxWidth = Math.min(82, cols - 6);
    const innerWidth = boxWidth - 2;
    const leftPad = " ".repeat(Math.max(0, Math.floor((cols - boxWidth) / 2)));
    const topPad = Math.max(2, Math.floor((rows - 16) / 2));

    for (let i = 0; i < topPad; i += 1) lines.push("");

    for (const l of logo) {
      const logoPad = " ".repeat(Math.max(0, Math.floor((cols - visibleLength(l)) / 2)));
      lines.push(`${logoPad}${l}`);
    }
    lines.push("");

    const promptText = renderInputWithCursor(
      state.input,
      state.cursorPos,
      'Ask anything... "Fix a TODO in the codebase"'
    );
    lines.push(`${leftPad}${cardLine(bar, "", innerWidth)}`);
    lines.push(`${leftPad}${cardLine(bar, promptText, innerWidth)}`);
    lines.push(`${leftPad}${cardLine(bar, "", innerWidth)}`);
    const modeLine = `  ${accent}${state.mode}${ANSI.gray} · ${ANSI.white}${info.model} ${ANSI.gray}${info.provider}${ANSI.fgReset}`;
    lines.push(`${leftPad}${cardLine(bar, modeLine, innerWidth)}`);
    lines.push(`${leftPad}${cardLine(bar, "", innerWidth)}`);

    const hintsPlain = "shift+tab agents   ctrl+p commands";
    const hintsColored = `${ANSI.white}shift+tab ${ANSI.gray}agents   ${ANSI.white}ctrl+p ${ANSI.gray}commands${ANSI.reset}`;
    const showHints = state.settings?.prompt.hints !== false;
    const wsGap = Math.max(
      1,
      boxWidth - info.workspaceLabel.length - (showHints ? hintsPlain.length : 0)
    );
    lines.push(
      showHints
        ? `${leftPad}${ANSI.gray}${info.workspaceLabel}${" ".repeat(wsGap)}${hintsColored}`
        : `${leftPad}${ANSI.gray}${info.workspaceLabel}`
    );

    while (lines.length < rows - 1) lines.push("");
    const dbDot = info.dbConnected ? `${ANSI.green}● postgres${ANSI.reset}` : `${ANSI.gray}○ memory${ANSI.reset}`;
    const leftStatus = ` ${dbDot}  ${ANSI.gray}/model  /help${ANSI.reset}`;
    const ver = `${ANSI.gray}v0.1.0${ANSI.reset} `;
    const statusGap = Math.max(1, cols - visibleLength(leftStatus) - visibleLength(ver) - 1);
    lines.push(`${leftStatus}${" ".repeat(statusGap)}${ver}`);
    return finalizeFrame(lines, cols, rows);
  }
  // Split-pane active session view
  const sidebarWidth = state.showSidebar && cols >= 96 ? Math.min(34, Math.floor(cols * 0.28)) : 0;
  const mainWidth = sidebarWidth > 0 ? cols - sidebarWidth - 4 : cols - 2;
  const inputRows = 7;
  const bodyRows = Math.max(4, rows - inputRows - 2);

  const mainLines: string[] = [];
  // session.grouping: "auto" collapses runs of consecutive tool entries into
  // a single grouped line; "none" renders each item separately.
  const groupTools = state.settings?.session.grouping !== "none";
  let pendingToolRun: string[] = [];
  const flushToolRun = () => {
    if (pendingToolRun.length === 0) return;
    if (groupTools && pendingToolRun.length > 1) {
      mainLines.push(
        `${ANSI.gray}  ⚙ ${pendingToolRun.length} tools: ${pendingToolRun[0]!.slice(0, Math.max(10, mainWidth - pendingToolRun.length - 18))}${ANSI.reset}`
      );
    } else {
      for (const t of pendingToolRun) {
        mainLines.push(`${ANSI.gray}  ⚙ ${t.slice(0, mainWidth - 5)}${ANSI.reset}`);
      }
    }
    pendingToolRun = [];
  };

  for (const entry of state.entries) {
    if (entry.kind === "user") {
      flushToolRun();
      mainLines.push(cardLine(bar, "", mainWidth - 2));
      for (const wl of wrapText(entry.text, mainWidth - 6)) {
        mainLines.push(cardLine(bar, `  ${ANSI.white}${wl}${ANSI.fgReset}`, mainWidth - 2));
      }
      mainLines.push(cardLine(bar, "", mainWidth - 2));
      mainLines.push("");
    } else if (entry.kind === "tool") {
      if (groupTools) {
        pendingToolRun.push(entry.text);
      } else {
        mainLines.push(`${ANSI.gray}  ⚙ ${entry.text.slice(0, mainWidth - 5)}${ANSI.reset}`);
      }
    } else if (entry.kind === "error") {
      flushToolRun();
      for (const wl of wrapText(entry.text, mainWidth - 4)) {
        mainLines.push(`  ${ANSI.red}${wl}${ANSI.reset}`);
      }
      mainLines.push("");
    } else if (entry.kind === "info") {
      flushToolRun();
      for (const wl of wrapText(entry.text, mainWidth - 4)) {
        mainLines.push(`  ${ANSI.blue}${wl}${ANSI.reset}`);
      }
      mainLines.push("");
    } else {
      flushToolRun();
      // session.markdown: "rendered" styles markdown; "source" prints raw text.
      if (state.settings?.session.markdown === "source") {
        for (const wl of wrapText(entry.text, mainWidth - 4)) {
          mainLines.push(`  ${ANSI.white}${wl}${ANSI.fgReset}`);
        }
      } else {
        for (const fl of formatMarkdownLines(entry.text, mainWidth)) {
          mainLines.push(fl);
        }
      }
      if (entry.meta) {
        mainLines.push(`  ${ANSI.gray}${entry.meta}${ANSI.reset}`);
      }
      mainLines.push("");
    }
  }
  flushToolRun();

  if (state.streamingText) {
    if (state.settings?.session.markdown === "source") {
      for (const wl of wrapText(state.streamingText, mainWidth - 4)) {
        mainLines.push(`  ${ANSI.white}${wl}${ANSI.fgReset}`);
      }
    } else {
      for (const fl of formatMarkdownLines(state.streamingText, mainWidth)) {
        mainLines.push(fl);
      }
    }
  } else if (state.isStreaming) {
    // animations: animated dots while enabled; a static marker otherwise.
    if (state.settings?.animations !== false) {
      const frame = Math.floor(Date.now() / 400) % 4;
      const dots = ".".repeat(frame + 1);
      mainLines.push(`  ${accent}Thinking${dots}${ANSI.reset}`);
    } else {
      mainLines.push(`  ${accent}Thinking…${ANSI.reset}`);
    }
  }

  if (state.overlay?.type === "commands") {
    mainLines.push("");
    mainLines.push(`  ${ANSI.bold}${ANSI.white}Command Palette (Esc to close):${ANSI.reset}`);
    SLASH_COMMANDS.slice(0, 12).forEach((c, idx) => {
      const sel = idx === state.overlay?.selected ? `${accent}▶ ` : "  ";
      mainLines.push(`  ${sel}${ANSI.white}${c.cmd.padEnd(13)}${ANSI.gray}${c.desc}${ANSI.reset}`);
    });
  } else if (state.overlay?.type === "sessions") {
    mainLines.push("");
    mainLines.push(`  ${ANSI.bold}${ANSI.white}Resume Session (↑/↓ + Enter, Esc to close):${ANSI.reset}`);
    if (state.overlay.loading) {
      mainLines.push(`  ${ANSI.gray}Loading sessions...${ANSI.reset}`);
    } else if (state.overlay.error) {
      mainLines.push(`  ${ANSI.red}${state.overlay.error}${ANSI.reset}`);
    } else if (state.overlay.items.length === 0) {
      mainLines.push(`  ${ANSI.gray}No saved sessions for this workspace.${ANSI.reset}`);
    } else {
      state.overlay.items.slice(0, 12).forEach((s, idx) => {
        const sel = idx === state.overlay?.selected ? `${accent}▶ ` : "  ";
        mainLines.push(
          `  ${sel}${ANSI.white}${s.title.padEnd(28)} ${ANSI.gray}${s.model} (${s.messageCount} msgs)${ANSI.reset}`
        );
      });
    }
  }

  const modalRows =
    state.overlay?.type === "models"
      ? renderModelModal(state.overlay, info.model, accent, mainWidth)
      : state.overlay?.type === "skills"
        ? renderSkillsModal(state.overlay, accent, mainWidth)
        : state.overlay?.type === "settings" && state.settings
          ? renderSettingsModal(state.overlay, state.settings, accent, mainWidth)
          : !state.overlay
            ? renderSlashDropdown(state.input, state.slashSelected, mainWidth)
            : [];
  const effectiveBodyRows = Math.max(2, bodyRows - modalRows.length);

  const maxScroll = Math.max(0, mainLines.length - effectiveBodyRows);
  const clampedScroll = Math.min(state.scrollOffset, maxScroll);
  const startIdx = Math.max(0, mainLines.length - effectiveBodyRows - clampedScroll);
  const visibleMain = mainLines.slice(startIdx, startIdx + effectiveBodyRows);
  while (visibleMain.length < effectiveBodyRows) visibleMain.push("");
  // session.scrollbar: show a scroll-position indicator when enabled and
  // the transcript overflows the viewport.
  if (state.settings?.session.scrollbar && maxScroll > 0) {
    const thumbRows = Math.max(
      1,
      Math.round((effectiveBodyRows / (mainLines.length || 1)) * effectiveBodyRows)
    );
    const trackPos = Math.min(
      effectiveBodyRows - 1,
      Math.round((clampedScroll / maxScroll) * (effectiveBodyRows - 1))
    );
    for (let r = 0; r < effectiveBodyRows; r += 1) {
      const inThumb = r >= trackPos && r < trackPos + thumbRows;
      if (inThumb) {
        const row = visibleMain[r] ?? "";
        visibleMain[r] = `${row.slice(0, Math.max(0, row.length))}${row ? "" : ""}${
          row.endsWith(ANSI.reset) ? "" : ANSI.reset
        }${" ".repeat(Math.max(0, mainWidth - visibleLength(row)))}${ANSI.gray}│${ANSI.reset}`;
      }
    }
  }
  for (const row of modalRows) {
    visibleMain.push(row);
  }

  const sideLines: string[] = [];
  if (sidebarWidth > 0) {
    const totalTok = state.tokensIn + state.tokensOut;
    const usedPct = Math.min(100, Math.round((totalTok / 128_000) * 100));
    const cachedTok = state.tokensCached ?? 0;
    const cachedPct = state.tokensIn > 0 ? Math.min(100, Math.round((cachedTok / state.tokensIn) * 100)) : 0;

    sideLines.push(`${ANSI.bold}${ANSI.white}${(state.sessionTitle || "New session").slice(0, sidebarWidth)}${ANSI.reset}`);
    sideLines.push(`${ANSI.gray}Provider: ${info.provider}${ANSI.reset}`);
    sideLines.push(`${ANSI.gray}Model:    ${info.model.slice(0, sidebarWidth - 10)}${ANSI.reset}`);
    sideLines.push("");
    sideLines.push(`${ANSI.bold}${ANSI.white}Context${ANSI.reset}`);
    sideLines.push(`${ANSI.gray}${totalTok.toLocaleString()} tokens${ANSI.reset}`);
    sideLines.push(`${ANSI.gray}${usedPct}% used${ANSI.reset}`);
    sideLines.push(`${ANSI.gray}${cachedPct}% cached${ANSI.reset}`);
    sideLines.push(
      info.dbConnected
        ? `${ANSI.green}● postgres${ANSI.reset} ${ANSI.gray}Connected${ANSI.reset}`
        : `${ANSI.gray}○ memory   Local${ANSI.reset}`
    );
    sideLines.push("");
    sideLines.push(`${ANSI.bold}${ANSI.white}Modified Files${ANSI.reset}`);
    if (state.modifiedFiles.length === 0) {
      sideLines.push(`${ANSI.gray}(none yet)${ANSI.reset}`);
    } else {
      for (const f of state.modifiedFiles.slice(-8)) {
        sideLines.push(`${ANSI.green}• ${f.slice(0, sidebarWidth - 3)}${ANSI.reset}`);
      }
    }
  }

  for (let r = 0; r < bodyRows; r += 1) {
    const left = padRight(visibleMain[r] ?? "", mainWidth);
    if (sidebarWidth > 0) {
      const right = padRight(sideLines[r] ?? "", sidebarWidth);
      lines.push(` ${left} ${ANSI.gray}│${ANSI.reset} ${right}`);
    } else {
      lines.push(` ${left}`);
    }
  }

  if (clampedScroll > 0 && !state.overlay) {
    const jumpPlain = "Jump to latest ↓";
    const jumpPad = Math.max(1, mainWidth - jumpPlain.length);
    lastJumpRow = lines.length + 1;
    lastJumpStartCol = jumpPad + 1;
    lastJumpEndCol = jumpPad + jumpPlain.length;
    lines.push(` ${" ".repeat(jumpPad)}${ANSI.gray}${jumpPlain}${ANSI.reset}`);
  } else {
    lastJumpRow = -1;
    lines.push("");
  }
  if (state.pendingApproval) {
    const req = state.pendingApproval;
    lines.push(
      ` ${ANSI.amber}Approve ${req.toolName} (${req.riskLevel})? [y] Allow  [n] Deny${ANSI.reset}`
    );
    lines.push("");
    lines.push("");
    lines.push("");
    lines.push("");
  } else {
    const inputPreview = renderInputWithCursor(
      state.input,
      state.cursorPos,
      "Message OpenCobra..."
    );
    lines.push(` ${cardLine(bar, "", mainWidth - 2)}`);
    lines.push(` ${cardLine(bar, inputPreview, mainWidth - 2)}`);
    lines.push(` ${cardLine(bar, "", mainWidth - 2)}`);
    const footerLeft = `  ${accent}${state.mode}${ANSI.gray} · ${ANSI.white}${info.model} ${ANSI.gray}${info.provider}${ANSI.fgReset}`;
    lines.push(` ${cardLine(bar, footerLeft, mainWidth - 2)}`);
    lines.push(` ${cardLine(bar, "", mainWidth - 2)}`);
  }
  // prompt.hints: hide the shortcut hint line when disabled; token count
  // stays visible because it reflects debug.turn_tokens.
  const showHints = state.settings?.prompt.hints !== false;
  const sessionHintsPlain = `${state.tokensIn + state.tokensOut} tok${showHints ? "   ctrl+p commands" : ""}`;
  const sessionHintsColor = showHints
    ? `${ANSI.gray}${state.tokensIn + state.tokensOut} tok   ${ANSI.white}ctrl+p ${ANSI.gray}commands${ANSI.reset}`
    : `${ANSI.gray}${state.tokensIn + state.tokensOut} tok${ANSI.reset}`;
  if (sidebarWidth > 0) {
    const leftHintPlain = showHints ? "shift+tab agents   ctrl+b sidebar" : "";
    const leftHintColor = showHints
      ? `${ANSI.white}shift+tab ${ANSI.gray}agents   ${ANSI.white}ctrl+b ${ANSI.gray}sidebar${ANSI.reset}`
      : "";
    const hintGap = Math.max(1, mainWidth - leftHintPlain.length - sessionHintsPlain.length);
    const leftRow = padRight(
      `${leftHintColor}${" ".repeat(hintGap)}${sessionHintsColor}`,
      mainWidth
    );
    const rightWorkspace = `${ANSI.gray}${info.workspaceLabel.slice(0, sidebarWidth)}${ANSI.reset}`;
    lines.push(` ${leftRow} ${ANSI.gray}│${ANSI.reset} ${rightWorkspace}`);
  } else {
    const sessionGap = Math.max(1, mainWidth - info.workspaceLabel.length - sessionHintsPlain.length);
    lines.push(
      ` ${ANSI.gray}${info.workspaceLabel}${" ".repeat(sessionGap)}${sessionHintsColor}`
    );
  }
  const bottomLeft = ` ${info.dbConnected ? `${ANSI.green}● postgres` : `${ANSI.gray}○ memory`}  ${ANSI.gray}/model  /skills  /help${ANSI.reset}`;
  // debug.devtools: diagnostics row above the bottom bar.
  if (state.settings?.debug.devtools) {
    const dtTools = state.entries.filter((e) => e.kind === "tool").length;
    const devRow =
      ` ${ANSI.purple}dev${ANSI.gray} entries=${state.entries.length} tools=${dtTools}` +
      ` scroll=${state.scrollOffset}/${maxScroll} tokens=${state.tokensIn}/${state.tokensOut}` +
      ` rows=${rows} cols=${cols}${ANSI.reset}`;
    lines.push(devRow);
  }
  lines.push(bottomLeft);

  return finalizeFrame(lines, cols, rows);
}

/**
 * Launches the full-screen OpenCode-style interactive TUI.
 */
export async function runTuiCli(
  options: CliOptions,
  resolved: ResolvedProviderSettings
): Promise<void> {
  const branch = getGitBranch(options.workspaceRoot);
  const workspaceLabel = branch
    ? `${options.workspaceRoot}:${branch}`
    : options.workspaceRoot;

  let sessionId: string = randomUUID();
  const pgStore = await openPostgresStore().catch(() => undefined);
  if (pgStore) {
    await pgStore.migrate().catch(() => undefined);
    await pgStore
      .createSession({
        id: sessionId,
        workspaceRoot: options.workspaceRoot,
        provider: resolved.displayName,
        model: resolved.model
      })
      .catch(() => undefined);
  }

  const cliSettings = await loadCliSettings();
  for (const warning of cliSettings.warnings) {
    process.stderr.write(`Warning: ${warning}\n`);
  }
  const systemPrompt = await buildWorkspaceSystemPrompt(options.workspaceRoot);

  // --- Apply CLI settings to live behavior ---
  // terminal.title: update the window title (unless disabled).
  if (cliSettings.settings.terminal.title && process.stdout.isTTY) {
    process.stdout.write(`\x1b]2;OpenCobra — ${path.basename(options.workspaceRoot)}\x07`);
  }

  const state: TuiState = {
    mode: "Build",
    theme: cliSettings.settings.theme.name,
    sessionTitle: "",
    input: "",
    cursorPos: 0,
    entries: [],
    streamingText: "",
    isStreaming: false,
    showSidebar: cliSettings.settings.session.sidebar !== "hide",
    scrollOffset: 0,
    tokensIn: 0,
    tokensOut: 0,
    modifiedFiles: [],
    slashSelected: 0,
    settings: cliSettings.settings
  };

  let activeAbort: AbortController | undefined;

  interface SessionTab {
    id: string;
    title: string;
    harness: AgentHarness;
    entries: TuiEntry[];
    tokensIn: number;
    tokensOut: number;
    modifiedFiles: string[];
    scrollOffset: number;
  }

  const tabs: SessionTab[] = [];
  let activeTabIdx = 0;

  const syncTabsToState = () => {
    const cur = tabs[activeTabIdx];
    if (cur) {
      cur.id = sessionId;
      cur.title = state.sessionTitle;
      cur.harness = harness;
      cur.entries = state.entries;
      cur.tokensIn = state.tokensIn;
      cur.tokensOut = state.tokensOut;
      cur.modifiedFiles = state.modifiedFiles;
      cur.scrollOffset = state.scrollOffset;
    }
    state.tabs = tabs.map((t, idx) => ({
      id: t.id,
      title: t.title || "New session",
      isActive: idx === activeTabIdx,
      isWorking: idx === activeTabIdx && state.isStreaming
    }));
  };

  const render = () => {
    syncTabsToState();
    const cols = process.stdout.columns ?? 120;
    const rows = process.stdout.rows ?? 34;
    process.stdout.write(
      renderTuiFrame(state, {
        workspaceLabel,
        provider: resolved.displayName,
        model: resolved.model,
        dbConnected: Boolean(pgStore),
        cols,
        rows
      })
    );
  };

  const approvalHandler: ApprovalHandler = (req) => {
    // session.permissions: "autoaccept" accepts every request automatically;
    // --auto-approve flag and Plan mode keep their existing precedence.
    if (state.mode === "Plan") return Promise.resolve(false);
    if (options.autoApprove) return Promise.resolve(true);
    if (state.settings?.session.permissions === "autoaccept") {
      return Promise.resolve(true);
    }
    return new Promise<boolean>((resolve) => {
      state.pendingApproval = {
        toolName: req.toolCall.name,
        riskLevel: req.riskLevel,
        reason: req.reason,
        resolve
      };
      render();
    });
  };

  const createHarness = (id: string) =>
    new AgentHarness({
      sessionId: id,
      config: {
        workspaceRoot: options.workspaceRoot,
        provider: resolved.providerId as ProviderId,
        model: resolved.model,
        maxSteps: 50,
        permissions: {
          fileRead: "allow",
          fileWrite: state.mode === "Plan" ? "deny" : options.autoApprove ? "allow" : "ask",
          shell: state.mode === "Plan" ? "deny" : options.autoApprove ? "allow" : "ask",
          network: "ask"
        }
      },
      providers: createCliProviders(resolved),
      tools: createDefaultToolRegistry(),
      approvalHandler,
      systemPrompt
    });

  let harness = createHarness(sessionId);
  tabs.push({
    id: sessionId,
    title: "",
    harness,
    entries: state.entries,
    tokensIn: 0,
    tokensOut: 0,
    modifiedFiles: state.modifiedFiles,
    scrollOffset: 0
  });

  const switchToTab = (index: number) => {
    if (index < 0 || index >= tabs.length || index === activeTabIdx) return;
    syncTabsToState();
    activeTabIdx = index;
    const next = tabs[activeTabIdx]!;
    sessionId = next.id;
    harness = next.harness;
    state.sessionTitle = next.title;
    state.entries = next.entries;
    state.tokensIn = next.tokensIn;
    state.tokensOut = next.tokensOut;
    state.modifiedFiles = next.modifiedFiles;
    state.scrollOffset = next.scrollOffset;
    state.input = "";
    state.cursorPos = 0;
    render();
  };

  const closeTab = (index: number) => {
    if (tabs.length <= 1) {
      void handleCommand("/clear");
      return;
    }
    tabs.splice(index, 1);
    const nextIdx = Math.max(0, Math.min(activeTabIdx >= index ? activeTabIdx - 1 : activeTabIdx, tabs.length - 1));
    activeTabIdx = -1;
    switchToTab(nextIdx);
  };

  const openNewTab = () => {
    syncTabsToState();
    const existingEmpty = tabs.findIndex((t) => t.entries.length === 0 && !t.title);
    if (existingEmpty !== -1) {
      switchToTab(existingEmpty);
      return;
    }
    const newId = randomUUID();
    const newHarness = createHarness(newId);
    tabs.push({
      id: newId,
      title: "",
      harness: newHarness,
      entries: [],
      tokensIn: 0,
      tokensOut: 0,
      modifiedFiles: [],
      scrollOffset: 0
    });
    activeTabIdx = tabs.length - 1;
    sessionId = newId;
    harness = newHarness;
    state.sessionTitle = "";
    state.entries = [];
    state.tokensIn = 0;
    state.tokensOut = 0;
    state.modifiedFiles = [];
    state.scrollOffset = 0;
    state.input = "";
    state.cursorPos = 0;
    render();
  };

  const handleCommand = async (rawCmd: string): Promise<boolean> => {
    const parts = rawCmd.trim().split(/\s+/);
    const cmd = parts[0]?.toLowerCase() ?? "";
    const rest = parts.slice(1).join(" ").trim();

    if (cmd === "/exit" || cmd === "/quit") return true;
    if (cmd === "/agents") {
      state.mode = state.mode === "Build" ? "Plan" : "Build";
      harness = createHarness(sessionId);
      render();
      return false;
    }
    if (cmd === "/help") {
      state.entries.push({
        kind: "info",
        text:
          SLASH_COMMANDS.map((c) => `${c.cmd.padEnd(13)} ${c.desc}`).join("\n") +
          "\nKeys: Shift+Tab (Build/Plan), Ctrl+P (Palette), Ctrl+B (Sidebar), Ctrl+N (New), Wheel/Arrows (Scroll)"
      });
      render();
      return false;
    }
    if (cmd === "/sidebar") {
      state.showSidebar = !state.showSidebar;
      render();
      return false;
    }
    if (cmd === "/clear") {
      sessionId = randomUUID();
      harness = createHarness(sessionId);
      state.sessionTitle = "";
      state.entries = [];
      state.modifiedFiles = [];
      state.tokensIn = 0;
      state.tokensOut = 0;
      state.cursorPos = 0;
      render();
      return false;
    }
    if (cmd === "/new") {
      openNewTab();
      return false;
    }
    if (cmd === "/fork") {
      sessionId = randomUUID();
      state.sessionTitle = state.sessionTitle ? `${state.sessionTitle} (fork)` : "Forked session";
      state.entries.push({ kind: "info", text: `Forked to new session ${sessionId.slice(0, 8)}.` });
      render();
      return false;
    }
    if (cmd === "/rename") {
      if (!rest) {
        state.entries.push({ kind: "info", text: "Usage: /rename <new session title>" });
      } else {
        state.sessionTitle = rest;
        state.entries.push({ kind: "info", text: `Renamed session to "${rest}".` });
      }
      render();
      return false;
    }
    if (cmd === "/compact") {
      const { before, after } = harness.compactHistory(40_000);
      state.entries.push({
        kind: "info",
        text: `Compacted session history: ${before} -> ${after} messages.`
      });
      render();
      return false;
    }
    if (cmd === "/copy") {
      const last = [...state.entries].reverse().find((e) => e.kind === "assistant");
      if (!last) {
        state.entries.push({ kind: "info", text: "No assistant message to copy yet." });
      } else {
        try {
          if (process.platform === "win32") {
            execSync("clip", { input: last.text });
          } else if (process.platform === "darwin") {
            execSync("pbcopy", { input: last.text });
          }
          state.entries.push({ kind: "info", text: "Copied last assistant message to clipboard." });
        } catch {
          state.entries.push({ kind: "info", text: "Clipboard utility unavailable in this terminal." });
        }
      }
      render();
      return false;
    }
    if (cmd === "/diff") {
      // diffs.* settings drive the initial review scope, wrapping, and
      // whether the changed-file tree is shown above the patch.
      const diffSettings = state.settings?.diffs;
      const scopeCmd =
        diffSettings?.source === "committed"
          ? "git diff --cached"
          : diffSettings?.source === "working"
            ? "git diff"
            : "git diff HEAD";
      try {
        const diff = execSync(scopeCmd, { cwd: options.workspaceRoot, encoding: "utf8" }).trim();
        if (!diff) {
          state.entries.push({ kind: "info", text: "No changes in the selected diff scope." });
        } else {
          let bodyLines = diff.split(/\r?\n/);
          // diffs.wrap: wrap long lines at word boundaries or leave unwrapped.
          if (diffSettings?.wrap !== "none") {
            bodyLines = bodyLines.flatMap((l) =>
              l.length > 100 ? wrapText(l, 100) : [l]
            );
          }
          let out: string[] = [];
          // diffs.tree: list the changed files above the patch.
          if (diffSettings?.tree !== false) {
            const files = new Set<string>();
            for (const l of diff.split(/\r?\n/)) {
              const m = /^diff --git a\/(.+) b\/(.+)$/.exec(l);
              if (m && m[1]) files.add(m[1]);
            }
            if (files.size > 0) {
              out.push(`Changed files (${files.size}):`);
              for (const f of files) out.push(`  ${f}`);
              out.push("");
            }
          }
          out = [...out, ...bodyLines.slice(0, 60)];
          state.entries.push({ kind: "assistant", text: `\`\`\`diff\n${out.join("\n")}\n\`\`\`` });
        }
      } catch {
        state.entries.push({ kind: "info", text: "Not a git repository or git unavailable." });
      }
      render();
      return false;
    }
    if (cmd === "/review") {
      await runPrompt("Review all uncommitted git changes in this workspace and report any bugs or risks.");
      return false;
    }
    if (cmd === "/export") {
      const outPath = path.join(options.workspaceRoot, `opencobra-session-${sessionId.slice(0, 8)}.md`);
      const md = state.entries.map((e) => `## ${e.kind.toUpperCase()}\n\n${e.text}\n`).join("\n");
      await fs.writeFile(outPath, md, "utf8");
      state.entries.push({ kind: "info", text: `Exported transcript to ${path.basename(outPath)}.` });
      render();
      return false;
    }
    if (cmd === "/settings") {
      state.overlay = { type: "settings", selected: 0, query: "" };
      render();
      return false;
    }
    if (cmd === "/skills") {
      const skills = await discoverSkills(options.workspaceRoot).catch(() => []);
      if (skills.length === 0) {
        state.entries.push({ kind: "info", text: "No skills found in .agents/skills/." });
      } else {
        state.overlay = {
          type: "skills",
          items: skills.map((s) => ({ name: s.name, description: s.description, file: s.file })),
          selected: 0,
          query: ""
        };
      }
      render();
      return false;
    }
    if (cmd === "/init") {
      const target = path.join(options.workspaceRoot, "AGENTS.md");
      try {
        await fs.access(target);
        state.entries.push({ kind: "info", text: "AGENTS.md already exists in this workspace." });
      } catch {
        await fs.writeFile(target, "# AGENTS.md\n\nAdd project instructions for OpenCobra here.\n", "utf8");
        state.entries.push({ kind: "info", text: "Created AGENTS.md in workspace root." });
      }
      render();
      return false;
    }
    if (cmd === "/reload") {
      buildWorkspaceSystemPrompt(options.workspaceRoot)
        .then(() => {
          state.entries.push({ kind: "info", text: "Reloaded AGENTS.md and skills." });
          render();
        })
        .catch(() => undefined);
      return false;
    }
    if (cmd === "/connect") {
      state.entries.push({
        kind: "info",
        text: "Run in terminal: opencobra provider add <name> --base-url <url>  |  opencobra db set"
      });
      render();
      return false;
    }
    if (cmd === "/mcps") {
      state.entries.push({ kind: "info", text: "MCP servers: none configured yet (Phase 2)." });
      render();
      return false;
    }
    if (cmd === "/themes") {
      const order: TuiTheme[] = ["dark", "midnight", "emerald"];
      const current = state.theme ?? "dark";
      const next = order[(order.indexOf(current) + 1) % order.length]!;
      state.theme = next;
      render();
      return false;
    }
    if (cmd === "/debug") {
      state.entries.push({
        kind: "info",
        text: `Node=${process.version} | OS=${process.platform}/${process.arch} | CWD=${options.workspaceRoot}`
      });
      render();
      return false;
    }
    if (cmd === "/stats" || cmd === "/usage") {
      state.entries.push({
        kind: "info",
        text: `Tokens: ${state.tokensIn} input + ${state.tokensOut} output = ${state.tokensIn + state.tokensOut} total`
      });
      render();
      return false;
    }
    if (cmd === "/undo" || cmd === "/rollback") {
      const restored = await harness.rollbackCheckpoints();
      state.entries.push({
        kind: "info",
        text:
          restored.length > 0
            ? `Rolled back ${restored.length} file(s).`
            : "No checkpoints to roll back."
      });
      render();
      return false;
    }
    if (cmd === "/status") {
      state.entries.push({
        kind: "info",
        text: `Session=${sessionId} | Provider=${resolved.displayName} | Model=${resolved.model} | DB=${pgStore ? "PostgreSQL" : "memory"}`
      });
      render();
      return false;
    }
    if (cmd === "/sessions") {
      if (!pgStore) {
        state.entries.push({
          kind: "info",
          text: "PostgreSQL not configured. Run `opencobra db set`."
        });
        render();
        return false;
      }
      state.overlay = { type: "sessions", items: [], selected: 0, loading: true };
      render();
      try {
        const list = await pgStore.listSessions(options.workspaceRoot, 12);
        state.overlay = {
          type: "sessions",
          items: list.map((s) => ({
            id: s.id,
            title: s.title ?? s.id.slice(0, 8),
            model: s.model,
            messageCount: s.messageCount
          })),
          selected: 0,
          loading: false
        };
      } catch (err) {
        state.overlay = {
          type: "sessions",
          items: [],
          selected: 0,
          loading: false,
          error: err instanceof Error ? err.message : String(err)
        };
      }
      render();
      return false;
    }
    if (cmd === "/model" || cmd === "/models") {
      state.overlay = { type: "models", items: [], selected: 0, query: "", loading: true };
      render();
      try {
        const targets = await collectProviderTargets();
        const { selectable } = await fetchAndFormatModels(targets, resolved.model);
        state.overlay = { type: "models", items: selectable, selected: 0, query: "", loading: false };
      } catch (err) {
        state.overlay = {
          type: "models",
          items: [],
          selected: 0,
          query: "",
          loading: false,
          error: err instanceof Error ? err.message : String(err)
        };
      }
      render();
      return false;
    }
    state.entries.push({ kind: "info", text: `Unknown command: ${cmd}. Type /help to list commands.` });
    render();
    return false;
  };

  const runPrompt = async (rawPrompt: string) => {
    if (!state.sessionTitle) {
      const compact = rawPrompt.replace(/\s+/g, " ").trim();
      state.sessionTitle = compact.length > 34 ? `${compact.slice(0, 31)}...` : compact;
    }
    state.entries.push({ kind: "user", text: rawPrompt });
    state.isStreaming = true;
    state.streamingText = "";
    // session.submit_scroll: jump to the latest message or keep position.
    if (state.settings?.session.submit_scroll !== "keep") {
      state.scrollOffset = 0;
    }
    render();

    const startedAt = Date.now();
    activeAbort = new AbortController();
    const expanded = expandFileMentions(rawPrompt);
    // Marks where errors from this turn would begin (for the notification).
    const errorMarkIndex = state.entries.length;

    // session.thinking: show or hide model reasoning while streaming.
    const showThinking = state.settings?.session.thinking === "show";

    try {
      for await (const ev of harness.runTurn(expanded.prompt, activeAbort.signal)) {
        handleAgentEvent(ev, state, { showThinking });
        render();
      }
      if (state.streamingText) {
        const secs = ((Date.now() - startedAt) / 1000).toFixed(1);

        // Footer meta honors debug.turn_tokens, session.tps, and debug.timing.
        const metaParts: string[] = [state.mode, resolved.model];
        if (state.settings?.debug.turn_tokens) {
          const tokenNote =
            state.settings.debug.turn_tokens === "verbose"
              ? `${state.tokensIn} in/${state.tokensOut} out (verbose)`
              : `${state.tokensIn + state.tokensOut} tok`;
          metaParts.push(tokenNote);
        }
        if (state.settings?.session.tps) {
          const elapsed = Number(secs);
          const tps = elapsed > 0 ? (state.tokensOut / elapsed).toFixed(1) : "0";
          metaParts.push(`${tps} tps`);
        }
        if (state.settings?.debug.timing) {
          metaParts.push(`${secs}s`);
        }

        state.entries.push({
          kind: "assistant",
          text: state.streamingText,
          meta: metaParts.join(" · ")
        });
        state.streamingText = "";
      }
      if (pgStore) {
        for (const msg of harness.getHistory().slice(-2)) {
          await pgStore
            .appendMessage({
              sessionId,
              role: msg.role,
              content: msg.content,
              ...(msg.toolCallId ? { toolCallId: msg.toolCallId } : {}),
              ...(msg.toolName ? { toolName: msg.toolName } : {})
            })
            .catch(() => undefined);
        }
      }
    } finally {
      const hadError = state.entries.some(
        (e, i) => e.kind === "error" && i >= errorMarkIndex
      );
      state.isStreaming = false;
      activeAbort = undefined;
      // attention.notifications: system notification when a turn finishes.
      if (state.settings?.attention.notifications) {
        notifyOs(hadError ? "OpenCobra: turn failed" : "OpenCobra: turn complete");
      }
      render();
    }
  };

  // mouse: only capture the mouse (wheel + selection) when enabled.
  const mouseOn = state.settings?.mouse ? ANSI.mouseOn : "";
  // cursor.style / cursor.blinking: apply the configured terminal cursor.
  const cursorSeq = (() => {
    const style = state.settings?.cursor.style ?? "default";
    if (style === "default") return ANSI.cursorDefault;
    const shape =
      style === "block"
        ? ANSI.cursorBlock
        : style === "underline"
          ? ANSI.cursorUnderline
          : ANSI.cursorLine;
    const blink = state.settings?.cursor.blinking === false ? ANSI.cursorBlinkOff : "";
    return `${shape}${blink}`;
  })();
  process.stdout.write(
    `${ANSI.altOn}${ANSI.bracketPasteOn}${mouseOn}${cursorSeq}${ANSI.hideCursor}`
  );
  if (process.stdin.isTTY) {
    process.stdin.setRawMode(true);
  }
  process.stdin.resume();

  const onResize = () => render();
  process.stdout.on("resize", onResize);
  render();

  await new Promise<void>((done) => {
    const cleanup = () => {
      process.stdout.removeListener("resize", onResize);
      process.stdin.removeListener("data", onData);
      if (process.stdin.isTTY) {
        process.stdin.setRawMode(false);
      }
      process.stdin.pause();
      // Restore the terminal's default cursor before exiting.
      process.stdout.write(
        `${ANSI.showCursor}${ANSI.cursorDefault}${ANSI.bracketPasteOff}${ANSI.mouseOff}${ANSI.altOff}`
      );
      void pgStore?.close().catch(() => undefined);
      done();
    };

    const insertAtCursor = (rawText: string) => {
      const cleaned = rawText.replace(/\r?\n/g, " ");
      if (!cleaned) return;
      state.input =
        state.input.slice(0, state.cursorPos) +
        cleaned +
        state.input.slice(state.cursorPos);
      state.cursorPos += cleaned.length;
      render();
    };

    // scroll.acceleration bookkeeping: consecutive wheel ticks.
    let wheelStreak = 0;
    let lastWheelAt = 0;

    const onData = (buf: Buffer) => {
      const key = buf.toString("utf8");

      // Bracketed paste (\x1b[200~ ... \x1b[201~) from right-click / terminal paste
      if (key.includes("\x1b[200~")) {
        const pasted = key
          .replace(/\x1b\[200~/g, "")
          .replace(/\x1b\[201~/g, "");
        insertAtCursor(pasted);
        return;
      }

      // Ctrl+V (\x16) clipboard paste
      if (key === "\x16") {
        try {
          const clip =
            process.platform === "win32"
              ? execSync("powershell -NoProfile -Command Get-Clipboard", { encoding: "utf8", timeout: 1500 })
              : process.platform === "darwin"
                ? execSync("pbpaste", { encoding: "utf8", timeout: 1500 })
                : "";
          insertAtCursor(clip.trimEnd());
        } catch {
          // Ignore clipboard read failure
        }
        return;
      }

      // SGR Mouse events: wheel (64/65) and left-click (btn=0, press='M').
      const mouseMatch = /^\x1b\[<(\d+);(\d+);(\d+)([Mm])/.exec(key);
      if (mouseMatch) {
        if (!state.settings?.mouse) return;
        const btn = Number(mouseMatch[1]);
        const col = Number(mouseMatch[2]);
        const row = Number(mouseMatch[3]);
        const kind = mouseMatch[4];

        if (btn === 64 || btn === 65) {
          const speed = Math.max(0.001, state.settings?.scroll.speed ?? 3);
          // scroll.acceleration: rapid consecutive wheel events scroll
          // further per tick; takes precedence over the fixed speed.
          let step = Math.max(1, Math.round(speed));
          if (state.settings?.scroll.acceleration) {
            const now = Date.now();
            if (now - lastWheelAt < 150) {
              wheelStreak = Math.min(10, wheelStreak + 1);
            } else {
              wheelStreak = 1;
            }
            lastWheelAt = now;
            step = Math.max(1, Math.round(speed * wheelStreak));
          }
          if (btn === 64) {
            state.scrollOffset += step;
          } else {
            state.scrollOffset = Math.max(0, state.scrollOffset - step);
          }
          render();
          return;
        }

        if (btn === 0 && kind === "M") {
          const rows = process.stdout.rows ?? 34;
          if (row === 1) {
            if (col >= lastNewBtnStartCol && col <= lastNewBtnEndCol) {
              openNewTab();
              return;
            }
            const hit = lastTabHitboxes.find((h) => col >= h.startCol && col <= h.endCol);
            if (hit) {
              if (col >= hit.closeCol - 1 && col <= hit.closeCol + 1) {
                closeTab(hit.index);
              } else {
                switchToTab(hit.index);
              }
              return;
            }
          }
          if (row === lastJumpRow && col >= lastJumpStartCol && col <= lastJumpEndCol) {
            state.scrollOffset = 0;
            render();
            return;
          }
          if (row === rows) {
            if (col >= 12 && col <= 19) {
              void handleCommand("/model");
              return;
            }
            if (col >= 20 && col <= 27) {
              void handleCommand("/skills");
              return;
            }
            if (col >= 28 && col <= 36) {
              void handleCommand("/help");
              return;
            }
          }
        }
        return;
      }

      // Ctrl+C
      if (key === "\x03") {
        if (state.isStreaming && activeAbort) {
          activeAbort.abort();
          return;
        }
        cleanup();
        return;
      }

      // Pending tool approval
      if (state.pendingApproval) {
        const lower = key.toLowerCase();
        if (lower === "y" || lower === "n") {
          const pending = state.pendingApproval;
          state.pendingApproval = undefined;
          pending.resolve(lower === "y");
          render();
        }
        return;
      }

      // Overlay navigation
      if (state.overlay) {
        if (key === "\x1b") {
          state.overlay = undefined;
          render();
          return;
        }
        if (key === "\x1b[A" || key === "\x1bOA") {
          state.overlay.selected = Math.max(0, state.overlay.selected - 1);
          render();
          return;
        }
        if (key === "\x1b[B" || key === "\x1bOB") {
          let max = 0;
          if (state.overlay.type === "commands") {
            max = Math.min(11, SLASH_COMMANDS.length - 1);
          } else if (
            state.overlay.type === "models" ||
            state.overlay.type === "skills" ||
            state.overlay.type === "settings"
          ) {
            const q = state.overlay.query.trim().toLowerCase();
            const count =
              state.overlay.type === "models"
                ? (q
                    ? state.overlay.items.filter(
                        (m) => m.modelId.toLowerCase().includes(q) || m.providerName.toLowerCase().includes(q)
                      ).length
                    : state.overlay.items.length)
                : state.overlay.type === "skills"
                  ? (q
                      ? state.overlay.items.filter(
                          (s) => s.name.toLowerCase().includes(q) || s.description.toLowerCase().includes(q)
                        ).length
                      : state.overlay.items.length)
                  : filterSettingsItems(state.overlay.query).length;
            max = Math.max(0, count - 1);
          } else {
            max = Math.min(11, Math.max(0, state.overlay.items.length - 1));
          }
          state.overlay.selected = Math.min(max, state.overlay.selected + 1);
          render();
          return;
        }
        if (
          state.overlay.type === "settings" &&
          state.settings &&
          (key === "\x1b[C" || key === "\x1bOC" || key === "\x1b[D" || key === "\x1bOD" || key === " " || key === "\r" || key === "\n")
        ) {
          const items = filterSettingsItems(state.overlay.query);
          const item = items[state.overlay.selected];
          if (item) {
            const dir = key === "\x1b[D" || key === "\x1bOD" ? -1 : 1;
            const next = item.step(state.settings, dir);
            state.settings = next;
            state.theme = next.theme.name;
            state.showSidebar = next.session.sidebar !== "hide";
            void saveCliSettings(next);
            render();
          }
          return;
        }
        if (
          (state.overlay.type === "models" ||
            state.overlay.type === "skills" ||
            state.overlay.type === "settings") &&
          (key === "\x7f" || key === "\b")
        ) {
          state.overlay.query = state.overlay.query.slice(0, -1);
          state.overlay.selected = 0;
          render();
          return;
        }
        if (
          (state.overlay.type === "models" ||
            state.overlay.type === "skills" ||
            state.overlay.type === "settings") &&
          !key.startsWith("\x1b") &&
          key.charCodeAt(0) >= 32 &&
          key !== "\r" &&
          key !== "\n"
        ) {
          state.overlay.query += key;
          state.overlay.selected = 0;
          render();
          return;
        }
        if (key === "\r" || key === "\n") {
          const overlay = state.overlay;
          state.overlay = undefined;
          if (overlay.type === "commands") {
            const chosen = SLASH_COMMANDS[overlay.selected]?.cmd;
            if (chosen) {
              void handleCommand(chosen).then((shouldExit) => {
                if (shouldExit) cleanup();
              });
            }
          } else if (overlay.type === "models" && !overlay.loading) {
            const q = overlay.query.trim().toLowerCase();
            const filtered = q
              ? overlay.items.filter(
                  (m) => m.modelId.toLowerCase().includes(q) || m.providerName.toLowerCase().includes(q)
                )
              : overlay.items;
            const item = filtered[overlay.selected];
            if (item) {
              resolved.model = item.modelId;
              harness.setModel(item.modelId);
              void saveActiveModel(item.modelId, item.providerName);
            }
          } else if (overlay.type === "skills") {
            const q = overlay.query.trim().toLowerCase();
            const filtered = q
              ? overlay.items.filter(
                  (s) => s.name.toLowerCase().includes(q) || s.description.toLowerCase().includes(q)
                )
              : overlay.items;
            const chosen = filtered[overlay.selected];
            if (chosen) {
              state.input = `Use the ${chosen.name} skill: `;
              state.cursorPos = state.input.length;
            }
          } else if (overlay.type === "sessions" && !overlay.loading && pgStore) {
            const chosen = overlay.items[overlay.selected];
            if (chosen) {
              void pgStore.getMessages(chosen.id).then((msgs) => {
                sessionId = chosen.id;
                harness = createHarness(sessionId);
                state.sessionTitle = chosen.title;
                state.entries = msgs.map((m) => ({
                  kind: m.role === "user" ? "user" : m.role === "tool" ? "tool" : "assistant",
                  text: m.content
                }));
                state.scrollOffset = 0;
                render();
              });
            }
          }
          render();
          return;
        }
        return;
      }

      // Shift+Tab (\x1b[Z) toggles Build <-> Plan
      if (key === "\x1b[Z") {
        state.mode = state.mode === "Build" ? "Plan" : "Build";
        harness = createHarness(sessionId);
        render();
        return;
      }

      // Ctrl+P (\x10) opens command palette
      if (key === "\x10") {
        state.overlay = { type: "commands", selected: 0 };
        render();
        return;
      }

      // Ctrl+B (\x02) toggles sidebar
      if (key === "\x02") {
        state.showSidebar = !state.showSidebar;
        render();
        return;
      }

      // Ctrl+N (\x0e) opens a new session tab
      if (key === "\x0e") {
        openNewTab();
        return;
      }

      // Ctrl+W (\x17) closes the current tab (or clears if only 1 tab)
      if (key === "\x17") {
        if (tabs.length <= 1) {
          void handleCommand("/clear");
        } else {
          tabs.splice(activeTabIdx, 1);
          const nextIdx = Math.max(0, Math.min(activeTabIdx, tabs.length - 1));
          activeTabIdx = -1;
          switchToTab(nextIdx);
        }
        return;
      }

      // Ctrl+Left / Ctrl+Right switches tabs
      if (key === "\x1b[1;5D") {
        if (tabs.length > 1) {
          switchToTab((activeTabIdx - 1 + tabs.length) % tabs.length);
        }
        return;
      }
      if (key === "\x1b[1;5C") {
        if (tabs.length > 1) {
          switchToTab((activeTabIdx + 1) % tabs.length);
        }
        return;
      }

      // Alt+1..9 switches directly to tab 1..9
      if (key.length === 2 && key[0] === "\x1b" && key[1]! >= "1" && key[1]! <= "9") {
        const idx = Number(key[1]) - 1;
        switchToTab(idx);
        return;
      }

      // Left / Right / Home / End / Delete cursor editing (CSI + SS3)
      if (key === "\x1b[D" || key === "\x1bOD") {
        state.cursorPos = Math.max(0, state.cursorPos - 1);
        render();
        return;
      }
      if (key === "\x1b[C" || key === "\x1bOC") {
        state.cursorPos = Math.min(state.input.length, state.cursorPos + 1);
        render();
        return;
      }
      if (key === "\x1b[H" || key === "\x1b[1~" || key === "\x1bOH" || key === "\x01") {
        state.cursorPos = 0;
        render();
        return;
      }
      if (key === "\x1b[F" || key === "\x1b[4~" || key === "\x1bOF" || key === "\x05") {
        state.cursorPos = state.input.length;
        render();
        return;
      }
      if (key === "\x1b[3~") {
        if (state.cursorPos < state.input.length) {
          state.input =
            state.input.slice(0, state.cursorPos) +
            state.input.slice(state.cursorPos + 1);
          render();
        }
        return;
      }

      // PageUp / PageDown / Up / Down scroll (or slash menu navigation)
      if (key === "\x1b[5~") {
        state.scrollOffset += 5;
        render();
        return;
      }
      if (key === "\x1b[6~") {
        state.scrollOffset = Math.max(0, state.scrollOffset - 5);
        render();
        return;
      }
      if (key === "\x1b[A" || key === "\x1bOA") {
        if (state.input.startsWith("/")) {
          state.slashSelected = Math.max(0, state.slashSelected - 1);
        } else {
          state.scrollOffset += 2;
        }
        render();
        return;
      }
      if (key === "\x1b[B" || key === "\x1bOB") {
        if (state.input.startsWith("/")) {
          const matches = filterSlashCommands(state.input);
          state.slashSelected = Math.min(Math.max(0, matches.length - 1), state.slashSelected + 1);
        } else {
          state.scrollOffset = Math.max(0, state.scrollOffset - 2);
        }
        render();
        return;
      }

      if (state.isStreaming) return;

      // Enter submits input (or executes selected slash command)
      if (key === "\r" || key === "\n") {
        let text = state.input.trim();
        if (text.startsWith("/") && !text.includes(" ")) {
          const matches = filterSlashCommands(text);
          const picked = matches[Math.min(state.slashSelected, Math.max(0, matches.length - 1))];
          if (picked && text !== picked.cmd) {
            text = picked.cmd;
          }
        }
        state.input = "";
        state.cursorPos = 0;
        state.slashSelected = 0;
        if (!text) {
          render();
          return;
        }
        if (text.startsWith("/")) {
          void handleCommand(text).then((shouldExit) => {
            if (shouldExit) cleanup();
          });
          return;
        }
        void runPrompt(text);
        return;
      }

      // Backspace
      if (key === "\x7f" || key === "\b") {
        if (state.cursorPos > 0) {
          state.input =
            state.input.slice(0, state.cursorPos - 1) +
            state.input.slice(state.cursorPos);
          state.cursorPos -= 1;
        }
        render();
        return;
      }

      // Printable text
      if (!key.startsWith("\x1b") && key.charCodeAt(0) >= 32) {
        state.input =
          state.input.slice(0, state.cursorPos) +
          key +
          state.input.slice(state.cursorPos);
        state.cursorPos += key.length;
        render();
      }
    };

    process.stdin.on("data", onData);
  });
}

function handleAgentEvent(
  ev: AgentEvent,
  state: TuiState,
  options: { showThinking?: boolean } = {}
): void {
  switch (ev.type) {
    case "text_delta":
      state.streamingText += ev.delta;
      break;
    case "reasoning_delta":
      // session.thinking: only surface reasoning when enabled.
      if (options.showThinking) {
        state.streamingText += ev.delta;
      }
      break;
    case "tool_call_start":
      if (state.streamingText) {
        state.entries.push({ kind: "assistant", text: state.streamingText });
        state.streamingText = "";
      }
      state.entries.push({
        kind: "tool",
        text: `${ev.toolCall.name}(${JSON.stringify(ev.toolCall.arguments)})`
      });
      if (
        (ev.toolCall.name === "write_file" || ev.toolCall.name === "edit_file") &&
        typeof ev.toolCall.arguments.path === "string" &&
        !state.modifiedFiles.includes(ev.toolCall.arguments.path)
      ) {
        state.modifiedFiles.push(ev.toolCall.arguments.path);
      }
      break;
    case "tool_result":
      if (!ev.result.ok) {
        state.entries.push({
          kind: "error",
          text: `[${ev.result.errorCode ?? "ERR"}] ${ev.result.output}`
        });
      }
      break;
    case "turn_complete":
      state.tokensIn += ev.usage.inputTokens;
      state.tokensOut += ev.usage.outputTokens;
      state.tokensCached = (state.tokensCached ?? 0) + (ev.usage.cacheReadTokens ?? 0);
      break;
    case "error":
      state.entries.push({ kind: "error", text: `[${ev.code}] ${ev.message}` });
      break;
  }
}
