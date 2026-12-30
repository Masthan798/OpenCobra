---
name: cli-tui-builder
description: Build the opencobra CLI and interactive Terminal UI (TUI) with streaming markdown, diff previews, approval prompts, slash commands, and headless mode.
---

# CLI & TUI Builder Skill

Use this skill when working on `apps/cli`.

## 1. CLI Modes

`apps/cli` is a thin presentation layer over `packages/core` supporting two primary modes:
1. **Interactive TUI (`opencobra`)**:
   - Full terminal session with streaming assistant output, collapsible tool-call blocks, syntax-highlighted diffs, and interactive approval prompts (`[A]llow once`, `[S]ession allow`, `[D]eny`).
   - `@file` path autocomplete and slash commands (`/help`, `/clear`, `/compact`, `/model`, `/sessions`, `/skills`).
2. **Headless / Scripting Mode (`opencobra run "<prompt>"`)**:
   - Non-interactive execution with `--format json` or plain text output, exit codes, and configurable auto-approve flags for CI/automation.
3. **Utility Subcommands**:
   - `opencobra auth` (manage provider API keys in OS keychain)
   - `opencobra sessions` (list, resume, export, delete sessions)
   - `opencobra doctor` (verify Node, ripgrep, shell, and provider connectivity)

## 2. Architecture Rules

- Never import LLM SDKs or execute tools directly in `apps/cli`; communicate with `packages/core` via typed events/RPC.
- Keep terminal rendering responsive during fast token streaming (batch UI updates at ~30–60fps).
- Cleanly restore terminal raw mode and cursor visibility on `SIGINT`, `SIGTERM`, or uncaught errors.

## 3. Cross-Platform Terminal Compatibility

- Test in **Windows Terminal (PowerShell 7 & 5.1)** and **macOS Terminal / iTerm2 (zsh)**.
- Avoid Unicode glyphs that break standard Windows/macOS monospace fonts without fallback.
- Support `NO_COLOR` and piped stdin/stdout detection (`process.stdout.isTTY`).
