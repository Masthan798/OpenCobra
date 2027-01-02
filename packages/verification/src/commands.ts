import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import type { CommandRunResult, CommandSpec, VerificationLevel } from "./types.js";

/** Default wall-clock timeout for a single command (5 minutes). */
export const DEFAULT_COMMAND_TIMEOUT_MS = 5 * 60 * 1000;

/** Maximum characters kept from each output stream. */
const MAX_TAIL_CHARS = 4000;

/**
 * Detects the package manager used by a workspace by looking for lockfiles.
 * Falls back to "npm" when no known lockfile is present.
 */
export function detectPackageManager(workspaceRoot: string): "pnpm" | "npm" | "yarn" {
  const markers: Array<{ lockfile: string; manager: "pnpm" | "npm" | "yarn" }> = [
    { lockfile: "pnpm-lock.yaml", manager: "pnpm" },
    { lockfile: "yarn.lock", manager: "yarn" },
    { lockfile: "package-lock.json", manager: "npm" }
  ];
  for (const marker of markers) {
    if (existsSync(path.join(workspaceRoot, marker.lockfile))) {
      return marker.manager;
    }
  }
  return "npm";
}

/**
 * Resolves the spawnable argv prefix for a package manager on this platform.
 * On Windows, `npm`/`pnpm`/`yarn` are `.cmd` shims that `spawn` (without a
 * shell) cannot execute (ENOENT/EINVAL); run the manager's Node CLI entry
 * (`node_modules/<pm>/bin/<pm>-cli.js`) via `process.execPath` instead.
 * Returns e.g. `["node", ".../npm-cli.js"]` on Windows, `["npm"]` elsewhere.
 */
export function resolvePackageManagerArgv(name: "pnpm" | "npm" | "yarn"): string[] {
  if (process.platform !== "win32") return [name];
  const cliCandidates = [
    path.join(path.dirname(process.execPath), "node_modules", name, "bin", `${name}-cli.js`),
    // npm's CLI lives under the npm package itself, not a `npm` package dir.
    path.join(path.dirname(process.execPath), "node_modules", "npm", "bin", "npm-cli.js")
  ];
  for (const cli of cliCandidates) {
    if (existsSync(cli)) return [process.execPath, cli];
  }
  // Fall back to the bare name (works on systems where spawn handles .cmd).
  return [name];
}

/** Returns true when the workspace has a lint configuration file. */
function hasLintConfig(workspaceRoot: string): boolean {
  const candidates = [
    ".eslintrc",
    ".eslintrc.js",
    ".eslintrc.cjs",
    ".eslintrc.json",
    ".eslintrc.yaml",
    "eslint.config.js",
    "eslint.config.mjs",
    "eslint.config.cjs"
  ];
  return candidates.some((c) => existsSync(path.join(workspaceRoot, c)));
}

/** Returns true when the workspace has an E2E (Playwright) configuration. */
function hasE2eConfig(workspaceRoot: string): boolean {
  const candidates = [
    "playwright.config.ts",
    "playwright.config.js",
    "playwright.config.mjs",
    "playwright.config.cjs"
  ];
  return candidates.some((c) => existsSync(path.join(workspaceRoot, c)));
}

/**
 * Registry mapping each verification level to its command (as argv arrays,
 * never shell strings). Lint and E2E are optional levels: when no config is
 * present, no command is registered and the level is skipped-ok.
 */
export type LevelCommandRegistry = Partial<Record<VerificationLevel, CommandSpec>>;

/**
 * Builds the command registry for a workspace root, using the detected
 * package manager. Lint and E2E commands are only registered when their
 * respective configuration files exist.
 */
export function buildCommandRegistry(workspaceRoot: string): LevelCommandRegistry {
  const manager = detectPackageManager(workspaceRoot);
  const pmArgv = resolvePackageManagerArgv(manager);
  // npm needs "run" for lifecycle-free scripts; pnpm/yarn run scripts directly.
  const scriptPrefix = manager === "npm" ? [...pmArgv, "run"] : pmArgv;

  const registry: LevelCommandRegistry = {
    build: { argv: [...scriptPrefix, "build"] },
    typecheck: { argv: [...scriptPrefix, "typecheck"] },
    unit: { argv: [...scriptPrefix, "test"] }
  };
  if (hasLintConfig(workspaceRoot)) {
    registry.lint = { argv: [...scriptPrefix, "lint"] };
  }
  if (hasE2eConfig(workspaceRoot)) {
    registry.e2e = { argv: [...scriptPrefix, "e2e"] };
  }
  return registry;
}

/**
 * Runs a command via child_process spawn (no shell interpolation),
 * capturing the tail of stdout/stderr. Returns a structured result and
 * never throws.
 */
export function runCommand(
  spec: CommandSpec,
  options: { cwd?: string } = {}
): Promise<CommandRunResult> {
  const timeoutMs = spec.timeoutMs ?? DEFAULT_COMMAND_TIMEOUT_MS;
  return new Promise<CommandRunResult>((resolve) => {
    const started = Date.now();
    let stdout = "";
    let stderr = "";
    let settled = false;

    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(spec.argv[0] ?? "", spec.argv.slice(1), {
        cwd: options.cwd,
        env: { ...process.env, ...spec.env },
        stdio: ["ignore", "pipe", "pipe"],
        shell: false
      });
    } catch (error) {
      resolve({
        ok: false,
        exitCode: null,
        durationMs: 0,
        stdoutTail: "",
        stderrTail: String(error),
        errorCode: "SPAWN_FAILED"
      });
      return;
    }

    child.stdout?.on("data", (chunk: Buffer) => {
      stdout += chunk.toString();
      if (stdout.length > MAX_TAIL_CHARS * 2) {
        stdout = stdout.slice(-MAX_TAIL_CHARS);
      }
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
      if (stderr.length > MAX_TAIL_CHARS * 2) {
        stderr = stderr.slice(-MAX_TAIL_CHARS);
      }
    });

    const finish = (result: Omit<CommandRunResult, "stdoutTail" | "stderrTail">): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        ...result,
        stdoutTail: tail(stdout),
        stderrTail: tail(stderr)
      });
    };

    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      finish({
        ok: false,
        exitCode: null,
        durationMs: Date.now() - started,
        errorCode: "TIMEOUT"
      });
    }, timeoutMs);

    child.on("error", (error) => {
      stderr += String(error);
      finish({
        ok: false,
        exitCode: null,
        durationMs: Date.now() - started,
        errorCode: "SPAWN_FAILED"
      });
    });

    child.on("close", (code) => {
      finish({
        ok: code === 0,
        exitCode: code,
        durationMs: Date.now() - started,
        errorCode: code === 0 ? undefined : "NON_ZERO_EXIT"
      });
    });
  });
}

/** Keeps only the last MAX_TAIL_CHARS characters of an output string. */
function tail(text: string): string {
  return text.length > MAX_TAIL_CHARS ? text.slice(-MAX_TAIL_CHARS) : text;
}
