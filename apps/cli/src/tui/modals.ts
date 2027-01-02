import type { CliSettings } from "@opencobra/config";
import { filterSettingsItems, type SettingItemDef } from "./settings-modal.js";
import { filterSlashCommands } from "./slash-commands.js";
import { ANSI, padRight, visibleLength, type ThemePalette } from "./ansi.js";
import { wrapText } from "./markdown.js";
import type { TuiState } from "./types.js";

export function renderModelModal(
  overlay: Extract<NonNullable<TuiState["overlay"]>, { type: "models" }>,
  currentModel: string,
  p: ThemePalette,
  width: number
): string[] {
  const modalW = Math.max(44, width - 2);
  const rows: string[] = [];
  const bg = p.bgCard;

  rows.push(`${bg}${padRight("", modalW)}${ANSI.reset}${p.bgCanvas}`);
  const searchLeft = overlay.query
    ? `  ${p.text}${overlay.query}\x1b[7m \x1b[27m${ANSI.fgReset}`
    : `  \x1b[7mS\x1b[27m${p.muted}earch models${ANSI.fgReset}`;
  const escRight = `${p.muted}esc  ${ANSI.fgReset}`;
  const searchGap = Math.max(1, modalW - visibleLength(searchLeft) - visibleLength(escRight));
  rows.push(`${bg}${searchLeft}${" ".repeat(searchGap)}${escRight}${ANSI.reset}${p.bgCanvas}`);
  rows.push(`${bg}${padRight("", modalW)}${ANSI.reset}${p.bgCanvas}`);

  if (overlay.loading) {
    rows.push(`${bg}${padRight(`  ${p.muted}Fetching models...`, modalW)}${ANSI.reset}${p.bgCanvas}`);
  } else if (overlay.error) {
    rows.push(`${bg}${padRight(`  ${p.red}${overlay.error}`, modalW)}${ANSI.reset}${p.bgCanvas}`);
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
      rows.push(`${bg}${padRight(`  ${p.muted}No matching models`, modalW)}${ANSI.reset}${p.bgCanvas}`);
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
          rows.push(`${bg}${padRight(`  ${p.muted}${m.providerName}`, modalW)}${ANSI.reset}${p.bgCanvas}`);
        }
        const isSel = globalIdx === clamped;
        const isCur = m.modelId === currentModel;
        const rowBg = isSel ? p.bgSelect : bg;
        const prefix = isSel ? `${p.accent}┃${rowBg} ` : isCur ? ` ${p.accent}•${rowBg}` : "  ";
        const labelColor = isSel ? `${p.text}${ANSI.bold}` : p.text;
        const line = `${prefix}${labelColor}${m.modelId}${ANSI.boldOff}`;
        rows.push(`${rowBg}${padRight(line, modalW)}${ANSI.reset}${p.bgCanvas}`);
      });
    }
  }

  rows.push(`${bg}${padRight("", modalW)}${ANSI.reset}${p.bgCanvas}`);
  const footer = `  ${p.text}enter${p.muted} select   ${p.text}↑/↓${p.muted} navigate   ${p.text}type${p.muted} search`;
  rows.push(`${bg}${padRight(footer, modalW)}${ANSI.reset}${p.bgCanvas}`);
  return rows.map((r) => ` ${r}`);
}

export function renderSkillsModal(
  overlay: Extract<NonNullable<TuiState["overlay"]>, { type: "skills" }>,
  p: ThemePalette,
  width: number
): string[] {
  const modalW = Math.max(52, width - 2);
  const rows: string[] = [];
  const bg = p.bgCard;

  rows.push(`${bg}${padRight("", modalW)}${ANSI.reset}${p.bgCanvas}`);
  const titleLeft = `  ${ANSI.bold}${p.text}Skills${ANSI.boldOff}`;
  const escRight = `${p.muted}esc  ${ANSI.fgReset}`;
  const titleGap = Math.max(1, modalW - visibleLength(titleLeft) - visibleLength(escRight));
  rows.push(`${bg}${titleLeft}${" ".repeat(titleGap)}${escRight}${ANSI.reset}${p.bgCanvas}`);
  rows.push(`${bg}${padRight("", modalW)}${ANSI.reset}${p.bgCanvas}`);

  const searchLine = overlay.query
    ? `  ${p.text}${overlay.query}\x1b[7m \x1b[27m${ANSI.fgReset}`
    : `  \x1b[7mS\x1b[27m${p.muted}earch${ANSI.fgReset}`;
  rows.push(`${bg}${padRight(searchLine, modalW)}${ANSI.reset}${p.bgCanvas}`);
  rows.push(`${bg}${padRight("", modalW)}${ANSI.reset}${p.bgCanvas}`);

  const q = overlay.query.trim().toLowerCase();
  const filtered = q
    ? overlay.items.filter(
        (s) =>
          s.name.toLowerCase().includes(q) ||
          s.description.toLowerCase().includes(q)
      )
    : overlay.items;

  if (filtered.length === 0) {
    rows.push(`${bg}${padRight(`  ${p.muted}No matching skills`, modalW)}${ANSI.reset}${p.bgCanvas}`);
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
      const rowBg = isSel ? p.bgSelect : bg;
      const prefix = isSel ? `${p.accent}┃${rowBg} ` : "  ";
      const nameTxt = s.name.slice(0, nameCol).padEnd(nameCol);
      const descTxt = s.description.slice(0, descCol);
      const nameColor = isSel ? `${p.text}${ANSI.bold}` : p.text;
      const descColor = isSel ? p.text : p.muted;
      const line = `${prefix}${nameColor}${nameTxt}${ANSI.boldOff} ${descColor}${descTxt}`;
      rows.push(`${rowBg}${padRight(line, modalW)}${ANSI.reset}${p.bgCanvas}`);
    });

    const selectedSkill = filtered[clamped];
    if (selectedSkill) {
      rows.push(`${bg}${padRight("", modalW)}${ANSI.reset}${p.bgCanvas}`);
      for (const dl of wrapText(selectedSkill.description, modalW - 4).slice(0, 4)) {
        rows.push(`${bg}${padRight(`  ${p.muted}${dl}`, modalW)}${ANSI.reset}${p.bgCanvas}`);
      }
    }
  }

  rows.push(`${bg}${padRight("", modalW)}${ANSI.reset}${p.bgCanvas}`);
  const footer = `  ${p.text}enter${p.muted} insert   ${p.text}↑/↓${p.muted} navigate   ${p.text}type${p.muted} search`;
  rows.push(`${bg}${padRight(footer, modalW)}${ANSI.reset}${p.bgCanvas}`);
  return rows.map((r) => ` ${r}`);
}

export function renderSettingsModal(
  overlay: Extract<NonNullable<TuiState["overlay"]>, { type: "settings" }>,
  settings: CliSettings,
  p: ThemePalette,
  width: number
): string[] {
  const modalW = Math.max(52, width - 2);
  const rows: string[] = [];
  const bg = p.bgCard;

  rows.push(`${bg}${padRight("", modalW)}${ANSI.reset}${p.bgCanvas}`);
  const searchLeft = overlay.query
    ? `  ${p.text}${overlay.query}\x1b[7m \x1b[27m${ANSI.fgReset}`
    : `  \x1b[7mS\x1b[27m${p.muted}earch settings${ANSI.fgReset}`;
  const escRight = `${p.muted}esc  ${ANSI.fgReset}`;
  const searchGap = Math.max(1, modalW - visibleLength(searchLeft) - visibleLength(escRight));
  rows.push(`${bg}${searchLeft}${" ".repeat(searchGap)}${escRight}${ANSI.reset}${p.bgCanvas}`);
  rows.push(`${bg}${padRight("", modalW)}${ANSI.reset}${p.bgCanvas}`);

  const filtered: SettingItemDef[] = filterSettingsItems(overlay.query);
  if (filtered.length === 0) {
    rows.push(`${bg}${padRight(`  ${p.muted}No matching settings`, modalW)}${ANSI.reset}${p.bgCanvas}`);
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
          rows.push(`${bg}${padRight("", modalW)}${ANSI.reset}${p.bgCanvas}`);
        }
        lastSection = item.section;
        rows.push(`${bg}${padRight(`  ${p.muted}${item.section}`, modalW)}${ANSI.reset}${p.bgCanvas}`);
      }
      const isSel = globalIdx === clamped;
      const rowBg = isSel ? p.bgSelect : bg;
      const prefix = isSel ? `${p.accent}┃${rowBg} ` : "  ";
      const valRaw = item.getDisplay(settings);
      const valDisplay =
        isSel && item.kind === "enum" && !valRaw.includes("↵")
          ? `< ${valRaw} >`
          : valRaw;
      const leftPart = `${prefix}${isSel ? `${p.text}${ANSI.bold}` : p.text}${item.label}${ANSI.boldOff}`;
      const rightPart = `${isSel ? p.text : p.muted}${valDisplay}  ${ANSI.fgReset}`;
      const gap = Math.max(1, modalW - visibleLength(leftPart) - visibleLength(rightPart));
      rows.push(`${rowBg}${leftPart}${" ".repeat(gap)}${rightPart}${ANSI.reset}${p.bgCanvas}`);
    });

    const activeItem = filtered[clamped];
    if (activeItem) {
      rows.push(`${bg}${padRight("", modalW)}${ANSI.reset}${p.bgCanvas}`);
      rows.push(`${bg}${padRight(`  ${p.muted}${activeItem.description}`, modalW)}${ANSI.reset}${p.bgCanvas}`);
    }
  }

  rows.push(`${bg}${padRight("", modalW)}${ANSI.reset}${p.bgCanvas}`);
  return rows.map((r) => ` ${r}`);
}

export function renderSlashDropdown(
  input: string,
  selected: number,
  p: ThemePalette,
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
    const bg = isSel ? p.bgSelect : p.bgCard;
    const cmdColor = isSel ? `${p.text}${ANSI.bold}` : p.text;
    const descColor = isSel ? p.text : p.muted;
    const line = `  ${cmdColor}${item.cmd.padEnd(14)}${ANSI.boldOff}${descColor}${item.desc.slice(0, Math.max(10, width - 18))}`;
    return `${bg}${padRight(line, width)}${ANSI.reset}${p.bgCanvas}`;
  });
}
