import readline from "node:readline/promises";
import { stdin, stdout } from "node:process";
import type { ApprovalHandler } from "@opencobra/permissions";
import type { AgentEvent } from "@opencobra/protocol";
import { estimateCostUsd } from "./pricing.js";
import { extractDiffs, renderDiff, renderMarkdown, supportsColor } from "./render.js";
import type { Runtime } from "./runtime.js";

/**
 * Streams agent events to the terminal for headless (`opencobra "task"`) runs.
 * Approvals default to "deny" unless `--yes` was passed, in which case the
 * user is prompted interactively.
 */
export async function runHeadlessTask(
  runtime: Runtime,
  prompt: string,
  options: { autoApprove?: boolean; sessionId?: string; onEvent?: (ev: AgentEvent) => void } = {}
): Promise<{ usage: { inputTokens: number; outputTokens: number }; hadError: boolean }> {
  const { newSessionId } = await import("./runtime.js");
  const sessionId = options.sessionId ?? newSessionId();

  if (runtime.store) {
    await runtime.store.createSession({
      id: sessionId,
      workspaceRoot: runtime.toSessionConfig().workspaceRoot,
      provider: runtime.config.provider,
      model: runtime.config.model,
      title: prompt.slice(0, 60)
    });
  }

  const approvalHandler: ApprovalHandler = async (request) => {
    if (options.autoApprove) return true;
    console.log();
    console.log(renderMarkdown(`**Approval required** — tool \`${request.toolCall.name}\` (${request.riskLevel})`));
    console.log(renderDiff(JSON.stringify(request.toolCall.arguments, null, 2)));
    const rl = readline.createInterface({ input: stdin, output: stdout });
    try {
      const answer = await rl.question("Approve? [y/N] ");
      return answer.trim().toLowerCase() === "y" || answer.trim().toLowerCase() === "yes";
    } finally {
      rl.close();
    }
  };

  const harness = runtime.createHarness({ sessionId, approvalHandler });
  const controller = new AbortController();
  const onSigint = () => {
    controller.abort();
  };
  process.once("SIGINT", onSigint);

  const usage = { inputTokens: 0, outputTokens: 0 };
  let hadError = false;
  let assistantText = "";

  try {
    for await (const event of harness.runTurn(prompt, controller.signal)) {
      options.onEvent?.(event);
      switch (event.type) {
        case "text_delta":
          process.stdout.write(event.delta);
          assistantText += event.delta;
          break;
        case "tool_call_start":
          process.stdout.write("\n");
          console.log(
            renderMarkdown(`🔧 \`${event.toolCall.name}\` — running…`, supportsColor())
          );
          break;
        case "approval_required":
          // handled by approvalHandler prompt
          break;
        case "tool_result": {
          const result = event.result;
          const marker = result.ok ? "✓" : "✗";
          const dims = supportsColor() ? "\x1b[2m" : "";
          const reset = supportsColor() ? "\x1b[0m" : "";
          const summary = result.output.split("\n").slice(0, 4).join("\n");
          console.log(
            `${marker} ${dims}${result.name}${result.truncated ? " (truncated)" : ""}${reset}`
          );
          for (const diff of extractDiffs(result.output)) {
            console.log(renderDiff(diff));
          }
          if (!result.ok && !extractDiffs(result.output).length) {
            console.log(summary);
          }
          if (runtime.store) {
            await runtime.store.appendMessage({
              sessionId,
              role: "tool",
              content: result.output,
              toolCallId: result.toolCallId,
              toolName: result.name
            });
          }
          break;
        }
        case "turn_complete": {
          usage.inputTokens += event.usage.inputTokens;
          usage.outputTokens += event.usage.outputTokens;
          if (runtime.store) {
            await runtime.store.recordUsage(sessionId, event.usage);
          }
          process.stdout.write("\n\n");
          if (assistantText && runtime.store) {
            await runtime.store.appendMessage({
              sessionId,
              role: "assistant",
              content: assistantText
            });
          }
          if (runtime.store) {
            await runtime.store.appendMessage({ sessionId, role: "user", content: prompt });
          }
          const cost = estimateCostUsd(
            runtime.config.model,
            event.usage.inputTokens,
            event.usage.outputTokens
          );
          const costNote = cost !== null ? ` (est. $${cost.toFixed(4)})` : "";
          console.log(
            `Done — ${event.usage.inputTokens} in / ${event.usage.outputTokens} out tokens${costNote}`
          );
          break;
        }
        case "error": {
          hadError = true;
          process.stdout.write("\n\n");
          const color = supportsColor();
          console.log(
            `${color ? "\x1b[31m" : ""}Error [${event.code}]${color ? "\x1b[0m" : ""}: ${event.message}`
          );
          break;
        }
        default:
          break;
      }
    }
  } finally {
    process.removeListener("SIGINT", onSigint);
  }

  return { usage, hadError };
}
