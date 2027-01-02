import path from "node:path";
import { SLASH_COMMANDS } from "./slash-commands.js";
import {
  ANSI,
  padRight,
  resolvePalette,
  stripAnsi,
  visibleLength,
  type ThemePalette
} from "./ansi.js";
import { formatMarkdownLines, wrapText } from "./markdown.js";
import {
  renderModelModal,
  renderSettingsModal,
  renderSkillsModal,
  renderSlashDropdown
} from "./modals.js";
import type { TabHitbox, TuiState, TuiTabSummary } from "./types.js";

export interface ApprovalButtonHitbox {
  decision: "once" | "always" | "deny";
  row: number;
  startCol: number;
  endCol: number;
}

export interface TuiHitboxes {
  tabs: TabHitbox[];
  approvalButtons: ApprovalButtonHitbox[];
  newBtnRow: number;
  newBtnStartCol: number;
  newBtnEndCol: number;
  jumpRow: number;
  jumpStartCol: number;
  jumpEndCol: number;
  maxScroll: number;
}

export const tuiHitboxes: TuiHitboxes = {
  tabs: [],
  approvalButtons: [],
  newBtnRow: 1,
  newBtnStartCol: 9999,
  newBtnEndCol: 9999,
  jumpRow: -1,
  jumpStartCol: 9999,
  jumpEndCol: 9999,
  maxScroll: 0
};

export const lastRenderedPlainLines: string[] = [];

export interface TextSelection {
  startCol: number;
  startRow: number;
  endCol: number;
  endRow: number;
}

/**
 * Extracts plain text from `plainLines` for a 1-indexed terminal selection rectangle/range.
 */
export function extractSelectedText(plainLines: string[], sel: TextSelection): string {
  const forward =
    sel.startRow < sel.endRow || (sel.startRow === sel.endRow && sel.startCol <= sel.endCol);
  const r1 = Math.max(0, (forward ? sel.startRow : sel.endRow) - 1);
  const c1 = Math.max(0, (forward ? sel.startCol : sel.endCol) - 1);
  const r2 = Math.min(plainLines.length - 1, (forward ? sel.endRow : sel.startRow) - 1);
  const c2 = Math.max(0, (forward ? sel.endCol : sel.startCol) - 1);

  if (r1 > r2 || plainLines.length === 0) return "";
  const chunks: string[] = [];
  for (let r = r1; r <= r2; r += 1) {
    const line = plainLines[r] ?? "";
    const from = r === r1 ? c1 : 0;
    const to = r === r2 ? c2 + 1 : line.length;
    chunks.push(line.slice(from, Math.max(from, to)).replace(/\s+$/, ""));
  }
  return chunks.join("\n").trimEnd();
}

function highlightAnsiColumns(line: string, startCol0: number, endCol0: number): string {
  if (endCol0 < startCol0) return line;
  let out = "";
  let vis = 0;
  let inHighlight = false;
  let i = 0;
  while (i < line.length) {
    if (line[i] === "\x1b" && line[i + 1] === "[") {
      const m = /^\x1b\[[0-9;?]*[A-Za-z]/.exec(line.slice(i));
      if (m) {
        out += m[0];
        i += m[0].length;
        continue;
      }
    }
    const shouldHighlight = vis >= startCol0 && vis <= endCol0;
    if (shouldHighlight && !inHighlight) {
      out += "\x1b[7m";
      inHighlight = true;
    } else if (!shouldHighlight && inHighlight) {
      out += "\x1b[27m";
      inHighlight = false;
    }
    out += line[i]!;
    vis += 1;
    i += 1;
  }
  if (inHighlight) out += "\x1b[27m";
  return out;
}

function cardLine(bar: string, content: string, innerWidth: number, p: ThemePalette): string {
  return `${bar} ${p.bgCard}${padRight(content, innerWidth)}${ANSI.reset}${p.bgCanvas}`;
}

function formatCursorChar(
  ch: string,
  cursorStyle: "block" | "underline" | "line" | "default"
): string {
  if (cursorStyle === "underline") return `\x1b[4m${ch}\x1b[24m`;
  if (cursorStyle === "line") return `│${ch}`;
  return `\x1b[7m${ch}\x1b[27m`;
}

function renderInputLines(
  input: string,
  cursorPos: number,
  placeholder: string,
  innerWidth: number,
  p: ThemePalette,
  cursorStyle: "block" | "underline" | "line" | "default" = "block",
  maxLines = 6
): string[] {
  const textWidth = Math.max(10, innerWidth - 4);
  if (!input) {
    const first = formatCursorChar(placeholder[0] ?? " ", cursorStyle);
    const rest = placeholder.slice(1, textWidth);
    return [`  ${first}${p.muted}${rest}${ANSI.fgReset}`];
  }

  const pos = Math.max(0, Math.min(cursorPos, input.length));
  const lines: string[] = [];
  let idx = 0;
  let cursorLine = 0;
  let cursorCol = 0;

  while (idx < input.length) {
    const end = Math.min(input.length, idx + textWidth);
    const chunk = input.slice(idx, end);
    if (pos >= idx && pos <= end) {
      cursorLine = lines.length;
      cursorCol = pos - idx;
    }
    lines.push(chunk);
    idx = end;
  }
  if (lines.length === 0) lines.push("");

  // If cursor is at the exact end of a full line, add a trailing line for it
  if (pos === input.length && cursorCol === textWidth) {
    cursorLine = lines.length;
    cursorCol = 0;
    lines.push("");
  }

  const startLine = Math.max(0, Math.min(cursorLine - maxLines + 1, lines.length - maxLines));
  const visible = lines.slice(startLine, startLine + maxLines);

  return visible.map((chunk, vIdx) => {
    const globalIdx = startLine + vIdx;
    if (globalIdx !== cursorLine) {
      return `  ${p.text}${chunk}${ANSI.fgReset}`;
    }
    const before = chunk.slice(0, cursorCol);
    const at = chunk[cursorCol] ?? " ";
    const after = chunk.slice(cursorCol + 1);
    return `  ${p.text}${before}${formatCursorChar(at, cursorStyle)}${after}${ANSI.fgReset}`;
  });
}

function getTabsList(state: TuiState): TuiTabSummary[] {
  return state.tabs && state.tabs.length > 0
    ? state.tabs
    : [
        {
          id: "current",
          title: state.sessionTitle || "New session",
          isActive: true,
          isWorking: state.isStreaming
        }
      ];
}

function renderHorizontalTabStrip(
  state: TuiState,
  cols: number,
  p: ThemePalette
): string | undefined {
  tuiHitboxes.tabs.length = 0;
  const tabMode = state.settings?.tabs.mode ?? "auto";
  if (tabMode === "off") return undefined;

  const tabs = getTabsList(state);
  const showNumbers = state.settings?.tabs.indicators === "numbers";
  const newBtn = `${p.bgCard}${p.text}${ANSI.bold} + ${ANSI.reset}${p.bgCanvas}`;
  const newBtnLen = visibleLength(newBtn);
  const maxTabsWidth = Math.max(20, cols - newBtnLen - 4);

  const renderedTabs: string[] = [];
  let usedWidth = 0;
  let cursorCol = 2;

  for (let i = 0; i < tabs.length; i += 1) {
    const t = tabs[i]!;
    const labelRaw = (t.title || "New session").slice(0, 20);
    const prefix = showNumbers ? `${i + 1} ` : t.isWorking ? "● " : "";
    const tabPlain = ` ${prefix}${labelRaw} × `;
    if (usedWidth + tabPlain.length > maxTabsWidth) break;

    const closeCol = cursorCol + tabPlain.length - 2;
    tuiHitboxes.tabs.push({
      index: i,
      row: 1,
      endRow: 1,
      startCol: cursorCol,
      endCol: cursorCol + tabPlain.length - 1,
      closeCol
    });
    cursorCol += tabPlain.length + 1;

    const tabStyled = t.isActive
      ? `${p.bgCard}${t.isWorking ? p.accent : p.text}${ANSI.bold} ${prefix}${p.text}${labelRaw} ${p.muted}× ${ANSI.reset}${p.bgCanvas}`
      : `${t.isWorking ? p.accent : p.muted} ${prefix}${labelRaw} × ${ANSI.reset}${p.bgCanvas}`;
    renderedTabs.push(tabStyled);
    usedWidth += tabPlain.length + 1;
  }

  tuiHitboxes.newBtnRow = 1;
  tuiHitboxes.newBtnStartCol = cursorCol;
  tuiHitboxes.newBtnEndCol = cursorCol + newBtnLen - 1;
  return ` ${renderedTabs.join(" ")} ${newBtn}`;
}

function renderVerticalTabSidebar(
  state: TuiState,
  width: number,
  height: number,
  workspaceName: string,
  p: ThemePalette
): string[] {
  tuiHitboxes.tabs.length = 0;
  const tabs = getTabsList(state);
  const showNumbers = state.settings?.tabs.indicators === "numbers";
  const rows: string[] = [];
  let currentRow = 1;

  for (let i = 0; i < tabs.length; i += 1) {
    if (rows.length >= height - 2) break;
    const t = tabs[i]!;
    const prefix = showNumbers ? `${i + 1} ` : t.isWorking ? "● " : "";
    const title = (t.title || "New session").slice(0, Math.max(8, width - 5));
    const titleLine = ` ${prefix}${title}`;
    const rowBg = t.isActive ? p.bgCard : p.bgSidebar;
    const titleColor = t.isActive ? `${p.text}${ANSI.bold}` : p.muted;
    const closeCol = width - 2;

    tuiHitboxes.tabs.push({
      index: i,
      row: currentRow,
      endRow: currentRow + 1,
      startCol: 1,
      endCol: width,
      closeCol
    });

    const gap = Math.max(1, width - visibleLength(titleLine) - 2);
    rows.push(`${rowBg}${titleColor}${titleLine}${ANSI.boldOff}${" ".repeat(gap)}${p.muted}× ${ANSI.reset}${p.bgCanvas}`);
    rows.push(`${rowBg}${padRight(` ${p.muted}${workspaceName.slice(0, width - 2)}`, width)}${ANSI.reset}${p.bgCanvas}`);
    rows.push(`${p.bgSidebar}${padRight("", width)}${ANSI.reset}${p.bgCanvas}`);
    currentRow += 3;
  }

  tuiHitboxes.newBtnRow = currentRow;
  tuiHitboxes.newBtnStartCol = 1;
  tuiHitboxes.newBtnEndCol = width;
  rows.push(`${p.bgSidebar}${padRight(` ${p.text}+ New session`, width)}${ANSI.reset}${p.bgCanvas}`);

  while (rows.length < height) {
    rows.push(`${p.bgSidebar}${padRight("", width)}${ANSI.reset}${p.bgCanvas}`);
  }
  return rows;
}

function finalizeFrame(
  lines: string[],
  cols: number,
  rows: number,
  p: ThemePalette,
  selection?: TextSelection
): string {
  lastRenderedPlainLines.length = 0;
  const out: string[] = [];

  let selR1 = -1;
  let selC1 = 0;
  let selR2 = -1;
  let selC2 = 0;
  if (selection && (selection.startRow !== selection.endRow || selection.startCol !== selection.endCol)) {
    const forward =
      selection.startRow < selection.endRow ||
      (selection.startRow === selection.endRow && selection.startCol <= selection.endCol);
    selR1 = (forward ? selection.startRow : selection.endRow) - 1;
    selC1 = Math.max(0, (forward ? selection.startCol : selection.endCol) - 1);
    selR2 = (forward ? selection.endRow : selection.startRow) - 1;
    selC2 = Math.max(0, (forward ? selection.endCol : selection.startCol) - 1);
  }

  for (let i = 0; i < rows; i += 1) {
    const raw = lines[i] ?? "";
    lastRenderedPlainLines.push(stripAnsi(raw));
    let rendered = raw;
    if (selR1 !== -1 && i >= selR1 && i <= selR2) {
      const from = i === selR1 ? selC1 : 0;
      const to = i === selR2 ? selC2 : Math.max(0, cols - 1);
      rendered = highlightAnsiColumns(raw, from, to);
    }
    out.push(`${p.bgCanvas}${p.text}${rendered}${ANSI.clearEol}${ANSI.reset}`);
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
    systemIsLight?: boolean;
  }
): string {
  const renderStart = Date.now();
  const cols = Math.max(60, info.cols);
  const rows = Math.max(16, info.rows);
  const themeName = state.settings?.theme.name ?? state.theme ?? "dark";
  const colorMode = state.settings?.theme.mode ?? "dark";
  const p = resolvePalette(themeName, colorMode, state.mode === "Plan", info.systemIsLight ?? false);
  const bar = `${p.accent}┃${p.bgCanvas}`;

  const tabMode = state.settings?.tabs.mode ?? "auto";
  const useVerticalTabs =
    tabMode !== "off" &&
    state.settings?.tabs.layout === "vertical" &&
    cols >= 100;

  const isHome =
    state.entries.length === 0 &&
    !state.isStreaming &&
    !state.overlay &&
    !state.pendingApproval &&
    !state.input.startsWith("/");

  const lines: string[] = [];

  if (!useVerticalTabs) {
    const tabStrip = renderHorizontalTabStrip(state, cols, p);
    if (tabStrip !== undefined) {
      lines.push(tabStrip);
      lines.push(`${p.dimText}${"─".repeat(Math.max(10, cols - 1))}${ANSI.reset}${p.bgCanvas}`);
    }
  }

  if (isHome) {
    const leftTabWidth = useVerticalTabs ? Math.min(28, Math.floor(cols * 0.22)) : 0;
    const areaCols = useVerticalTabs ? cols - leftTabWidth - 3 : cols;
    const logo = [
      `${p.muted}█▀▀█ █▀▀█ █▀▀█ █▀▀▄${p.text}${ANSI.bold} █▀▀█ █▀▀█ █▀▀▄ █▀▀█ █▀▀█${ANSI.boldOff}`,
      `${p.muted}█${p.dimText}▄▄${p.muted}█ █${p.dimText}▄▄${p.muted}█ █▀▀▀ █  █${p.text}${ANSI.bold} █${p.dimText}▄▄▄${p.text} █${p.dimText}▄▄${p.text}█ █▀▀▄ █▄▄▀ █▄▄█${ANSI.boldOff}`,
      `${p.muted}▀▀▀▀ █▀▀▀ ▀▀▀▀ ▀  ▀${p.text}${ANSI.bold} ▀▀▀▀ ▀▀▀▀ ▀▀▀  ▀ ▀▀ ▀  ▀${ANSI.boldOff}`
    ];
    const boxWidth = Math.min(82, areaCols - 6);
    const innerWidth = boxWidth - 2;
    const leftPad = " ".repeat(Math.max(0, Math.floor((areaCols - boxWidth) / 2)));
    const topPad = Math.max(2, Math.floor((rows - 16) / 2));

    const homeArea: string[] = [];
    for (let i = 0; i < topPad; i += 1) homeArea.push("");
    for (const l of logo) {
      const logoPad = " ".repeat(Math.max(0, Math.floor((areaCols - visibleLength(l)) / 2)));
      homeArea.push(`${logoPad}${l}`);
    }
    homeArea.push("");

    const homeInputLines = renderInputLines(
      state.input,
      state.cursorPos,
      'Ask anything... "Fix a TODO in the codebase"',
      innerWidth,
      p,
      state.settings?.cursor.style ?? "block"
    );
    homeArea.push(`${leftPad}${cardLine(bar, "", innerWidth, p)}`);
    for (const il of homeInputLines) {
      homeArea.push(`${leftPad}${cardLine(bar, il, innerWidth, p)}`);
    }
    homeArea.push(`${leftPad}${cardLine(bar, "", innerWidth, p)}`);
    const modeLine = `  ${p.accent}${state.mode}${p.muted} · ${p.text}${info.model} ${p.muted}${info.provider}${ANSI.fgReset}`;
    homeArea.push(`${leftPad}${cardLine(bar, modeLine, innerWidth, p)}`);
    homeArea.push(`${leftPad}${cardLine(bar, "", innerWidth, p)}`);

    if (state.settings?.prompt.hints !== false) {
      const hintsPlain = "shift+tab agents   ctrl+p commands";
      const hintsColored = `${p.text}shift+tab ${p.muted}agents   ${p.text}ctrl+p ${p.muted}commands`;
      const wsGap = Math.max(1, boxWidth - info.workspaceLabel.length - hintsPlain.length);
      homeArea.push(
        `${leftPad}${p.muted}${info.workspaceLabel}${" ".repeat(wsGap)}${hintsColored}`
      );
    }

    const totalHomeRows = useVerticalTabs ? rows - 1 : rows - lines.length - 1;
    while (homeArea.length < totalHomeRows) homeArea.push("");
    const dbDot = info.dbConnected ? `${p.green}● postgres` : `${p.muted}○ memory`;
    const leftStatus = ` ${dbDot}  ${p.muted}/model  /skills  /settings  /help`;
    const ver = `${p.muted}v0.1.0 `;
    const statusGap = Math.max(1, areaCols - visibleLength(leftStatus) - visibleLength(ver) - 1);
    homeArea.push(`${leftStatus}${" ".repeat(statusGap)}${ver}`);

    if (useVerticalTabs) {
      const colonIdx = info.workspaceLabel.lastIndexOf(":");
      const wsPath = colonIdx > 2 ? info.workspaceLabel.slice(0, colonIdx) : info.workspaceLabel;
      const wsName = path.basename(wsPath) || "OpenCobra";
      const leftTabRows = renderVerticalTabSidebar(state, leftTabWidth, rows, wsName, p);
      for (let r = 0; r < rows; r += 1) {
        const leftPart = `${leftTabRows[r] ?? padRight("", leftTabWidth)} ${p.muted}│ `;
        lines.push(`${leftPart}${homeArea[r] ?? ""}`);
      }
    } else {
      lines.push(...homeArea);
    }
    return finalizeFrame(lines, cols, rows, p, state.selection);
  }

  // Split-pane active session (or vertical-tabs home)
  const leftTabWidth = useVerticalTabs ? Math.min(28, Math.floor(cols * 0.22)) : 0;
  const sidebarExplicitlyHidden = state.settings?.session.sidebar === "hide";
  const rightSidebarWidth =
    !useVerticalTabs && !sidebarExplicitlyHidden && state.showSidebar && cols >= 96
      ? Math.min(32, Math.floor(cols * 0.25))
      : 0;

  const dividers = (leftTabWidth > 0 ? 3 : 0) + (rightSidebarWidth > 0 ? 3 : 0);
  const mainWidth = Math.max(36, cols - leftTabWidth - rightSidebarWidth - dividers - 2);
  const sessionInputLines = renderInputLines(
    state.input,
    state.cursorPos,
    "Message OpenCobra...",
    mainWidth - 2,
    p,
    state.settings?.cursor.style ?? "block"
  );
  const topOffset = useVerticalTabs ? 0 : lines.length;
  const approvalContentW = Math.max(20, mainWidth - 8);
  const approvalReasonLines =
    state.pendingApproval?.reason && state.pendingApproval.reason.trim()
      ? wrapText(state.pendingApproval.reason.trim(), approvalContentW).slice(0, 2)
      : [];
  const approvalDetailLines = state.pendingApproval
    ? wrapText(state.pendingApproval.detail, approvalContentW).slice(0, 3)
    : [];
  const approvalRows = state.pendingApproval
    ? 6 + approvalReasonLines.length + approvalDetailLines.length
    : 0;
  const inputRows = 6 + Math.max(1, sessionInputLines.length) + approvalRows;
  const bodyRows = Math.max(4, rows - inputRows - 1 - topOffset);

  const mainLines: string[] = [];
  const groupTools = state.settings?.session.grouping !== "none";
  for (let i = 0; i < state.entries.length; i += 1) {
    const entry = state.entries[i]!;
    if (entry.kind === "user") {
      mainLines.push(cardLine(bar, "", mainWidth - 2, p));
      for (const wl of wrapText(entry.text, mainWidth - 6)) {
        mainLines.push(cardLine(bar, `  ${p.text}${wl}`, mainWidth - 2, p));
      }
      mainLines.push(cardLine(bar, "", mainWidth - 2, p));
      mainLines.push("");
    } else if (entry.kind === "tool") {
      if (groupTools) {
        const names: string[] = [];
        let j = i;
        while (j < state.entries.length && state.entries[j]!.kind === "tool") {
          const raw = state.entries[j]!.text;
          const paren = raw.indexOf("(");
          names.push(paren > 0 ? raw.slice(0, paren) : raw);
          j += 1;
        }
        if (names.length > 1) {
          const counts = new Map<string, number>();
          for (const n of names) {
            counts.set(n, (counts.get(n) ?? 0) + 1);
          }
          const parts = [...counts.entries()].map(([name, count]) => `${count} ${name}`);
          const summary = `+ ${names.length} tools: ${parts.join(", ")}`;
          mainLines.push(`${p.muted}  ${summary.slice(0, mainWidth - 4)}`);
          i = j - 1;
          continue;
        }
      }
      mainLines.push(`${p.muted}  ⚙ ${entry.text.slice(0, mainWidth - 5)}`);
    } else if (entry.kind === "error") {
      for (const wl of wrapText(entry.text, mainWidth - 4)) {
        mainLines.push(`  ${p.red}${wl}`);
      }
      mainLines.push("");
    } else if (entry.kind === "info") {
      for (const wl of wrapText(entry.text, mainWidth - 4)) {
        mainLines.push(`  ${p.accent}${wl}`);
      }
      mainLines.push("");
    } else {
      if (state.settings?.session.markdown === "source") {
        for (const wl of wrapText(entry.text, mainWidth - 4)) {
          mainLines.push(`  ${p.text}${wl}`);
        }
      } else {
        for (const fl of formatMarkdownLines(entry.text, mainWidth, p)) {
          mainLines.push(fl);
        }
      }
      if (entry.meta) {
        mainLines.push(`  ${p.muted}${entry.meta}`);
      }
      mainLines.push("");
    }
  }

  if (state.streamingText) {
    if (state.settings?.session.markdown === "source") {
      for (const wl of wrapText(state.streamingText, mainWidth - 4)) {
        mainLines.push(`  ${p.text}${wl}`);
      }
    } else {
      for (const fl of formatMarkdownLines(state.streamingText, mainWidth, p)) {
        mainLines.push(fl);
      }
    }
  } else if (state.isStreaming) {
    const frames = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
    const animOn = state.settings?.animations !== false;
    const glyph = animOn ? `${frames[(state.spinnerFrame ?? 0) % frames.length]} ` : "";
    mainLines.push(`  ${p.accent}${glyph}Thinking...`);
  }

  if (state.overlay?.type === "commands") {
    mainLines.push("");
    mainLines.push(`  ${ANSI.bold}${p.text}Command Palette (Esc to close):${ANSI.boldOff}`);
    SLASH_COMMANDS.slice(0, 12).forEach((c, idx) => {
      const sel = idx === state.overlay?.selected ? `${p.accent}▶ ` : "  ";
      mainLines.push(`  ${sel}${p.text}${c.cmd.padEnd(13)}${p.muted}${c.desc}`);
    });
  } else if (state.overlay?.type === "sessions") {
    mainLines.push("");
    mainLines.push(`  ${ANSI.bold}${p.text}Resume Session (↑/↓ + Enter, Esc to close):${ANSI.boldOff}`);
    if (state.overlay.loading) {
      mainLines.push(`  ${p.muted}Loading sessions...`);
    } else if (state.overlay.error) {
      mainLines.push(`  ${p.red}${state.overlay.error}`);
    } else if (state.overlay.items.length === 0) {
      mainLines.push(`  ${p.muted}No saved sessions for this workspace.`);
    } else {
      state.overlay.items.slice(0, 12).forEach((s, idx) => {
        const sel = idx === state.overlay?.selected ? `${p.accent}▶ ` : "  ";
        mainLines.push(
          `  ${sel}${p.text}${s.title.padEnd(28)} ${p.muted}${s.model} (${s.messageCount} msgs)`
        );
      });
    }
  }

  const modalRows =
    state.overlay?.type === "models"
      ? renderModelModal(state.overlay, info.model, p, mainWidth)
      : state.overlay?.type === "skills"
        ? renderSkillsModal(state.overlay, p, mainWidth)
        : state.overlay?.type === "settings" && state.settings
          ? renderSettingsModal(state.overlay, state.settings, p, mainWidth)
          : !state.overlay
            ? renderSlashDropdown(state.input, state.slashSelected, p, mainWidth)
            : [];
  const effectiveBodyRows = Math.max(2, bodyRows - modalRows.length);

  const maxScroll = Math.max(0, mainLines.length - effectiveBodyRows);
  tuiHitboxes.maxScroll = maxScroll;
  const clampedScroll = Math.min(state.scrollOffset, maxScroll);
  const startIdx = Math.max(0, mainLines.length - effectiveBodyRows - clampedScroll);
  const visibleMain = mainLines.slice(startIdx, startIdx + effectiveBodyRows);
  while (visibleMain.length < effectiveBodyRows) visibleMain.push("");
  for (const row of modalRows) {
    visibleMain.push(row);
  }

  const sideLines: string[] = [];
  if (rightSidebarWidth > 0) {
    const totalTok = state.tokensIn + state.tokensOut;
    const usedPct = Math.min(100, Math.round((totalTok / 128_000) * 100));
    const cachedTok = state.tokensCached ?? 0;
    const cachedPct = state.tokensIn > 0 ? Math.min(100, Math.round((cachedTok / state.tokensIn) * 100)) : 0;

    sideLines.push(`${ANSI.bold}${p.text}${(state.sessionTitle || "New session").slice(0, rightSidebarWidth)}${ANSI.boldOff}`);
    sideLines.push(`${p.muted}Provider: ${info.provider}`);
    sideLines.push(`${p.muted}Model:    ${info.model.slice(0, rightSidebarWidth - 10)}`);
    sideLines.push("");
    sideLines.push(`${ANSI.bold}${p.text}Context${ANSI.boldOff}`);
    sideLines.push(`${p.muted}${totalTok.toLocaleString()} tokens`);
    sideLines.push(`${p.muted}${usedPct}% used`);
    sideLines.push(`${p.muted}${cachedPct}% cached`);
    sideLines.push(
      info.dbConnected
        ? `${p.green}● postgres ${p.muted}Connected`
        : `${p.muted}○ memory   Local`
    );
    sideLines.push("");
    sideLines.push(`${ANSI.bold}${p.text}Modified Files${ANSI.boldOff}`);
    if (state.modifiedFiles.length === 0) {
      sideLines.push(`${p.muted}(none yet)`);
    } else {
      for (const f of state.modifiedFiles.slice(-8)) {
        sideLines.push(`${p.green}• ${f.slice(0, rightSidebarWidth - 3)}`);
      }
    }
  }

  const mainFooterRows: string[] = [];
  if (clampedScroll > 0 && !state.overlay) {
    const jumpPlain = "Jump to latest ↓";
    const jumpPad = Math.max(1, mainWidth - jumpPlain.length);
    tuiHitboxes.jumpRow = topOffset + bodyRows + 1;
    tuiHitboxes.jumpStartCol = leftTabWidth + (leftTabWidth > 0 ? 3 : 0) + jumpPad + 1;
    tuiHitboxes.jumpEndCol = tuiHitboxes.jumpStartCol + jumpPlain.length - 1;
    mainFooterRows.push(` ${" ".repeat(jumpPad)}${p.muted}${jumpPlain}`);
  } else {
    tuiHitboxes.jumpRow = -1;
    mainFooterRows.push("");
  }

  tuiHitboxes.approvalButtons = [];
  if (state.pendingApproval) {
    const req = state.pendingApproval;
    const selectedIdx = req.selected ?? 0;
    const amberBar = `${p.amber}┃${p.bgCanvas}`;
    const colBase = leftTabWidth + (leftTabWidth > 0 ? 3 : 0);

    mainFooterRows.push(` ${cardLine(amberBar, "", mainWidth - 2, p)}`);
    mainFooterRows.push(
      ` ${cardLine(
        amberBar,
        `  ${p.amber}${ANSI.bold}Permission Required${ANSI.boldOff}${p.muted}  ·  ${p.text}${req.toolName.toUpperCase()}${p.muted} (${req.riskLevel})`,
        mainWidth - 2,
        p
      )}`
    );
    for (const rl of approvalReasonLines) {
      mainFooterRows.push(` ${cardLine(amberBar, `  ${p.muted}${rl}${ANSI.fgReset}`, mainWidth - 2, p)}`);
    }
    for (const dl of approvalDetailLines) {
      mainFooterRows.push(` ${cardLine(amberBar, `  ${p.green}${dl}${ANSI.fgReset}`, mainWidth - 2, p)}`);
    }
    mainFooterRows.push(` ${cardLine(amberBar, "", mainWidth - 2, p)}`);

    const buttons: Array<{
      decision: "once" | "always" | "deny";
      label: string;
      activeColor: string;
    }> = [
      { decision: "once", label: " [y] Yes, allow once ", activeColor: p.green },
      { decision: "always", label: " [a] Always allow ", activeColor: p.amber },
      { decision: "deny", label: " [n] No, deny ", activeColor: p.red }
    ];

    const btnRow = topOffset + visibleMain.length + mainFooterRows.length + 1;
    let btnLine = "  ";
    // " " (1) + "┃" (1) + " " (1) + "  " (2) = 5 chars before first button (1-indexed col = colBase + 6)
    let cursorCol = colBase + 6;
    buttons.forEach((btn, idx) => {
      const isSelected = idx === selectedIdx;
      const styled = isSelected
        ? `\x1b[7m${btn.activeColor}${ANSI.bold}${btn.label}${ANSI.boldOff}\x1b[27m${p.bgCard}`
        : `${p.text}${btn.label}`;
      tuiHitboxes.approvalButtons.push({
        decision: btn.decision,
        row: btnRow,
        startCol: cursorCol,
        endCol: cursorCol + btn.label.length - 1
      });
      btnLine += styled;
      cursorCol += btn.label.length;
      if (idx < buttons.length - 1) {
        btnLine += "  ";
        cursorCol += 2;
      }
    });
    mainFooterRows.push(` ${cardLine(amberBar, btnLine, mainWidth - 2, p)}`);
    mainFooterRows.push(
      ` ${cardLine(
        amberBar,
        `  ${p.muted}Click a button, press y/a/n, or ←/→ + Enter  (Esc to deny)`,
        mainWidth - 2,
        p
      )}`
    );
    mainFooterRows.push("");
  }
  mainFooterRows.push(` ${cardLine(bar, "", mainWidth - 2, p)}`);
  for (const il of sessionInputLines) {
    mainFooterRows.push(` ${cardLine(bar, il, mainWidth - 2, p)}`);
  }
  mainFooterRows.push(` ${cardLine(bar, "", mainWidth - 2, p)}`);
  const footerLeft = `  ${p.accent}${state.mode}${p.muted} · ${p.text}${info.model} ${p.muted}${info.provider}${ANSI.fgReset}`;
  mainFooterRows.push(` ${cardLine(bar, footerLeft, mainWidth - 2, p)}`);
  mainFooterRows.push(` ${cardLine(bar, "", mainWidth - 2, p)}`);

  const tokCount = `${state.tokensIn + state.tokensOut} tok`;
  const hintRightPlain = state.settings?.prompt.hints !== false ? `${tokCount}   ctrl+p commands` : tokCount;
  const hintRightColor =
    state.settings?.prompt.hints !== false
      ? `${p.muted}${tokCount}   ${p.text}ctrl+p ${p.muted}commands`
      : `${p.muted}${tokCount}`;
  const leftHintPlain = rightSidebarWidth > 0 ? "shift+tab agents   ctrl+b sidebar" : info.workspaceLabel;
  const leftHintColor =
    rightSidebarWidth > 0
      ? `${p.text}shift+tab ${p.muted}agents   ${p.text}ctrl+b ${p.muted}sidebar`
      : `${p.muted}${info.workspaceLabel}`;
  const hintGap = Math.max(1, mainWidth - leftHintPlain.length - hintRightPlain.length);
  mainFooterRows.push(` ${padRight(`${leftHintColor}${" ".repeat(hintGap)}${hintRightColor}`, mainWidth)}`);

  const allMainRows = [...visibleMain, ...mainFooterRows];
  const totalContentRows = allMainRows.length;
  const colonIdx = info.workspaceLabel.lastIndexOf(":");
  const wsPath = colonIdx > 2 ? info.workspaceLabel.slice(0, colonIdx) : info.workspaceLabel;
  const wsName = path.basename(wsPath) || "OpenCobra";
  const leftTabRows = useVerticalTabs
    ? renderVerticalTabSidebar(state, leftTabWidth, totalContentRows, wsName, p)
    : [];

  for (let r = 0; r < totalContentRows; r += 1) {
    const leftTabPart = useVerticalTabs ? `${leftTabRows[r] ?? padRight("", leftTabWidth)} ${p.muted}│ ` : "";
    const mainPart = padRight(allMainRows[r] ?? "", mainWidth);
    let rightPart = "";
    if (rightSidebarWidth > 0) {
      if (r < bodyRows) {
        rightPart = ` ${p.muted}│ ${padRight(sideLines[r] ?? "", rightSidebarWidth)}`;
      } else if (r === totalContentRows - 1) {
        rightPart = ` ${p.muted}│ ${p.muted}${info.workspaceLabel.slice(0, rightSidebarWidth)}`;
      } else {
        rightPart = ` ${p.muted}│ ${padRight("", rightSidebarWidth)}`;
      }
    }
    lines.push(`${leftTabPart}${mainPart}${rightPart}`);
  }

  const timingSuffix = state.settings?.debug.timing ? `  ${p.muted}${Date.now() - renderStart}ms` : "";
  const bottomLeft = state.settings?.debug.devtools
    ? ` ${p.green}✓ ${p.muted}Server   ○ UI   Theme   Tools   Experiments${timingSuffix}`
    : ` ${info.dbConnected ? `${p.green}● postgres` : `${p.muted}○ memory`}  ${p.muted}/model  /skills  /settings  /help`;
  lines.push(bottomLeft);

  return finalizeFrame(lines, cols, rows, p, state.selection);
}
