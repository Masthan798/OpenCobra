import {
  AgentRoleIdSchema,
  OrchestratorError,
  type AgentRoleId,
  type RoleSpec
} from "./types.js";

/**
 * Default role registry: map-based variant handling per AGENTS.md.
 * Each role gets the minimum tool set and path prefixes it needs.
 */
export const ROLE_SPECS: Readonly<Record<AgentRoleId, RoleSpec>> = {
  architect: {
    allowedTools: ["read", "glob", "grep", "plan", "message"],
    allowedPathPrefixes: ["**"],
    systemPromptHint:
      "You design system architecture. Read code to inform plans; do not implement changes yourself."
  },
  frontend: {
    allowedTools: ["read", "write", "edit", "glob", "grep", "message"],
    allowedPathPrefixes: ["apps/", "packages/*/src/ui/", "**/*.tsx", "**/*.css"],
    systemPromptHint:
      "You implement frontend UI. Only touch UI-facing sources and styles."
  },
  backend: {
    allowedTools: ["read", "write", "edit", "glob", "grep", "message"],
    allowedPathPrefixes: ["packages/*/src/", "apps/*/src/"],
    systemPromptHint:
      "You implement backend/core logic. Do not modify UI components or infra configs."
  },
  database: {
    allowedTools: ["read", "write", "edit", "glob", "grep", "message"],
    allowedPathPrefixes: ["packages/storage/", "packages/*/src/db/", "**/migrations/"],
    systemPromptHint:
      "You own schema, migrations and persistence code only."
  },
  debugger: {
    allowedTools: ["read", "shell", "glob", "grep", "message"],
    allowedPathPrefixes: ["**"],
    systemPromptHint:
      "You diagnose failures by running read-only checks; you do not land fixes."
  },
  qa: {
    allowedTools: ["read", "shell", "glob", "grep", "message"],
    allowedPathPrefixes: ["**/test/", "**/*.test.ts", "vitest.config.*"],
    systemPromptHint:
      "You write and run tests. You do not modify production source code."
  },
  security: {
    allowedTools: ["read", "glob", "grep", "scan", "message"],
    allowedPathPrefixes: ["**"],
    systemPromptHint:
      "You audit for vulnerabilities. Read-only access; report findings as messages."
  },
  reviewer: {
    allowedTools: ["read", "glob", "grep", "message"],
    allowedPathPrefixes: ["**"],
    systemPromptHint:
      "You review diffs for quality and correctness. You never write files."
  }
};

/**
 * Look up a role's spec; throws a structured error for unknown roles.
 */
export function getRoleSpec(role: AgentRoleId): RoleSpec {
  const spec = ROLE_SPECS[role];
  if (!spec) {
    throw new OrchestratorError("unknown_role", `Unknown agent role: ${role}`);
  }
  return spec;
}

/** All supported role ids (useful for iteration/validation). */
export const ALL_ROLE_IDS: readonly AgentRoleId[] = AgentRoleIdSchema.options;

/**
 * Check whether a role may use a given tool.
 */
export function roleAllowsTool(role: AgentRoleId, tool: string): boolean {
  return getRoleSpec(role).allowedTools.includes(tool);
}

/**
 * Check whether a role may access a path (prefix glob supports `**` and `*`).
 * Uses only string matching — no filesystem or shell access.
 */
export function roleAllowsPath(role: AgentRoleId, path: string): boolean {
  const prefixes = getRoleSpec(role).allowedPathPrefixes;
  for (const prefix of prefixes) {
    if (pathMatchesPrefix(path, prefix)) return true;
  }
  return false;
}

/** Simple glob-prefix matcher supporting `**` and single-segment `*`. */
function pathMatchesPrefix(path: string, prefix: string): boolean {
  const pattern = prefix.endsWith("/") ? `${prefix}**` : prefix;
  const regex = globToRegex(pattern);
  return regex.test(path);
}

function globToRegex(glob: string): RegExp {
  const escaped = glob
    .split("**")
    .map((segment) =>
      segment
        .split("*")
        .map((part) => escapeRegex(part))
        .join("[^/]*")
    )
    .join(".*");
  return new RegExp(`^${escaped}$`);
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
