---
name: tools-and-sandbox
description: Implement safe built-in coding tools (read, write, edit, glob, grep, shell), workspace boundary enforcement, permission policies, and file checkpointing across Windows and macOS.
---

# Tools & Sandbox Skill

Use this skill when building or modifying `packages/tools` and `packages/permissions`.

## 1. Built-in Tool Suite

Every coding agent needs fast, reliable, structured tools:
- `read_file`: Line-ranged reads (`startLine`, `endLine`) with line numbers and truncation guards for large files.
- `write_file`: Create or overwrite files with parent directory creation.
- `edit_file`: Exact search-and-replace or unified diff patching with clear conflict errors if target text is missing or ambiguous.
- `glob`: Fast file discovery respecting `.gitignore` and workspace boundaries.
- `grep`: Ripgrep-backed (`rg`) regex/text search returning file, line, and snippet without spawning shell pipelines.
- `shell`: Cross-platform command execution (`pwsh.exe`/`powershell.exe` on Windows, `/bin/zsh`/`/bin/bash` on macOS) with timeout, working-directory validation, and streaming stdout/stderr.

## 2. Security & Permission Gates

1. **Workspace Boundary Check**:
   - Canonicalize target paths with `fs.realpathSync` (or resolve parent dir if file doesn't exist yet).
   - Reject any path outside the active workspace root unless explicitly whitelisted by the user.
2. **Permission Policy Engine (`packages/permissions`)**:
   - Classify every tool call as `allow`, `ask`, or `deny` based on user/project config and command/path patterns.
   - Never execute a `write`, `edit`, or `shell` call without passing through the policy check first.
3. **Checkpointing (Undo Support)**:
   - Before mutating files in a turn, snapshot original file contents (or git state) in `packages/storage` so the user can revert changes cleanly.

## 3. Cross-Platform Rules (Windows & macOS)

- Handle Windows drive letters, backslashes, and case-insensitive paths (`path.relative` + normalized comparison).
- Force UTF-8 output encoding for PowerShell commands on Windows.
- Never hardcode `/tmp`, `rm -rf`, or POSIX-only binaries in tool implementations.

## 4. Verification

- Test path-traversal attempts (`../`, symlinks escaping workspace).
- Test `edit_file` on CRLF (`\r\n`) and LF (`\n`) files.
- Test `shell` timeout and cancellation on both Windows and macOS.
