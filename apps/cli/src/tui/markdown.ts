import { ANSI, padRight, type ThemePalette } from "./ansi.js";

/**
 * Word-wraps text into fixed-width lines while preserving empty lines.
 */
export function wrapText(text: string, width: number): string[] {
  const safeWidth = Math.max(4, width);
  const out: string[] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    if (rawLine.length === 0) {
      out.push("");
      continue;
    }
    if (rawLine.length <= safeWidth) {
      out.push(rawLine);
      continue;
    }
    const leadingMatch = /^(\s*)/.exec(rawLine);
    const indent = leadingMatch?.[1] ?? "";
    const words = rawLine.trimStart().split(/\s+/);
    let current = indent;
    for (const word of words) {
      if (!word) continue;
      if (word.length > safeWidth) {
        if (current.trim().length > 0) {
          out.push(current);
          current = "";
        }
        for (let i = 0; i < word.length; i += safeWidth) {
          out.push(word.slice(i, i + safeWidth));
        }
        continue;
      }
      const sep = current.trim().length > 0 ? " " : "";
      const candidate = `${current}${sep}${word}`;
      if (candidate.length <= safeWidth) {
        current = candidate;
      } else {
        if (current.length > 0) out.push(current);
        current = word;
      }
    }
    if (current.length > 0) out.push(current);
  }
  return out;
}

/**
 * Applies inline markdown styling (headings, blockquotes, rules, bullets, bold, italic, code, links) to a single line.
 */
export function formatMarkdownLine(line: string, p: ThemePalette): string {
  const trimmed = line.trimStart();
  const headingMatch = /^(#{1,6})\s+(.*)$/.exec(trimmed);
  if (headingMatch) {
    const content = headingMatch[2] ?? "";
    return `${p.purple}${ANSI.bold}${content}${ANSI.boldOff}${p.text}`;
  }
  if (/^([-*_])\1{2,}\s*$/.test(trimmed)) {
    return `${p.muted}${"─".repeat(40)}${p.text}`;
  }
  const quoteMatch = /^(\s*)>\s?(.*)$/.exec(line);
  if (quoteMatch) {
    const indent = quoteMatch[1] ?? "";
    const inner = applyInlineMarkdown(quoteMatch[2] ?? "", p);
    return `${indent}${p.accent}│${p.text} ${inner}`;
  }
  const bulletMatch = /^(\s*)([-*+]|\d+\.)(\s+)(.*)$/.exec(line);
  if (bulletMatch) {
    const indent = bulletMatch[1] ?? "";
    const marker = bulletMatch[2] ?? "";
    const space = bulletMatch[3] ?? " ";
    const body = applyInlineMarkdown(bulletMatch[4] ?? "", p);
    return `${indent}${p.amber}${marker}${p.text}${space}${body}`;
  }
  return applyInlineMarkdown(line, p);
}

const TABLE_SEP_RE = /^\s*\|?(\s*:?-{2,}:?\s*\|)+\s*(:?-{2,}:?\s*\|?)?\s*$/;

interface StyledSpan {
  text: string;
  kind: "plain" | "bold" | "italic" | "code" | "strike" | "link";
}

function tokenizeInlineMarkdown(text: string): StyledSpan[] {
  const spans: StyledSpan[] = [];
  const re =
    /`([^`]+)`|\*\*([^*]+)\*\*|__([^_]+)__|~~([^~]+)~~|\[([^\]]+)\]\(([^)]+)\)|\*([^*\s][^*]*?)\*|(?<![a-zA-Z0-9_])_([^_\s][^_]*?)_(?![a-zA-Z0-9_])/g;
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    if (match.index > last) {
      spans.push({ text: text.slice(last, match.index), kind: "plain" });
    }
    if (match[1] !== undefined) {
      spans.push({ text: match[1], kind: "code" });
    } else if (match[2] !== undefined) {
      spans.push({ text: match[2], kind: "bold" });
    } else if (match[3] !== undefined) {
      spans.push({ text: match[3], kind: "bold" });
    } else if (match[4] !== undefined) {
      spans.push({ text: match[4], kind: "strike" });
    } else if (match[5] !== undefined) {
      const label = match[5];
      const url = match[6] ?? "";
      spans.push({ text: label, kind: "link" });
      if (url && url !== label) {
        spans.push({ text: ` (${url})`, kind: "plain" });
      }
    } else if (match[7] !== undefined) {
      spans.push({ text: match[7], kind: "italic" });
    } else if (match[8] !== undefined) {
      spans.push({ text: match[8], kind: "italic" });
    }
    last = re.lastIndex;
  }
  if (last < text.length) {
    spans.push({ text: text.slice(last), kind: "plain" });
  }
  return spans;
}

function styleSpanChunk(chunk: string, kind: StyledSpan["kind"], p: ThemePalette): string {
  if (kind === "bold") return `${p.amber}${ANSI.bold}${chunk}${ANSI.boldOff}${p.text}`;
  if (kind === "italic") return `\x1b[3m${chunk}\x1b[23m`;
  if (kind === "code") return `${p.green}${chunk}${p.text}`;
  if (kind === "strike") return `\x1b[9m${chunk}\x1b[29m`;
  if (kind === "link") return `${p.accent}\x1b[4m${chunk}\x1b[24m${p.text}`;
  return `${p.text}${chunk}`;
}

function applyInlineMarkdown(text: string, p: ThemePalette): string {
  return tokenizeInlineMarkdown(text)
    .map((span) => styleSpanChunk(span.text, span.kind, p))
    .join("");
}

function visibleMarkdownLength(text: string): number {
  return tokenizeInlineMarkdown(text).reduce((sum, s) => sum + s.text.length, 0);
}

function wrapStyledMarkdown(
  text: string,
  width: number,
  p: ThemePalette,
  firstPrefix = "",
  firstPrefixLen = 0,
  contPrefix = "",
  contPrefixLen = 0,
  forceBold = false
): string[] {
  const safeWidth = Math.max(4, width);
  const spans = tokenizeInlineMarkdown(text);
  const lines: string[] = [];
  let isFirstLine = true;
  let currentLine = firstPrefix;
  let currentLen = firstPrefixLen;

  const startNextLine = () => {
    lines.push(currentLine);
    isFirstLine = false;
    currentLine = contPrefix;
    currentLen = contPrefixLen;
  };

  const styleChunk = (chunk: string, kind: StyledSpan["kind"]): string => {
    if (forceBold && kind === "plain") {
      return `${p.purple}${ANSI.bold}${chunk}${ANSI.boldOff}${p.text}`;
    }
    return styleSpanChunk(chunk, kind, p);
  };

  for (const span of spans) {
    const parts = span.text.split(/(\s+)/);
    for (const part of parts) {
      if (!part) continue;
      const activePrefixLen = isFirstLine ? firstPrefixLen : contPrefixLen;
      if (/^\s+$/.test(part)) {
        if (currentLen <= activePrefixLen) continue;
        if (currentLen + part.length <= safeWidth) {
          currentLine += styleChunk(part, span.kind);
          currentLen += part.length;
        } else {
          startNextLine();
        }
        continue;
      }
      const availWidth = Math.max(4, safeWidth - activePrefixLen);
      if (part.length > availWidth) {
        for (let i = 0; i < part.length; i += availWidth) {
          const slice = part.slice(i, i + availWidth);
          const linePrefixLen = isFirstLine ? firstPrefixLen : contPrefixLen;
          if (currentLen + slice.length > safeWidth && currentLen > linePrefixLen) {
            startNextLine();
          }
          currentLine += styleChunk(slice, span.kind);
          currentLen += slice.length;
        }
        continue;
      }
      if (currentLen + part.length > safeWidth && currentLen > activePrefixLen) {
        startNextLine();
      }
      currentLine += styleChunk(part, span.kind);
      currentLen += part.length;
    }
  }
  if (currentLine || lines.length === 0) {
    lines.push(currentLine);
  }
  return lines;
}

function parseTableRow(line: string): string[] {
  const trimmed = line.trim();
  const stripped = trimmed.replace(/^\|/, "").replace(/\|$/, "");
  return stripped.split("|").map((cell) => cell.trim());
}

function isTableStart(lines: string[], index: number): boolean {
  if (index + 1 >= lines.length) return false;
  const header = lines[index] ?? "";
  const sep = lines[index + 1] ?? "";
  return header.includes("|") && TABLE_SEP_RE.test(sep);
}

function computeColumnWidths(rows: string[][], numCols: number, maxTableWidth: number): number[] {
  const desired = new Array<number>(numCols).fill(4);
  for (const row of rows) {
    for (let c = 0; c < numCols; c += 1) {
      const cellLen = visibleMarkdownLength(row[c] ?? "");
      if (cellLen > desired[c]!) desired[c] = cellLen;
    }
  }
  const borderOverhead = 3 * numCols + 1;
  const available = Math.max(numCols * 4, maxTableWidth - borderOverhead);
  const totalDesired = desired.reduce((sum, w) => sum + w, 0);
  if (totalDesired <= available) {
    return desired;
  }
  const widths = desired.map((w) => Math.max(4, Math.floor((w / totalDesired) * available)));
  let diff = available - widths.reduce((sum, w) => sum + w, 0);
  let idx = 0;
  while (diff > 0 && widths.length > 0) {
    widths[idx % widths.length]! += 1;
    diff -= 1;
    idx += 1;
  }
  return widths;
}

function renderMarkdownTable(
  header: string[],
  bodyRows: string[][],
  maxTableWidth: number,
  p: ThemePalette
): string[] {
  const numCols = Math.max(header.length, ...bodyRows.map((r) => r.length), 1);
  const allRows = [header, ...bodyRows];
  const colWidths = computeColumnWidths(allRows, numCols, maxTableWidth);

  const hBorder = (left: string, mid: string, right: string): string =>
    `  ${p.muted}${left}${colWidths.map((w) => "─".repeat(w + 2)).join(mid)}${right}${p.text}`;

  const renderRow = (cells: string[], isHeader: boolean): string[] => {
    const wrappedCols = colWidths.map((w, c) => {
      const cellText = cells[c] ?? "";
      return isHeader
        ? wrapText(cellText, w).map((raw) => `${p.purple}${ANSI.bold}${raw}${ANSI.boldOff}${p.text}`)
        : wrapStyledMarkdown(cellText, w, p);
    });
    const rowHeight = Math.max(1, ...wrappedCols.map((lines) => lines.length));
    const rowLines: string[] = [];
    for (let r = 0; r < rowHeight; r += 1) {
      const parts = colWidths.map((w, c) => {
        const styled = wrappedCols[c]?.[r] ?? "";
        return ` ${padRight(styled, w)} `;
      });
      rowLines.push(`  ${p.muted}│${parts.join(`${p.muted}│`)}${p.muted}│${p.text}`);
    }
    return rowLines;
  };

  const out: string[] = [];
  out.push(hBorder("┌", "┬", "┐"));
  out.push(...renderRow(header, true));
  if (bodyRows.length > 0) {
    out.push(hBorder("├", "┼", "┤"));
    for (let r = 0; r < bodyRows.length; r += 1) {
      out.push(...renderRow(bodyRows[r]!, false));
      if (r < bodyRows.length - 1) {
        out.push(hBorder("├", "┼", "┤"));
      }
    }
  }
  out.push(hBorder("└", "┴", "┘"));
  return out;
}

/**
 * Renders markdown text (code blocks, box-drawing tables, headings, bullets, inline styles)
 * into terminal-ready lines wrapped to `width`.
 */
export function formatMarkdownLines(
  text: string,
  width: number,
  p: ThemePalette
): string[] {
  const out: string[] = [];
  const rawLines = text.split(/\r?\n/);
  const contentWidth = Math.max(12, width - 4);
  let inCodeBlock = false;

  for (let i = 0; i < rawLines.length; i += 1) {
    const rawLine = rawLines[i] ?? "";
    const trimmed = rawLine.trimStart();

    if (trimmed.startsWith("```")) {
      inCodeBlock = !inCodeBlock;
      const lang = inCodeBlock ? trimmed.slice(3).trim() : "";
      const ruleLen = Math.min(48, Math.max(12, width - 6));
      if (lang) {
        const tailLen = Math.max(4, ruleLen - lang.length - 5);
        out.push(`  ${p.muted}─── ${p.text}${lang} ${p.muted}${"─".repeat(tailLen)}${p.text}`);
      } else {
        out.push(`  ${p.muted}${"─".repeat(ruleLen)}${p.text}`);
      }
      continue;
    }

    if (inCodeBlock) {
      for (const wl of wrapText(rawLine, contentWidth)) {
        out.push(`  ${p.bgCard}${padRight(` ${p.green}${wl}`, contentWidth)}${ANSI.reset}${p.bgCanvas}`);
      }
      continue;
    }

    if (isTableStart(rawLines, i)) {
      const header = parseTableRow(rawLine);
      const bodyRows: string[][] = [];
      let j = i + 2;
      while (j < rawLines.length) {
        const candidate = rawLines[j] ?? "";
        if (!candidate.trim() || !candidate.includes("|")) break;
        bodyRows.push(parseTableRow(candidate));
        j += 1;
      }
      out.push(...renderMarkdownTable(header, bodyRows, Math.max(20, width - 4), p));
      i = j - 1;
      continue;
    }

    if (rawLine.trim() === "") {
      out.push("");
      continue;
    }

    const headingMatch = /^(#{1,6})\s+(.*)$/.exec(trimmed);
    if (headingMatch) {
      const content = headingMatch[2] ?? "";
      for (const hl of wrapStyledMarkdown(content, contentWidth, p, "", 0, "", 0, true)) {
        out.push(`  ${hl}`);
      }
      continue;
    }

    if (/^([-*_])\1{2,}\s*$/.test(trimmed)) {
      out.push(`  ${p.muted}${"─".repeat(Math.min(48, contentWidth))}${p.text}`);
      continue;
    }

    const quoteMatch = /^(\s*)>\s?(.*)$/.exec(rawLine);
    if (quoteMatch) {
      const indent = quoteMatch[1] ?? "";
      const prefix = `${indent}${p.accent}│${p.text} `;
      const prefixLen = indent.length + 2;
      for (const ql of wrapStyledMarkdown(
        quoteMatch[2] ?? "",
        contentWidth,
        p,
        prefix,
        prefixLen,
        prefix,
        prefixLen
      )) {
        out.push(`  ${ql}`);
      }
      continue;
    }

    const listMatch = /^(\s*)([-*+]|\d+\.)(\s+)(.*)$/.exec(rawLine);
    if (listMatch) {
      const indent = listMatch[1] ?? "";
      const marker = listMatch[2] ?? "";
      const space = listMatch[3] ?? " ";
      let body = listMatch[4] ?? "";
      let taskPrefix = "";
      let taskLen = 0;
      const taskMatch = /^\[( |x|X)\]\s+(.*)$/.exec(body);
      if (taskMatch) {
        const checked = taskMatch[1] !== " ";
        taskPrefix = checked ? `${p.green}☑${p.text} ` : `${p.muted}☐${p.text} `;
        taskLen = 2;
        body = taskMatch[2] ?? "";
      }
      const displayMarker = marker === "-" || marker === "*" || marker === "+" ? "•" : marker;
      const firstPrefix = `${indent}${p.amber}${displayMarker}${p.text}${space}${taskPrefix}`;
      const firstLen = indent.length + displayMarker.length + space.length + taskLen;
      const contIndent = " ".repeat(indent.length + displayMarker.length + space.length);
      for (const ll of wrapStyledMarkdown(
        body,
        contentWidth,
        p,
        firstPrefix,
        firstLen,
        contIndent,
        contIndent.length
      )) {
        out.push(`  ${ll}`);
      }
      continue;
    }

    for (const pl of wrapStyledMarkdown(rawLine, contentWidth, p)) {
      out.push(`  ${p.text}${pl}`);
    }
  }
  return out;
}
