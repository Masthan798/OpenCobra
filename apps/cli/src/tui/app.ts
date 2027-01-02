import { execSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import {
  defaultConfigHome,
  loadCliSettings,
  saveCliSettings
} from "@opencobra/config";
import { AgentHarness, compactMessages } from "@opencobra/core";
import type { ApprovalHandler } from "@opencobra/permissions";
import type { AgentEvent, ProviderId } from "@opencobra/protocol";
import { discoverSkills } from "@opencobra/skills";
import { SqliteSessionStore } from "@opencobra/storage";
import { createDefaultToolRegistry } from "@opencobra/tools";
import type { CliOptions } from "../cli/args.js";
import { buildWorkspaceSystemPrompt, expandFileMentions } from "../cli/context.js";
import { openPostgresStore } from "../commands/db-cmd.js";
import {
  collectProviderTargets,
  fetchAndFormatModels,
  saveActiveModel
} from "../commands/models-cmd.js";
import type { ResolvedProviderSettings } from "../commands/provider-cmd.js";
import { createCliProviders } from "../cli/runner.js";
import { filterSettingsItems } from "./settings-modal.js";
import { filterSlashCommands, SLASH_COMMANDS } from "./slash-commands.js";
import { ANSI, cursorStyleSequence } from "./ansi.js";
import {
  extractSelectedText,
  lastRenderedPlainLines,
  renderTuiFrame,
  tuiHitboxes
} from "./layout.js";
import type { TuiEntry, TuiState } from "./types.js";

function detectSystemLightTheme(): boolean {
  try {
    if (process.platform === "win32") {
      const out = execSync(
        'reg query "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize" /v AppsUseLightTheme',
        { encoding: "utf8", timeout: 1000, stdio: ["ignore", "pipe", "ignore"] }
      );
      return /AppsUseLightTheme\s+REG_DWORD\s+0x1/i.test(out);
    }
    if (process.platform === "darwin") {
      execSync("defaults read -g AppleInterfaceStyle", {
        encoding: "utf8",
        timeout: 1000,
        stdio: ["ignore", "pipe", "ignore"]
      });
      return false; // "Dark" is set
    }
  } catch {
    return false;
  }
  return false;
}

function emitOsc52Copy(text: string, mode: "manual" | "select" | "primary" | "both"): void {
  if (mode === "manual" || !process.stdout.isTTY) return;
  const b64 = Buffer.from(text, "utf8").toString("base64");
  if (mode === "select" || mode === "both") {
    process.stdout.write(`\x1b]52;c;${b64}\x07`);
  }
  if (mode === "primary" || mode === "both") {
    process.stdout.write(`\x1b]52;p;${b64}\x07`);
  }
}

function copyToClipboard(text: string, oscMode: "manual" | "select" | "primary" | "both"): boolean {
  if (!text) return false;
  let copied = false;
  try {
    if (process.platform === "win32") {
      try {
        execSync(
          'powershell -NoProfile -Command "[Console]::InputEncoding = [System.Text.Encoding]::UTF8; $v = [Console]::In.ReadToEnd(); Set-Clipboard -Value $v"',
          { input: text, timeout: 1500, stdio: ["pipe", "ignore", "ignore"] }
        );
        copied = true;
      } catch {
        execSync("clip", { input: text, timeout: 1500, stdio: ["pipe", "ignore", "ignore"] });
        copied = true;
      }
    } else if (process.platform === "darwin") {
      execSync("pbcopy", { input: text, timeout: 1500, stdio: ["pipe", "ignore", "ignore"] });
      copied = true;
    } else {
      for (const cmd of ["wl-copy", "xclip -selection clipboard", "xsel --clipboard --input"]) {
        try {
          execSync(cmd, { input: text, timeout: 1500, stdio: ["pipe", "ignore", "ignore"] });
          copied = true;
          break;
        } catch {
          // try next clipboard utility
        }
      }
    }
  } catch {
    // ignore native clipboard failures and fall back to OSC 52
  }
  emitOsc52Copy(text, oscMode);
  return copied || oscMode !== "manual";
}

function readFromClipboard(): string {
  try {
    if (process.platform === "win32") {
      return execSync(
        'powershell -NoProfile -Command "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; Get-Clipboard"',
        { encoding: "utf8", timeout: 1500, stdio: ["ignore", "pipe", "ignore"] }
      );
    }
    if (process.platform === "darwin") {
      return execSync("pbpaste", { encoding: "utf8", timeout: 1500, stdio: ["ignore", "pipe", "ignore"] });
    }
    for (const cmd of ["wl-paste", "xclip -selection clipboard -o", "xsel --clipboard --output"]) {
      try {
        return execSync(cmd, { encoding: "utf8", timeout: 1500, stdio: ["ignore", "pipe", "ignore"] });
      } catch {
        // try next clipboard utility
      }
    }
  } catch {
    // ignore
  }
  return "";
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

function handleAgentEvent(
  ev: AgentEvent,
  state: TuiState,
  opts: { showThinking: boolean }
): void {
  switch (ev.type) {
    case "text_delta":
      state.streamingText += ev.delta;
      break;
    case "reasoning_delta":
      if (opts.showThinking) {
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

  const { settings: loadedSettings } = await loadCliSettings();
  let sessionId: string = randomUUID();
  const pgStore = await openPostgresStore().catch(() => undefined);
  const sqliteStore = pgStore
    ? undefined
    : SqliteSessionStore.open({ storageDir: defaultConfigHome() });

  const sessionRepo = {
    async listSessions(scope: string | undefined, limit: number) {
      if (pgStore) return pgStore.listSessions(scope, limit);
      if (sqliteStore) return sqliteStore.listSessions(scope, limit);
      return [];
    },
    async getMessages(id: string) {
      if (pgStore) return pgStore.getMessages(id);
      if (sqliteStore) return sqliteStore.getMessages(id);
      return [];
    },
    async saveTurn(
      id: string,
      workspaceRoot: string,
      provider: string,
      model: string,
      title: string,
      messages: ReadonlyArray<{ role: string; content: string; toolCallId?: string; toolName?: string }>,
      agentMode?: string
    ) {
      if (pgStore) {
        await pgStore.createSession({
          id,
          workspaceRoot,
          provider,
          model,
          ...(title ? { title } : {})
        });
        for (const msg of messages) {
          await pgStore.appendMessage({
            sessionId: id,
            role: msg.role,
            content: msg.content,
            ...(msg.toolCallId ? { toolCallId: msg.toolCallId } : {}),
            ...(msg.toolName ? { toolName: msg.toolName } : {})
          });
        }
        return;
      }
      if (sqliteStore) {
        sqliteStore.createSession({
          id,
          workspaceRoot,
          provider,
          model,
          ...(agentMode ? { agent: agentMode.toLowerCase() } : {}),
          ...(title ? { title } : {})
        });
        for (const msg of messages) {
          sqliteStore.appendMessage({
            sessionId: id,
            role: msg.role,
            content: msg.content,
            ...(msg.toolCallId ? { toolCallId: msg.toolCallId } : {}),
            ...(msg.toolName ? { toolName: msg.toolName } : {})
          });
        }
      }
    }
  };

  if (pgStore) {
    await pgStore.migrate().catch(() => undefined);
  }
  const scope = loadedSettings.tabs.scope === "global" ? undefined : options.workspaceRoot;
  const listed = await sessionRepo.listSessions(scope, 12).catch(() => []);
  const recentDbSessions = listed
    .filter((s) => s.messageCount > 0 || Boolean(s.title && s.title.trim().length > 0))
    .slice(0, 8);
  const systemPrompt = await buildWorkspaceSystemPrompt(options.workspaceRoot);

  if (loadedSettings.terminal.title && process.stdout.isTTY) {
    process.stdout.write(`\x1b]2;OpenCobra — ${path.basename(options.workspaceRoot)}\x07`);
  }

  const state: TuiState = {
    mode: "Build",
    theme: loadedSettings.theme.name,
    sessionTitle: "",
    input: "",
    cursorPos: 0,
    entries: [],
    streamingText: "",
    isStreaming: false,
    showSidebar: loadedSettings.session.sidebar !== "hide",
    scrollOffset: 0,
    tokensIn: 0,
    tokensOut: 0,
    modifiedFiles: [],
    slashSelected: 0,
    settings: loadedSettings
  };

  let activeAbort: AbortController | undefined;

  interface SessionTab {
    id: string;
    title: string;
    harness: AgentHarness;
    entries: TuiEntry[];
    tokensIn: number;
    tokensOut: number;
    tokensCached: number;
    modifiedFiles: string[];
    scrollOffset: number;
    loaded: boolean;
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
      cur.tokensCached = state.tokensCached ?? 0;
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

  const systemIsLight = detectSystemLightTheme();

  const render = () => {
    syncTabsToState();
    const cols = process.stdout.columns ?? 120;
    const rows = process.stdout.rows ?? 34;
    const frame = renderTuiFrame(state, {
      workspaceLabel,
      provider: resolved.displayName,
      model: resolved.model,
      dbConnected: Boolean(pgStore),
      cols,
      rows,
      systemIsLight
    });
    if (state.scrollOffset > tuiHitboxes.maxScroll) {
      state.scrollOffset = tuiHitboxes.maxScroll;
    }
    process.stdout.write(frame);
  };

  let sessionAutoApprove = options.autoApprove;

  const approvalHandler: ApprovalHandler = (req) => {
    if (sessionAutoApprove || state.settings?.session.permissions === "autoaccept") {
      return Promise.resolve(true);
    }
    const args = req.toolCall.arguments;
    const detail =
      typeof args.command === "string"
        ? `$ ${args.command}`
        : typeof args.path === "string"
          ? args.path
          : JSON.stringify(args);
    return new Promise<boolean>((resolve) => {
      state.pendingApproval = {
        toolName: req.toolCall.name,
        riskLevel: req.riskLevel,
        reason: req.reason,
        detail,
        resolve: (decision) => {
          if (decision === "always") {
            sessionAutoApprove = true;
            resolve(true);
          } else {
            resolve(decision === "once");
          }
        }
      };
      render();
    });
  };

  const createHarness = (id: string) => {
    const autoAccept =
      options.autoApprove || state.settings?.session.permissions === "autoaccept";
    return new AgentHarness({
      sessionId: id,
      config: {
        workspaceRoot: options.workspaceRoot,
        provider: resolved.providerId as ProviderId,
        model: resolved.model,
        maxSteps: 50,
        permissions: {
          fileRead: "allow",
          fileWrite: state.mode === "Plan" ? "deny" : autoAccept ? "allow" : "ask",
          shell: state.mode === "Plan" ? "deny" : autoAccept ? "allow" : "ask",
          network: "ask"
        }
      },
      providers: createCliProviders(resolved),
      tools: createDefaultToolRegistry(),
      approvalHandler,
      systemPrompt
    });
  };

  for (const prev of recentDbSessions) {
    tabs.push({
      id: prev.id,
      title: prev.title?.trim() || "Previous session",
      harness: createHarness(prev.id),
      entries: [],
      tokensIn: 0,
      tokensOut: 0,
      tokensCached: 0,
      modifiedFiles: [],
      scrollOffset: 0,
      loaded: false
    });
  }

  let harness = createHarness(sessionId);
  tabs.push({
    id: sessionId,
    title: "",
    harness,
    entries: state.entries,
    tokensIn: 0,
    tokensOut: 0,
    tokensCached: 0,
    modifiedFiles: state.modifiedFiles,
    scrollOffset: 0,
    loaded: true
  });
  activeTabIdx = tabs.length - 1;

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
    state.tokensCached = next.tokensCached;
    state.modifiedFiles = next.modifiedFiles;
    state.scrollOffset = next.scrollOffset;
    state.input = "";
    state.cursorPos = 0;
    if (!next.loaded) {
      next.loaded = true;
      void sessionRepo
        .getMessages(next.id)
        .then((msgs) => {
          next.entries = msgs.map((m) => ({
            kind: m.role === "user" ? "user" : m.role === "tool" ? "tool" : "assistant",
            text: m.content
          }));
          if (tabs[activeTabIdx]?.id === next.id) {
            state.entries = next.entries;
            state.scrollOffset = 0;
            render();
          }
        })
        .catch(() => undefined);
    }
    render();
  };

  const closeTab = (index: number) => {
    if (tabs.length <= 1) {
      void handleCommand("/clear");
      return;
    }
    tabs.splice(index, 1);
    const nextIdx = Math.max(
      0,
      Math.min(activeTabIdx >= index ? activeTabIdx - 1 : activeTabIdx, tabs.length - 1)
    );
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
      tokensCached: 0,
      modifiedFiles: [],
      scrollOffset: 0,
      loaded: true
    });
    activeTabIdx = tabs.length - 1;
    sessionId = newId;
    harness = newHarness;
    state.sessionTitle = "";
    state.entries = [];
    state.tokensIn = 0;
    state.tokensOut = 0;
    state.tokensCached = 0;
    state.modifiedFiles = [];
    state.scrollOffset = 0;
    state.input = "";
    state.cursorPos = 0;
    render();
  };

  const runPrompt = async (rawPrompt: string) => {
    if (!state.sessionTitle) {
      const compact = rawPrompt.replace(/\s+/g, " ").trim();
      state.sessionTitle = compact.length > 34 ? `${compact.slice(0, 31)}...` : compact;
    }
    state.entries.push({ kind: "user", text: rawPrompt });
    state.isStreaming = true;
    state.streamingText = "";
    if (state.settings?.session.submit_scroll !== "keep") {
      state.scrollOffset = 0;
    }
    render();

    const startedAt = Date.now();
    activeAbort = new AbortController();
    const expanded = expandFileMentions(rawPrompt);
    const showThinking = state.settings?.session.thinking === "show";
    const animTimer =
      state.settings?.animations !== false
        ? setInterval(() => {
            state.spinnerFrame = ((state.spinnerFrame ?? 0) + 1) % 10;
            render();
          }, 120)
        : undefined;

    try {
      for await (const ev of harness.runTurn(expanded.prompt, activeAbort.signal)) {
        handleAgentEvent(ev, state, { showThinking });
        render();
      }
      if (state.streamingText) {
        const secs = ((Date.now() - startedAt) / 1000).toFixed(1);
        const metaParts: string[] = [state.mode, resolved.model];
        if (state.settings?.debug.turn_tokens) {
          const tokText =
            state.settings.debug.turn_tokens === "verbose"
              ? `${state.tokensIn} in/${state.tokensOut} out`
              : `${state.tokensIn + state.tokensOut} tok`;
          metaParts.push(tokText);
        }
        if (state.settings?.session.tps) {
          const elapsed = Number(secs);
          const tps = elapsed > 0 ? (state.tokensOut / elapsed).toFixed(1) : "0";
          metaParts.push(`${tps} tok/s`);
        }
        metaParts.push(`${secs}s`);
        state.entries.push({
          kind: "assistant",
          text: state.streamingText,
          meta: metaParts.join(" · ")
        });
        state.streamingText = "";
      }
      if (state.settings?.attention.notifications && process.stdout.isTTY) {
        process.stdout.write("\x07");
      }
      await sessionRepo
        .saveTurn(
          sessionId,
          options.workspaceRoot,
          resolved.displayName,
          resolved.model,
          state.sessionTitle,
          harness.getHistory().slice(-2),
          state.mode
        )
        .catch(() => undefined);
    } finally {
      if (animTimer) clearInterval(animTimer);
      state.isStreaming = false;
      activeAbort = undefined;
      render();
    }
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
          "\nKeys: Shift+Tab (Build/Plan), Ctrl+P (Palette), Ctrl+B (Sidebar), Ctrl+N (New Tab), Ctrl+W (Close Tab), Ctrl+V (Paste)"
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
      state.tokensCached = 0;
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
      }
      render();
      return false;
    }
    if (cmd === "/compact") {
      const { before, after } = harness.compactHistory(40_000);
      state.entries.push({ kind: "info", text: `Compacted session history: ${before} -> ${after} messages.` });
      render();
      return false;
    }
    if (cmd === "/copy") {
      const last = [...state.entries].reverse().find((e) => e.kind === "assistant");
      if (!last) {
        state.entries.push({ kind: "info", text: "No assistant message to copy yet." });
      } else if (copyToClipboard(last.text, state.settings?.terminal.copy ?? "select")) {
        state.entries.push({ kind: "info", text: "Copied last assistant message to clipboard." });
      } else {
        state.entries.push({ kind: "info", text: "Clipboard utility unavailable in this terminal." });
      }
      render();
      return false;
    }
    if (cmd === "/diff") {
      try {
        const source = state.settings?.diffs.source ?? "branch";
        const showTree = state.settings?.diffs.tree !== false;
        const wrapMode = state.settings?.diffs.wrap ?? "word";
        const viewMode = state.settings?.diffs.view ?? "auto";
        let diff = "";
        let stat = "";
        if (source === "turn") {
          if (state.modifiedFiles.length > 0) {
            const filesArg = state.modifiedFiles.map((f) => `"${f}"`).join(" ");
            diff = execSync(`git diff -- ${filesArg}`, { cwd: options.workspaceRoot, encoding: "utf8" }).trim();
            if (showTree) {
              stat = execSync(`git diff --stat -- ${filesArg}`, { cwd: options.workspaceRoot, encoding: "utf8" }).trim();
            }
          }
        } else if (source === "committed") {
          diff = execSync("git diff HEAD~1..HEAD", { cwd: options.workspaceRoot, encoding: "utf8" }).trim();
          if (showTree) {
            stat = execSync("git diff --stat HEAD~1..HEAD", { cwd: options.workspaceRoot, encoding: "utf8" }).trim();
          }
        } else {
          diff = execSync("git diff", { cwd: options.workspaceRoot, encoding: "utf8" }).trim();
          if (showTree) {
            stat = execSync("git diff --stat", { cwd: options.workspaceRoot, encoding: "utf8" }).trim();
          }
        }
        const rawLines = diff ? diff.split(/\r?\n/).slice(0, 60) : [];
        const formattedPatch =
          wrapMode === "none"
            ? rawLines.map((l) => l.slice(0, 100)).join("\n")
            : rawLines.join("\n");
        const treeHeader = showTree && stat ? `Files:\n${stat}\n\n` : "";
        state.entries.push(
          diff
            ? {
                kind: "assistant",
                text: `${treeHeader}\`\`\`diff\n${formattedPatch}\n\`\`\``,
                meta: `diffs: source=${source} view=${viewMode} wrap=${wrapMode}`
              }
            : { kind: "info", text: `No changes for diff source "${source}".` }
        );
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
      void buildWorkspaceSystemPrompt(options.workspaceRoot).then(() => {
        state.entries.push({ kind: "info", text: "Reloaded AGENTS.md and skills." });
        render();
      });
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
      state.entries.push({ kind: "info", text: "MCP servers: none configured yet." });
      render();
      return false;
    }
    if (cmd === "/themes") {
      const order = ["dark", "midnight", "emerald"] as const;
      const current = state.settings?.theme.name ?? state.theme ?? "dark";
      const next = order[(order.indexOf(current) + 1) % order.length]!;
      state.theme = next;
      if (state.settings) {
        state.settings = { ...state.settings, theme: { ...state.settings.theme, name: next } };
        void saveCliSettings(state.settings);
      }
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
        text: restored.length > 0 ? `Rolled back ${restored.length} file(s).` : "No checkpoints to roll back."
      });
      render();
      return false;
    }
    if (cmd === "/status") {
      state.entries.push({
        kind: "info",
        text: `Session=${sessionId} | Provider=${resolved.displayName} | Model=${resolved.model} | DB=${pgStore ? "PostgreSQL" : "sqlite"}`
      });
      render();
      return false;
    }
    if (cmd === "/sessions") {
      state.overlay = { type: "sessions", items: [], selected: 0, loading: true };
      render();
      try {
        const scope = state.settings?.tabs.scope === "global" ? undefined : options.workspaceRoot;
        const list = await sessionRepo.listSessions(scope, 12);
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

  const mouseOn = state.settings?.mouse ? ANSI.mouseOn : "";
  const cursorSeq = cursorStyleSequence(
    loadedSettings.cursor.style,
    loadedSettings.cursor.blinking
  );
  process.stdout.write(`${ANSI.altOn}${ANSI.bracketPasteOn}${mouseOn}${ANSI.hideCursor}${cursorSeq}`);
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
      process.stdout.write(`${ANSI.showCursor}${ANSI.bracketPasteOff}${ANSI.mouseOff}\x1b[0 q${ANSI.altOff}`);
      void pgStore?.close().catch(() => undefined);
      sqliteStore?.close();
      done();
    };

    let lastWheelAt = 0;
    let wheelStreak = 0;
    let inBracketPaste = false;
    let pasteBuffer = "";

    const insertAtCursor = (rawText: string) => {
      const cleaned =
        state.settings?.prompt.paste === "compact" && rawText.length > 240
          ? `${rawText.replace(/\r?\n/g, " ").slice(0, 180)} ...[${rawText.length} chars]`
          : rawText.replace(/\r?\n/g, " ");
      if (!cleaned) return;
      state.input =
        state.input.slice(0, state.cursorPos) +
        cleaned +
        state.input.slice(state.cursorPos);
      state.cursorPos += cleaned.length;
      render();
    };

    const onData = (buf: Buffer) => {
      const key = buf.toString("utf8");

      if (inBracketPaste || key.includes("\x1b[200~")) {
        let chunk = key;
        if (!inBracketPaste) {
          const startIdx = chunk.indexOf("\x1b[200~");
          chunk = chunk.slice(startIdx + 6);
          inBracketPaste = true;
          pasteBuffer = "";
        }
        const endIdx = chunk.indexOf("\x1b[201~");
        if (endIdx !== -1) {
          pasteBuffer += chunk.slice(0, endIdx);
          inBracketPaste = false;
          const finalPaste = pasteBuffer;
          pasteBuffer = "";
          insertAtCursor(finalPaste);
        } else {
          pasteBuffer += chunk;
        }
        return;
      }

      if (key === "\x16") {
        const clip = readFromClipboard();
        if (clip) insertAtCursor(clip.trimEnd());
        return;
      }

      const mouseMatch = /^\x1b\[<(\d+);(\d+);(\d+)([Mm])/.exec(key);
      if (mouseMatch) {
        if (!state.settings?.mouse) return;
        const btn = Number(mouseMatch[1]);
        const col = Number(mouseMatch[2]);
        const row = Number(mouseMatch[3]);
        const kind = mouseMatch[4];

        if (btn === 64 || btn === 65) {
          const now = Date.now();
          wheelStreak = now - lastWheelAt < 180 ? Math.min(4, wheelStreak + 1) : 1;
          lastWheelAt = now;
          const baseStep = Math.max(1, Math.round(state.settings?.scroll.speed ?? 3));
          const step = state.settings?.scroll.acceleration ? baseStep * wheelStreak : baseStep;
          state.scrollOffset =
            btn === 64
              ? Math.min(tuiHitboxes.maxScroll, state.scrollOffset + step)
              : Math.max(0, state.scrollOffset - step);
          render();
          return;
        }

        if (btn === 32 && kind === "M" && state.selection) {
          state.selection.endCol = col;
          state.selection.endRow = row;
          render();
          return;
        }

        if (btn === 0 && kind === "m") {
          if (state.selection) {
            const sel = state.selection;
            state.selection = undefined;
            if (sel.startRow !== sel.endRow || sel.startCol !== sel.endCol) {
              const selectedText = extractSelectedText(lastRenderedPlainLines, sel);
              if (selectedText) {
                copyToClipboard(selectedText, state.settings?.terminal.copy ?? "select");
              }
            }
            render();
          }
          return;
        }

        if (btn === 0 && kind === "M") {
          if (state.pendingApproval) {
            const approvalHit = tuiHitboxes.approvalButtons.find(
              (h) => row === h.row && col >= h.startCol && col <= h.endCol
            );
            if (approvalHit) {
              const pending = state.pendingApproval;
              state.pendingApproval = undefined;
              state.selection = undefined;
              pending.resolve(approvalHit.decision);
              render();
              return;
            }
          }
          state.selection = { startCol: col, startRow: row, endCol: col, endRow: row };
          const rows = process.stdout.rows ?? 34;
          if (
            row === tuiHitboxes.newBtnRow &&
            col >= tuiHitboxes.newBtnStartCol &&
            col <= tuiHitboxes.newBtnEndCol
          ) {
            openNewTab();
            return;
          }
          const hit = tuiHitboxes.tabs.find(
            (h) => row >= h.row && row <= h.endRow && col >= h.startCol && col <= h.endCol
          );
          if (hit) {
            if (col >= hit.closeCol - 1 && col <= hit.closeCol + 1) {
              closeTab(hit.index);
            } else {
              switchToTab(hit.index);
            }
            return;
          }
          if (row === tuiHitboxes.jumpRow && col >= tuiHitboxes.jumpStartCol && col <= tuiHitboxes.jumpEndCol) {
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
            if (col >= 28 && col <= 38) {
              void handleCommand("/settings");
              return;
            }
            if (col >= 39 && col <= 46) {
              void handleCommand("/help");
              return;
            }
          }
        }
        return;
      }

      if (key === "\x03") {
        if (state.isStreaming && activeAbort) {
          activeAbort.abort();
          return;
        }
        cleanup();
        return;
      }

      if (state.pendingApproval) {
        const pending = state.pendingApproval;
        const lower = key.toLowerCase();
        if (lower === "y" || lower === "a" || lower === "n" || key === "\x1b") {
          state.pendingApproval = undefined;
          pending.resolve(lower === "y" ? "once" : lower === "a" ? "always" : "deny");
          render();
          return;
        }
        if (key === "\x1b[D" || key === "\x1bOD") {
          pending.selected = (((pending.selected ?? 0) + 2) % 3) as 0 | 1 | 2;
          render();
          return;
        }
        if (key === "\x1b[C" || key === "\x1bOC" || key === "\t") {
          pending.selected = (((pending.selected ?? 0) + 1) % 3) as 0 | 1 | 2;
          render();
          return;
        }
        if (key === "\r" || key === "\n") {
          const decisions = ["once", "always", "deny"] as const;
          const decision = decisions[pending.selected ?? 0] ?? "once";
          state.pendingApproval = undefined;
          pending.resolve(decision);
          render();
        }
        return;
      }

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
          } else if (state.overlay.type === "models" || state.overlay.type === "skills" || state.overlay.type === "settings") {
            const q = state.overlay.query.trim().toLowerCase();
            const count =
              state.overlay.type === "models"
                ? (q ? state.overlay.items.filter((m) => m.modelId.toLowerCase().includes(q) || m.providerName.toLowerCase().includes(q)).length : state.overlay.items.length)
                : state.overlay.type === "skills"
                  ? (q ? state.overlay.items.filter((s) => s.name.toLowerCase().includes(q) || s.description.toLowerCase().includes(q)).length : state.overlay.items.length)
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
            process.stdout.write(cursorStyleSequence(next.cursor.style, next.cursor.blinking));
            void saveCliSettings(next);
            render();
          }
          return;
        }
        if (
          (state.overlay.type === "models" || state.overlay.type === "skills" || state.overlay.type === "settings") &&
          (key === "\x7f" || key === "\b")
        ) {
          state.overlay.query = state.overlay.query.slice(0, -1);
          state.overlay.selected = 0;
          render();
          return;
        }
        if (
          (state.overlay.type === "models" || state.overlay.type === "skills" || state.overlay.type === "settings") &&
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
              ? overlay.items.filter((m) => m.modelId.toLowerCase().includes(q) || m.providerName.toLowerCase().includes(q))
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
              ? overlay.items.filter((s) => s.name.toLowerCase().includes(q) || s.description.toLowerCase().includes(q))
              : overlay.items;
            const chosen = filtered[overlay.selected];
            if (chosen) {
              state.input = `Use the ${chosen.name} skill: `;
              state.cursorPos = state.input.length;
            }
          } else if (overlay.type === "sessions" && !overlay.loading) {
            const chosen = overlay.items[overlay.selected];
            if (chosen) {
              const existingIdx = tabs.findIndex((t) => t.id === chosen.id);
              if (existingIdx !== -1) {
                switchToTab(existingIdx);
              } else {
                syncTabsToState();
                const newHarness = createHarness(chosen.id);
                tabs.push({
                  id: chosen.id,
                  title: chosen.title || "Previous session",
                  harness: newHarness,
                  entries: [],
                  tokensIn: 0,
                  tokensOut: 0,
                  tokensCached: 0,
                  modifiedFiles: [],
                  scrollOffset: 0,
                  loaded: false
                });
                switchToTab(tabs.length - 1);
              }
            }
          }
          render();
          return;
        }
        return;
      }

      if (key === "\x1b[Z") {
        state.mode = state.mode === "Build" ? "Plan" : "Build";
        harness = createHarness(sessionId);
        render();
        return;
      }

      if (key === "\x10") {
        state.overlay = { type: "commands", selected: 0 };
        render();
        return;
      }

      if (key === "\x02") {
        state.showSidebar = !state.showSidebar;
        render();
        return;
      }

      if (key === "\x0e") {
        openNewTab();
        return;
      }

      if (key === "\x17") {
        closeTab(activeTabIdx);
        return;
      }

      if (key === "\x1b[1;5D") {
        if (tabs.length > 1) switchToTab((activeTabIdx - 1 + tabs.length) % tabs.length);
        return;
      }
      if (key === "\x1b[1;5C") {
        if (tabs.length > 1) switchToTab((activeTabIdx + 1) % tabs.length);
        return;
      }
      if (key.length === 2 && key[0] === "\x1b" && key[1]! >= "1" && key[1]! <= "9") {
        switchToTab(Number(key[1]) - 1);
        return;
      }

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
          state.input = state.input.slice(0, state.cursorPos) + state.input.slice(state.cursorPos + 1);
          render();
        }
        return;
      }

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

      if (key === "\x7f" || key === "\b") {
        if (state.cursorPos > 0) {
          state.input = state.input.slice(0, state.cursorPos - 1) + state.input.slice(state.cursorPos);
          state.cursorPos -= 1;
        }
        render();
        return;
      }

      if (!key.startsWith("\x1b") && key.charCodeAt(0) >= 32) {
        state.input = state.input.slice(0, state.cursorPos) + key + state.input.slice(state.cursorPos);
        state.cursorPos += key.length;
        render();
      }
    };

    process.stdin.on("data", onData);
  });
}
