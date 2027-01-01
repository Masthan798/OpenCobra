/**
 * Definition of a TUI slash command shown in the `/` dropdown and `Ctrl+P` palette.
 */
export interface SlashCommandDef {
  cmd: string;
  desc: string;
}

/**
 * Complete OpenCobra `/` slash command catalog modeled after OpenCode.
 */
export const SLASH_COMMANDS: readonly SlashCommandDef[] = [
  { cmd: "/agents", desc: "Switch agent mode (Build / Plan)" },
  { cmd: "/clear", desc: "Clear session" },
  { cmd: "/compact", desc: "Compact session context" },
  { cmd: "/connect", desc: "Connect a provider or database" },
  { cmd: "/copy", desc: "Copy last assistant message" },
  { cmd: "/debug", desc: "View debug info" },
  { cmd: "/diff", desc: "Open git diff viewer" },
  { cmd: "/exit", desc: "Exit the app" },
  { cmd: "/export", desc: "Export session transcript" },
  { cmd: "/fork", desc: "Fork current session" },
  { cmd: "/help", desc: "Help & shortcuts" },
  { cmd: "/init", desc: "Guided AGENTS.md setup" },
  { cmd: "/mcps", desc: "MCP servers" },
  { cmd: "/models", desc: "Switch model" },
  { cmd: "/new", desc: "New session" },
  { cmd: "/reload", desc: "Reload configuration & AGENTS.md" },
  { cmd: "/rename", desc: "Rename session" },
  { cmd: "/review", desc: "Review uncommitted changes" },
  { cmd: "/sessions", desc: "Switch session" },
  { cmd: "/settings", desc: "Open settings" },
  { cmd: "/skills", desc: "List discovered skills" },
  { cmd: "/stats", desc: "Usage statistics" },
  { cmd: "/status", desc: "View status" },
  { cmd: "/themes", desc: "Switch theme" },
  { cmd: "/undo", desc: "Undo last file edits" },
  { cmd: "/usage", desc: "View token usage" }
];

/**
 * Filters slash commands by the user's current `/` input prefix.
 */
export function filterSlashCommands(input: string): SlashCommandDef[] {
  const token = input.trim().split(/\s+/)[0]?.toLowerCase() ?? "/";
  if (!token.startsWith("/")) return [];
  const normalized = token === "/model" ? "/models" : token;
  return SLASH_COMMANDS.filter((c) => c.cmd.startsWith(normalized));
}
