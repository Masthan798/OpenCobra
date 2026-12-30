---
name: skills-and-mcp
description: Implement OpenCobra's AGENTS.md loader, SKILL.md discovery/matching engine, and Model Context Protocol (MCP) client for external tools and resources.
---

# Skills & MCP Integration Skill

Use this skill when working on `packages/skills` and `packages/mcp`.

## 1. `AGENTS.md` & `SKILL.md` Discovery (`packages/skills`)

1. **Hierarchical `AGENTS.md` Loading**:
   - Walk from the workspace root (and global `~/.opencobra/AGENTS.md`) down to the active working directory.
   - Merge instructions deterministically so project-specific rules take precedence.
2. **Skill Discovery**:
   - Scan `.agents/skills/*/SKILL.md` (project-level) and `~/.opencobra/skills/*/SKILL.md` (user-level).
   - Parse YAML frontmatter (`name`, `description`) with strict validation; ignore malformed skills with a structured warning instead of crashing.
3. **Progressive Disclosure**:
   - Inject only skill names + descriptions into the base system prompt; load the full `SKILL.md` body on demand when matched or invoked.

## 2. MCP Client (`packages/mcp`)

1. **Transports**:
   - Support **stdio** (local MCP server processes with clean spawn/shutdown lifecycle) and **Streamable HTTP / SSE** (remote MCP servers).
2. **Tool & Resource Bridging**:
   - Discover tools, prompts, and resources from connected MCP servers.
   - Namespace MCP tools (e.g., `mcp_<server>_<tool>`) and route every MCP tool invocation through `packages/permissions` before execution.
3. **Resilience**:
   - Isolate server crashes so one failing MCP server does not crash the agent session; surface actionable reconnect/auth errors to the user.

## 3. Verification

- Test YAML frontmatter edge cases and hierarchical `AGENTS.md` precedence.
- Test stdio MCP server startup, tool listing, call execution, and clean process termination on both Windows and macOS.
