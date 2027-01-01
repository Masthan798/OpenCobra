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
});
