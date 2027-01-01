# OpenCobra CLI Guide

The `opencobra` CLI is a terminal-based AI coding agent: it understands codebases, writes and edits code, runs commands, and completes development tasks from natural-language instructions.

---

## CLI Settings

CLI settings control the terminal client only. They are **separate from server and project settings** in `.opencobra/config.json`.

OpenCobra stores CLI settings in one global, XDG-aware file:

- `$XDG_CONFIG_HOME/opencobra/cli.json` (when set)
- `~/.config/opencobra/cli.json` (Linux/macOS default)
- `%APPDATA%\opencobra\cli.json` (Windows default)

There is no project-local CLI settings file. The file carries a `$schema` for editor validation; **unknown settings are ignored** (preserved on disk, never applied). Inside the TUI, press the settings entry in the command palette (`Ctrl+P` → settings) or type `/settings` to change them interactively.

Example `cli.json`:

```json
{
  "$schema": "https://opencobra.dev/v1/cli.json",
  "theme": { "name": "emerald", "mode": "system" },
  "animations": true,
  "session": {
    "sidebar": "auto",
    "submit_scroll": "bottom",
    "thinking": "hide",
    "markdown": "rendered",
    "tps": true,
    "permissions": "prompt"
  },
  "tabs": { "mode": "auto", "layout": "horizontal" },
  "diffs": { "view": "auto", "wrap": "word" },
  "scroll": { "speed": 3 },
  "mouse": true,
  "prompt": { "paste": "compact", "hints": true },
  "attention": { "notifications": false, "sound": false },
  "terminal": { "title": true, "copy": "manual" },
  "debug": { "turn_tokens": true, "timing": false }
}
```

### Settings reference

| Setting | Values | Description |
| :--- | :--- | :--- |
| `theme.name` | `dark`, `midnight`, `emerald` | Color theme used across the interface |
| `theme.mode` | `system`, `dark`, `light` | Follows terminal appearance or locks a color mode |
| `animations` | boolean | Enables interface animations (streaming indicator) |
| `cursor.style` | `block`, `underline`, `line`, `default` | Terminal cursor shape; `default` preserves the terminal's cursor |
| `cursor.blinking` | boolean | Controls cursor blinking; no effect when style is `default` |
| `session.sidebar` | `auto`, `hide` | Shows the context sidebar when space permits or always hides it |
| `session.scrollbar` | boolean | Shows the transcript scrollbar |
| `session.submit_scroll` | `bottom`, `keep` | Jumps to the latest message on send or keeps your position |
| `session.thinking` | `show`, `hide` | Shows or hides model reasoning by default |
| `session.grouping` | `auto`, `none` | Groups consecutive tool calls into one line or renders each separately |
| `session.markdown` | `rendered`, `source` | Renders assistant markdown or prints raw syntax markers |
| `session.tps` | boolean | Shows output tokens per second in assistant footers |
| `session.permissions` | `prompt`, `autoaccept` | Prompts for tool approvals or auto-accepts every request |
| `tabs.mode` | `auto`, `on`, `off` | Uses session tabs automatically, always, or never |
| `tabs.scope` | `cwd`, `global` | Keeps separate tabs per working directory or shares them globally |
| `tabs.layout` | `horizontal`, `vertical` | Places tabs in a strip or a sidebar |
| `tabs.indicators` | `status`, `numbers` | Shows status marks or always shows tab numbers |
| `diffs.source` | `branch`, `committed`, `working`, `turn` | Initial review scope for `/diff` |
| `diffs.wrap` | `word`, `none` | Wraps long diff lines at words or leaves them unwrapped |
| `diffs.tree` | boolean | Shows the changed-file tree above the patch |
| `diffs.single` | boolean | Shows only the selected file patch |
| `diffs.view` | `auto`, `split`, `unified` | Diff layout |
| `scroll.speed` | number ≥ 0.001 | Fixed distance per scroll input tick |
| `scroll.acceleration` | boolean | Accelerates repeated scrolling; takes precedence over speed |
| `mouse` | boolean | Enables terminal mouse wheel capture |
| `prompt.editor` | boolean | Includes the active editor file/selection as prompt context |
| `prompt.paste` | `compact`, `full` | Shows large pastes compactly or in full |
| `prompt.hints` | boolean | Shows shortcut hints under the prompt input |
| `attention.notifications` | boolean | Shows system notifications when a turn completes |
| `attention.sound` | boolean | Plays attention sounds |
| `terminal.title` | boolean | Updates the terminal window title |
| `terminal.copy` | `manual`, `select`, `primary`, `both` | Where a mouse selection is copied |
| `debug.devtools` | boolean | Shows the diagnostics row above the bottom bar |
| `debug.timing` | boolean | Shows turn duration diagnostics |
| `debug.turn_tokens` | boolean, `verbose` | Per-turn token usage; `verbose` includes tool results |

### Inline environment override

Set `OPENCOBRA_CLI_CONFIG_CONTENT` to apply CLI settings from inline JSON — it merges over the global `cli.json` while the variable is set (nested objects merge; scalars and arrays replace):

```bash
OPENCOBRA_CLI_CONFIG_CONTENT='{"session":{"thinking":"show"}}' opencobra
```

Invalid inline JSON or values are ignored with a warning; OpenCobra never crashes over settings. Deleting `cli.json` restores defaults on the next start.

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
