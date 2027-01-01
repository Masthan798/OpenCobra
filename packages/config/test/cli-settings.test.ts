import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  CliSettingsSchema,
  DEFAULT_CLI_SETTINGS,
  cliSettingsFilePath,
  deepMergeCliSettings,
  ensureCliSettingsFile,
  loadCliSettings,
  resetCliSettings,
  saveCliSetting,
  saveCliSettings
} from "../src/index.js";

let home: string;

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "oc-cli-settings-"));
});

afterEach(() => {
  fs.rmSync(home, { recursive: true, force: true });
  delete process.env.OPENCOBRA_CLI_CONFIG_CONTENT;
});

describe("cli settings file location", () => {
  it("respects an explicit XDG config home", () => {
    expect(cliSettingsFilePath(home)).toBe(path.join(home, "opencobra", "cli.json"));
  });

  it("falls back to platform defaults", () => {
    const file = cliSettingsFilePath();
    expect(file.endsWith(path.join("opencobra", "cli.json"))).toBe(true);
  });
});

describe("loadCliSettings", () => {
  it("returns defaults when no file exists (no warning)", async () => {
    const result = await loadCliSettings(home);
    expect(result.settings).toEqual(DEFAULT_CLI_SETTINGS);
    expect(result.warnings).toEqual([]);
  });

  it("loads and validates a full OpenCode-style settings file", async () => {
    const file = cliSettingsFilePath(home);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(
      file,
      JSON.stringify({
        $schema: "https://opencobra.dev/v1/cli.json",
        theme: { name: "emerald", mode: "dark" },
        animations: false,
        session: { thinking: "show", tps: false, permissions: "autoaccept", sidebar: "hide" },
        tabs: { mode: "off" },
        diffs: { view: "split", wrap: "none" },
        scroll: { speed: 5 },
        mouse: false,
        prompt: { paste: "full", hints: false },
        attention: { notifications: true, sound: true },
        terminal: { title: false, copy: "both" },
        debug: { turn_tokens: "verbose", timing: true, devtools: true }
      })
    );

    const { settings, warnings } = await loadCliSettings(home);
    expect(warnings).toEqual([]);
    expect(settings.theme.name).toBe("emerald");
    expect(settings.theme.mode).toBe("dark");
    expect(settings.animations).toBe(false);
    expect(settings.session.thinking).toBe("show");
    expect(settings.session.tps).toBe(false);
    expect(settings.session.permissions).toBe("autoaccept");
    expect(settings.session.sidebar).toBe("hide");
    expect(settings.tabs.mode).toBe("off");
    expect(settings.diffs.view).toBe("split");
    expect(settings.diffs.wrap).toBe("none");
    expect(settings.scroll.speed).toBe(5);
    expect(settings.mouse).toBe(false);
    expect(settings.prompt.paste).toBe("full");
    expect(settings.prompt.hints).toBe(false);
    expect(settings.attention.notifications).toBe(true);
    expect(settings.terminal.title).toBe(false);
    expect(settings.terminal.copy).toBe("both");
    expect(settings.debug.turn_tokens).toBe("verbose");
    expect(settings.debug.timing).toBe(true);
    expect(settings.debug.devtools).toBe(true);
  });

  it("applies partial files with defaults for missing keys", async () => {
    const file = cliSettingsFilePath(home);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ theme: { name: "midnight" } }));

    const { settings } = await loadCliSettings(home);
    expect(settings.theme.name).toBe("midnight");
    expect(settings.theme.mode).toBe("system"); // default
    expect(settings.session.tps).toBe(true); // default
    expect(settings.mouse).toBe(true); // default
  });

  it("ignores unknown keys without warnings (passthrough)", async () => {
    const file = cliSettingsFilePath(home);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ someFutureKey: { nested: true } }));

    const result = await loadCliSettings(home);
    expect(result.warnings).toEqual([]);
    expect(result.settings).toEqual(DEFAULT_CLI_SETTINGS);
  });

  it("warns on invalid values for known keys", async () => {
    const file = cliSettingsFilePath(home);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ session: { thinking: "maybe" } }));

    const result = await loadCliSettings(home);
    expect(result.warnings.some((w) => w.includes("Invalid CLI settings"))).toBe(true);
    expect(result.settings).toEqual(DEFAULT_CLI_SETTINGS);
  });

  it("warns on corrupt JSON but still returns defaults", async () => {
    const file = cliSettingsFilePath(home);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, "{not json");

    const result = await loadCliSettings(home);
    expect(result.settings).toEqual(DEFAULT_CLI_SETTINGS);
    expect(result.warnings.some((w) => w.includes("Could not read"))).toBe(true);
  });

  it("merges OPENCOBRA_CLI_CONFIG_CONTENT inline settings over the file", async () => {
    const file = cliSettingsFilePath(home);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ session: { tps: true, thinking: "hide" } }));

    process.env.OPENCOBRA_CLI_CONFIG_CONTENT = JSON.stringify({ session: { tps: false } });
    const { settings } = await loadCliSettings(home);
    // nested merge: tps overridden, thinking preserved from file
    expect(settings.session.tps).toBe(false);
    expect(settings.session.thinking).toBe("hide");
  });

  it("applies inline env settings even with no file present", async () => {
    process.env.OPENCOBRA_CLI_CONFIG_CONTENT = JSON.stringify({
      theme: { name: "mono" }
    });
    // "mono" is not in the enum: expect the invalid-value warning path
    const result = await loadCliSettings(home);
    expect(result.warnings.some((w) => w.includes("Invalid CLI settings"))).toBe(true);
    expect(result.settings.theme.name).toBe("dark");
  });

  it("ignores a non-object inline env value with a warning", async () => {
    process.env.OPENCOBRA_CLI_CONFIG_CONTENT = '"just a string"';
    const result = await loadCliSettings(home);
    expect(result.warnings.some((w) => w.includes("not a JSON object"))).toBe(true);
    expect(result.settings).toEqual(DEFAULT_CLI_SETTINGS);
  });
});

describe("deepMergeCliSettings", () => {
  it("merges nested objects and replaces scalars", () => {
    const merged = deepMergeCliSettings(
      { session: { tps: true, thinking: "hide" }, theme: { name: "dark" } },
      { session: { tps: false }, theme: { name: "emerald" } }
    );
    expect(merged).toEqual({
      session: { tps: false, thinking: "hide" },
      theme: { name: "emerald" }
    });
  });

  it("replaces arrays wholesale", () => {
    expect(deepMergeCliSettings({ list: [1, 2, 3] }, { list: [9] })).toEqual({
      list: [9]
    });
  });
});

describe("ensureCliSettingsFile", () => {
  it("creates the file with defaults and $schema once, then is idempotent", async () => {
    const first = await ensureCliSettingsFile(home);
    expect(first.created).toBe(true);
    const doc = JSON.parse(fs.readFileSync(cliSettingsFilePath(home), "utf8")) as {
      $schema?: string;
      session?: { tps?: boolean };
    };
    expect(doc.$schema).toBe("https://opencobra.dev/v1/cli.json");
    expect(doc.session?.tps).toBe(true);

    const second = await ensureCliSettingsFile(home);
    expect(second.created).toBe(false);
  });
});

describe("saveCliSettings", () => {
  it("persists a full settings object atomically and round-trips", async () => {
    const modified = {
      ...DEFAULT_CLI_SETTINGS,
      theme: { ...DEFAULT_CLI_SETTINGS.theme, name: "emerald" as const },
      session: { ...DEFAULT_CLI_SETTINGS.session, thinking: "show" as const }
    };
    const { warnings } = await saveCliSettings(modified, home);
    expect(warnings).toEqual([]);

    const { settings } = await loadCliSettings(home);
    expect(settings.theme.name).toBe("emerald");
    expect(settings.session.thinking).toBe("show");
  });

  it("refuses to save invalid values for known keys", async () => {
    const broken = {
      ...DEFAULT_CLI_SETTINGS,
      session: { ...DEFAULT_CLI_SETTINGS.session, thinking: "maybe" as never }
    };
    const { warnings } = await saveCliSettings(broken, home);
    expect(warnings.some((w) => w.includes("Refusing to save"))).toBe(true);
    // file was never written
    expect(fs.existsSync(cliSettingsFilePath(home))).toBe(false);
  });

  it("preserves $schema and unknown keys from the previous document", async () => {
    const file = cliSettingsFilePath(home);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(
      file,
      JSON.stringify({ $schema: "https://opencobra.dev/v1/cli.json", customFutureKey: 42 })
    );
    const updated = { ...DEFAULT_CLI_SETTINGS, mouse: false };
    await saveCliSettings(updated, home);
    const doc = JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, unknown>;
    expect(doc.$schema).toBe("https://opencobra.dev/v1/cli.json");
    expect(doc.customFutureKey).toBe(42);
    expect(doc.mouse).toBe(false);
  });
});

describe("saveCliSetting (single key path)", () => {
  it("writes a nested setting, preserving other keys", async () => {
    const { warnings } = await saveCliSetting("session.thinking", "show", home);
    expect(warnings).toEqual([]);
    const doc = JSON.parse(
      fs.readFileSync(cliSettingsFilePath(home), "utf8")
    ) as { session: { thinking: string; tps: boolean }; $schema: string };
    expect(doc.session.thinking).toBe("show");
    expect(doc.session.tps).toBe(true);
    expect(doc.$schema).toBe("https://opencobra.dev/v1/cli.json");
  });

  it("refuses to persist an invalid value for a known key", async () => {
    const { warnings } = await saveCliSetting("session.thinking", "maybe", home);
    expect(warnings.some((w) => w.includes("Refusing to save"))).toBe(true);
    const result = await loadCliSettings(home);
    expect(result.settings.session.thinking).toBe("hide");
  });
});

describe("resetCliSettings", () => {
  it("deletes an existing file and reports absence", async () => {
    await ensureCliSettingsFile(home);
    expect((await resetCliSettings(home)).deleted).toBe(true);
    expect((await resetCliSettings(home)).deleted).toBe(false);
  });
});

describe("schema defaults", () => {
  it("parses an empty object to all defaults", () => {
    const parsed = CliSettingsSchema.parse({});
    expect(parsed).toEqual(DEFAULT_CLI_SETTINGS);
  });
});
