import fs from "node:fs/promises";
import path from "node:path";
import {
  defaultConfigHome,
  projectConfigPath,
  saveUserConfig
} from "@opencobra/config";
import { SessionStore } from "@opencobra/storage";
import type { Runtime } from "../legacy/runtime.js";
import { PROVIDER_BASE_URLS } from "../legacy/runtime.js";

/**
 * `opencobra init` — creates a project `.opencobra/config.json` skeleton
 * and ensures the global config directory exists.
 */
export async function runInit(workspaceRoot: string): Promise<void> {
  const projDir = path.join(workspaceRoot, ".opencobra");
  const projConfig = projectConfigPath(workspaceRoot);

  let created = false;
  try {
    await fs.access(projConfig);
  } catch {
    await fs.mkdir(projDir, { recursive: true });
    await fs.writeFile(
      projConfig,
      `${JSON.stringify(
        {
          provider: "openai",
          model: "gpt-4o-mini",
          permissions: {
            fileRead: "allow",
            fileWrite: "ask",
            shell: "ask",
            network: "ask"
          }
        },
        null,
        2
      )}\n`
    );
    created = true;
  }

  // Ensure .opencobra is gitignored when a .gitignore exists.
  const gitignore = path.join(workspaceRoot, ".gitignore");
  try {
    const current = await fs.readFile(gitignore, "utf8");
    if (!current.split(/\r?\n/).some((l) => l.trim() === ".opencobra/")) {
      await fs.writeFile(gitignore, `${current.replace(/\s*$/, "")}\n.opencobra/\n`, "utf8");
      console.log("Added .opencobra/ to .gitignore");
    }
  } catch {
    // no .gitignore: skip
  }

  const home = defaultConfigHome();
  await fs.mkdir(home, { recursive: true });
  await fs.mkdir(path.join(home, "data", "sessions"), { recursive: true });

  console.log(
    created
      ? `Created project config at ${projConfig}`
      : `Project config already exists at ${projConfig}`
  );
  console.log(`Global config home: ${home}`);
  console.log("Next: set your API key, e.g. OPENAI_API_KEY=... or run `opencobra config set apiKey <key>`.");
}

/**
 * `opencobra config <subcommand>` — manage settings and credentials.
 */
export async function runConfig(
  subcommand: string,
  args: string[],
  runtime: Runtime
): Promise<void> {
  switch (subcommand) {
    case "get": {
      const key = args[0];
      if (!key) {
        console.log("Usage: opencobra config get <key>");
        return;
      }
      const value = (runtime.config as unknown as Record<string, unknown>)[key];
      if (key.toLowerCase().includes("key") || key.toLowerCase().includes("apikey")) {
        console.log(value ? "<set (hidden)>" : "<not set>");
      } else {
        console.log(value === undefined ? "<not set>" : String(value));
      }
      return;
    }
    case "set": {
      const key = args[0];
      const value = args.slice(1).join(" ");
      if (!key || !value) {
        console.log("Usage: opencobra config set <key> <value>");
        console.log("Keys: provider, model, baseUrl, maxSteps, apiKey");
        return;
      }
      if (key === "apiKey") {
        const { saveApiKey } = await import("@opencobra/config");
        await saveApiKey(runtime.config.provider, value, runtime.configHome);
        console.log(`API key stored for provider "${runtime.config.provider}" (hidden from config).`);
        return;
      }
      const { loadUserConfig } = await import("@opencobra/config");
      const { config: existing } = await loadUserConfig(runtime.configHome);
      const merged: Record<string, unknown> = { ...(existing ?? {}) };
      if (key === "maxSteps") {
        const n = Number(value);
        if (!Number.isFinite(n) || n < 1 || n > 200) {
          console.log("maxSteps must be a number between 1 and 200.");
          return;
        }
        merged.maxSteps = Math.floor(n);
      } else if (key === "provider") {
        const p = value.toLowerCase();
        if (!(p in PROVIDER_BASE_URLS)) {
          console.log(`Unknown provider "${p}". Available: ${Object.keys(PROVIDER_BASE_URLS).join(", ")}`);
          return;
        }
        merged.provider = p;
      } else if (key === "model" || key === "baseUrl") {
        merged[key] = value;
      } else {
        console.log(`Unknown key "${key}". Keys: provider, model, baseUrl, maxSteps, apiKey`);
        return;
      }
      await saveUserConfig(merged as never, runtime.configHome);
      console.log(`Saved ${key} to global config.`);
      return;
    }
    case "list": {
      const c = runtime.config;
      console.log(`provider:        ${c.provider}`);
      console.log(`model:           ${c.model}`);
      console.log(`baseUrl:         ${c.baseUrl ?? PROVIDER_BASE_URLS[c.provider] ?? "(default)"}`);
      console.log(`apiKey:          ${c.apiKey ? "<set (hidden)>" : "<not set>"}`);
      console.log(`maxSteps:        ${c.maxSteps}`);
      console.log(`requestTimeout:  ${c.requestTimeoutMs}ms`);
      console.log(`permissions:     ${JSON.stringify(c.permissions)}`);
      return;
    }
    default:
      console.log("Usage: opencobra config <get|set|list> [key] [value]");
      return;
  }
}

/**
 * `opencobra sessions <subcommand>` — manage saved sessions.
 */
export async function runSessions(
  subcommand: string,
  args: string[],
  runtime: Runtime
): Promise<void> {
  if (!runtime.store) {
    console.log("Session storage unavailable.");
    return;
  }
  switch (subcommand) {
    case "list": {
      const workspace = args[0] === "--all" ? undefined : runtime.toSessionConfig().workspaceRoot;
      const sessions = await runtime.store.listSessions(workspace);
      if (sessions.length === 0) {
        console.log("No saved sessions.");
        return;
      }
      for (const s of sessions) {
        console.log(
          `${s.updatedAt.slice(0, 19).replace("T", " ")}  ${s.id}  ${s.title ?? "(untitled)"}  ${s.provider}/${s.model}  [${s.messageCount} msgs]`
        );
      }
      return;
    }
    case "rename": {
      const id = args[0];
      const title = args.slice(1).join(" ");
      if (!id || !title) {
        console.log("Usage: opencobra sessions rename <id> <title>");
        return;
      }
      const ok = await runtime.store.renameSession(id, title);
      console.log(ok ? "Renamed." : "Session not found.");
      return;
    }
    case "export": {
      const id = args[0];
      if (!id) {
        console.log("Usage: opencobra sessions export <id> [file]");
        return;
      }
      const json = await runtime.store.exportSession(id);
      const file = args[1] ?? `${id}.json`;
      await fs.writeFile(file, json, "utf8");
      console.log(`Exported to ${file}`);
      return;
    }
    case "delete": {
      const id = args[0];
      if (!id) {
        console.log("Usage: opencobra sessions delete <id>");
        return;
      }
      const ok = await runtime.store.deleteSession(id);
      console.log(ok ? "Deleted." : "Session not found.");
      return;
    }
    default:
      console.log("Usage: opencobra sessions <list|rename|export|delete> ...");
      return;
  }
}

/**
 * `opencobra save <id> [--title <title>]` — save/rename a session with a title.
 */
export async function runSave(args: string[], runtime: Runtime): Promise<void> {
  if (!runtime.store) {
    console.log("Session storage unavailable.");
    return;
  }

  const titleFlagIndex = args.indexOf("--title");
  const id = args.find((a) => a !== "--title" && !(titleFlagIndex >= 0 && args.indexOf(a) === titleFlagIndex + 1));
  const title =
    titleFlagIndex >= 0 && titleFlagIndex + 1 < args.length
      ? (args[titleFlagIndex + 1] ?? "")
      : "";

  if (!id || id.startsWith("--")) {
    // If we can't find an id, try the first non-flag argument
    const nonFlag = args.find((a) => !a.startsWith("--"));
    if (!nonFlag) {
      console.log("Usage: opencobra save <session-id> [--title <title>]");
      return;
    }
    const ok = await runtime.store.renameSession(nonFlag, title);
    console.log(ok ? (title ? `Session "${nonFlag}" saved as "${title}".` : `Session "${nonFlag}" saved.`) : "Session not found.");
    return;
  }

  const ok = await runtime.store.renameSession(id, title);
  console.log(ok ? (title ? `Session "${id}" saved as "${title}".` : `Session "${id}" saved.`) : "Session not found.");
}

/**
 * `opencobra doctor` — diagnose installation and configuration.
 */
export async function runDoctor(runtime: Runtime, cliVersion: string): Promise<void> {
  console.log(`OpenCobra ${cliVersion} doctor`);
  console.log(`Node: ${process.version} (${process.platform} ${process.arch})`);

  const checks: Array<{ label: string; ok: boolean; detail: string }> = [];

  checks.push({
    label: "Global config home",
    ok: true,
    detail: runtime.configHome
  });

  checks.push({
    label: "Provider",
    ok: true,
    detail: `${runtime.config.provider} → ${runtime.config.baseUrl ?? PROVIDER_BASE_URLS[runtime.config.provider]}`
  });

  checks.push({
    label: "Model",
    ok: true,
    detail: runtime.config.model
  });

  checks.push({
    label: "API key",
    ok: runtime.config.apiKey !== undefined,
    detail: runtime.config.apiKey ? "configured (hidden)" : "NOT SET — set <PROVIDER>_API_KEY or run `opencobra config set apiKey <key>`"
  });

  const storeOk = runtime.store !== undefined;
  checks.push({
    label: "Session storage",
    ok: storeOk,
    detail: storeOk ? path.join(runtime.configHome, "data") : "unavailable"
  });

  for (const w of [...runtime.warnings, ...runtime.storageWarnings]) {
    checks.push({ label: "Warning", ok: false, detail: w });
  }

  for (const c of checks) {
    const marker = c.ok ? "✓" : "✗";
    console.log(`${marker} ${c.label}: ${c.detail}`);
  }
}
