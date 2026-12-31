import os from "node:os";
import path from "node:path";
import { mkdtemp, rm, writeFile, mkdir } from "node:fs/promises";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  CredentialsSchema,
  DEFAULT_MODELS,
  envVarForApiKey,
  resolveApiKey,
  resolveConfig,
  type Credentials
} from "../src/index.js";

describe("config schema", () => {
  it("accepts a minimal valid user config", () => {
    expect(() =>
      CredentialsSchema.parse({ openai: "sk-test" })
    ).not.toThrow();
  });

  it("resolves env API key over credentials store", () => {
    const prev = process.env.OPENAI_API_KEY;
    process.env.OPENAI_API_KEY = "sk-from-env";
    try {
      expect(
        resolveApiKey("openai", { openai: "sk-from-store" } as Credentials)
      ).toBe("sk-from-env");
    } finally {
      if (prev === undefined) delete process.env.OPENAI_API_KEY;
      else process.env.OPENAI_API_KEY = prev;
    }
  });

  it("falls back to credentials store when env unset", () => {
    const prev = process.env.OPENAI_API_KEY;
    delete process.env.OPENAI_API_KEY;
    try {
      expect(
        resolveApiKey("openai", { openai: "sk-from-store" } as Credentials)
      ).toBe("sk-from-store");
    } finally {
      if (prev !== undefined) process.env.OPENAI_API_KEY = prev;
    }
  });

  it("derives env var names from provider id", () => {
    expect(envVarForApiKey("openrouter")).toBe("OPENROUTER_API_KEY");
  });
});

describe("resolveConfig precedence", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    delete process.env.OPENAI_API_KEY;
    delete process.env.OPENAI_BASE_URL;
  });

  afterEach(() => {
    for (const key of Object.keys(originalEnv)) {
      process.env[key] = originalEnv[key] ?? "";
    }
  });

  it("uses defaults when no layers configured", () => {
    const { config } = resolveConfig({});
    expect(config.provider).toBe("openai");
    expect(config.model).toBe(DEFAULT_MODELS.openai);
    expect(config.maxSteps).toBe(50);
    expect(config.permissions.fileWrite).toBe("ask");
  });

  it("project overrides user, overrides override project", () => {
    const { config } = resolveConfig({
      user: { model: "user-model", maxSteps: 10 },
      project: { model: "project-model", maxSteps: 20 },
      overrides: { maxSteps: 30 }
    });
    expect(config.model).toBe("project-model");
    expect(config.maxSteps).toBe(30);
  });

  it("merges permissions with project winning over user", () => {
    const { config } = resolveConfig({
      user: { permissions: { fileWrite: "allow", shell: "allow" } },
      project: { permissions: { shell: "deny" } }
    });
    expect(config.permissions.fileWrite).toBe("allow");
    expect(config.permissions.shell).toBe("deny");
    expect(config.permissions.fileRead).toBe("allow");
  });

  it("warns and ignores an invalid layer without crashing", () => {
    const { config, warnings } = resolveConfig({
      project: { model: 123 }
    });
    expect(config.model).toBe(DEFAULT_MODELS.openai);
    expect(warnings.some((w) => w.includes("project"))).toBe(true);
  });

  it("warns when no API key is configured for a cloud provider", () => {
    const { warnings } = resolveConfig({ user: { provider: "openai" } });
    expect(warnings.some((w) => w.includes("OPENAI_API_KEY"))).toBe(true);
  });

  it("does not warn about API keys for ollama", () => {
    const { warnings } = resolveConfig({ user: { provider: "ollama" } });
    expect(warnings.some((w) => w.includes("API key"))).toBe(false);
  });

  it("resolves apiKey from credentials store", () => {
    const { config } = resolveConfig({
      user: { provider: "openai" },
      credentials: { openai: "sk-store" }
    });
    expect(config.apiKey).toBe("sk-store");
  });

  it("reads baseUrl from env when not configured", () => {
    process.env.OPENAI_BASE_URL = "http://localhost:9999/v1";
    const { config } = resolveConfig({ user: { provider: "openai" } });
    expect(config.baseUrl).toBe("http://localhost:9999/v1");
  });
});

describe("config store", () => {
  let home: string;

  beforeEach(async () => {
    home = await mkdtemp(path.join(os.tmpdir(), "opencobra-test-"));
  });

  afterEach(async () => {
    await rm(home, { recursive: true, force: true });
  });

  it("saveApiKey persists and loadCredentials round-trips", async () => {
    const { saveApiKey, loadCredentials } = await import("../src/index.js");
    await saveApiKey("openai", "sk-abc", home);
    const { credentials, warning } = await loadCredentials(home);
    expect(warning).toBeUndefined();
    expect(credentials?.openai).toBe("sk-abc");
  });

  it("loadCredentials tolerates missing file", async () => {
    const { loadCredentials } = await import("../src/index.js");
    const { credentials, warning } = await loadCredentials(home);
    expect(credentials).toBeUndefined();
    expect(warning).toBeUndefined();
  });

  it("loadUserConfig tolerates corrupt file with warning", async () => {
    const { loadUserConfig } = await import("../src/index.js");
    await mkdir(home, { recursive: true });
    await writeFile(path.join(home, "config.json"), "{not json", "utf8");
    const { config, warning } = await loadUserConfig(home);
    expect(config).toBeUndefined();
    expect(warning).toBeTruthy();
  });

  it("saveUserConfig then loadUserConfig round-trips", async () => {
    const { saveUserConfig, loadUserConfig } = await import("../src/index.js");
    await saveUserConfig({ model: "m1", maxSteps: 7 }, home);
    const { config, warning } = await loadUserConfig(home);
    expect(warning).toBeUndefined();
    expect(config?.model).toBe("m1");
    expect(config?.maxSteps).toBe(7);
  });
});
