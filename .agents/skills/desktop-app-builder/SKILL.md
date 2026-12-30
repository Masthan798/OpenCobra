---
name: desktop-app-builder
description: Build the OpenCobra cross-platform Desktop App (Windows and macOS) using Tauri v2, React/TypeScript UI, IPC bridge to core, diff viewer, and native packaging.
---

# Desktop App Builder Skill

Use this skill when working on `apps/desktop`.

## 1. Desktop Architecture (Tauri v2 + React/TS)

- **Rust Shell (`src-tauri/`)**:
  - Manages native window lifecycle, menus, OS keychain secrets, file-system dialogs, auto-updater, and spawning/connecting to the local OpenCobra core runtime.
- **Webview Frontend (`src/`)**:
  - Thin React + TypeScript UI communicating with the core over typed Tauri IPC / local JSON-RPC events.
  - Core UI views:
    1. **Workspace & File Tree** (open project folder, git status indicators)
    2. **Multi-Session Chat** (streaming markdown, reasoning accordion, tool-call cards)
    3. **Tool Approval Banner** (approve/deny file writes or shell commands with diff/command preview)
    4. **Side-by-Side / Unified Diff Viewer** (inspect and revert agent edits)
    5. **Settings & Providers** (API keys via OS keychain, model selection, MCP servers, permissions)

## 2. Cross-Platform UX (Windows & macOS)

- **Keyboard Shortcuts**: Support `Cmd+...` on macOS and `Ctrl+...` on Windows (`Cmd/Ctrl+K` command palette, `Cmd/Ctrl+N` new session, `Cmd/Ctrl+Enter` send).
- **Window Chrome**: Respect macOS traffic-light titlebar spacing and Windows titlebar/DWM conventions.
- **Paths & File Watching**: Never assume `/` separators in frontend path breadcrumbs; normalize display and pass canonical paths to core.

## 3. Packaging & Release

- **Windows**: Build `.msi` (WiX) and `.exe` (NSIS) installers; configure Authenticode signing in CI.
- **macOS**: Build universal `.dmg` / `.app` (`aarch64-apple-darwin` + `x86_64-apple-darwin`); configure Apple Developer signing and notarization.
- Verify cold-start time, IPC streaming latency, and clean shutdown of background core processes on app quit.
