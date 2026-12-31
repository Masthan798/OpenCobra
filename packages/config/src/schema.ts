import { z } from "zod";
import type { PermissionDecision, ProviderId } from "@opencobra/protocol";

/**
 * Definition for a user-configured custom OpenAI-compatible provider.
 */
export const CustomProviderSchema = z.object({
  baseUrl: z.string().url(),
  model: z.string().min(1).optional()
});
export type CustomProvider = z.infer<typeof CustomProviderSchema>;

/**
 * User-level configuration stored at `~/.opencobra/config.json`.
 * Secrets are never stored here; see `credentials.ts`.
 */
export const UserConfigSchema = z
  .object({
    provider: z.enum(["openai", "openrouter", "ollama", "anthropic", "gemini", "custom"]).optional(),
    activeCustomProvider: z.string().min(1).optional(),
    customProviders: z.record(z.string().min(1), CustomProviderSchema).optional(),
    model: z.string().min(1).optional(),
    baseUrl: z.string().url().optional(),
    maxSteps: z.number().int().positive().max(200).optional(),
    requestTimeoutMs: z.number().int().positive().max(600_000).optional(),
    permissions: z
      .object({
        fileRead: z.enum(["allow", "ask", "deny"]).optional(),
        fileWrite: z.enum(["allow", "ask", "deny"]).optional(),
        shell: z.enum(["allow", "ask", "deny"]).optional(),
        network: z.enum(["allow", "ask", "deny"]).optional()
      })
      .optional()
  })
  .strict();
export type UserConfig = z.infer<typeof UserConfigSchema>;

/**
 * Credentials record stored at `~/.opencobra/credentials.json` with 0600 permissions.
 * Keys are referenced by name from configuration and environment resolution order.
 */
export const CredentialsSchema = z.record(
  z.string().min(1),
  z.string().min(1)
);
export type Credentials = z.infer<typeof CredentialsSchema>;

/**
 * Fully resolved runtime settings after merging all configuration layers.
 */
export interface ResolvedConfig {
  provider: ProviderId;
  model: string;
  baseUrl: string | undefined;
  apiKey: string | undefined;
  maxSteps: number;
  requestTimeoutMs: number;
  permissions: {
    fileRead: PermissionDecision;
    fileWrite: PermissionDecision;
    shell: PermissionDecision;
    network: PermissionDecision;
  };
}

/** Default model per provider when the user has not configured one. */
export const DEFAULT_MODELS: Record<string, string> = {
  openai: "gpt-4o-mini",
  openrouter: "openrouter/auto",
  ollama: "llama3.1",
  anthropic: "claude-sonnet-4-5",
  gemini: "gemini-2.0-flash"
};

const DEFAULT_PERMISSIONS: ResolvedConfig["permissions"] = {
  fileRead: "allow",
  fileWrite: "ask",
  shell: "ask",
  network: "ask"
};

/**
 * Env-var name for a provider's API key (e.g. `OPENAI_API_KEY`).
 */
export function envVarForApiKey(provider: ProviderId): string {
  return `${provider.toUpperCase()}_API_KEY`;
}

/**
 * Env-var name for a provider's base URL override (e.g. `OPENAI_BASE_URL`).
 */
export function envVarForBaseUrl(provider: ProviderId): string {
  return `${provider.toUpperCase()}_BASE_URL`;
}

/**
 * Resolves the effective API key for a provider using precedence:
 * environment variable > credentials store entry > undefined.
 */
export function resolveApiKey(
  provider: ProviderId,
  credentials: Credentials | undefined
): string | undefined {
  const fromEnv = process.env[envVarForApiKey(provider)];
  if (fromEnv && fromEnv.trim().length > 0) return fromEnv.trim();
  const fromStore = credentials?.[provider];
  if (fromStore && fromStore.trim().length > 0) return fromStore.trim();
  return undefined;
}

/**
 * Merges configuration layers with precedence:
 * overrides (CLI flags) > project config > global user config > defaults.
 * Invalid layers are ignored with a warning instead of crashing the CLI.
 */
export function resolveConfig(
  layers: {
    overrides?: Partial<UserConfig> | undefined;
    project?: unknown;
    user?: unknown;
    credentials?: Credentials | undefined;
  }
): { config: ResolvedConfig; warnings: string[] } {
  const warnings: string[] = [];
  const merged: UserConfig = {};

  const tryParse = (
    label: string,
    raw: unknown
  ): Partial<UserConfig> | undefined => {
    if (raw === undefined || raw === null) return undefined;
    const result = UserConfigSchema.safeParse(raw);
    if (result.success) return result.data;
    warnings.push(
      `Ignoring invalid ${label} config: ${result.error.issues
        .map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`)
        .join("; ")}`
    );
    return undefined;
  };

  const userLayer = tryParse("user", layers.user) ?? {};
  const projectLayer = tryParse("project", layers.project) ?? {};

  merged.provider = layers.overrides?.provider ?? projectLayer.provider ?? userLayer.provider;
  merged.model = layers.overrides?.model ?? projectLayer.model ?? userLayer.model;
  merged.baseUrl = layers.overrides?.baseUrl ?? projectLayer.baseUrl ?? userLayer.baseUrl;
  merged.maxSteps =
    layers.overrides?.maxSteps ?? projectLayer.maxSteps ?? userLayer.maxSteps;
  merged.requestTimeoutMs =
    layers.overrides?.requestTimeoutMs ??
    projectLayer.requestTimeoutMs ??
    userLayer.requestTimeoutMs;

  const mergedPermissions = {
    ...DEFAULT_PERMISSIONS,
    ...(userLayer.permissions ?? {}),
    ...(projectLayer.permissions ?? {}),
    ...(layers.overrides?.permissions ?? {})
  } as ResolvedConfig["permissions"];

  const provider = merged.provider ?? "openai";
  const envBaseUrl = process.env[envVarForBaseUrl(provider)];
  const baseUrl = merged.baseUrl ?? (envBaseUrl ? envBaseUrl.trim() : undefined);
  const apiKey = resolveApiKey(provider, layers.credentials);

  if (!apiKey && provider !== "ollama") {
    warnings.push(
      `No API key configured for provider "${provider}". Set ${envVarForApiKey(provider)} or run "opencobra config set apiKey".`
    );
  }

  return {
    config: {
      provider,
      model: merged.model ?? DEFAULT_MODELS[provider] ?? "gpt-4o-mini",
      baseUrl,
      apiKey,
      maxSteps: merged.maxSteps ?? 50,
      requestTimeoutMs: merged.requestTimeoutMs ?? 120_000,
      permissions: mergedPermissions
    },
    warnings
  };
}
