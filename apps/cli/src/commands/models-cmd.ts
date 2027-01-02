import type readline from "node:readline/promises";
import {
  defaultConfigHome,
  loadCredentials,
  loadUserConfig,
  saveUserConfig,
  type UserConfig
} from "@opencobra/config";
import {
  fetchProviderModels,
  groupModelsByOwner,
  type RemoteModelInfo
} from "@opencobra/providers";
import type { ResolvedProviderSettings } from "./provider-cmd.js";

/**
 * Target provider entry collected for model discovery.
 */
export interface ProviderTarget {
  name: string;
  kind: "built-in" | "custom";
  baseUrl: string;
  apiKey?: string;
  isActive: boolean;
}

/**
 * Flattened selectable model item for interactive `/model` selection.
 */
export interface SelectableModel {
  index: number;
  providerName: string;
  providerKind: "built-in" | "custom";
  modelId: string;
}

const BUILTIN_URLS: Record<string, string> = {
  openai: "https://api.openai.com/v1",
  openrouter: "https://openrouter.ai/api/v1",
  ollama: "http://localhost:11434/v1"
};

/**
 * Collects all configured providers (custom + built-in with credentials or active/ollama).
 */
export async function collectProviderTargets(
  configHome: string = defaultConfigHome()
): Promise<ProviderTarget[]> {
  const { config } = await loadUserConfig(configHome);
  const { credentials } = await loadCredentials(configHome);

  const activeName =
    config?.provider === "custom"
      ? config.activeCustomProvider
      : config?.provider ?? "openai";

  const targets: ProviderTarget[] = [];

  for (const name of ["openai", "openrouter", "ollama"]) {
    const apiKey =
      credentials?.[name] ??
      process.env[`${name.toUpperCase()}_API_KEY`] ??
      (name === activeName ? process.env.OPENCOBRA_API_KEY : undefined);

    if (apiKey || name === "ollama" || name === activeName) {
      targets.push({
        name,
        kind: "built-in",
        baseUrl: BUILTIN_URLS[name]!,
        ...(apiKey ? { apiKey } : {}),
        isActive: activeName === name
      });
    }
  }

  const custom = config?.customProviders ?? {};
  for (const [name, entry] of Object.entries(custom)) {
    const apiKey = credentials?.[name];
    targets.push({
      name,
      kind: "custom",
      baseUrl: entry.baseUrl,
      ...(apiKey ? { apiKey } : {}),
      isActive: activeName === name
    });
  }

  return targets;
}

/**
 * Fetches models across providers and formats a provider-divided report.
 */
export async function fetchAndFormatModels(
  targets: readonly ProviderTarget[],
  activeModel: string,
  fetcher: typeof fetchProviderModels = fetchProviderModels
): Promise<{ output: string; selectable: SelectableModel[] }> {
  const lines: string[] = ["=== OpenCobra Models ==="];
  const selectable: SelectableModel[] = [];
  let counter = 1;

  const settled = await Promise.all(
    targets.map(async (target) => {
      try {
        const models = await fetcher(target.baseUrl, target.apiKey);
        return { target, models, error: undefined };
      } catch (err) {
        return {
          target,
          models: [] as RemoteModelInfo[],
          error: err instanceof Error ? err.message : String(err)
        };
      }
    })
  );

  for (const { target, models, error } of settled) {
    const activeBadge = target.isActive ? "  *active" : "";
    const label = target.kind === "custom" ? `Custom: ${target.name}` : `Built-in: ${target.name}`;
    lines.push(`\n[${label}] (${target.baseUrl})${activeBadge}`);

    if (error) {
      lines.push(`  (could not fetch models: ${error})`);
      continue;
    }
    if (models.length === 0) {
      lines.push("  (no models returned)");
      continue;
    }

    const grouped = groupModelsByOwner(models);
    for (const [owner, groupModels] of grouped.entries()) {
      if (grouped.size > 1 || owner !== "other") {
        lines.push(`  ${owner}:`);
      }
      for (const m of groupModels) {
        const currentMark =
          target.isActive && m.id === activeModel ? "  <-- current" : "";
        lines.push(`    [${counter}] ${m.id}${currentMark}`);
        selectable.push({
          index: counter,
          providerName: target.name,
          providerKind: target.kind,
          modelId: m.id
        });
        counter += 1;
      }
    }
  }

  return { output: lines.join("\n"), selectable };
}

/**
 * Persists a selected model (and optional provider) to `~/.opencobra/config.json`.
 */
export async function saveActiveModel(
  modelId: string,
  providerName?: string,
  configHome: string = defaultConfigHome()
): Promise<void> {
  const { config: existing } = await loadUserConfig(configHome);
  const updated: UserConfig = { ...(existing ?? {}) };

  if (providerName) {
    if (updated.customProviders?.[providerName]) {
      updated.provider = "custom";
      updated.activeCustomProvider = providerName;
      updated.customProviders = {
        ...updated.customProviders,
        [providerName]: {
          ...updated.customProviders[providerName]!,
          model: modelId
        }
      };
    } else if (
      providerName === "openai" ||
      providerName === "openrouter" ||
      providerName === "ollama" ||
      providerName === "anthropic" ||
      providerName === "gemini"
    ) {
      updated.provider = providerName;
      updated.model = modelId;
    }
  } else if (updated.provider === "custom" && updated.activeCustomProvider) {
    const activeCustom = updated.activeCustomProvider;
    if (updated.customProviders?.[activeCustom]) {
      updated.customProviders = {
        ...updated.customProviders,
        [activeCustom]: {
          ...updated.customProviders[activeCustom]!,
          model: modelId
        }
      };
    }
  } else {
    updated.model = modelId;
  }

  await saveUserConfig(updated, configHome);
}

/**
 * CLI `opencobra models` / `opencobra model <id>` handler.
 */
export async function runModelsCommand(
  args: readonly string[],
  configHome: string = defaultConfigHome()
): Promise<void> {
  const requested = args[0];
  if (requested && !requested.startsWith("-")) {
    await saveActiveModel(requested, undefined, configHome);
    process.stdout.write(`Active model set to "${requested}".\n`);
    return;
  }

  const { config } = await loadUserConfig(configHome);
  const targets = await collectProviderTargets(configHome);
  const activeModel =
    config?.provider === "custom" && config.activeCustomProvider
      ? config.customProviders?.[config.activeCustomProvider]?.model ?? "default"
      : config?.model ?? "gpt-4o-mini";

  const { output } = await fetchAndFormatModels(targets, activeModel);
  process.stdout.write(`${output}\n`);
}

/**
 * Interactive `/model` command inside the `opencobra>` REPL.
 * Returns the newly selected model (and provider if switched), or `undefined`.
 */
export async function runInteractiveModelPicker(
  rl: readline.Interface,
  current: ResolvedProviderSettings,
  configHome: string = defaultConfigHome()
): Promise<{ modelId: string; providerName: string } | undefined> {
  const targets = await collectProviderTargets(configHome);
  const { output, selectable } = await fetchAndFormatModels(
    targets,
    current.model
  );
  process.stdout.write(`\n${output}\n\n`);

  if (selectable.length === 0) {
    return undefined;
  }

  const answer = (
    await rl.question("Select model number or ID (Enter to keep current): ")
  ).trim();
  if (!answer) return undefined;

  const num = Number(answer);
  const matched =
    Number.isInteger(num) && num >= 1 && num <= selectable.length
      ? selectable[num - 1]
      : selectable.find((s) => s.modelId === answer);

  const chosenModel = matched?.modelId ?? answer;
  const chosenProvider = matched?.providerName ?? current.displayName;

  await saveActiveModel(chosenModel, matched?.providerName, configHome);
  process.stdout.write(
    `Switched to model "${chosenModel}" (provider: ${chosenProvider}).\n`
  );
  return { modelId: chosenModel, providerName: chosenProvider };
}
