import path from "node:path";

/**
 * Parsed CLI invocation options before resolving stored config/credentials.
 */
export interface CliOptions {
  mode: "interactive" | "run" | "provider" | "models" | "save" | "db" | "doctor" | "help";
  prompt?: string;
  providerArgs?: string[];
  modelArgs?: string[];
  saveArgs?: string[];
  dbArgs?: string[];
  workspaceRoot: string;
  provider?: string;
  model?: string;
  baseUrl?: string;
  apiKey?: string;
  autoApprove: boolean;
  json: boolean;
  plain?: boolean;
}

/**
 * Parses CLI flags and positional arguments for `opencobra`.
 */
export function parseCliArgs(
  argv: readonly string[],
  env: NodeJS.ProcessEnv = process.env
): CliOptions {
  const args = [...argv];
  if (args[0] === "provider") {
    return {
      mode: "provider",
      providerArgs: args.slice(1),
      workspaceRoot: process.cwd(),
      autoApprove: false,
      json: false
    };
  }
  if (args[0] === "models" || args[0] === "model") {
    return {
      mode: "models",
      modelArgs: args.slice(1),
      workspaceRoot: process.cwd(),
      autoApprove: false,
      json: false
    };
  }
  if (args[0] === "db") {
    return {
      mode: "db",
      dbArgs: args.slice(1),
      workspaceRoot: process.cwd(),
      autoApprove: false,
      json: false
    };
  }
  if (args[0] === "doctor") {
    return {
      mode: "doctor",
      workspaceRoot: process.cwd(),
      autoApprove: false,
      json: false
    };
  }

  if (args[0] === "save") {
    return {
      mode: "save",
      saveArgs: args.slice(1),
      workspaceRoot: process.cwd(),
      autoApprove: false,
      json: false
    };
  }

  let mode: CliOptions["mode"] = "interactive";
  let workspaceRoot = process.cwd();
  let provider = env.OPENCOBRA_PROVIDER;
  let model = env.OPENCOBRA_MODEL;
  let baseUrl = env.OPENCOBRA_BASE_URL;
  let autoApprove = false;
  let json = false;
  let plain = false;
  const positional: string[] = [];

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i]!;
    if (arg === "-h" || arg === "--help") {
      return {
        mode: "help",
        workspaceRoot,
        autoApprove,
        json,
        plain
      };
    }
    if (arg === "--workspace" || arg === "-w") {
      const next = args[++i];
      if (next) workspaceRoot = path.resolve(next);
      continue;
    }
    if (arg === "--provider" || arg === "-p") {
      const next = args[++i];
      if (next) provider = next;
      continue;
    }
    if (arg === "--model" || arg === "-m") {
      const next = args[++i];
      if (next) model = next;
      continue;
    }
    if (arg === "--base-url") {
      const next = args[++i];
      if (next) baseUrl = next;
      continue;
    }
    if (arg === "--auto-approve" || arg === "-y") {
      autoApprove = true;
      continue;
    }
    if (arg === "--json") {
      json = true;
      continue;
    }
    if (arg === "--plain") {
      plain = true;
      continue;
    }
    positional.push(arg);
  }

  if (positional[0] === "run") {
    mode = "run";
    positional.shift();
  } else if (positional.length > 0) {
    mode = "run";
  }

  const prompt = positional.join(" ").trim();

  return {
    mode,
    ...(prompt ? { prompt } : {}),
    workspaceRoot,
    ...(provider ? { provider } : {}),
    ...(model ? { model } : {}),
    ...(baseUrl ? { baseUrl } : {}),
    autoApprove,
    json,
    plain
  };
}

/**
 * Returns formatted CLI usage help text.
 */
export function getHelpText(): string {
  return [
    "OpenCobra CLI — Autonomous AI Coding Agent",
    "",
    "Usage:",
    "  opencobra [options]                   Start interactive coding session",
    "  opencobra run \"<prompt>\" [options]    Run a single headless task",
    "  opencobra provider add <name>         Add a built-in or custom provider (saves key locally)",
    "  opencobra provider list               List configured providers",
    "  opencobra provider use <name>         Switch active provider",
    "  opencobra provider remove <name>      Remove a custom provider & key",
    "  opencobra models                      List available models grouped by provider",
    "  opencobra model <id>                  Set the active model",
    "  opencobra db <set|migrate|status>     Configure & migrate PostgreSQL storage",
    "  opencobra doctor                      Verify Node, skills, provider API, & DB",
    "  opencobra save <id> [--title <title>] Save/rename a session with a title",
    "",
    "Options:",
    "  -w, --workspace <path>   Workspace root directory (default: cwd)",
    "  -p, --provider <name>    Built-in or custom provider name",
    "  -m, --model <name>       Model identifier",
    "      --base-url <url>     Custom OpenAI-compatible base URL",
    "  -y, --auto-approve       Automatically approve file writes & shell commands",
    "      --json               Emit NDJSON AgentEvents in headless mode",
    "      --plain              Use plain line-by-line REPL instead of full-screen TUI",
    "  -h, --help               Show this help message"
  ].join("\n");
}
