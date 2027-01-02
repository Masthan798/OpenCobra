# OpenCobra

**OpenCobra** is an open-source AI coding agent built for **CLI** and **Desktop (Windows & macOS)** — designed to bring fast, local-first, extensible agentic software engineering to your terminal and desktop workspace.

> **Status:** Phases 1–5 implemented and tested (234 tests passing across 20 packages: core, providers, tools, permissions, config, storage, skills, protocol, mcp, intelligence, memory, orchestrator, verification, CLI, server, agent/indexing/verification workers, web dashboard, desktop scaffold). See [PLAN.md](./PLAN.md) for the roadmap, [docs/IMPLEMENTATION_PLAN.md](./docs/IMPLEMENTATION_PLAN.md) for the skills→code implementation plan, [docs/CLI_GUIDE.md](./docs/CLI_GUIDE.md) for usage, and [AGENTS.md](./AGENTS.md) for contributor and agent guidelines.

---

## Key Capabilities

- **Dual-Surface Experience (CLI + Desktop)**
  - **CLI / TUI (`opencobra`)**: Fast terminal interface with streaming responses, inline diff previews, tool approval prompts, and headless/non-interactive mode for CI and scripting.
  - **Desktop App (Windows & macOS)**: Native-feeling desktop client featuring multi-session workspaces, side-by-side diff viewer, file tree context, and visual tool/terminal inspection.
  - **Shared Core Engine**: Both surfaces connect to a unified local agent runtime so sessions, skills, permissions, and history stay in sync.
- **Multi-Provider LLM Support**
  - Pluggable adapters for **Anthropic**, **OpenAI**, **Google Gemini**, **OpenRouter**, and local models via **Ollama / OpenAI-compatible endpoints**.
  - Streaming tool calls, prompt caching support, token usage tracking, and automatic context compaction.
- **Safe Agentic Tooling**
  - Structured file operations (`read`, `write`, `edit`, `glob`, `grep`), shell execution (`bash` / `powershell`), and workspace-aware diffing.
  - Configurable permission policies (`allow`, `ask`, `deny`) with workspace boundary enforcement.
- **Skills, `AGENTS.md`, and MCP**
  - Automatic discovery of project `AGENTS.md` instructions and modular `SKILL.md` skills (`.agents/skills/`).
  - Model Context Protocol (MCP) client support for connecting external tools and data sources.
- **Local-First Persistence**
  - SQLite-backed session history, checkpoints, and resumable conversations stored locally on your machine.

---

## Architecture Overview

```text
+-------------------------------------------------------------------+
|                        User Surfaces                              |
|   +---------------------------+   +---------------------------+   |
|   |   CLI / TUI (opencobra)   |   |  Desktop (Windows & macOS)|   |
|   +-------------+-------------+   +-------------+-------------+   |
+-----------------|-------------------------------|-----------------+
                  |         Local RPC / IPC       |
                  v                               v
+-------------------------------------------------------------------+
|                     OpenCobra Core Runtime                        |
|  - Agent Loop & State Machine     - Context & Compaction Engine   |
|  - Permission & Sandbox Policy    - SQLite Session Store          |
+--------+----------------+-----------------+----------------+------+
         |                |                 |                |
         v                v                 v                v
  +------------+   +-------------+   +------------+   +------------+
  | LLM        |   | Built-in    |   | Skills &   |   | MCP        |
  | Providers  |   | Tools       |   | AGENTS.md  |   | Clients    |
  +------------+   +-------------+   +------------+   +------------+
```

---

## Planned Repository Structure

```text
OpenCobra/
├── apps/
│   ├── cli/                 # Terminal UI & headless CLI (`opencobra`)
│   └── desktop/             # Cross-platform Desktop App (Windows & macOS)
├── packages/
│   ├── core/                # Agent loop, session state, context compaction
│   ├── providers/           # LLM provider adapters & streaming normalization
│   ├── tools/               # File, search, diff, and shell execution tools
│   ├── skills/              # AGENTS.md & SKILL.md loader/matcher
│   ├── mcp/                 # Model Context Protocol client & transport
│   └── storage/             # SQLite migrations, session & config store
├── .agents/
│   └── skills/              # Built-in & repository agent skills
├── docs/                    # Architecture specs, ADRs, and user guides
├── AGENTS.md                # Instructions for AI coding agents in this repo
├── PLAN.md                  # End-to-end production-ready implementation plan
└── README.md
```

---

## Platform Support

| Surface | Windows (x64 / ARM64) | macOS (Apple Silicon / Intel) | Linux (CLI) |
| :--- | :--- | :--- | :--- |
| **CLI / TUI (`opencobra`)** | PowerShell / Windows Terminal | zsh / bash / iTerm2 / Ghostty | Planned |
| **Desktop App** | `.msi` / NSIS `.exe` | `.dmg` / signed `.app` | Future |

---

## Getting Started (Development)

```bash
# 1. Clone the repository
git clone https://github.com/<your-org>/OpenCobra.git
cd OpenCobra

# 2. Install dependencies
pnpm install

# 3. Build all packages
pnpm build

# 4. Run the CLI
node apps/cli/dist/bin.js --version
node apps/cli/dist/bin.js doctor
node apps/cli/dist/bin.js            # interactive mode
node apps/cli/dist/bin.js "task"     # headless mode
```

See **[docs/CLI_GUIDE.md](./docs/CLI_GUIDE.md)** for full CLI usage: providers, permissions, sessions, slash commands, and troubleshooting.

---

## Configuration (Planned)

OpenCobra will support layered configuration from global user settings (`~/.opencobra/config.json`) and project-level overrides (`.opencobra/config.json`):

```json
{
  "provider": "anthropic",
  "model": "claude-sonnet-4-5",
  "permissions": {
    "fileWrite": "ask",
    "shell": "ask"
  },
  "mcpServers": {}
}
```

---

## Documentation & Agent Skills

- **[PLAN.md](./PLAN.md)** — Full end-to-end production architecture, 8 core systems, tech stack, and phased roadmap.
- **[docs/AGENT_HARNESS_SPEC.md](./docs/AGENT_HARNESS_SPEC.md)** — Agent state machine, internal harness modules, model routing, and verification levels.
- **[AGENTS.md](./AGENTS.md)** — Repository rules, coding standards, and cross-platform guidelines for AI agents and contributors.
- **Built-in Repository Skills (`.agents/skills/`)**:
  - **[monorepo-structure](./.agents/skills/monorepo-structure/SKILL.md)** — Folder layout, package boundaries, and dependency direction rules.
  - **[opencobra-dev](./.agents/skills/opencobra-dev/SKILL.md)** — Core monorepo workflow, tool/provider checklists, and cross-platform verification.
  - **[agent-loop-and-providers](./.agents/skills/agent-loop-and-providers/SKILL.md)** — Agent turn loop, streaming LLM adapters, and context compaction.
  - **[tools-and-sandbox](./.agents/skills/tools-and-sandbox/SKILL.md)** — Built-in coding tools, workspace boundaries, permissions, and checkpointing.
  - **[cli-tui-builder](./.agents/skills/cli-tui-builder/SKILL.md)** — Interactive TUI, headless CLI mode, and terminal compatibility.
  - **[desktop-app-builder](./.agents/skills/desktop-app-builder/SKILL.md)** — Desktop App (Windows & macOS), diff viewer, and native packaging.
  - **[skills-and-mcp](./.agents/skills/skills-and-mcp/SKILL.md)** — `AGENTS.md` / `SKILL.md` loader and Model Context Protocol (MCP) client.
  - **[project-intelligence](./.agents/skills/project-intelligence/SKILL.md)** — Project Digital Twin (Tree-sitter, LSP, ripgrep) and persistent project memory.
  - **[multi-agent-orchestrator](./.agents/skills/multi-agent-orchestrator/SKILL.md)** — Task DAG planner, specialized roles, and Git worktree isolation.
  - **[verification-and-recovery](./.agents/skills/verification-and-recovery/SKILL.md)** — Verification pipeline, Playwright E2E, and bounded recovery.
  - **[hybrid-execution-and-api](./.agents/skills/hybrid-execution-and-api/SKILL.md)** — Local vs. cloud execution, Fastify API, and durable realtime outbox.

---

## License

TBD (recommended: **MIT** or **Apache-2.0**).
