import { randomUUID } from "node:crypto";
import readline from "node:readline/promises";
import { AgentHarness } from "@opencobra/core";
import type { ApprovalHandler } from "@opencobra/permissions";
import type { AgentEvent, ProviderId } from "@opencobra/protocol";
import {
  OpenAICompatibleProvider,
  ProviderRegistry,
  type ProviderAdapter
} from "@opencobra/providers";
import { createDefaultToolRegistry } from "@opencobra/tools";
import type { CliOptions } from "./args.js";
import { buildWorkspaceSystemPrompt, expandFileMentions } from "./context.js";
import { openPostgresStore } from "../commands/db-cmd.js";
import { runInteractiveModelPicker } from "../commands/models-cmd.js";
import type { ResolvedProviderSettings } from "../commands/provider-cmd.js";

/**
 * Creates a `ProviderRegistry` configured for the resolved provider settings.
 */
export function createCliProviders(
  resolved: Pick<ResolvedProviderSettings, "providerId" | "baseUrl" | "apiKey">,
  overrideAdapter?: ProviderAdapter
): ProviderRegistry {
  const registry = new ProviderRegistry();
  if (overrideAdapter) {
    registry.register(overrideAdapter);
    return registry;
  }

  registry.register(
    new OpenAICompatibleProvider({
      id: resolved.providerId,
      baseUrl: resolved.baseUrl,
      ...(resolved.apiKey ? { apiKey: resolved.apiKey } : {})
    })
  );
  return registry;
}

/**
 * Streams a single prompt through `AgentHarness` and renders events to stdout.
 */
export async function executeTurn(
  harness: AgentHarness,
  prompt: string,
  options: { json: boolean; stdout?: NodeJS.WritableStream }
): Promise<void> {
  const out = options.stdout ?? process.stdout;
  const controller = new AbortController();
  const onSigInt = () => controller.abort();
  process.once("SIGINT", onSigInt);

  try {
    let wroteText = false;
    for await (const event of harness.runTurn(prompt, controller.signal)) {
      if (options.json) {
        out.write(`${JSON.stringify(event)}\n`);
        continue;
      }
      wroteText = renderHumanEvent(event, out, wroteText);
    }
    if (!options.json && wroteText) {
      out.write("\n");
    }
  } finally {
    process.removeListener("SIGINT", onSigInt);
  }
}

function renderHumanEvent(
  event: AgentEvent,
  out: NodeJS.WritableStream,
  wroteText: boolean
): boolean {
  switch (event.type) {
    case "text_delta":
      out.write(event.delta);
      return true;
    case "reasoning_delta":
      return wroteText;
    case "tool_call_start":
      if (wroteText) out.write("\n");
      out.write(`\n[tool] ${event.toolCall.name}(${JSON.stringify(event.toolCall.arguments)})\n`);
      return false;
    case "approval_required":
      out.write(`[approval] ${event.reason}\n`);
      return false;
    case "tool_result": {
      const status = event.result.ok ? "ok" : `error:${event.result.errorCode ?? "ERR"}`;
      const preview =
        event.result.output.length > 300
          ? `${event.result.output.slice(0, 300)}...`
          : event.result.output;
      out.write(`[result:${status}] ${preview}\n\n`);
      return false;
    }
    case "turn_complete":
      out.write(
        `\n[tokens] in=${event.usage.inputTokens} out=${event.usage.outputTokens}\n`
      );
      return false;
    case "error":
      out.write(`\n[error:${event.code}] ${event.message}\n`);
      return false;
  }
}

/**
 * Starts the interactive CLI session loop.
 */
export async function runInteractiveCli(
  options: CliOptions,
  resolved: ResolvedProviderSettings
): Promise<void> {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
  });

  const approvalHandler: ApprovalHandler = async (req) => {
    if (options.autoApprove) return true;
    const answer = await rl.question(
      `Approve ${req.toolCall.name} (${req.riskLevel})? [y/N]: `
    );
    return answer.trim().toLowerCase() === "y" || answer.trim().toLowerCase() === "yes";
  };

  let sessionId = randomUUID();
  const pgStore = await openPostgresStore().catch(() => undefined);
  if (pgStore) {
    await pgStore.migrate().catch(() => undefined);
    await pgStore
      .createSession({
        id: sessionId,
        workspaceRoot: options.workspaceRoot,
        provider: resolved.displayName,
        model: resolved.model
      })
      .catch(() => undefined);
  }

  const systemPrompt = await buildWorkspaceSystemPrompt(options.workspaceRoot);
  const createHarness = (id: string) =>
    new AgentHarness({
      sessionId: id,
      config: {
        workspaceRoot: options.workspaceRoot,
        provider: resolved.providerId as ProviderId,
        model: resolved.model,
        maxSteps: 50,
        permissions: {
          fileRead: "allow",
          fileWrite: options.autoApprove ? "allow" : "ask",
          shell: options.autoApprove ? "allow" : "ask",
          network: "ask"
        }
      },
      providers: createCliProviders(resolved),
      tools: createDefaultToolRegistry(),
      approvalHandler,
      systemPrompt
    });

  let harness = createHarness(sessionId);

  process.stdout.write(
    `OpenCobra CLI | workspace=${options.workspaceRoot} | provider=${resolved.displayName} | model=${resolved.model}` +
      `${pgStore ? " | db=postgres" : ""}\n` +
      `Type a task, or /model, /sessions, /status, /clear, /rollback, /help, /exit.\n\n`
  );

  try {
    while (true) {
      const input = (await rl.question("opencobra> ")).trim();
      if (!input) continue;

      if (input === "/exit" || input === "/quit") {
        break;
      }
      if (input === "/help") {
        process.stdout.write(
          "Commands:\n" +
            "  /model      List & switch models across providers\n" +
            "  /sessions   List recent sessions from PostgreSQL\n" +
            "  /status     Show active workspace, provider, model, & history count\n" +
            "  /clear      Start a fresh session\n" +
            "  /rollback   Undo file edits made in this session\n" +
            "  /exit       Quit OpenCobra CLI\n"
        );
        continue;
      }
      if (input === "/status") {
        process.stdout.write(
          `Session:   ${sessionId}\n` +
            `Workspace: ${options.workspaceRoot}\n` +
            `Provider:  ${resolved.displayName} (${resolved.baseUrl})\n` +
            `Model:     ${resolved.model}\n` +
            `Database:  ${pgStore ? "PostgreSQL connected" : "in-memory (run `opencobra db set`)"}\n` +
            `Messages:  ${harness.getHistory().length}\n`
        );
        continue;
      }
      if (input === "/sessions") {
        if (!pgStore) {
          process.stdout.write("PostgreSQL not configured. Run `opencobra db set`.\n");
          continue;
        }
        const sessions = await pgStore.listSessions(options.workspaceRoot, 10);
        if (sessions.length === 0) {
          process.stdout.write("No sessions recorded for this workspace yet.\n");
          continue;
        }
        for (const s of sessions) {
          process.stdout.write(
            `  ${s.id} | ${s.provider}/${s.model} | msgs=${s.messageCount} | ${s.updatedAt}\n`
          );
        }
        continue;
      }
      if (input === "/clear") {
        sessionId = randomUUID();
        harness = createHarness(sessionId);
        if (pgStore) {
          await pgStore
            .createSession({
              id: sessionId,
              workspaceRoot: options.workspaceRoot,
              provider: resolved.displayName,
              model: resolved.model
            })
            .catch(() => undefined);
        }
        process.stdout.write(`Started fresh session (${sessionId}).\n`);
        continue;
      }
      if (input === "/model" || input === "/models") {
        const picked = await runInteractiveModelPicker(rl, resolved);
        if (picked) {
          resolved.model = picked.modelId;
          harness.setModel(picked.modelId);
        }
        continue;
      }
      if (input === "/rollback") {
        const restored = await harness.rollbackCheckpoints();
        process.stdout.write(
          restored.length > 0
            ? `Rolled back ${restored.length} file(s).\n`
            : "No checkpoints to roll back.\n"
        );
        continue;
      }

      const expanded = expandFileMentions(input);
      await executeTurn(harness, expanded.prompt, { json: false });
      if (pgStore) {
        const lastMessages = harness.getHistory().slice(-2);
        for (const msg of lastMessages) {
          await pgStore
            .appendMessage({
              sessionId,
              role: msg.role,
              content: msg.content,
              ...(msg.toolCallId ? { toolCallId: msg.toolCallId } : {}),
              ...(msg.toolName ? { toolName: msg.toolName } : {})
            })
            .catch(() => undefined);
        }
      }
      process.stdout.write("\n");
    }
  } finally {
    await pgStore?.close().catch(() => undefined);
    rl.close();
  }
}
