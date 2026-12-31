import readline from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import type { ApprovalHandler } from "@opencobra/permissions";
import { compactMessages } from "@opencobra/core";
import type { AgentEvent } from "@opencobra/protocol";
import { estimateCostUsd } from "./pricing.js";
import { extractDiffs, renderDiff, renderMarkdown, supportsColor } from "./render.js";
import { newSessionId, type Runtime } from "./runtime.js";
import { runHeadlessTask } from "./headless.js";

interface InteractiveState {
  sessionId: string;
  turns: number;
}

const HELP_TEXT = `Commands:
  /help          Show this help
  /model [name]  Show or switch the model
  /provider [id] Show or switch the provider (openai, openrouter, ollama, ...)
  /clear         Clear conversation history for this session
  /sessions      List saved sessions for this workspace
  /save [title]  Save the current session with an optional title
  /compact       Show context compaction status
  /cost          Show token usage and estimated cost for this session
  /diff           Show pending file changes captured this session
  /undo [n]      Undo the last n file mutations (default 1)
  /exit          Exit OpenCobra (Ctrl+C also works)`;

/**
 * Runs the interactive REPL. Ctrl+C during a turn aborts the turn (graceful
 * cancellation); Ctrl+C at the prompt exits after confirmation.
 */
export async function runInteractive(runtime: Runtime): Promise<void> {
  const color = supportsColor();
  const bold = color ? "\x1b[1m" : "";
  const dim = color ? "\x1b[2m" : "";
  const cyan = color ? "\x1b[36m" : "";
  const red = color ? "\x1b[31m" : "";
  const reset = color ? "\x1b[0m" : "";

  for (const warning of [...runtime.warnings, ...runtime.storageWarnings]) {
    console.log(`${yellow("Warning:")} ${warning}`);
  }
  function yellow(t: string): string {
    return color ? `\x1b[33m${t}${reset}` : t;
  }

  const sessionId = newSessionId();
  if (runtime.store) {
    await runtime.store.createSession({
      id: sessionId,
      workspaceRoot: runtime.toSessionConfig().workspaceRoot,
      provider: runtime.config.provider,
      model: runtime.config.model
    });
  }

  const state: InteractiveState = { sessionId, turns: 0 };
  let harness = runtime.createHarness({ sessionId, approvalHandler: makeApproval() });

  function makeApproval(): ApprovalHandler {
    return async (request) => {
      console.log();
      console.log(renderMarkdown(`**Approval required** — \`${request.toolCall.name}\` (${request.riskLevel})`));
      console.log(renderDiff(JSON.stringify(request.toolCall.arguments, null, 2)));
      const rl = readline.createInterface({ input, output });
      try {
        const answer = await rl.question("Approve? [y/N/a=always this session] ");
        const normalized = answer.trim().toLowerCase();
        if (normalized === "a" || normalized === "always") return true;
        return normalized === "y" || normalized === "yes";
      } finally {
        rl.close();
      }
    };
  }

  console.log(`${bold}OpenCobra${reset} ${dim}v0.1.0${reset}`);
  console.log(
    `${dim}provider: ${cyan}${runtime.config.provider}${reset}${dim}  model: ${cyan}${runtime.config.model}${reset}${dim}  workspace: ${runtime.toSessionConfig().workspaceRoot}${reset}`
  );
  console.log(`${dim}Type a task, /help for commands, Ctrl+C to cancel a turn.${reset}\n`);

  const rl = readline.createInterface({ input, output, prompt: `${bold}opencobra>${reset} ` });
  rl.on("SIGINT", () => {
    // readline forwards Ctrl+C here when idle; exit gracefully
    console.log("\nBye!");
    rl.close();
    process.exit(0);
  });

  let cancelled = false;
  const cancelController = new AbortController();
  const onRawSigint = () => {
    if (cancelled) return;
    cancelled = true;
    cancelController.abort();
    console.log(`\n${red}Turn cancelled.${reset}`);
  };

  try {
    // eslint-disable-next-line no-constant-condition
    while (true) {
      const prompt = await rl.question(`${bold}opencobra>${reset} `);

      if (prompt.trim().length === 0) continue;

      if (prompt.startsWith("/")) {
        const handled = await handleSlashCommand(prompt.trim(), {
          runtime,
          state,
          getHarness: () => harness,
          resetHarness: () => {
            harness = runtime.createHarness({ sessionId, approvalHandler: makeApproval() });
          }
        });
        if (handled === "exit") break;
        continue;
      }

      cancelled = false;
      process.on("SIGINT", onRawSigint);
      try {
        await streamTurn(runtime, harness, state, prompt, cancelController.signal);
      } finally {
        process.removeListener("SIGINT", onRawSigint);
      }
    }
  } finally {
    rl.close();
  }
  console.log("Bye!");
}

async function streamTurn(
  runtime: Runtime,
  harness: ReturnType<Runtime["createHarness"]>,
  state: InteractiveState,
  prompt: string,
  signal: AbortSignal
): Promise<void> {
  const color = supportsColor();
  const dim = color ? "\x1b[2m" : "";
  const reset = color ? "\x1b[0m" : "";
  const red = color ? "\x1b[31m" : "";

  state.turns += 1;
  if (runtime.store) {
    await runtime.store.appendMessage({ sessionId: state.sessionId, role: "user", content: prompt });
  }

  let assistantText = "";
  let currentTool: string | null = null;

  for await (const event of harness.runTurn(prompt, signal)) {
    switch (event.type) {
      case "text_delta":
        process.stdout.write(event.delta);
        assistantText += event.delta;
        currentTool = null;
        break;
      case "tool_call_start":
        process.stdout.write("\n");
        console.log(`${dim}⚙ ${event.toolCall.name}…${reset}`);
        currentTool = event.toolCall.name;
        break;
      case "tool_result": {
        const marker = event.result.ok ? "✓" : "✗";
        console.log(`${marker} ${dim}${event.result.name}${event.result.truncated ? " (truncated)" : ""}${reset}`);
        for (const diff of extractDiffs(event.result.output)) {
          console.log(renderDiff(diff));
        }
        if (runtime.store) {
          await runtime.store.appendMessage({
            sessionId: state.sessionId,
            role: "tool",
            content: event.result.output,
            toolCallId: event.result.toolCallId,
            toolName: event.result.name
          });
        }
        currentTool = null;
        break;
      }
      case "turn_complete": {
        process.stdout.write("\n\n");
        if (assistantText && runtime.store) {
          await runtime.store.appendMessage({
            sessionId: state.sessionId,
            role: "assistant",
            content: assistantText
          });
        }
        if (runtime.store) {
          await runtime.store.recordUsage(state.sessionId, event.usage);
        }
        const cost = estimateCostUsd(
          runtime.config.model,
          event.usage.inputTokens,
          event.usage.outputTokens
        );
        const costNote = cost !== null ? ` (est. $${cost.toFixed(4)})` : " (cost not configured)";
        console.log(
          `${dim}${event.usage.inputTokens} in / ${event.usage.outputTokens} out tokens${costNote}${reset}\n`
        );
        break;
      }
      case "error":
        process.stdout.write("\n\n");
        console.log(`${red}Error [${event.code}]: ${event.message}${reset}\n`);
        break;
      default:
        break;
    }
  }
}

type SlashContext = {
  runtime: Runtime;
  state: InteractiveState;
  getHarness: () => ReturnType<Runtime["createHarness"]>;
  resetHarness: () => void;
};

async function handleSlashCommand(
  input: string,
  ctx: SlashContext
): Promise<"continue" | "exit"> {
  const [command, ...args] = input.split(/\s+/);
  const runtime = ctx.runtime;

  switch (command) {
    case "/help":
      console.log(HELP_TEXT);
      break;

    case "/model": {
      const model = args.join(" ").trim();
      if (model) {
        runtime.config = { ...runtime.config, model };
        console.log(`Model switched to ${model} (new sessions only).`);
        ctx.resetHarness();
      } else {
        console.log(`Current model: ${runtime.config.model}`);
      }
      break;
    }

    case "/provider": {
      const provider = args.join(" ").trim().toLowerCase();
      if (provider) {
        runtime.config = { ...runtime.config, provider: provider as typeof runtime.config.provider };
        console.log(`Provider switched to ${provider} (new sessions only).`);
        ctx.resetHarness();
      } else {
        console.log(`Current provider: ${runtime.config.provider}`);
        console.log(`Available: ${runtime.providers.list().join(", ")}`);
      }
      break;
    }

    case "/clear":
      if (runtime.store) {
        await runtime.store.clearMessages(ctx.state.sessionId);
      }
      ctx.resetHarness();
      console.log("Conversation history cleared.");
      break;

    case "/save": {
      if (!runtime.store) {
        console.log("Session storage unavailable.");
        break;
      }
      const title = args.join(" ").trim();
      const ok = await runtime.store.renameSession(ctx.state.sessionId, title);
      if (ok) {
        console.log(title ? `Session saved as "${title}".` : "Session saved.");
      } else {
        console.log("Session not found in store.");
      }
      break;
    }

    case "/sessions": {
      if (!runtime.store) {
        console.log("Session storage unavailable.");
        break;
      }
      const sessions = await runtime.store.listSessions(
        runtime.toSessionConfig().workspaceRoot
      );
      if (sessions.length === 0) {
        console.log("No saved sessions for this workspace.");
        break;
      }
      for (const s of sessions) {
        console.log(
          `  ${s.updatedAt.slice(0, 19).replace("T", " ")}  ${s.id.slice(0, 8)}  ${s.title ?? "(untitled)"}  [${s.messageCount} msgs]`
        );
      }
      break;
    }

    case "/compact": {
      const harness = ctx.getHarness();
      const messages = harness.getHistory();
      const chars = messages.reduce((sum, m) => sum + m.content.length, 0);
      const compacted = compactMessages(messages);
      console.log(
        `History: ${messages.length} messages, ~${Math.round(chars / 1000)}k chars → compacted to ${compacted.length} messages when needed (limit ~120k chars).`
      );
      break;
    }

    case "/cost": {
      const harness = ctx.getHarness();
      const usage = harness.getSessionUsage();
      const cost = estimateCostUsd(runtime.config.model, usage.inputTokens, usage.outputTokens);
      const costNote =
        cost !== null ? `$${cost.toFixed(4)} estimated` : "cost not configured for this model";
      console.log(
        `Session usage: ${usage.inputTokens} input / ${usage.outputTokens} output tokens — ${costNote}`
      );
      break;
    }

    case "/diff": {
      const harness = ctx.getHarness();
      const pending = harness.pendingCheckpointFiles();
      if (pending.length === 0) {
        console.log("No pending file changes this session.");
      } else {
        console.log(`Files with pending changes (pre-edit snapshots held):`);
        for (const file of pending) {
          console.log(`  ${file}`);
        }
      }
      break;
    }

    case "/undo": {
      const harness = ctx.getHarness();
      const count = Number(args[0] ?? "1");
      const n = Number.isFinite(count) && count > 0 ? Math.floor(count) : 1;
      const restored = await harness.undoLast(n);
      if (restored.length === 0) {
        console.log("Nothing to undo.");
      } else {
        console.log(`Restored ${restored.length} file(s):`);
        for (const file of restored) {
          console.log(`  ${file}`);
        }
      }
      break;
    }

    case "/exit":
      return "exit";

    default:
      console.log(`Unknown command "${command}". Type /help for available commands.`);
      break;
  }
  return "continue";
}
