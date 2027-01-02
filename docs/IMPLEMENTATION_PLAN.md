# OpenCobra — Production Implementation Plan (Skills → Code)

This plan maps every repository skill in `.agents/skills/` to concrete, production-ready
implementation work. Status was audited on 2027-01-01: Phase 1 (core harness) is complete
and green; the packages below were empty scaffolds and are implemented by this plan.

> Status legend: ✅ already implemented · 🔨 implemented by this plan

## Audit Summary

| Skill | Target | Status before | Result |
| :--- | :--- | :--- | :--- |
| agent-loop-and-providers | `packages/core`, `packages/providers` | ✅ done | unchanged (green) |
| cli-tui-builder | `apps/cli` | ✅ done (restructured) | unchanged (green) |
| tools-and-sandbox | `packages/tools`, `packages/permissions` | ✅ done | unchanged (green) |
| monorepo-structure / opencobra-dev | repo layout | ✅ done | `workers/*` added to pnpm workspace |
| skills-and-mcp | `packages/mcp` | ❌ empty | 🔨 MCP client (stdio + HTTP/SSE), SDK adapters, health, redaction |
| project-intelligence | `packages/intelligence`, `packages/memory` | ❌ empty | 🔨 digital twin (index, symbol/dep graph, impact analysis) + persistent project memory |
| multi-agent-orchestrator | `packages/orchestrator` | ❌ empty | 🔨 task DAG planner, roles, AgentMessage contract, conflict detection |
| verification-and-recovery | `packages/verification` | ❌ empty | 🔨 6-level verification pipeline + bounded recovery engine |
| hybrid-execution-and-api | `apps/server`, `workers/*` | ❌ empty | 🔨 Fastify REST + WebSocket API, event outbox, BullMQ workers |
| desktop-app-builder | `apps/desktop` | ❌ scaffold only | 🔨 Tauri v2 + React/TS UI scaffold (native build requires Rust toolchain) |

## Architecture Decisions (production constraints)

1. **Dependency discipline**: every new dependency must be installable via `pnpm` at
   build time; the repo must remain buildable without Docker, PostgreSQL, or Redis for
   local/test runs (graceful degradation, mock/in-memory adapters for tests).
2. **Core-first separation** (AGENTS.md §2): all business logic lives in `packages/*`;
   `apps/*` and `workers/*` are thin layers. Workers import packages, never each other.
3. **Typed contracts**: all new public interfaces are Zod-validated and exported through
   each package's `src/index.ts` (`AgentEvent`, `AgentMessage`, `VerificationReport`,
   `McpToolDefinition`, `ImpactReport`, `MemoryRecord` …).
4. **Cross-platform**: Windows-first (current CI host), no POSIX-only assumptions,
   `node:path` everywhere, shell execution abstracted via the existing tools layer.
5. **Testing**: each package ships Vitest unit tests runnable offline (`pnpm test`).
   Integration tests requiring Postgres/Redis are opt-in via env vars and skipped by default.
6. **No `any`** in public interfaces; strict TS settings inherited from `tsconfig.base.json`.

## Implementation Order (dependency-driven)

```
protocol (done) ─┬─ mcp ──────────────┐
                 ├─ intelligence ─────┼─ memory ─ orchestrator ─ verification
                 └─ core/tools (done) ┘                     │
                                                             ├─ apps/server + agent/indexing/verification workers
                                                             └─ apps/desktop (consumes server API)
```

1. **`@opencobra/mcp`** — MCP client (stdio JSON-RPC 2.0 + HTTP/SSE), server registry from
   config, tool discovery → `McpToolDefinition`, health checks, secret redaction in logs,
   adapter to the `packages/tools` `Tool` interface so MCP tools flow through the
   permission engine like built-ins.
2. **`@opencobra/intelligence`** — language-agnostic incremental file scanner + symbol
   extraction (regex-based fallback parser, Tree-sitter optional/lazy), symbol and
   dependency graphs (adjacency maps), change impact analysis (`ImpactReport` with
   directly/indirectly affected symbols + files). `workers/indexing-worker` wraps it for
   background queue consumption.
3. **`@opencobra/memory`** — persistent project memory: `MemoryRecord` with provenance
   (session, commit, file:line), session-vs-project scopes, conflict detection,
   pluggable backend interface with a JSON file backend (default) and pgvector backend
   (opt-in, matching `packages/storage/postgres.ts` patterns).
4. **`@opencobra/orchestrator`** — task DAG (`PlanTask`, dependencies, topological
   scheduling, cycle detection), role registry (`architect`, `frontend`, `backend`,
   `database`, `debugger`, `qa`, `security`, `reviewer`) with allowed-tools/paths
   restrictions, `AgentMessage` typed contract, three-way merge conflict detection.
5. **`@opencobra/verification`** — `VerificationPipeline` with 6 levels (build, lint,
   typecheck, unit, integration, e2e) each returning structured `VerificationResult`s,
   completion evidence, and a bounded `RecoveryEngine` (max attempts, patch candidate
   generation, re-verification loop). `workers/verification-worker` consumes queued jobs.
6. **`apps/server`** — Fastify REST (`/sessions`, `/turns`, `/events`, `/verify`) +
   WebSocket live event streaming, durable event outbox (table/queue abstraction with
   in-memory + BullMQ backends), health endpoints. `workers/agent-worker` executes turns
   against `@opencobra/core`. `apps/web-dashboard` is a minimal static SPA talking to the API.
7. **`apps/desktop`** — Tauri v2 project scaffold (Rust `src-tauri` + React/TS/Zustand UI)
   with IPC bridge typed against `@opencobra/protocol`; Rust toolchain is required only
   for native packaging, not for repo typecheck/tests.

## Verification Gates (per AGENTS.md §5)

- `pnpm install` resolves; `pnpm typecheck` green across all packages/apps/workers.
- `pnpm test` green; every new package ships unit tests; no test depends on live
  network, Postgres, or Redis.
- No hardcoded POSIX paths or shell commands in shared packages.
- `PLAN.md` and `README.md` updated to reflect the new modules.
