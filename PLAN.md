# OpenCobra — End-to-End Production Plan

OpenCobra is an **Autonomous AI Software Engineering Platform** built for **CLI (`opencobra`)** and **Desktop (Windows & macOS)** — combining an intelligent development workspace, a provider-independent autonomous agent harness, project intelligence, multi-agent orchestration, and automated verification.

> See [docs/AGENT_HARNESS_SPEC.md](./docs/AGENT_HARNESS_SPEC.md) for the detailed harness state machine, module contracts, and verification specification.

---

## 1. Eight Core Product Systems

1. **Intelligent Surface & Editor**: CLI/TUI (`opencobra`) + Cross-platform Desktop App (Windows & macOS) with multi-session workspaces, diff viewer, terminal, and Git integration.
2. **Autonomous Agent Harness** (`packages/core`, `packages/providers`, `packages/tools`, `packages/permissions`): Provider-independent execution loop, streaming, context compaction, checkpoints, and permission gates.
3. **Project Intelligence Engine (Digital Twin)** (`packages/intelligence`): Incremental Tree-sitter + LSP + ripgrep indexing, symbol/dependency graph, and change impact analysis.
4. **Multi-Agent Engineering System** (`packages/orchestrator`): DAG task planner, specialized agent roles (`architect`, `frontend`, `backend`, `database`, `debugger`, `qa`, `security`, `reviewer`), and Git worktree isolation.
5. **Autonomous Verification Engine** (`packages/verification`): Independent build/lint/typecheck/unit/integration/Playwright E2E validation + bounded self-healing recovery.
6. **Persistent Project Memory** (`packages/memory`): Provenance-tracked architectural decisions, conventions, and bug history (PostgreSQL + `pgvector`).
7. **Hybrid Execution Infrastructure** (`apps/server`, `workers/*`, `infrastructure/*`): Local-first execution by default, plus optional isolated cloud workers for background/parallel tasks.
8. **Delivery & Maintenance**: Reviewable patch sets, PR preparation, usage/cost tracking, and OpenTelemetry observability.

---

## 2. Technology Stack

| Layer | Technology |
| :--- | :--- |
| **Monorepo** | `pnpm` workspaces + `Turborepo` |
| **Core & Backend** | TypeScript (Node.js 22+ LTS), `Zod`, `Fastify` (REST + WebSocket) |
| **CLI / TUI** | Ink / OpenTUI + `commander` |
| **Desktop (Windows & macOS)** | **Tauri v2** (Rust shell + React + Tailwind + Zustand) | Lightweight OpenCode-style agent-first desktop app (multi-session chat, diff viewer, file tree, terminal output, OS keychain) |
| **Code Intelligence** | Tree-sitter + LSP + `ripgrep` |
| **Data & Queues** | SQLite (local sessions/checkpoints) + PostgreSQL/`pgvector` + Redis/BullMQ (cloud/team) |
| **Verification** | `Vitest` + `Playwright` |
| **Observability** | OpenTelemetry |

---

## 3. Phased Implementation Roadmap

### Phase 0 — Engineering Foundation *(Completed & Verified)*
- `pnpm` + Turborepo monorepo, `tsconfig.base.json`, GitHub Actions CI (`windows-latest` & `macos-latest`).
- `@opencobra/protocol`: Shared Zod schemas (`AgentEvent`, `ToolCall`, `ToolResult`, `SessionConfig`).

### Phase 1 — Core Agent Harness *(Completed & Verified)*
- **Completed**: `@opencobra/permissions` (workspace boundary + policy engine), `@opencobra/providers` (`ProviderAdapter`, `ProviderRegistry`, `OpenAICompatibleProvider`, `MockProvider`, `ResilientProvider` with retry/timeout/redaction), `@opencobra/tools` (`read_file`, `write_file`, `edit_file`, `glob`, `grep`, `delete_file`, `shell`, unified diffs), `@opencobra/core` (`AgentHarness.runTurn`, `CheckpointManager` with `/undo`, `compactMessages`, project instructions), `packages/config` (layered config + credentials store), `packages/storage` (JSON session persistence with corruption recovery), `packages/skills` (SKILL.md discovery), and `apps/cli` (`opencobra` interactive & headless CLI with slash commands, approvals, diffs, cost tracking).

### Phase 2 — Project Intelligence & Memory
- `packages/intelligence`: Incremental scanner, Tree-sitter AST & LSP symbol/reference graph, change impact analysis.
- `packages/memory`: Session vs. project memory with provenance and conflict detection.

### Phase 3 — OpenCode-Style Desktop App (Windows & macOS)
- `apps/desktop`: Lightweight **Tauri v2** agent-first desktop app (no heavy IDE bloat) sharing `@opencobra/core` with the CLI:
  - Project/workspace switcher & multi-session sidebar
  - Streaming agent timeline (plan, tool calls, terminal output, and approval cards)
  - Built-in side-by-side / unified diff viewer with one-click checkpoint rollback
  - Provider, model, skills (`AGENTS.md` / `SKILL.md`), and MCP settings backed by OS keychain (Windows Credential Manager / macOS Keychain)
  - Signed `.msi`/`.exe` (Windows) and `.dmg`/`.app` (macOS) installers

### Phase 4 — Multi-Agent Orchestration & Autonomous Verification
- `packages/orchestrator`: Task DAG planner, role-restricted agents, Git worktree isolation, three-way patch integration.
- `packages/verification`: 6-level verification pipeline, Playwright browser automation (screenshots, console/network inspection), and bounded failure recovery.
- `tests/agent-evals`: Reproducible benchmark suite measuring completion rate, first-pass success, regression rate, and cost per task.

### Phase 5 — Hybrid Cloud Execution & Production Launch
- `apps/server`, `workers/*`, `infrastructure/*`: Fastify REST + WebSocket outbox, PostgreSQL/`pgvector` + Redis/BullMQ, isolated cloud sandbox workers, OpenTelemetry tracing, and release automation.

---

## 4. Production Readiness Checklist

- [x] Monorepo build, strict TypeScript typecheck, and Vitest suite passing (`74/74` tests across 8 packages)
- [x] CLI (`opencobra`) interactive & headless modes working end-to-end (`apps/cli`)
- [x] Layered config (global/project/env/flags) with secure credentials store (`packages/config`)
- [x] Persistent session store with corruption recovery and usage tracking (`packages/storage`)
- [x] Provider retry/backoff, timeouts, and secret redaction (`packages/providers`)
- [x] Tools: read/write/edit/delete, glob, grep (content search), shell, unified diffs (`packages/tools`)
- [x] Project instructions (`OPENCOBRA.md`/`AGENTS.md`) and SKILL.md discovery (`packages/core`, `packages/skills`)
- [x] `/undo` checkpoint-based rollback and session token/cost tracking
- [x] CLI docs (`docs/CLI_GUIDE.md`)
- [ ] Cross-platform CI verified on `windows-latest` and `macos-latest`
- [ ] npm package publishing and installers
- [ ] Desktop installers signed & notarized for Windows and macOS
- [ ] Security audit: prompt-injection isolation
- [ ] Agent benchmark suite (`tests/agent-evals`) passing baseline targets
