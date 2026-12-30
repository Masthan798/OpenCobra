# AGENTS.md

This file provides instructions for AI coding agents (and human contributors) working in the **OpenCobra** repository.

---

## 1. Project Identity

**OpenCobra** is an open-source AI coding agent providing:
- A fast **CLI / TUI** (`opencobra`)
- A cross-platform **Desktop application** for **Windows and macOS**
- A shared **Core Runtime** handling the agent loop, LLM providers, tools, permissions, skills, MCP, and local persistence.

---

## 2. Core Architectural Rules

1. **Core-First Separation**:
   - All agent logic, tool execution, permission checks, context compaction, and session persistence MUST live in `packages/*` (`core`, `tools`, `providers`, `skills`, `mcp`, `storage`).
   - `apps/cli` and `apps/desktop` are thin presentation layers communicating with the core over typed RPC/IPC events. Never duplicate business logic inside UI components.
2. **Typed Contracts**:
   - Use strict TypeScript (`strict: true`, no `any` in public interfaces) and runtime schema validation (e.g., `zod`) for all tool inputs, config files, provider payloads, and IPC messages.
3. **Cross-Platform Parity (Windows & macOS)**:
   - Never assume POSIX paths (`/`) or POSIX-only shells (`bash`, `grep`, `rm -rf`) in core runtime code.
   - Always use `node:path` (`path.join`, `path.resolve`, `path.relative`) and normalize path separators when comparing workspace boundaries or storing relative paths.
   - Shell execution must abstract over OS defaults (`powershell.exe` / `pwsh` on Windows, `zsh` / `bash` on macOS) and respect configured shell profiles.
4. **Security & Approval Boundaries**:
   - Every tool that mutates files, executes shell commands, or accesses external networks MUST pass through the central permission policy engine before execution.
   - Never log raw API keys, tokens, or `.env` secrets to stdout, SQLite session logs, or crash reports.

---

## 3. Coding Standards

- **Small, Focused Modules**: Keep functions single-purpose with shallow nesting and early returns.
- **Uniform Variant Handling**: Use registries/maps for LLM providers, tool definitions, and platform adapters instead of sprawling `if/else` or `switch` chains.
- **Error Handling**: Return structured, actionable errors from tools (so the agent loop can recover or inform the user) rather than crashing the process.
- **Documentation**: Add concise docstrings/JSDoc to all exported classes, functions, and interfaces. Keep `README.md` and `PLAN.md` updated when architecture or CLI commands change.

---

## 4. Skills & Subagents Convention

- Repository skills live under `.agents/skills/<skill-name>/SKILL.md`.
- Each skill MUST include valid YAML frontmatter with `name` and `description`, followed by step-by-step instructions, verification commands, and edge cases.
- Project-level agent behavior rules belong in this `AGENTS.md`.

---

## 5. Verification & Testing Requirements

Before considering any implementation task complete:
1. **Typecheck**: Run workspace typechecking (`pnpm typecheck` once configured).
2. **Unit & Integration Tests**: Run tests for all modified packages (`pnpm test` / `vitest`).
3. **Cross-Platform Check**: Ensure no hardcoded OS-specific paths, line-ending assumptions, or shell commands leak into shared packages.
4. **No Unverified Claims**: Only report tests, builds, or commands as passing if you actually ran them after your final edit.
