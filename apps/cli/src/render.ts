/**
 * Minimal ANSI terminal rendering helpers: markdown-ish text and
 * colorized unified diffs. Cross-platform: only standard ANSI codes.
 */

const RESET = "\x1b[0m";
const DIM = "\x1b[2m";
const BOLD = "\x1b[1m";
const RED = "\x1b[31m";
const GREEN = "\x1b[32m";
const YELLOW = "\x1b[33m";
const CYAN = "\x1b[36m";

/**
 * Returns true when the terminal likely supports ANSI colors.
 */
export function supportsColor(): boolean {
  const term = process.env.TERM ?? "";
  const isWindows = process.platform === "win32";
  if (process.env.NO_COLOR) return false;
  if (process.env.FORCE_COLOR) return true;
  if (isWindows) return true; // modern Windows terminals support ANSI
  return term !== "dumb" && term !== "";
}

/**
 * Renders plain text with lightweight markdown styling:
 * headings, bold, inline code, code fences, and list bullets.
 */
export function renderMarkdown(text: string, color = supportsColor()): string {
  const lines = text.split(/\r?\n/);
  const out: string[] = [];
  let inCodeBlock = false;

  for (const line of lines) {
    if (line.trimStart().startsWith("```")) {
      inCodeBlock = !inCodeBlock;
      out.push(color ? `${DIM}${line}${RESET}` : line);
      continue;
    }
    if (inCodeBlock) {
      out.push(color ? `${DIM}${line}${RESET}` : line);
      continue;
    }

    const heading = /^(#{1,4})\s+(.*)$/.exec(line);
    if (heading) {
      const text = heading[2] ?? "";
      out.push(color ? `${BOLD}${text}${RESET}` : text);
      continue;
    }

    const bullet = /^(\s*)[-*]\s+(.*)$/.exec(line);
    if (bullet) {
      const indent = bullet[1] ?? "";
      const content = bullet[2] ?? "";
      out.push(`${indent}${color ? `${CYAN}•${RESET}` : "•"} ${styleInline(content, color)}`);
      continue;
    }

    out.push(styleInline(line, color));
  }
  return out.join("\n");
}

function styleInline(text: string, color: boolean): string {
  if (!color) {
    return text
      .replace(/\*\*(.+?)\*\*/g, "$1")
      .replace(/`([^`]+)`/g, "$1");
  }
  return text
    .replace(/\*\*(.+?)\*\*/g, `${BOLD}$1${RESET}`)
    .replace(/`([^`]+)`/g, `${YELLOW}$1${RESET}`);
}

/**
 * Renders a unified diff with red removals and green additions.
 */
export function renderDiff(diffText: string, color = supportsColor()): string {
  if (!color) return diffText;
  return diffText
    .split(/\r?\n/)
    .map((line) => {
      if (line.startsWith("+++") || line.startsWith("---")) {
        return `${DIM}${line}${RESET}`;
      }
      if (line.startsWith("@@")) {
        return `${CYAN}${line}${RESET}`;
      }
      if (line.startsWith("+")) {
        return `${GREEN}${line}${RESET}`;
      }
      if (line.startsWith("-")) {
        return `${RED}${line}${RESET}`;
      }
      return line;
    })
    .join("\n");
}

/**
 * Extracts unified-diff-looking segments from a tool output so the CLI can
 * display file changes nicely.
 */
export function extractDiffs(output: string): string[] {
  const diffs: string[] = [];
  const lines = output.split(/\r?\n/);
  let current: string[] | undefined;

  for (const line of lines) {
    if (line.startsWith("--- a/") && current === undefined) {
      current = [line];
      continue;
    }
    if (current) {
      if (line.startsWith("+++ b/") || line.startsWith("@@") ||
          line.startsWith("+") || line.startsWith("-") || line.startsWith(" ")) {
        current.push(line);
        continue;
      }
      diffs.push(current.join("\n"));
      current = undefined;
    }
  }
  if (current && current.length > 1) diffs.push(current.join("\n"));
  return diffs;
}
