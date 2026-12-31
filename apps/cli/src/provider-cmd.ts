import readline from "node:readline/promises";
import {
  defaultConfigHome,
  deleteApiKey,
  loadCredentials,
  loadUserConfig,
  saveApiKey,
  saveUserConfig,
  type CustomProvider,
  type UserConfig
} from "@opencobra/config";
import type { ProviderId } from "@opencobra/protocol";

const BUILTIN_PROVIDERS = new Set<string>([
  "openai",
  "openrouter",
  "ollama",
  "anthropic",
  "gemini"
]);

const BUILTIN_BASE_URLS: Partial<Record<ProviderId, string>> = {
  openai: "https://api.openai.com/v1",
  openrouter: "https://openrouter.ai/api/v1",
  ollama: "http://localhost:11434/v1"
};

const BUILTIN_MODELS: Partial<Record<ProviderId, string>> = {
  openai: "gpt-4o-mini",
  openrouter: "anthropic/claude-sonnet-4",
  ollama: "qwen2.5-coder:7b"
};

/**
 * Resolved provider settings ready for `AgentHarness` and `OpenAICompatibleProvider`.
 */
export interface ResolvedProviderSettings {
  providerId: ProviderId;
  displayName: string;
  baseUrl: string;
  model: string;
  apiKey?: string;
}

/**
 * Resolves provider, baseUrl, model, and stored API key from CLI flags +
 * `~/.opencobra/config.json` + `~/.opencobra/credentials.json` (no `.env` required).
 */
export async function resolveProviderFromStore(
  requestedProvider: string | undefined,
  requestedModel: string | undefined,
  requestedBaseUrl: string | undefined,
  configHome: string = defaultConfigHome()
): Promise<ResolvedProviderSettings> {
  const { config: userConfig } = await loadUserConfig(configHome);
  const { credentials } = await loadCredentials(configHome);

  const customProviders = userConfig?.customProviders ?? {};
  const targetName =
    requestedProvider ??
    (userConfig?.provider === "custom"
      ? userConfig.activeCustomProvider
      : userConfig?.provider) ??
    "openai";

  const customEntry: CustomProvider | undefined = customProviders[targetName];
  if (customEntry) {
    const apiKey = credentials?.[targetName];
    return {
      providerId: "custom",
      displayName: targetName,
      baseUrl: requestedBaseUrl ?? customEntry.baseUrl,
      model: requestedModel ?? customEntry.model ?? "default",
      ...(apiKey ? { apiKey } : {})
    };
  }

  const builtinId = (BUILTIN_PROVIDERS.has(targetName)
    ? targetName
    : "openai") as ProviderId;
  const apiKey =
    credentials?.[builtinId] ??
    process.env[`${builtinId.toUpperCase()}_API_KEY`] ??
    process.env.OPENCOBRA_API_KEY;

  return {
    providerId: builtinId,
    displayName: builtinId,
    baseUrl:
      requestedBaseUrl ??
      userConfig?.baseUrl ??
      BUILTIN_BASE_URLS[builtinId] ??
      "https://api.openai.com/v1",
    model:
      requestedModel ??
      userConfig?.model ??
      BUILTIN_MODELS[builtinId] ??
      "gpt-4o-mini",
    ...(apiKey ? { apiKey } : {})
  };
}

/**
 * Handles `opencobra provider <add|list|use|remove>` subcommands.
 * Stores API keys in `~/.opencobra/credentials.json` so users never paste keys in `.env`.
 */
export async function runProviderCommand(
  args: readonly string[],
  configHome: string = defaultConfigHome()
): Promise<void> {
  const sub = args[0] ?? "list";

  if (sub === "list") {
    const { config } = await loadUserConfig(configHome);
    const { credentials } = await loadCredentials(configHome);
    const active =
      config?.provider === "custom"
        ? config.activeCustomProvider
        : config?.provider ?? "openai";

    process.stdout.write("Built-in providers:\n");
    for (const name of ["openai", "openrouter", "ollama"]) {
      const mark = active === name ? "*" : " ";
      const keyStatus =
        name === "ollama"
          ? "no key needed"
          : credentials?.[name]
            ? "key stored"
            : "no key";
      process.stdout.write(`  ${mark} ${name} (${keyStatus})\n`);
    }

    const custom = config?.customProviders ?? {};
    const customNames = Object.keys(custom);
    process.stdout.write("\nCustom providers:\n");
    if (customNames.length === 0) {
      process.stdout.write("  (none) — run `opencobra provider add <name>`\n");
      return;
    }
    for (const name of customNames) {
      const entry = custom[name]!;
      const mark = active === name ? "*" : " ";
      const keyStatus = credentials?.[name] ? "key stored" : "no key";
      process.stdout.write(
        `  ${mark} ${name} | ${entry.baseUrl} | model=${entry.model ?? "default"} (${keyStatus})\n`
      );
    }
    return;
  }

  if (sub === "add") {
    const name = args[1];
    if (!name) {
      process.stderr.write(
        "Usage: opencobra provider add <name> [--base-url <url>] [--model <model>] [--api-key <key>]\n"
      );
      process.exitCode = 1;
      return;
    }

    let baseUrl = getFlag(args, "--base-url");
    let model = getFlag(args, "--model");
    let apiKey = getFlag(args, "--api-key");

    if (!baseUrl || (!apiKey && !BUILTIN_PROVIDERS.has(name))) {
      const rl = readline.createInterface({
        input: process.stdin,
        output: process.stdout
      });
      try {
        if (!baseUrl && !BUILTIN_PROVIDERS.has(name)) {
          baseUrl = (
            await rl.question(
              `Base URL for "${name}" (e.g. https://api.deepseek.com/v1): `
            )
          ).trim();
        }
        if (!model && !BUILTIN_PROVIDERS.has(name)) {
          model = (
            await rl.question(`Default model for "${name}" (optional): `)
          ).trim();
        }
        if (!apiKey && name !== "ollama") {
          apiKey = (
            await rl.question(
              `API key for "${name}" (stored in ~/.opencobra/credentials.json, leave blank if none): `
            )
          ).trim();
        }
      } finally {
        rl.close();
      }
    }

    const { config: existing } = await loadUserConfig(configHome);
    const updated: UserConfig = { ...(existing ?? {}) };

    if (BUILTIN_PROVIDERS.has(name)) {
      updated.provider = name as ProviderId;
      if (model) updated.model = model;
      if (baseUrl) updated.baseUrl = baseUrl;
    } else {
      if (!baseUrl) {
        process.stderr.write("Base URL is required for a custom provider.\n");
        process.exitCode = 1;
        return;
      }
      updated.customProviders = {
        ...(updated.customProviders ?? {}),
        [name]: {
          baseUrl,
          ...(model ? { model } : {})
        }
      };
      updated.provider = "custom";
      updated.activeCustomProvider = name;
    }

    await saveUserConfig(updated, configHome);
    if (apiKey) {
      await saveApiKey(name, apiKey, configHome);
    }

    process.stdout.write(
      `Saved provider "${name}" as active (${configHome}).${apiKey ? " API key stored securely in credentials.json." : ""}\n`
    );
    return;
  }

  if (sub === "use") {
    const name = args[1];
    if (!name) {
      process.stderr.write("Usage: opencobra provider use <name>\n");
      process.exitCode = 1;
      return;
    }
    const { config: existing } = await loadUserConfig(configHome);
    const updated: UserConfig = { ...(existing ?? {}) };
    if (BUILTIN_PROVIDERS.has(name)) {
      updated.provider = name as ProviderId;
    } else if (updated.customProviders?.[name]) {
      updated.provider = "custom";
      updated.activeCustomProvider = name;
    } else {
      process.stderr.write(
        `Unknown provider "${name}". Run \`opencobra provider add ${name}\` first.\n`
      );
      process.exitCode = 1;
      return;
    }
    await saveUserConfig(updated, configHome);
    process.stdout.write(`Active provider set to "${name}".\n`);
    return;
  }

  if (sub === "remove") {
    const name = args[1];
    if (!name) {
      process.stderr.write("Usage: opencobra provider remove <name>\n");
      process.exitCode = 1;
      return;
    }
    const { config: existing } = await loadUserConfig(configHome);
    const updated: UserConfig = { ...(existing ?? {}) };
    if (updated.customProviders?.[name]) {
      const nextCustom = { ...updated.customProviders };
      delete nextCustom[name];
      updated.customProviders = nextCustom;
      if (updated.activeCustomProvider === name) {
        delete updated.activeCustomProvider;
        updated.provider = "openai";
      }
      await saveUserConfig(updated, configHome);
    }
    await deleteApiKey(name, configHome);
    process.stdout.write(`Removed provider "${name}".\n`);
    return;
  }

  process.stderr.write(
    `Unknown provider subcommand "${sub}". Use: list | add | use | remove\n`
  );
  process.exitCode = 1;
}

function getFlag(args: readonly string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  if (idx === -1) return undefined;
  return args[idx + 1];
}
