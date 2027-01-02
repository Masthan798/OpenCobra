import type { TuiTheme } from "./types.js";

export const ANSI = {
  altOn: "\x1b[?1049h",
  altOff: "\x1b[?1049l",
  bracketPasteOn: "\x1b[?2004h",
  bracketPasteOff: "\x1b[?2004l",
  mouseOn: "\x1b[?1002h\x1b[?1006h",
  mouseOff: "\x1b[?1006l\x1b[?1002l",
  hideCursor: "\x1b[?25l",
  showCursor: "\x1b[?25h",
  home: "\x1b[H",
  clearEol: "\x1b[K",
  reset: "\x1b[0m",
  fgReset: "\x1b[39m",
  bold: "\x1b[1m",
  boldOff: "\x1b[22m"
};

export interface ThemePalette {
  isLight: boolean;
  bgCanvas: string;
  bgCard: string;
  bgSidebar: string;
  bgSelect: string;
  text: string;
  muted: string;
  dimText: string;
  accent: string;
  green: string;
  amber: string;
  purple: string;
  red: string;
}

const DARK_ACCENTS: Record<TuiTheme, { build: string; plan: string; select: string }> = {
  dark: { build: "\x1b[38;5;75m", plan: "\x1b[38;5;214m", select: "\x1b[48;5;24m" },
  midnight: { build: "\x1b[38;5;111m", plan: "\x1b[38;5;177m", select: "\x1b[48;5;54m" },
  emerald: { build: "\x1b[38;5;78m", plan: "\x1b[38;5;220m", select: "\x1b[48;5;22m" }
};

const LIGHT_ACCENTS: Record<TuiTheme, { build: string; plan: string; select: string }> = {
  dark: { build: "\x1b[38;5;26m", plan: "\x1b[38;5;166m", select: "\x1b[48;5;153m" },
  midnight: { build: "\x1b[38;5;55m", plan: "\x1b[38;5;130m", select: "\x1b[48;5;147m" },
  emerald: { build: "\x1b[38;5;28m", plan: "\x1b[38;5;136m", select: "\x1b[48;5;151m" }
};

/**
 * Resolves the active color palette for dark or light mode.
 */
export function resolvePalette(
  themeName: TuiTheme,
  colorMode: "system" | "dark" | "light",
  isPlan: boolean,
  systemIsLight = false
): ThemePalette {
  const isLight = colorMode === "light" || (colorMode === "system" && systemIsLight);
  if (isLight) {
    const acc = LIGHT_ACCENTS[themeName];
    return {
      isLight: true,
      bgCanvas: "\x1b[48;5;255m",
      bgCard: "\x1b[48;5;253m",
      bgSidebar: "\x1b[48;5;254m",
      bgSelect: acc.select,
      text: "\x1b[38;5;233m",
      muted: "\x1b[38;5;242m",
      dimText: "\x1b[38;5;248m",
      accent: isPlan ? acc.plan : acc.build,
      green: "\x1b[38;5;28m",
      amber: "\x1b[38;5;166m",
      purple: "\x1b[38;5;91m",
      red: "\x1b[38;5;160m"
    };
  }

  const acc = DARK_ACCENTS[themeName];
  return {
    isLight: false,
    bgCanvas: "",
    bgCard: "\x1b[48;5;235m",
    bgSidebar: "\x1b[48;5;234m",
    bgSelect: acc.select,
    text: "\x1b[38;5;255m",
    muted: "\x1b[38;5;244m",
    dimText: "\x1b[38;5;238m",
    accent: isPlan ? acc.plan : acc.build,
    green: "\x1b[38;5;114m",
    amber: "\x1b[38;5;214m",
    purple: "\x1b[38;5;141m",
    red: "\x1b[38;5;203m"
  };
}

export function stripAnsi(text: string): string {
  return text.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "");
}

export function visibleLength(text: string): number {
  return stripAnsi(text).length;
}

export function padRight(text: string, width: number): string {
  const diff = Math.max(0, width - visibleLength(text));
  return text + " ".repeat(diff);
}

/**
 * Emits DECSCUSR escape sequence for `cursor.style` + `cursor.blinking`.
 */
export function cursorStyleSequence(
  style: "block" | "underline" | "line" | "default",
  blinking: boolean
): string {
  if (style === "default") return "\x1b[0 q";
  if (style === "block") return blinking ? "\x1b[1 q" : "\x1b[2 q";
  if (style === "underline") return blinking ? "\x1b[3 q" : "\x1b[4 q";
  return blinking ? "\x1b[5 q" : "\x1b[6 q";
}
