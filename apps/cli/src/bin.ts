#!/usr/bin/env node
import { randomUUID } from "node:crypto";
import { AgentHarness } from "@opencobra/core";
import { createDefaultToolRegistry } from "@opencobra/tools";
import { getHelpText, parseCliArgs } from "./cli/args.js";
import { runSave } from "./commands/commands.js";
import { buildWorkspaceSystemPrompt, expandFileMentions } from "./cli/context.js";
import { runDbCommand } from "./commands/db-cmd.js";
import { runDoctorCommand } from "./commands/doctor-cmd.js";
import { runModelsCommand } from "./commands/models-cmd.js";
import {
  resolveProviderFromStore,
  runProviderCommand
} from "./commands/provider-cmd.js";
import {
  createCliProviders,
  executeTurn,
  runInteractiveCli
} from "./cli/runner.js";
import { runTuiCli } from "./tui/app.js";
import { createRuntime } from "./legacy/runtime.js";

async function main(): Promise<void> {
  const options = parseCliArgs(process.argv.slice(2));

  if (options.mode === "help") {
    process.stdout.write(`${getHelpText()}\n`);
    return;
  }

  if (options.mode === "provider") {
    await runProviderCommand(options.providerArgs ?? []);
    return;
  }

  if (options.mode === "models") {
    await runModelsCommand(options.modelArgs ?? []);
    return;
  }

  if (options.mode === "db") {
    await runDbCommand(options.dbArgs ?? []);
    return;
  }

  if (options.mode === "doctor") {
    await runDoctorCommand(options.workspaceRoot);
    return;
  }

  if (options.mode === "save") {
    const runtime = await createRuntime({ workspaceRoot: options.workspaceRoot });
    await runSave(options.saveArgs ?? [], runtime);
    return;
  }

  const resolved = await resolveProviderFromStore(
    options.provider,
    options.model,
    options.baseUrl
  );

  if (resolved.providerId !== "ollama" && resolved.providerId !== "custom" && !resolved.apiKey) {
    process.stderr.write(
      `No API key stored for "${resolved.displayName}". Run:\n  opencobra provider add ${resolved.displayName}\n`
    );
    process.exitCode = 1;
    return;
  }

  if (options.mode === "run") {
    if (!options.prompt) {
      process.stderr.write("Missing prompt for `opencobra run`.\n");
      process.exitCode = 1;
      return;
    }

    const systemPrompt = await buildWorkspaceSystemPrompt(options.workspaceRoot);
    const harness = new AgentHarness({
      sessionId: randomUUID(),
      config: {
        workspaceRoot: options.workspaceRoot,
        provider: resolved.providerId,
        model: resolved.model,
        maxSteps: 50,
        permissions: {
          fileRead: "allow",
          fileWrite: options.autoApprove ? "allow" : "deny",
          shell: options.autoApprove ? "allow" : "deny",
          network: "deny"
        }
      },
      providers: createCliProviders(resolved),
      tools: createDefaultToolRegistry(),
      systemPrompt
    });

    const expanded = expandFileMentions(options.prompt);
    await executeTurn(harness, expanded.prompt, { json: options.json });
    return;
  }

  if (!options.plain && process.stdout.isTTY && process.stdin.isTTY) {
    await runTuiCli(options, resolved);
    return;
  }

  await runInteractiveCli(options, resolved);
}

main().catch((err: unknown) => {
  const msg = err instanceof Error ? err.message : String(err);
  process.stderr.write(`Fatal error: ${msg}\n`);
  process.exitCode = 1;
});
