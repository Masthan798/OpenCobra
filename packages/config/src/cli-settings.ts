import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { z } from "zod";

/**
 * OpenCobra CLI settings — terminal-client presentation only.
 * These are separate from server/project settings in `.opencobra/config.json`.
 *
 * Stored in one global, XDG-aware file:
 *   - `$XDG_CONFIG_HOME/opencobra/cli.json`
 *   - or `~/.config/opencobra/cli.json` (Linux/macOS)
 *   - or `%APPDATA%\opencobra\cli.json` (Windows)
 *
 * There is no project-local CLI settings file. Unknown keys are preserved on
 * disk but ignored at runtime. `$schema` is included for editor validation.
 */

const PUBLISHED_SCHEMA_URL = "https://opencobra.dev/v1/cli.json";

export const CliSettingsSchema = z
  .object({
    $schema: z.string().optional(),
    theme: z
      .object({
        /** Built-in color theme used across the interface. */
        name: z.enum(["dark", "midnight", "emerald"]).default("dark"),
        /** Follows the terminal appearance or locks the color mode. */
        mode: z.enum(["system", "dark", "light"]).default("system")
      })
      .default({}),
    /** Enables interface animations (streaming indicator, blink). */
    animations: z.boolean().default(true),
    cursor: z
      .object({
        /** Terminal cursor shape; "default" preserves the terminal's cursor. */
        style: z.enum(["block", "underline", "line", "default"]).default("default"),
        /** Controls cursor blinking; no effect when style is "default". */
        blinking: z.boolean().default(true)
      })
      .default({}),
    session: z
      .object({
        /** Shows the context sidebar when space permits or always hides it. */
        sidebar: z.enum(["auto", "hide"]).default("auto"),
        /** Shows the transcript scrollbar. */
        scrollbar: z.boolean().default(false),
        /** Jumps to the latest message when sending, or keeps scroll position. */
        submit_scroll: z.enum(["bottom", "keep"]).default("bottom"),
        /** Shows or hides model reasoning by default. */
        thinking: z.enum(["show", "hide"]).default("hide"),
        /** Groups related transcript items or renders each separately. */
        grouping: z.enum(["auto", "none"]).default("auto"),
        /** Renders assistant markdown or prints raw syntax markers. */
        markdown: z.enum(["rendered", "source"]).default("rendered"),
        /** Shows output tokens per second in assistant footers. */
        tps: z.boolean().default(true),
        /** Prompts for tool approvals or auto-accepts every request. */
        permissions: z.enum(["prompt", "autoaccept"]).default("prompt")
      })
      .default({}),
    tabs: z
      .object({
        /** Uses session tabs automatically, always, or never. */
        mode: z.enum(["auto", "on", "off"]).default("auto"),
        /** Keeps separate tabs per working directory or shares them globally. */
        scope: z.enum(["cwd", "global"]).default("cwd"),
        /** Places tabs horizontally or vertically. */
        layout: z.enum(["horizontal", "vertical"]).default("horizontal"),
        /** Shows status icons or always shows tab numbers. */
        indicators: z.enum(["status", "numbers"]).default("status")
      })
      .default({}),
    diffs: z
      .object({
        /** Initial review scope for /diff. */
        source: z.enum(["branch", "committed", "working", "turn"]).default("branch"),
        /** Wraps long diff lines at words or leaves them unwrapped. */
        wrap: z.enum(["word", "none"]).default("word"),
        /** Shows the changed-file tree above the patch. */
        tree: z.boolean().default(true),
        /** Shows only the selected file patch. */
        single: z.boolean().default(false),
        /** Diff layout. auto chooses from available width. */
        view: z.enum(["auto", "split", "unified"]).default("auto")
      })
      .default({}),
    scroll: z
      .object({
        /** Fixed distance per scroll input tick. */
        speed: z.number().min(0.001).default(3),
        /** Accelerates repeated scrolling; takes precedence over speed. */
        acceleration: z.boolean().default(false)
      })
      .default({}),
    /** Enables terminal mouse wheel capture. */
    mouse: z.boolean().default(true),
    prompt: z
      .object({
        /** Includes the active editor file or selection as prompt context. */
        editor: z.boolean().default(false),
        /** Shows large pastes compactly or in full. */
        paste: z.enum(["compact", "full"]).default("compact"),
        /** Shows shortcut hints under the prompt input. */
        hints: z.boolean().default(true)
      })
      .default({}),
    attention: z
      .object({
        /** Shows system notifications when a turn completes. */
        notifications: z.boolean().default(false),
        /** Plays attention sounds. */
        sound: z.boolean().default(false)
      })
      .default({}),
    terminal: z
      .object({
        /** Updates the terminal window title. */
        title: z.boolean().default(true),
        /** Chooses where a mouse selection is copied. */
        copy: z.enum(["manual", "select", "primary", "both"]).default("manual")
      })
      .default({}),
    debug: z
      .object({
        /** Shows the debug diagnostics bar. */
        devtools: z.boolean().default(false),
        /** Shows turn duration diagnostics. */
        timing: z.boolean().default(false),
        /** Shows per-turn token usage; "verbose" includes tool results. */
        turn_tokens: z.union([z.boolean(), z.literal("verbose")]).default(true)
      })
      .default({}),
    /** Feature flags for experiments that may change without notice. */
    experimental: z.record(z.string().min(1), z.boolean()).default({})
  })
  .passthrough();
export type CliSettings = z.infer<typeof CliSettingsSchema>;

/** Fully defaulted CLI settings (what the runtime consumes). */
export const DEFAULT_CLI_SETTINGS: CliSettings = CliSettingsSchema.parse({});

/**
 * Resolves the directory that holds `cli.json` (XDG-aware, platform-safe).
 */
export function cliSettingsDir(xdgConfigHome?: string): string {
  if (xdgConfigHome?.trim()) {
    return path.join(xdgConfigHome.trim(), "opencobra");
  }
  if (process.env.XDG_CONFIG_HOME?.trim()) {
    return path.join(process.env.XDG_CONFIG_HOME.trim(), "opencobra");
  }
  if (process.platform === "win32") {
    const appData = process.env.APPDATA?.trim();
    return path.join(appData || path.join(os.homedir(), "AppData", "Roaming"), "opencobra");
  }
  return path.join(os.homedir(), ".config", "opencobra");
}

/**
 * Full path of the global CLI settings file.
 */
export function cliSettingsFilePath(xdgConfigHome?: string): string {
  return path.join(cliSettingsDir(xdgConfigHome), "cli.json");
}

/**
 * Deep-merges `over` onto `base`: nested objects merge, scalars and arrays
 * from `over` replace `base` values.
 */
export function deepMergeCliSettings(
  base: Record<string, unknown>,
  over: Record<string, unknown>
): Record<string, unknown> {
  const result: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(over)) {
    const existing = result[key];
    if (
      typeof value === "object" &&
      value !== null &&
      !Array.isArray(value) &&
      typeof existing === "object" &&
      existing !== null &&
      !Array.isArray(existing)
    ) {
      result[key] = deepMergeCliSettings(
        existing as Record<string, unknown>,
        value as Record<string, unknown>
      );
    } else {
      result[key] = value;
    }
  }
  return result;
}

function readDoc(text: string): Record<string, unknown> | undefined {
  const parsed = JSON.parse(text) as unknown;
  if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
    return parsed as Record<string, unknown>;
  }
  return undefined;
}

export interface LoadCliSettingsResult {
  settings: CliSettings;
  /** The raw parsed file document (includes unknown keys), when readable. */
  raw: Record<string, unknown> | undefined;
  file: string;
  warnings: string[];
}

/**
 * Loads global CLI settings, applying defaults for anything missing.
 * Invalid known values fall back to defaults for those keys with a warning.
 * Unknown keys are ignored at runtime (kept only in `raw`). When
 * `OPENCOBRA_CLI_CONFIG_CONTENT` is set, its inline JSON is merged over the
 * file and remains authoritative while the variable is set.
 */
export async function loadCliSettings(
  xdgConfigHome?: string
): Promise<LoadCliSettingsResult> {
  const file = cliSettingsFilePath(xdgConfigHome);
  const warnings: string[] = [];
  let rawDoc: Record<string, unknown> | undefined;

  try {
    rawDoc = readDoc(await fs.readFile(file, "utf8"));
    if (!rawDoc) {
      warnings.push(`Ignoring non-object CLI settings at ${file}: using defaults.`);
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
      warnings.push(
        `Could not read CLI settings at ${file}: ${err instanceof Error ? err.message : String(err)} — using defaults.`
      );
    }
    // Missing file is normal; defaults apply silently.
  }

  const inlineEnv = process.env.OPENCOBRA_CLI_CONFIG_CONTENT;
  if (inlineEnv && inlineEnv.trim()) {
    try {
      const inline = readDoc(inlineEnv);
      if (inline) {
        rawDoc = rawDoc ? deepMergeCliSettings(rawDoc, inline) : inline;
      } else {
        warnings.push("OPENCOBRA_CLI_CONFIG_CONTENT is not a JSON object: ignoring it.");
      }
    } catch {
      warnings.push("OPENCOBRA_CLI_CONFIG_CONTENT is not valid JSON: ignoring it.");
    }
  }

  const validated = CliSettingsSchema.safeParse(rawDoc ?? {});
  if (!validated.success) {
    warnings.push(
      `Invalid CLI settings: ${validated.error.issues
        .map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`)
        .join("; ")} — using defaults.`
    );
    return { settings: { ...DEFAULT_CLI_SETTINGS }, raw: rawDoc, file, warnings };
  }

  // Unknown keys are ignored at runtime: strip passthrough extras so
  // consumers only ever see the known, validated settings shape.
  const knownKeys = Object.keys(CliSettingsSchema.shape);
  const knownOnly = Object.fromEntries(
    Object.entries(validated.data).filter(([k]) => knownKeys.includes(k))
  );
  const stripped = CliSettingsSchema.parse(knownOnly);
  return {
    settings: stripped,
    raw: validated.data,
    file,
    warnings
  };
}

/**
 * Creates `cli.json` with defaults (including `$schema`) if it does not
 * exist yet. Never overwrites an existing file.
 */
export async function ensureCliSettingsFile(
  xdgConfigHome?: string
): Promise<{ file: string; created: boolean }> {
  const file = cliSettingsFilePath(xdgConfigHome);
  try {
    await fs.access(file);
    return { file, created: false };
  } catch {
    // create below
  }
  await fs.mkdir(path.dirname(file), { recursive: true });
  const doc: Record<string, unknown> = {
    $schema: PUBLISHED_SCHEMA_URL,
    ...DEFAULT_CLI_SETTINGS
  };
  await fs.writeFile(file, `${JSON.stringify(doc, null, 2)}\n`, "utf8");
  return { file, created: true };
}

function normalizeDoc(doc: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...doc };
  if (!out.$schema) out.$schema = PUBLISHED_SCHEMA_URL;
  return out;
}

/**
 * Persists the complete settings document atomically (write temp + rename).
 * Refuses to save when a known key holds an invalid value. Unknown keys and
 * `$schema` from any existing document are preserved.
 */
export async function saveCliSettings(
  settings: CliSettings,
  xdgConfigHome?: string
): Promise<{ file: string; warnings: string[] }> {
  const file = cliSettingsFilePath(xdgConfigHome);
  const warnings: string[] = [];

  // Preserve unknown keys and $schema from an existing file.
  let doc: Record<string, unknown> = {};
  try {
    doc = readDoc(await fs.readFile(file, "utf8")) ?? {};
  } catch {
    // No existing file: fresh document below.
  }
  doc = normalizeDoc({
    ...doc,
    ...(settings as unknown as Record<string, unknown>)
  });

  const check = CliSettingsSchema.safeParse(doc);
  if (!check.success) {
    warnings.push(
      `Refusing to save CLI settings: ${check.error.issues
        .map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`)
        .join("; ")}`
    );
    return { file, warnings };
  }

  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  await fs.writeFile(tmp, `${JSON.stringify(doc, null, 2)}\n`, "utf8");
  await fs.rename(tmp, file);
  return { file, warnings };
}

/**
 * Reads the raw settings document, sets a nested `key.path = value`, and
 * writes it back preserving unknown keys and `$schema`.
 */
export async function saveCliSetting(
  keyPath: string,
  value: unknown,
  xdgConfigHome?: string
): Promise<{ file: string; warnings: string[] }> {
  await ensureCliSettingsFile(xdgConfigHome);
  const file = cliSettingsFilePath(xdgConfigHome);
  const warnings: string[] = [];

  let doc: Record<string, unknown> = {};
  try {
    doc = readDoc(await fs.readFile(file, "utf8")) ?? {};
  } catch {
    // unreadable: start fresh below
  }
  const parts = keyPath.split(".").filter((p) => p.length > 0);
  if (parts.length === 0) {
    warnings.push("Empty settings key path.");
    return { file, warnings };
  }

  let cursor: Record<string, unknown> = doc;
  for (const part of parts.slice(0, -1)) {
    const next = cursor[part];
    if (typeof next === "object" && next !== null && !Array.isArray(next)) {
      cursor = next as Record<string, unknown>;
    } else {
      const created: Record<string, unknown> = {};
      cursor[part] = created;
      cursor = created;
    }
  }
  cursor[parts[parts.length - 1]!] = value;

  const normalized = normalizeDoc(doc);
  const check = CliSettingsSchema.safeParse(normalized);
  if (!check.success) {
    warnings.push(
      `Refusing to save: ${check.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`
    );
    return { file, warnings };
  }

  const tmp = `${file}.tmp`;
  await fs.writeFile(tmp, `${JSON.stringify(normalized, null, 2)}\n`, "utf8");
  await fs.rename(tmp, file);
  return { file, warnings };
}

/**
 * Deletes `cli.json` so defaults (and env inline settings) apply again.
 */
export async function resetCliSettings(
  xdgConfigHome?: string
): Promise<{ file: string; deleted: boolean }> {
  const file = cliSettingsFilePath(xdgConfigHome);
  try {
    await fs.unlink(file);
    return { file, deleted: true };
  } catch {
    return { file, deleted: false };
  }
}
