import { randomUUID } from "node:crypto";
import path from "node:path";
import {
  defaultConfigHome,
  loadCredentials,
  loadProjectConfig,
  loadUserConfig,
  resolveConfig,
  type ResolvedConfig
} from "@opencobra/config";
import { AgentHarness } from "@opencobra/core";
import type { ApprovalHandler } from "@opencobra/permissions";
import type { SessionConfig } from "@opencobra/protocol";
import {
  OpenAICompatibleProvider,
  ProviderRegistry,
  ResilientProvider
} from "@opencobra/providers";
import { createDefaultToolRegistry } from "@opencobra/tools";
import { SessionStore } from "@opencobra/storage";

/** Default base URLs per provider (OpenAI-compatible endpoints). */
export const PROVIDER_BASE_URLS: Record<string, string | undefined> = {
  openai: "https://api.openai.com/v1",
  openrouter: "https://openrouter.ai/api/v1",
  ollama: "http://localhost:11434/v1",
  anthropic: "https://api.anthropic.com/v1",
  gemini: "https://generativelanguage.googleapis.com/v1beta/openai"
};

export interface RuntimeOptions {
  workspaceRoot: string;
  /** Extra overrides, typically from CLI flags. */
  overrides?: {
    provider?: (string & {}) | undefined;
    model?: string | undefined;
    maxSteps?: number | undefined;
  };
  /** Storage directory override (tests). */
  configHome?: string;
}

/**
 * A fully wired runtime: resolved config, provider registry, tool registry,
 * session store, and a factory for agent harnesses.
 */
export interface Runtime {
  config: ResolvedConfig;
  warnings: string[];
  providers: ProviderRegistry;
  tools: ReturnType<typeof createDefaultToolRegistry>;
  store: SessionStore | undefined;
  storageWarnings: string[];
  configHome: string;

  /**
   * Creates a new agent harness bound to a fresh or existing session id.
   */
  createHarness(options: {
    sessionId: string;
    approvalHandler?: ApprovalHandler;
  }): AgentHarness;

  /**
   * Converts the resolved runtime config into a validated `SessionConfig`.
   */
  toSessionConfig(): SessionConfig;
}

/**
 * Builds the OpenCobra runtime for a workspace: loads layered config,
 * registers providers, opens the session store, and prepares tooling.
 */
export async function createRuntime(options: RuntimeOptions): Promise<Runtime> {
  const configHome = options.configHome ?? defaultConfigHome();

  const [userLayer, projectLayer, credentialsLayer] = await Promise.all([
    loadUserConfig(configHome),
    loadProjectConfig(options.workspaceRoot),
    loadCredentials(configHome)
  ]);

  const warnings: string[] = [];
  if (userLayer.warning) warnings.push(userLayer.warning);
  if (projectLayer.warning) warnings.push(projectLayer.warning);
  if (credentialsLayer.warning) warnings.push(credentialsLayer.warning);

  const { config, warnings: resolveWarnings } = resolveConfig({
    ...(options.overrides
      ? {
          overrides: {
            ...(options.overrides.provider
              ? { provider: options.overrides.provider as "openai" }
              : {}),
            ...(options.overrides.model ? { model: options.overrides.model } : {}),
            ...(options.overrides.maxSteps ? { maxSteps: options.overrides.maxSteps } : {})
          }
        }
      : {}),
    ...(projectLayer.config ? { project: projectLayer.config } : {}),
    ...(userLayer.config ? { user: userLayer.config } : {}),
    ...(credentialsLayer.credentials ? { credentials: credentialsLayer.credentials } : {})
  });
  warnings.push(...resolveWarnings);

  // Providers
  const providers = new ProviderRegistry();
  for (const id of ["openai", "openrouter", "ollama", "anthropic", "gemini"] as const) {
    const apiKeyForProvider =
      id === config.provider ? config.apiKey : undefined;
    const resilient = new ResilientProvider({
      adapter: new OpenAICompatibleProvider({
        id,
        baseUrl: config.baseUrl ?? (PROVIDER_BASE_URLS[id] as string),
        apiKey: apiKeyForProvider
      }),
      requestTimeoutMs: config.requestTimeoutMs
    });
    if (config.apiKey) resilient.registerSecret(config.apiKey);
    providers.register(resilient);
  }

  // Storage
  const storageDir = path.join(configHome, "data");
  const storageOpen = SessionStore.open({ storageDir, recoverFromCorruption: true });

  const tools = createDefaultToolRegistry();

  const sessionConfig: SessionConfig = {
    workspaceRoot: options.workspaceRoot,
    provider: config.provider,
    model: config.model,
    maxSteps: config.maxSteps,
    permissions: config.permissions
  };

  return {
    config,
    warnings,
    providers,
    tools,
    store: storageOpen.store,
    storageWarnings: storageOpen.warnings,
    configHome,
    toSessionConfig: () => sessionConfig,
    createHarness: (harnessOptions) =>
      new AgentHarness({
        sessionId: harnessOptions.sessionId,
        config: sessionConfig,
        providers,
        tools,
        ...(harnessOptions.approvalHandler
          ? { approvalHandler: harnessOptions.approvalHandler }
          : {})
      })
  };
}

/**
 * Generates a new session id.
 */
export function newSessionId(): string {
  return randomUUID();
}
