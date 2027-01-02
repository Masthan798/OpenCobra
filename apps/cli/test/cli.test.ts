import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { AgentHarness } from "@opencobra/core";
import { MockProvider } from "@opencobra/providers";
import { createDefaultToolRegistry } from "@opencobra/tools";
import { describe, expect, it } from "vitest";
import {
  buildWorkspaceSystemPrompt,
  createCliProviders,
  executeTurn,
  expandFileMentions,
  fetchAndFormatModels,
  parseCliArgs,
  renderTuiFrame,
  resolveProviderFromStore,
  runProviderCommand,
  runSave
} from "../src/index.js";
import { resolvePalette, stripAnsi } from "../src/tui/ansi.js";
import { extractSelectedText, tuiHitboxes } from "../src/tui/layout.js";
import { formatMarkdownLines } from "../src/tui/markdown.js";

describe("@opencobra/cli", () => {
  it("parses run mode, flags, provider subcommand, and save subcommand", () => {
    const opts = parseCliArgs(
      ["run", "fix tests", "--provider", "deepseek", "--auto-approve", "--json"],
      {}
    );

    expect(opts.mode).toBe("run");
    expect(opts.prompt).toBe("fix tests");
    expect(opts.provider).toBe("deepseek");
    expect(opts.autoApprove).toBe(true);
    expect(opts.json).toBe(true);

    const provOpts = parseCliArgs(["provider", "add", "deepseek"], {});
    expect(provOpts.mode).toBe("provider");
    expect(provOpts.providerArgs).toEqual(["add", "deepseek"]);

    const saveOpts = parseCliArgs(["save", "abc-123", "--title", "My Session"], {});
    expect(saveOpts.mode).toBe("save");
    expect(saveOpts.saveArgs).toEqual(["abc-123", "--title", "My Session"]);

    const saveOptsShort = parseCliArgs(["save", "xyz-789"], {});
    expect(saveOptsShort.mode).toBe("save");
    expect(saveOptsShort.saveArgs).toEqual(["xyz-789"]);
  });

  it("saves and resolves a custom provider without env vars", async () => {
    const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "oc-cli-home-"));
    try {
      await runProviderCommand(
        [
          "add",
          "deepseek",
          "--base-url",
          "https://api.deepseek.com/v1",
          "--model",
          "deepseek-chat",
          "--api-key",
          "test-key-123"
        ],
        tmpHome
      );

      const resolved = await resolveProviderFromStore(
        undefined,
        undefined,
        undefined,
        tmpHome
      );

      expect(resolved.providerId).toBe("custom");
      expect(resolved.displayName).toBe("deepseek");
      expect(resolved.baseUrl).toBe("https://api.deepseek.com/v1");
      expect(resolved.model).toBe("deepseek-chat");
      expect(resolved.apiKey).toBe("test-key-123");

      await runProviderCommand(["remove", "deepseek"], tmpHome);
      const afterRemove = await resolveProviderFromStore(
        undefined,
        undefined,
        undefined,
        tmpHome
      );
      expect(afterRemove.providerId).toBe("openai");
    } finally {
      fs.rmSync(tmpHome, { recursive: true, force: true });
    }
  });

  it("streams NDJSON events in executeTurn when json=true", async () => {
    const opts = parseCliArgs(["run", "hi", "--provider", "ollama"], {});
    const mock = new MockProvider(
      [
        [
          { type: "text_delta", delta: "Hello!" },
          { type: "usage", usage: { inputTokens: 5, outputTokens: 2 } }
        ]
      ],
      "ollama"
    );

    const harness = new AgentHarness({
      sessionId: "cli_test",
      config: {
        workspaceRoot: opts.workspaceRoot,
        provider: "ollama",
        model: "qwen2.5-coder:7b",
        maxSteps: 5,
        permissions: {
          fileRead: "allow",
          fileWrite: "deny",
          shell: "deny",
          network: "deny"
        }
      },
      providers: createCliProviders(
        {
          providerId: "ollama",
          baseUrl: "http://localhost:11434/v1"
        },
        mock
      ),
      tools: createDefaultToolRegistry()
    });

    const out = new PassThrough();
    let captured = "";
    out.on("data", (chunk: Buffer) => {
      captured += chunk.toString("utf8");
    });

    await executeTurn(harness, "hi", { json: true, stdout: out });
    const lines = captured.trim().split("\n").map((l) => JSON.parse(l) as { type: string });

    expect(lines.map((l) => l.type)).toEqual(["text_delta", "turn_complete"]);
  });

  it("formats and divides models by built-in and custom providers", async () => {
    const { output, selectable } = await fetchAndFormatModels(
      [
        {
          name: "openai",
          kind: "built-in",
          baseUrl: "https://api.openai.com/v1",
          isActive: false
        },
        {
          name: "oibre",
          kind: "custom",
          baseUrl: "https://ai-gateway.oibre.workers.dev/v1",
          isActive: true
        }
      ],
      "anthropic/claude-sonnet-4",
      async (baseUrl) => {
        if (baseUrl.includes("oibre")) {
          return [
            { id: "anthropic/claude-sonnet-4" },
            { id: "openai/gpt-4o" }
          ];
        }
        return [{ id: "gpt-4o-mini", ownedBy: "openai" }];
      }
    );

    expect(output).toContain("[Built-in: openai]");
    expect(output).toContain("[Custom: oibre] (https://ai-gateway.oibre.workers.dev/v1)  *active");
    expect(output).toContain("anthropic:");
    expect(output).toContain("anthropic/claude-sonnet-4  <-- current");
    expect(selectable).toHaveLength(3);
  });

  it("loads AGENTS.md and expands @file mentions", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "oc-ctx-"));
    try {
      fs.writeFileSync(path.join(tmp, "AGENTS.md"), "# Rule: always test", "utf8");
      const sys = await buildWorkspaceSystemPrompt(tmp);
      expect(sys).toContain("# Rule: always test");

      const expanded = expandFileMentions("Review @src/app.ts and @README.md");
      expect(expanded.mentions).toEqual(["src/app.ts", "README.md"]);
      expect(expanded.prompt).toContain("Referenced workspace files: src/app.ts, README.md");
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("renders OpenCode-style home and split-pane session TUI frames", () => {
    const home = renderTuiFrame(
      {
        mode: "Build",
        sessionTitle: "",
        input: "",
        cursorPos: 0,
        entries: [],
        streamingText: "",
        isStreaming: false,
        showSidebar: true,
        scrollOffset: 0,
        tokensIn: 0,
        tokensOut: 0,
        modifiedFiles: [],
        slashSelected: 0
      },
      {
        workspaceLabel: "C:\\Orbital\\OpenCobra:development",
        provider: "oibre",
        model: "oibre/DeepSeek-V4-Flash",
        dbConnected: true,
        cols: 120,
        rows: 34
      }
    );
    const plainHome = home.replace(/\x1b\[[0-9;]*m/g, "");
    expect(plainHome).toContain("shift+tab agents   ctrl+p commands");
    expect(plainHome).toContain("postgres");

    const session = renderTuiFrame(
      {
        mode: "Plan",
        sessionTitle: "Inspect README",
        input: "",
        cursorPos: 0,
        entries: [
          { kind: "user", text: "Inspect README" },
          { kind: "assistant", text: "Done.", meta: "Plan · oibre/DeepSeek-V4-Flash · 1.2s" }
        ],
        streamingText: "",
        isStreaming: false,
        showSidebar: true,
        scrollOffset: 0,
        tokensIn: 100,
        tokensOut: 25,
        modifiedFiles: ["README.md"],
        slashSelected: 0
      },
      {
        workspaceLabel: "C:\\Orbital\\OpenCobra:development",
        provider: "oibre",
        model: "oibre/DeepSeek-V4-Flash",
        dbConnected: true,
        cols: 120,
        rows: 34
      }
    );
    expect(session).toContain("Modified Files");
    expect(session).toContain("README.md");
    expect(session).toContain("125 tokens");
    expect(session).toContain("0% used");
    expect(session).toContain("0% cached");
  });

  it("renders vertical left-sidebar tabs and light color mode", () => {
    const frame = renderTuiFrame(
      {
        mode: "Build",
        sessionTitle: "Auth refactor",
        tabs: [
          { id: "1", title: "Smoke test", isActive: false, isWorking: false },
          { id: "2", title: "Auth refactor", isActive: true, isWorking: false }
        ],
        input: "",
        cursorPos: 0,
        entries: [{ kind: "user", text: "Check auth" }],
        streamingText: "",
        isStreaming: false,
        showSidebar: true,
        scrollOffset: 0,
        tokensIn: 10,
        tokensOut: 5,
        modifiedFiles: [],
        slashSelected: 0,
        settings: {
          theme: { name: "dark", mode: "light" },
          animations: true,
          cursor: { style: "default", blinking: true },
          mouse: true,
          scroll: { speed: 3, acceleration: false },
          prompt: { editor: true, paste: "compact", image_preview: false, hints: true },
          session: {
            sidebar: "auto",
            scrollbar: false,
            submit_scroll: "bottom",
            thinking: "hide",
            grouping: "auto",
            image_preview: false,
            tps: true,
            markdown: "rendered",
            new_location: "launch",
            permissions: "prompt"
          },
          tabs: { mode: "auto", scope: "cwd", layout: "vertical", indicators: "status" },
          diffs: { source: "branch", wrap: "word", tree: true, single: false, view: "auto" },
          attention: { notifications: true, sound: true, volume: 0.7, sound_pack: "opencode.default" },
          highlights: true,
          terminal: { title: true, copy: "select" },
          mini: {
            thinking: "show",
            tools: "hide",
            shell_output: "hide",
            turn_summary: "show",
            footer: "show",
            splash: "show",
            work_spinner: "block-soft-slide",
            mono: false,
            replay: true,
            replay_limit: 200
          },
          keybinds: { leader: "ctrl+x" },
          leader: { timeout: 2000 },
          plugins: [],
          debug: { devtools: false, timing: false, turn_tokens: false },
          experimental: {}
        }
      },
      {
        workspaceLabel: "C:\\Orbital\\OpenCobra:development",
        provider: "oibre",
        model: "oibre/gpt-6-luna",
        dbConnected: false,
        cols: 120,
        rows: 30
      }
    );

    const plain = frame.replace(/\x1b\[[0-9;]*m/g, "");
    expect(frame).toContain("\x1b[48;5;255m"); // Light mode canvas
    expect(plain).toContain("Smoke test");
    expect(plain).toContain("Auth refactor");
    expect(plain).toContain("+ New session");
  });

  it("renders markdown tables with box-drawing borders, wrapping, and inline styles", () => {
    const palette = resolvePalette("dark", "dark");
    const md = [
      "1. Core Prerequisites",
      "",
      "Use `agentType` and **workflow published** before launch.",
      "",
      "| Layer | Requirement | Where |",
      "| --- | --- | --- |",
      "| Agent | `agentType = 'telephonic'`, **workflow published** | Agent workflow page |",
      "| SIP trunk | Auto-resolved by provider type | `telephonyProvider.ts` |"
    ].join("\n");

    const lines = formatMarkdownLines(md, 76, palette);
    const plain = lines.map((l) => l.replace(/\x1b\[[0-9;]*m/g, "")).join("\n");

    expect(plain).toContain("┌");
    expect(plain).toContain("┬");
    expect(plain).toContain("┐");
    expect(plain).toContain("├");
    expect(plain).toContain("┼");
    expect(plain).toContain("┤");
    expect(plain).toContain("└");
    expect(plain).toContain("┴");
    expect(plain).toContain("┘");
    expect(plain).toContain("Layer");
    expect(plain).toContain("Requirement");
    expect(plain).toContain("telephonyProvide");
    expect(plain).toContain("r.ts");

    const raw = lines.join("\n");
    expect(raw).toContain(palette.purple);
    expect(raw).toContain(palette.amber);
    expect(raw).toContain(palette.green);
  });

  it("strips raw markdown markers on headings, numbered bold lists, blockquotes, and wrapped bold", () => {
    const palette = resolvePalette("dark", "dark", false);
    const md = [
      "1. **Navigation** – Keep the Omen logo, simple section links, Login, and a prominent Get Started button.",
      "2. **Hero section** – Use a clear headline such as:",
      "> Build AI agents for WhatsApp, voice, and web.",
      "",
      "## Visual direction",
      "",
      "I suggest a **modern, premium, dark design** that fits Omen's existing identity across narrow wrapped lines."
    ].join("\n");

    const lines = formatMarkdownLines(md, 48, palette);
    const plain = lines.map((l) => stripAnsi(l)).join("\n");

    expect(plain).not.toContain("**");
    expect(plain).not.toContain("## ");
    expect(plain).not.toContain("> ");
    expect(plain).toContain("1. Navigation");
    expect(plain).toContain("2. Hero section");
    expect(plain).toContain("│ Build AI agents");
    expect(plain).toContain("Visual direction");
    expect(plain).toContain("modern, premium, dark design");
  });

  it("extracts multi-line drag selection text cleanly", () => {
    const plainLines = [
      "  1. Navigation - Keep the logo   ",
      "  2. Hero section - Clear headline   ",
      "  Visual direction   "
    ];
    const selected = extractSelectedText(plainLines, {
      startRow: 1,
      startCol: 6,
      endRow: 2,
      endCol: 17
    });
    expect(selected).toBe("Navigation - Keep the logo\n  2. Hero section");

    const reverseSelected = extractSelectedText(plainLines, {
      startRow: 2,
      startCol: 17,
      endRow: 1,
      endCol: 6
    });
    expect(reverseSelected).toBe(selected);
  });

  it("renders clickable approval buttons and registers hitboxes when pendingApproval is active", () => {
    const frame = renderTuiFrame(
      {
        mode: "Build",
        sessionTitle: "Approval Test",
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
        pendingApproval: {
          toolName: "shell",
          riskLevel: "execute",
          reason: "Run git status to inspect repository changes",
          detail: "$ git status --short",
          selected: 0,
          resolve: () => undefined
        }
      },
      {
        workspaceLabel: "C:\\Orbital\\OpenCobra",
        provider: "openai",
        model: "gpt-5",
        dbConnected: false,
        cols: 100,
        rows: 30
      }
    );

    const plain = stripAnsi(frame);
    expect(plain).toContain("Permission Required");
    expect(plain).toContain("Run git status to inspect repository changes");
    expect(plain).toContain("$ git status --short");
    expect(plain).toContain("[y] Yes, allow once");
    expect(plain).toContain("[a] Always allow");
    expect(plain).toContain("[n] No, deny");
    expect(plain).toContain("Message OpenCobra...");
    expect(plain.indexOf("Permission Required")).toBeLessThan(plain.indexOf("Message OpenCobra..."));

    expect(tuiHitboxes.approvalButtons).toHaveLength(3);
    expect(tuiHitboxes.approvalButtons.map((b) => b.decision)).toEqual(["once", "always", "deny"]);
    for (const btn of tuiHitboxes.approvalButtons) {
      expect(btn.row).toBeGreaterThan(0);
      expect(btn.endCol).toBeGreaterThan(btn.startCol);
    }
  });
});
