# OpenCobra CLI Guide

The `opencobra` CLI is a terminal-based AI coding agent: it understands codebases, writes and edits code, runs commands, and completes development tasks from natural-language instructions.

---

## Installation

Requirements: **Node.js 22+** (Windows, macOS, or Linux).

From the repository (development):

```bash
pnpm install
pnpm build
node apps/cli/dist/bin.js --version
```

Link it globally for development:

```bash
cd apps/cli && npm link
opencobra --version
```

---

## Quick Start

```bash
# 1. Configure a provider API key (pick one)
export OPENAI_API_KEY=sk-...          # or OPENROUTER_API_KEY / custom
opencobra config set apiKey sk-...     # stored in ~/.opencobra/credentials.json

# 2. Initialize a project
cd my-project
opencobra init

# 3. Start interactive mode
opencobra

# 4. Or run a one-shot task (headless)
opencobra "explain what this project does"
```

Use **Ollama** for fully local models (no API key needed):

```bash
opencobra --provider ollama --model llama3.1 "add unit tests to src/math.ts"
```

---

## Commands

| Command | Description |
| :--- | :--- |
| `opencobra` | Interactive mode |
| `opencobra "task"` | Execute a task headlessly |
| `opencobra --version` | Show version |
| `opencobra --help` | Show help |
| `opencobra init` | Create `.opencobra/config.json` in the project |
| `opencobra config get/set/list` | Manage settings and API keys |
| `opencobra sessions list/rename/export/delete` | Manage saved sessions |
| `opencobra doctor` | Diagnose installation and configuration |
| `opencobra update` | Update instructions |

Global flags: `--provider <id>`, `--model <name>`, `--max-steps <n>`.

### Interactive slash commands

| Command | Description |
| :--- | :--- |
| `/help` | List commands |
| `/model [name]` | Show or switch model |
| `/provider [id]` | Show or switch provider |
| `/clear` | Clear conversation history |
| `/sessions` | List saved sessions for this workspace |
| `/compact` | Show context compaction status |
| `/cost` | Session token usage and estimated cost |
| `/diff` | List files with pending changes this session |
| `/undo [n]` | Undo the last n file mutations (default 1) |
| `/exit` | Exit |

**Ctrl+C** during a turn cancels it gracefully (in-flight shell commands are killed). Ctrl+C at the prompt exits.

---

## Provider Configuration

Providers are OpenAI-compatible endpoints. Built-in defaults:

| Provider | Default base URL | API key env var |
| :--- | :--- | :--- |
| `openai` | `https://api.openai.com/v1` | `OPENAI_API_KEY` |
| `openrouter` | `https://openrouter.ai/api/v1` | `OPENROUTER_API_KEY` |
| `ollama` | `http://localhost:11434/v1` | (none) |
| `anthropic` | `https://api.anthropic.com/v1` | `ANTHROPIC_API_KEY` |
| `gemini` | `https://generativelanguage.googleapis.com/v1beta/openai` | `GEMINI_API_KEY` |

Custom endpoints: set `baseUrl` in config, or `<PROVIDER>_BASE_URL` env var.

### Configuration precedence

1. CLI flags (`--provider`, `--model`, ...)
2. Environment variables (`<PROVIDER>_API_KEY`, `<PROVIDER>_BASE_URL`)
3. Project config: `.opencobra/config.json`
4. Global config: `~/.opencobra/config.json`
5. Built-in defaults

API keys are stored **separately** in `~/.opencobra/credentials.json` (0600) and are never written into config files or logs. Invalid layers are ignored with a warning rather than crashing.

### Example config

```json
{
  "provider": "openrouter",
  "model": "openrouter/auto",
  "maxSteps": 50,
  "permissions": {
    "fileRead": "allow",
    "fileWrite": "ask",
    "shell": "ask",
    "network": "ask"
  }
}
```

---

## Permissions & Safety

- Every tool passes through the policy engine: `allow` / `ask` / `deny` per risk class (read / write / execute / network).
- Write and shell tools prompt for approval by default. Answer `y` (once), `N` (deny), or `a` (always this session).
- All file operations are confined to the workspace root (path traversal is blocked).
- Before any file mutation, a pre-edit snapshot is captured; `/undo` and `/diff` use these checkpoints.
- Secrets are redacted from provider error messages.

---

## Sessions & Usage

- Sessions persist under `~/.opencobra/data/sessions/*.json` (versioned, atomic writes; corrupted files are renamed aside and recreated, never crash the CLI).
- `opencobra sessions list [--all]` — list sessions (current workspace by default)
- `opencobra sessions rename <id> <title>` / `export <id> [file]` / `delete <id>`
- Token usage is recorded per turn; `/cost` shows totals with a cost estimate when the model has a known price (unknown models report "not configured" — no fabricated numbers).

---

## Project Instructions & Skills

- The agent reads **`OPENCOBRA.md`** (preferred), `AGENTS.md`, or `CLAUDE.md` from the workspace root before tasks and follows those conventions.
- Skills under `.agents/skills/<name>/SKILL.md` are discovered and advertised to the model automatically.

---

## Troubleshooting

| Problem | Fix |
| :--- | :--- |
| `AUTH_ERROR` | Set the provider API key (env var or `opencobra config set apiKey`) |
| No prebuilt output on odd terminals | Use Windows Terminal / any ANSI-capable terminal; or set `NO_COLOR=1` |
| `MAX_STEPS_REACHED` | Raise with `--max-steps` (max 200) or give a narrower task |
| Rate limits | Automatic retry with backoff (up to 3 attempts) on retryable errors |
| Request hangs | Default 120s timeout; configure `requestTimeoutMs` in config |

Run `opencobra doctor` for a full diagnosis.
