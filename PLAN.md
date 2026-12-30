# OpenCobra — End-to-End Production Plan

This document defines the production architecture, technology stack, security model, cross-platform strategy (Windows & macOS), and phased execution roadmap for **OpenCobra**.

---

## 1. Product Vision & Scope

OpenCobra is an open-source, local-first AI coding agent (comparable to OpenCode) delivered across two primary surfaces backed by a single core runtime:

1. **CLI & TUI (`opencobra`)**:
   - Interactive terminal UI for coding, diff review, tool approval, and multi-turn agent sessions.
   - Non-interactive/headless mode (`opencobra run "..."`) for automation, scripts, and CI pipelines.
2. **Desktop App (Windows & macOS)**:
   - Lightweight native-feeling desktop workspace with session management, streaming chat, file tree, inline/side-by-side diff viewer, integrated terminal output, and settings/provider management.

---

## 2. Recommended Technology Stack

| Layer | Technology | Rationale |
| :--- | :--- | :--- |
| **Monorepo & Package Manager** | `pnpm` workspaces + `Turborepo` | Fast deterministic installs, workspace filtering, cached builds/tests. |
| **Core Language** | **TypeScript (Node.js 22 LTS)** | Rapid iteration, huge ecosystem for LLM SDKs, MCP SDK, and TUI/Desktop sharing. |
| **CLI / TUI** | **Ink (React for CLI)** or **OpenTUI** + `commander` | Declarative terminal UI, clean streaming/diff rendering, cross-platform terminal support. |
| **Desktop Shell** | **Tauri v2** (Rust shell + React/Vite/Tailwind UI) | Much smaller binary & memory footprint than Electron; native Windows (WebView2) & macOS (WKWebView) integration, built-in updater & keychain plugins. |
| **Core-to-Surface Transport** | **JSON-RPC 2.0 over stdio / local WebSocket / Tauri IPC** | Decouples UI from agent runtime; allows CLI and Desktop to share the exact same daemon/core. |
| **Local Storage** | **SQLite (`better-sqlite3` or `drizzle-orm`)** | Zero-config, ACID-compliant session history, messages, tool logs, and checkpoints. |
| **Validation & Config** | **Zod** | Strict runtime validation for configs, tool arguments, and IPC messages. |
| **Testing** | **Vitest** + **Playwright** (Desktop E2E) | Fast unit/integration tests + cross-platform UI verification. |

---

## 3. Monorepo Architecture

```text
OpenCobra/
├── apps/
│   ├── cli/                     # `opencobra` binary, CLI flags, TUI components
│   └── desktop/                 # Tauri v2 (src-tauri/) + React/TypeScript frontend
├── packages/
│   ├── core/                    # Agent loop, turn lifecycle, context compaction, subagents
│   ├── providers/               # Anthropic, OpenAI, Gemini, OpenRouter, Ollama adapters
│   ├── tools/                   # read, write, edit, glob, grep, shell, web_fetch
│   ├── permissions/             # Policy engine (allow / ask / deny) & workspace guardrails
│   ├── skills/                  # AGENTS.md & .agents/skills/*/SKILL.md discovery & loader
│   ├── mcp/                     # MCP client (stdio & Streamable HTTP/SSE transports)
│   ├── storage/                 # SQLite schema, migrations, session & checkpoint repos
│   └── protocol/                # Shared Zod schemas & JSON-RPC event/command types
├── .agents/skills/              # Repository-level agent skills
├── .github/workflows/           # CI/CD: lint, test, Windows & macOS builds, releases
├── AGENTS.md
├── PLAN.md
└── README.md
```

---

## 4. Core Runtime & Agent Loop Design

### 4.1 Event-Driven Turn Lifecycle
1. **Session Init**: Load project `AGENTS.md`, discover `SKILL.md` metadata, connect configured MCP servers, and initialize workspace root.
2. **Prompt Assembly**: Combine system prompt + `AGENTS.md` + matched skill instructions + conversation history + active tool schemas.
3. **LLM Streaming**: Stream text deltas, reasoning/thinking blocks (when supported), and tool call deltas to the active surface (`CLI` or `Desktop`).
4. **Tool Execution Pipeline**:
   - Validate arguments against the tool's Zod schema.
   - Evaluate `packages/permissions` policy (`allow` | `ask` | `deny`).
   - If `ask`, pause the loop and emit an `approval_required` event to the surface.
   - Execute tool with timeout & cancellation (`AbortSignal`) support.
   - Capture structured output + truncated preview, persist to SQLite, and feed result back to the LLM.
5. **Context Compaction**:
   - Track token usage per turn; automatically summarize/compact older tool outputs and messages when approaching model context limits.
6. **Checkpointing (Undo/Rollback)**:
   - Snapshot modified files (or git tree state) before write/edit tool batches so users can revert agent changes cleanly.

---

## 5. Cross-Platform Strategy (Windows & macOS)

| Concern | Windows Implementation | macOS Implementation |
| :--- | :--- | :--- |
| **Shell Tool** | `pwsh.exe` / `powershell.exe` (fallback `cmd.exe`), UTF-8 output encoding (`[Console]::OutputEncoding`) | `/bin/zsh` (fallback `/bin/bash`) |
| **File Search (`grep` / `glob`)** | Bundled `ripgrep` (`rg.exe`) + `fast-glob` | Bundled `ripgrep` (`rg`) + `fast-glob` |
| **Config & Data Dirs** | `%APPDATA%\OpenCobra` / `%LOCALAPPDATA%\OpenCobra` | `~/Library/Application Support/OpenCobra` (CLI also respects `~/.opencobra`) |
| **API Key Storage** | Windows Credential Manager (via Tauri/OS keychain) | macOS Keychain (via Tauri/OS keychain) |
| **Desktop Packaging** | `.msi` (WiX) & `.exe` (NSIS), Authenticode code signing | `.dmg` & `.app` universal binary (`arm64` + `x64`), Apple Developer signing + notarization |
| **CLI Distribution** | `npm i -g opencobra`, `winget`, Scoop | `npm i -g opencobra`, Homebrew (`brew install opencobra`) |

---

## 6. Security & Sandboxing Model

1. **Workspace Boundary Enforcement**:
   - Canonicalize all file paths (`realpath`) and block reads/writes outside the active workspace unless explicitly approved by the user.
2. **Granular Permission Policies**:
   - `read` / `glob` / `grep`: Allowed by default inside workspace.
   - `write` / `edit`: Configurable (`ask` by default, or `auto-approve` in session).
   - `shell`: Command pattern matching (safe read-only vs. mutating/network commands) with `ask` by default.
3. **Secret Hygiene**:
   - Redact known secret patterns and env vars from logs, UI transcripts, and error telemetry.
   - Store provider API keys in the OS keychain rather than plaintext config files.
4. **Future OS Sandbox**:
   - Phase 5+ integration with macOS `sandbox-exec` / App Sandbox profiles and Windows Restricted Tokens / AppContainer for untrusted shell commands.

---

## 7. Phased Implementation Roadmap

### Phase 0: Monorepo & Engineering Bootstrap
- **Deliverables**:
  - Initialize `pnpm-workspace.yaml`, `turbo.json`, `tsconfig.base.json`, ESLint/Prettier, and Vitest.
  - Scaffold `packages/protocol` with shared types and Zod schemas.
  - Set up GitHub Actions CI for Windows (`windows-latest`) and macOS (`macos-latest`) running lint, typecheck, and unit tests.
- **Exit Criteria**: `pnpm install && pnpm typecheck && pnpm test` passes on both Windows and macOS.

### Phase 1: Core Engine, Providers & Storage
- **Deliverables**:
  - `packages/storage`: SQLite schema (`sessions`, `messages`, `tool_calls`, `checkpoints`) + migrations.
  - `packages/providers`: Unified streaming adapter for Anthropic, OpenAI, Gemini, and OpenAI-compatible/Ollama endpoints.
  - `packages/core`: Agent loop, streaming event emitter, cancellation, token accounting, and context compaction.
- **Exit Criteria**: Headless integration test runs a multi-turn tool-calling conversation end-to-end against a mock/real provider and persists to SQLite.

### Phase 2: Tooling, Permissions, Skills & MCP
- **Deliverables**:
  - `packages/tools`: `read_file`, `write_file`, `edit_file` (unified diff/patch), `glob`, `grep` (ripgrep), and `shell` (PTY/process manager).
  - `packages/permissions`: Policy evaluator + interactive approval handshake.
  - `packages/skills`: Discovery and parsing of `AGENTS.md` (hierarchical) and `SKILL.md` frontmatter.
  - `packages/mcp`: MCP client supporting stdio and HTTP/SSE servers.
- **Exit Criteria**: Tools pass path-traversal, encoding, and shell-timeout tests on both Windows and macOS.

### Phase 3: CLI & TUI (`opencobra`)
- **Deliverables**:
  - `apps/cli`: `opencobra` command (`opencobra` interactive TUI, `opencobra run` headless mode, `opencobra sessions`, `opencobra auth`).
  - Streaming markdown rendering, syntax-highlighted code/diffs, `@file` autocomplete, slash commands (`/clear`, `/compact`, `/model`, `/skills`).
- **Exit Criteria**: Full interactive coding session works smoothly in Windows Terminal and macOS Terminal/iTerm2.

### Phase 4: Desktop App (Windows & macOS)
- **Deliverables**:
  - `apps/desktop`: Tauri v2 shell + React/Tailwind UI.
  - Workspace switcher, multi-session sidebar, streaming chat pane, tool approval cards, side-by-side diff viewer, and settings/keychain manager.
  - Native OS menus, keyboard shortcuts (`Cmd/Ctrl+K`, `Cmd/Ctrl+N`), and auto-updater wiring.
- **Exit Criteria**: Installable `.exe`/`.msi` (Windows) and `.dmg` (macOS) builds launch, connect to core, and complete a full coding task.

### Phase 5: Hardening, Packaging & Production Release
- **Deliverables**:
  - E2E test suite (CLI PTY tests + Desktop Playwright tests).
  - Crash recovery, structured local diagnostics (`opencobra doctor`), and optional opt-in telemetry.
  - Automated release pipeline: npm publish for CLI, signed & notarized Desktop artifacts, Homebrew tap & Winget manifests.
- **Exit Criteria**: Zero P0/P1 bugs, signed Windows & macOS installers verified on clean VMs.

---

## 8. Production Readiness Checklist

- [ ] **Cross-Platform Parity**: All core tests green on `windows-latest` and `macos-latest`.
- [ ] **Resilience**: Graceful handling of network drops, rate limits (exponential backoff), and mid-stream cancellation.
- [ ] **Data Safety**: File checkpointing/undo works reliably before destructive edits.
- [ ] **Security**: API keys stored in OS keychain; workspace boundary checks enforced on all file tools.
- [ ] **Performance**: Desktop cold start < 1.5s; CLI startup < 300ms; large repo `grep`/`glob` < 500ms.
- [ ] **Distribution**: Automated signed releases for Windows (`.msi`/`.exe`), macOS (`.dmg`), and CLI (`npm`/Homebrew/Winget).
