---
name: opencobra-dev
description: Guide for implementing, extending, and testing OpenCobra core modules, tools, LLM providers, CLI, and Desktop features across Windows and macOS.
---

# OpenCobra Development Skill

Use this skill when building or modifying any part of OpenCobra (`packages/*`, `apps/cli`, `apps/desktop`).

## 1. Before You Code

1. Read `AGENTS.md` and `PLAN.md` to confirm where the feature belongs in the monorepo architecture.
2. Check whether the change affects:
   - **Core / State** (`packages/core`, `packages/storage`)
   - **Tools / Sandbox** (`packages/tools`)
   - **Providers** (`packages/providers`)
   - **Skills / MCP** (`packages/skills`, `packages/mcp`)
   - **Surfaces** (`apps/cli`, `apps/desktop`)
3. Never put core agent logic directly in `apps/cli` or `apps/desktop`.

## 2. Adding a Built-in Tool

When adding a new tool in `packages/tools`:
1. Define a strict `zod` input schema and typed output interface.
2. Classify the tool's risk level (`read`, `write`, `execute`, `network`) so the permission policy engine can gate it.
3. Enforce workspace boundary checks using canonicalized paths (`fs.realpathSync` / `path.resolve`) to prevent path traversal outside allowed directories.
4. Handle Windows and macOS differences explicitly (e.g., case-insensitive filesystems, path separators, line endings).
5. Write unit tests covering valid inputs, invalid schemas, permission denial, and boundary violations.

## 3. Adding an LLM Provider

When adding a provider in `packages/providers`:
1. Implement the unified `ProviderAdapter` interface (streaming text deltas, tool call chunks, usage metadata, abort signal support).
2. Normalize provider-specific errors (rate limits, auth failures, context length exceeded) into OpenCobra's standard `ProviderError` types.
3. Never hardcode API keys; read credentials via the secure config/keychain layer.
4. Add mock-stream unit tests verifying tool-call assembly and error normalization.

## 4. Cross-Platform Verification (Windows & macOS)

- Avoid POSIX-only commands (`grep`, `cat`, `rm -rf`) in Node/TS runtime code; use Node `fs/promises`, `fast-glob`, `@vscode/ripgrep` (or bundled `rg`), and cross-platform utilities.
- Test desktop IPC and file-watcher behavior on both Windows (Win32 paths, PowerShell) and macOS (POSIX paths, zsh, code-signed app paths).

## 5. Pre-Completion Checklist

- [ ] TypeScript compiles cleanly (`pnpm typecheck`)
- [ ] Unit/integration tests pass (`pnpm test`)
- [ ] Lint/format checks pass (`pnpm lint`)
- [ ] Relevant docs (`README.md`, `PLAN.md`, or `SKILL.md`) updated if public behavior changed
