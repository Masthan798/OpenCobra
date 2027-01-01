# OpenCobra CLI & TUI — End-to-End Production Plan

This document is the complete, production-ready specification for the **OpenCobra CLI & Terminal UI (`apps/cli`)**, designed to match the clarity, speed, and keyboard-first ergonomics of **OpenCode** across **Windows Terminal** and **macOS Terminal / iTerm2**.

---

## 1. CLI Command Surface (`opencobra`)

| Command | Purpose |
| :--- | :--- |
| `opencobra` | Launch full-screen OpenCode-style TUI in the current workspace |
| `opencobra --plain` | Launch classic line-by-line REPL (or automatic fallback when non-TTY) |
| `opencobra run "<prompt>"` | Headless single-task execution (`-y` auto-approve, `--json` NDJSON events) |
| `opencobra provider add <name>` | Add built-in or custom OpenAI-compatible provider (stores key in `~/.opencobra/credentials.json`) |
| `opencobra provider list \| use \| remove` | Inspect, switch, or remove configured providers |
| `opencobra models` / `opencobra model <id>` | Fetch live `/models` across all providers, grouped by provider & vendor |
| `opencobra db set \| migrate \| status \| sessions` | Configure & migrate PostgreSQL session persistence |
| `opencobra doctor` | Diagnose Node.js, workspace skills, provider API, and PostgreSQL |

---

## 2. TUI Visual Design & Layout System

### 2.1 Color & Surface Tokens (256-color / TrueColor-safe)
- **Canvas**: Terminal default dark background
- **Card / Input Surface**: `bgCard` (`\x1b[48;5;235m`) spanning **100% of the card width** (never reset background mid-line; reset foreground only with `\x1b[39m`)
- **Mode Accent Bar (`┃`)**:
  - **Build Mode**: Blue (`\x1b[38;5;75m`) — full tool execution with approval policy
  - **Plan Mode**: Amber (`\x1b[38;5;214m`) — read-only exploration & planning (`write`/`shell` denied)
- **Status Indicators**: Green (`● postgres`), Red (`error`), Muted Gray (`244`) for secondary metadata

### 2.2 Screen 1 — Home / Splash View
1. **Top Session Bar**: Displays recent session tabs + `+ New session` on the right.
2. **Center Brand Logo**: Centered two-tone block logo (`open` gray + `COBRA` bright white).
3. **Centered Input Card** (max 78 cols):
   - Line 1: `┃  <input or placeholder>█` (full-width `bgCard` background)
   - Line 2: `┃  ` (full-width spacer)
   - Line 3: `┃  <Build|Plan> · <model> <provider>` (full-width `bgCard` background)
4. **Keybind Hint Row**: Left = `<workspace>:<git-branch>`, Right = `shift+tab agents   ctrl+p commands`.
5. **Bottom Status Bar** (single non-wrapping row): Left = `● postgres · /model · /help`, Right = `v0.1.0`.

### 2.3 Screen 2 — Active Split-Pane Session View
- **Top Session Bar**: Active session title & quick tab indicator.
- **Left Main Pane (~72% width)**:
  - User prompt cards (`┃` + full-width `bgCard`)
  - Streaming assistant text + dim `⚙ tool(...)` rows + error blocks + `<Mode> · <model> · <elapsed>s` footer
  - Inline **Approval Bar** (`Approve <tool> (<risk>)? [y] Allow  [n] Deny`)
  - Pinned bottom input card + keybind hints
- **Right Context Sidebar (~28% width, toggleable via `Ctrl+B`)**:
  - **Session**: Provider & active model
  - **Context**: Live input/output tokens + PostgreSQL connection status
  - **Modified Files**: Files created or edited in the current session

### 2.4 Interactive Overlays & Modals
- **`/` Slash-Command Dropdown**: Scrollable dark panel anchored above the input card with blue highlight bar (`bgSelect`), supporting all 25 OpenCobra slash commands.
- **`/model` (`/models`) Modal**: Searchable dark modal anchored above the input card (`Search models` + `esc`), grouped by provider with `•` active indicator and live type-to-filter.
- **`/skills` Modal**: Searchable two-column modal (`Skills` + `esc` + `Search`) listing skill names on the left, truncated descriptions on the right, and a wrapped full-description preview panel at the bottom.
- **`/sessions` & `Ctrl+P` Command Palette**: Arrow-key selectable overlays to resume PostgreSQL sessions or invoke commands.

---

## 3. Terminal Reliability & Cross-Platform Rules

1. **Always compute visible width** by stripping ANSI escape sequences before padding (`cols - visibleLength(left) - visibleLength(right)`), so bottom status lines never wrap onto two lines.
2. **Alternate Screen & Clean Exit**: Enter `\x1b[?1049h` on start and always restore `\x1b[?25h\x1b[?1049l` + `setRawMode(false)` on `/exit`, `Ctrl+C`, `SIGINT`, or `SIGTERM`.
3. **Windows & macOS Parity**: Tested on Windows Terminal / PowerShell and macOS Terminal / iTerm2, with `--plain` fallback for non-TTY pipes.
