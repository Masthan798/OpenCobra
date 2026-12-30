# OpenCobra — Agent Harness Engineering Specification

This document specifies the internal architecture of the **OpenCobra Autonomous Agent Harness** (`packages/core`, `packages/providers`, `packages/tools`, `packages/permissions`, `packages/orchestrator`, `packages/verification`).

---

## 1. Core Harness Principles

1. **Provider Independence**: Never tie the harness to a single LLM or vendor SDK. All providers (`Anthropic`, `OpenAI`, `Gemini`, `Local/Ollama`) implement `ProviderAdapter`.
2. **Local-First Ownership**: Local filesystem, Git, terminal, and LSP operations run in a local runtime without uploading the repository to external servers.
3. **Explicit State Machine**: Every autonomous task transitions through explicit, persisted states rather than an unstructured chat loop.
4. **Evidence-Based Completion**: An agent cannot declare success based on model confidence alone; completion requires passing verification checks.
5. **External Permission Enforcement**: Repository files, comments, and tool outputs are untrusted data. All tool calls pass through Zod validation and `packages/permissions` outside the model.

---

## 2. Agent Task State Machine

```text
queued ──> understanding ──> planning ──> executing ──> verifying ──> completed
                                │             │             │
                                v             v             v
                         waiting_approval  recovering ──> failed / blocked
                                              │
                                              └──> (retry within budget) ──> executing
```

States:
- `queued`, `understanding`, `planning`, `waiting_approval`, `executing`, `verifying`, `recovering`, `blocked`, `completed`, `failed`, `cancelled`.

---

## 3. Harness Internal Modules

| Module | Package | Responsibility |
| :--- | :--- | :--- |
| **Protocol & Contracts** | `packages/protocol` | Shared Zod schemas, `AgentEvent`, `ToolCall`, `ToolResult`, `SessionConfig` |
| **Permission Engine** | `packages/permissions` | Workspace boundary enforcement (`realpath`), `allow`/`ask`/`deny` policies |
| **Model Router & Adapters** | `packages/providers` | Unified streaming adapters, error classification, capability/cost routing |
| **Tool Registry & Built-ins** | `packages/tools` | `read_file`, `write_file`, `edit_file`, `glob`, `shell`, output truncation |
| **Core Runtime** | `packages/core` | Bounded turn loop, `CheckpointManager` (undo), `compactMessages` |
| **Skills & MCP** | `packages/skills`, `packages/mcp` | Hierarchical `AGENTS.md`, `SKILL.md` progressive disclosure, MCP client |
| **Project Intelligence & Memory** | `packages/intelligence`, `packages/memory` | Tree-sitter/LSP/ripgrep graph, change impact analysis, pgvector memory |
| **Multi-Agent Orchestrator** | `packages/orchestrator` | Task DAG planner, role isolation, Git worktrees, conflict resolution |
| **Verification & Recovery** | `packages/verification` | Build/typecheck/test/Playwright pipeline, failure classification, retries |

---

## 4. Model Routing Policy

| Work Type | Routing Preference |
| :--- | :--- |
| Inline autocomplete | Low-latency fast model |
| Simple localized edits | Cost-efficient coding model |
| Architecture planning & complex debugging | High-reasoning coding model |
| Independent code review | Separate reviewer model |
| Context summarization | Fast, economical model |
| Private/offline work | Local model (Ollama / vLLM) |

---

## 5. Verification Levels & Completion Evidence

1. **Level 1**: File diff & syntax sanity
2. **Level 2**: Lint & Typecheck (`tsc --noEmit`)
3. **Level 3**: Build & Unit tests (`vitest`)
4. **Level 4**: Integration & API tests
5. **Level 5**: Browser E2E & visual checks (`Playwright`: console errors, network failures, screenshots)
6. **Level 6**: Security & regression checks

Every completed task emits a structured completion record listing `changedFiles`, exact checks executed (`passed` / `failed` / `not_run`), `baseCommit`, and known `limitations`.
