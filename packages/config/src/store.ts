import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { CredentialsSchema, UserConfigSchema, type Credentials, type UserConfig } from "./schema.js";

/**
 * Default global OpenCobra home directory: `~/.opencobra`.
 */
export function defaultConfigHome(): string {
  return path.join(os.homedir(), ".opencobra");
}

/**
 * Project-level config file path: `<root>/.opencobra/config.json`.
 */
export function projectConfigPath(workspaceRoot: string): string {
  return path.join(workspaceRoot, ".opencobra", "config.json");
}

/**
 * Reads and validates the global user config, tolerating absence and corruption.
 */
export async function loadUserConfig(
  configHome: string = defaultConfigHome()
): Promise<{ config: UserConfig | undefined; warning?: string }> {
  const file = path.join(configHome, "config.json");
  try {
    const raw = await fs.readFile(file, "utf8");
    const parsed = UserConfigSchema.safeParse(JSON.parse(raw));
    if (parsed.success) return { config: parsed.data };
    return {
      config: undefined,
      warning: `Invalid global config at ${file}: using defaults.`
    };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return { config: undefined };
    return {
      config: undefined,
      warning: `Could not read global config at ${file}: ${err instanceof Error ? err.message : String(err)}`
    };
  }
}

/**
 * Reads and validates the project config, tolerating absence and corruption.
 */
export async function loadProjectConfig(
  workspaceRoot: string
): Promise<{ config: UserConfig | undefined; warning?: string }> {
  const file = projectConfigPath(workspaceRoot);
  try {
    const raw = await fs.readFile(file, "utf8");
    const parsed = UserConfigSchema.safeParse(JSON.parse(raw));
    if (parsed.success) return { config: parsed.data };
    return {
      config: undefined,
      warning: `Invalid project config at ${file}: ignoring it.`
    };
  } catch (err) {
    if ((err as ErrnoException).code === "ENOENT") return { config: undefined };
    return {
      config: undefined,
      warning: `Could not read project config at ${file}: ${err instanceof Error ? err.message : String(err)}`
    };
  }
}

interface ErrnoException {
  code?: string;
}

/**
 * Reads the credentials store, creating it with restrictive permissions if missing.
 */
export async function loadCredentials(
  configHome: string = defaultConfigHome()
): Promise<{ credentials: Credentials | undefined; warning?: string }> {
  const file = path.join(configHome, "credentials.json");
  try {
    const raw = await fs.readFile(file, "utf8");
    const parsed = CredentialsSchema.safeParse(JSON.parse(raw));
    if (parsed.success) return { credentials: parsed.data };
    return {
      credentials: undefined,
      warning: `Invalid credentials file at ${file}: ignoring it.`
    };
  } catch (err) {
    if ((err as ErrnoException).code === "ENOENT") return { credentials: undefined };
    return {
      credentials: undefined,
      warning: `Could not read credentials at ${file}: ${err instanceof Error ? err.message : String(err)}`
    };
  }
}

/**
 * Persists the merged user config to `<configHome>/config.json`.
 */
export async function saveUserConfig(
  config: UserConfig,
  configHome: string = defaultConfigHome()
): Promise<void> {
  await fs.mkdir(configHome, { recursive: true });
  const file = path.join(configHome, "config.json");
  await fs.writeFile(file, `${JSON.stringify(config, null, 2)}\n`, "utf8");
}

/**
 * Persists a provider API key into the credentials store, creating or updating it.
 */
export async function saveApiKey(
  provider: string,
  apiKey: string,
  configHome: string = defaultConfigHome()
): Promise<void> {
  const file = path.join(configHome, "credentials.json");
  let existing: Credentials = {};
  try {
    const raw = await fs.readFile(file, "utf8");
    const parsed = CredentialsSchema.safeParse(JSON.parse(raw));
    if (parsed.success) existing = parsed.data;
  } catch {
    // missing or corrupt file: start fresh
  }
  existing[provider] = apiKey;
  await fs.mkdir(configHome, { recursive: true });
  await fs.writeFile(file, `${JSON.stringify(existing, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
}

/**
 * Removes a provider API key from the credentials store if present.
 */
export async function deleteApiKey(
  provider: string,
  configHome: string = defaultConfigHome()
): Promise<boolean> {
  const file = path.join(configHome, "credentials.json");
  try {
    const raw = await fs.readFile(file, "utf8");
    const parsed = CredentialsSchema.safeParse(JSON.parse(raw));
    if (!parsed.success || !(provider in parsed.data)) return false;
    delete parsed.data[provider];
    await fs.writeFile(file, `${JSON.stringify(parsed.data, null, 2)}\n`, "utf8");
    return true;
  } catch {
    return false;
  }
}

/**
 * Lists configured provider names without exposing key values.
 */
export async function listApiKeyProviders(
  configHome: string = defaultConfigHome()
): Promise<string[]> {
  const { credentials } = await loadCredentials(configHome);
  return credentials ? Object.keys(credentials).sort() : [];
}
