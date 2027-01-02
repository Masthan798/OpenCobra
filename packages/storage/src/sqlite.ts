import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { TokenUsage } from "@opencobra/protocol";
import type {
  SessionSummary,
  SessionUsage,
  StoredMessage
} from "./store.js";

/**
 * Session-scoped permission rule (matching OpenCode's Session.Info permissions).
 */
export interface SessionPermissionRule {
  action: string;
  resource: string;
  effect: "allow" | "ask" | "deny";
}

/**
 * Full OpenCode-compatible session record stored in SQLite.
 */
export interface SqliteSessionRecord {
  id: string;
  projectId: string | null;
  parentId: string | null;
  title: string | null;
  workspaceRoot: string;
  agent: string;
  provider: string;
  model: string;
  variant: string | null;
  permissions: SessionPermissionRule[];
  createdAt: string;
  updatedAt: string;
  messageCount: number;
}

/**
 * Keyed session instruction entry (`instructions.entry`).
 */
export interface InstructionEntry {
  key: string;
  value: unknown;
  updatedAt: string;
}

/**
 * Compaction summary checkpoint stored in SQLite.
 */
export interface CompactionCheckpoint {
  id: number;
  sessionId: string;
  label: string;
  messageCount: number;
  summary: string;
  createdAt: string;
}

export interface SqliteStorageOptions {
  storageDir: string;
}

const SCHEMA_SQL = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  project_id TEXT,
  parent_id TEXT,
  title TEXT,
  workspace_root TEXT NOT NULL,
  agent TEXT NOT NULL DEFAULT 'build',
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  variant TEXT,
  permissions_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sessions_workspace_updated
  ON sessions (workspace_root, updated_at DESC);

CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  tool_call_id TEXT,
  tool_name TEXT,
  metadata_json TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_messages_session_id
  ON messages (session_id, id ASC);

CREATE TABLE IF NOT EXISTS instruction_entries (
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  entry_key TEXT NOT NULL,
  value_json TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (session_id, entry_key)
);

CREATE TABLE IF NOT EXISTS usage (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  input_tokens INTEGER NOT NULL,
  output_tokens INTEGER NOT NULL,
  estimated_cost_usd REAL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS checkpoints (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  message_count INTEGER NOT NULL,
  summary TEXT NOT NULL,
  created_at TEXT NOT NULL
);
`;

/**
 * OpenCode-style local SQLite session store (`opencobra.db`).
 * Persists sessions, parent/child forks, permissions, messages, instruction entries,
 * token usage, and compaction checkpoints using Node's built-in `node:sqlite`.
 */
export class SqliteSessionStore {
  private readonly db: DatabaseSync;

  constructor(dbPath: string) {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    this.db = new DatabaseSync(dbPath);
    this.db.exec(SCHEMA_SQL);
  }

  /**
   * Opens (or creates) `opencobra.db` under `options.storageDir`.
   */
  static open(options: SqliteStorageOptions): SqliteSessionStore {
    return new SqliteSessionStore(path.join(options.storageDir, "opencobra.db"));
  }

  /**
   * Creates or touches a session record without wiping existing messages.
   */
  createSession(input: {
    id: string;
    workspaceRoot: string;
    provider: string;
    model: string;
    title?: string;
    projectId?: string;
    parentId?: string;
    agent?: string;
    variant?: string;
    permissions?: SessionPermissionRule[];
  }): string {
    const now = new Date().toISOString();
    const stmt = this.db.prepare(`
      INSERT INTO sessions (
        id, project_id, parent_id, title, workspace_root, agent, provider, model, variant, permissions_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        title = COALESCE(excluded.title, sessions.title),
        provider = excluded.provider,
        model = excluded.model,
        variant = COALESCE(excluded.variant, sessions.variant),
        updated_at = excluded.updated_at
    `);
    stmt.run(
      input.id,
      input.projectId ?? null,
      input.parentId ?? null,
      input.title ?? null,
      input.workspaceRoot,
      input.agent ?? "build",
      input.provider,
      input.model,
      input.variant ?? null,
      JSON.stringify(input.permissions ?? []),
      now,
      now
    );
    return input.id;
  }

  /**
   * Returns full metadata for a single session, or `undefined` if not found.
   */
  getSession(sessionId: string): SqliteSessionRecord | undefined {
    const row = this.db
      .prepare(
        `SELECT s.*, (SELECT COUNT(*) FROM messages m WHERE m.session_id = s.id) AS message_count
         FROM sessions s WHERE s.id = ?`
      )
      .get(sessionId) as Record<string, unknown> | undefined;
    if (!row) return undefined;
    return {
      id: String(row.id),
      projectId: row.project_id === null ? null : String(row.project_id),
      parentId: row.parent_id === null ? null : String(row.parent_id),
      title: row.title === null ? null : String(row.title),
      workspaceRoot: String(row.workspace_root),
      agent: String(row.agent),
      provider: String(row.provider),
      model: String(row.model),
      variant: row.variant === null ? null : String(row.variant),
      permissions: JSON.parse(String(row.permissions_json || "[]")) as SessionPermissionRule[],
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
      messageCount: Number(row.message_count ?? 0)
    };
  }

  /**
   * Updates mutable fields on an existing session.
   */
  updateSession(
    sessionId: string,
    patch: {
      title?: string;
      agent?: string;
      provider?: string;
      model?: string;
      variant?: string | null;
      permissions?: SessionPermissionRule[];
    }
  ): boolean {
    const existing = this.getSession(sessionId);
    if (!existing) return false;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE sessions
         SET title = ?, agent = ?, provider = ?, model = ?, variant = ?, permissions_json = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(
        patch.title !== undefined ? patch.title : existing.title,
        patch.agent !== undefined ? patch.agent : existing.agent,
        patch.provider !== undefined ? patch.provider : existing.provider,
        patch.model !== undefined ? patch.model : existing.model,
        patch.variant !== undefined ? patch.variant : existing.variant,
        JSON.stringify(patch.permissions !== undefined ? patch.permissions : existing.permissions),
        now,
        sessionId
      );
    return true;
  }

  /**
   * Forks an existing session (copying metadata, permissions, instruction entries, and messages).
   */
  forkSession(sourceSessionId: string, newSessionId: string, title?: string): boolean {
    const source = this.getSession(sourceSessionId);
    if (!source) return false;

    const now = new Date().toISOString();
    this.db.exec("BEGIN");
    try {
      this.db
        .prepare(
          `INSERT INTO sessions (
            id, project_id, parent_id, title, workspace_root, agent, provider, model, variant, permissions_json, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          newSessionId,
          source.projectId,
          sourceSessionId,
          title ?? (source.title ? `${source.title} (fork)` : null),
          source.workspaceRoot,
          source.agent,
          source.provider,
          source.model,
          source.variant,
          JSON.stringify(source.permissions),
          now,
          now
        );

      this.db
        .prepare(
          `INSERT INTO messages (session_id, role, content, tool_call_id, tool_name, metadata_json, created_at)
           SELECT ?, role, content, tool_call_id, tool_name, metadata_json, created_at
           FROM messages WHERE session_id = ? ORDER BY id ASC`
        )
        .run(newSessionId, sourceSessionId);

      this.db
        .prepare(
          `INSERT INTO instruction_entries (session_id, entry_key, value_json, updated_at)
           SELECT ?, entry_key, value_json, updated_at
           FROM instruction_entries WHERE session_id = ?`
        )
        .run(newSessionId, sourceSessionId);

      this.db.exec("COMMIT");
      return true;
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  /**
   * Lists recent sessions ordered by `updated_at DESC`.
   */
  listSessions(workspaceRoot?: string, limit = 20): SessionSummary[] {
    const rows =
      workspaceRoot !== undefined
        ? (this.db
            .prepare(
              `SELECT s.id, s.title, s.workspace_root, s.provider, s.model, s.created_at, s.updated_at,
                      (SELECT COUNT(*) FROM messages m WHERE m.session_id = s.id) AS message_count
               FROM sessions s
               WHERE s.workspace_root = ?
               ORDER BY s.updated_at DESC
               LIMIT ?`
            )
            .all(workspaceRoot, limit) as Array<Record<string, unknown>>)
        : (this.db
            .prepare(
              `SELECT s.id, s.title, s.workspace_root, s.provider, s.model, s.created_at, s.updated_at,
                      (SELECT COUNT(*) FROM messages m WHERE m.session_id = s.id) AS message_count
               FROM sessions s
               ORDER BY s.updated_at DESC
               LIMIT ?`
            )
            .all(limit) as Array<Record<string, unknown>>);

    return rows.map((row) => ({
      id: String(row.id),
      title: row.title === null ? null : String(row.title),
      workspaceRoot: String(row.workspace_root),
      provider: String(row.provider),
      model: String(row.model),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
      messageCount: Number(row.message_count ?? 0)
    }));
  }

  /**
   * Deletes a session and all cascaded messages, instruction entries, usage, and checkpoints.
   */
  deleteSession(sessionId: string): boolean {
    const res = this.db.prepare("DELETE FROM sessions WHERE id = ?").run(sessionId);
    return Number(res.changes) > 0;
  }

  /**
   * Appends a message to a session and updates `sessions.updated_at`.
   */
  appendMessage(input: {
    sessionId: string;
    role: string;
    content: string;
    toolCallId?: string;
    toolName?: string;
    metadata?: Record<string, unknown>;
  }): number {
    const now = new Date().toISOString();
    const res = this.db
      .prepare(
        `INSERT INTO messages (session_id, role, content, tool_call_id, tool_name, metadata_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        input.sessionId,
        input.role,
        input.content,
        input.toolCallId ?? null,
        input.toolName ?? null,
        input.metadata ? JSON.stringify(input.metadata) : null,
        now
      );
    this.db.prepare("UPDATE sessions SET updated_at = ? WHERE id = ?").run(now, input.sessionId);
    return Number(res.lastInsertRowid);
  }

  /**
   * Loads ordered messages for a session.
   */
  getMessages(sessionId: string): StoredMessage[] {
    const rows = this.db
      .prepare(
        `SELECT id, session_id, role, content, tool_call_id, tool_name, created_at
         FROM messages WHERE session_id = ? ORDER BY id ASC`
      )
      .all(sessionId) as Array<Record<string, unknown>>;

    return rows.map((row) => ({
      id: Number(row.id),
      sessionId: String(row.session_id),
      role: String(row.role),
      content: String(row.content),
      toolCallId: row.tool_call_id === null ? null : String(row.tool_call_id),
      toolName: row.tool_name === null ? null : String(row.tool_name),
      createdAt: String(row.created_at)
    }));
  }

  /**
   * Sets or replaces a keyed session instruction entry (`instructions.entry.put`).
   */
  putInstructionEntry(sessionId: string, key: string, value: unknown): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO instruction_entries (session_id, entry_key, value_json, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(session_id, entry_key) DO UPDATE SET
           value_json = excluded.value_json,
           updated_at = excluded.updated_at`
      )
      .run(sessionId, key, JSON.stringify(value), now);
  }

  /**
   * Lists all instruction entries for a session.
   */
  listInstructionEntries(sessionId: string): InstructionEntry[] {
    const rows = this.db
      .prepare(
        `SELECT entry_key, value_json, updated_at
         FROM instruction_entries WHERE session_id = ? ORDER BY entry_key ASC`
      )
      .all(sessionId) as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      key: String(row.entry_key),
      value: JSON.parse(String(row.value_json)) as unknown,
      updatedAt: String(row.updated_at)
    }));
  }

  /**
   * Removes a keyed instruction entry.
   */
  removeInstructionEntry(sessionId: string, key: string): boolean {
    const res = this.db
      .prepare("DELETE FROM instruction_entries WHERE session_id = ? AND entry_key = ?")
      .run(sessionId, key);
    return Number(res.changes) > 0;
  }

  /**
   * Records token usage and optional estimated cost for a turn.
   */
  recordUsage(input: {
    sessionId: string;
    usage: TokenUsage;
    estimatedCostUsd?: number;
  }): void {
    this.db
      .prepare(
        `INSERT INTO usage (session_id, input_tokens, output_tokens, estimated_cost_usd, created_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(
        input.sessionId,
        input.usage.inputTokens,
        input.usage.outputTokens,
        input.estimatedCostUsd ?? null,
        new Date().toISOString()
      );
  }

  /**
   * Aggregates token usage and cost for a session.
   */
  getUsage(sessionId: string): SessionUsage {
    const row = this.db
      .prepare(
        `SELECT COALESCE(SUM(input_tokens), 0) AS input_tokens,
                COALESCE(SUM(output_tokens), 0) AS output_tokens,
                SUM(estimated_cost_usd) AS estimated_cost_usd
         FROM usage WHERE session_id = ?`
      )
      .get(sessionId) as Record<string, unknown> | undefined;

    return {
      inputTokens: Number(row?.input_tokens ?? 0),
      outputTokens: Number(row?.output_tokens ?? 0),
      estimatedCostUsd:
        row?.estimated_cost_usd === null || row?.estimated_cost_usd === undefined
          ? null
          : Number(row.estimated_cost_usd)
    };
  }

  /**
   * Creates a compaction checkpoint for a session.
   */
  createCheckpoint(input: {
    sessionId: string;
    label: string;
    messageCount: number;
    summary: string;
  }): number {
    const res = this.db
      .prepare(
        `INSERT INTO checkpoints (session_id, label, message_count, summary, created_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(
        input.sessionId,
        input.label,
        input.messageCount,
        input.summary,
        new Date().toISOString()
      );
    return Number(res.lastInsertRowid);
  }

  /**
   * Lists compaction checkpoints for a session.
   */
  listCheckpoints(sessionId: string): CompactionCheckpoint[] {
    const rows = this.db
      .prepare(
        `SELECT id, session_id, label, message_count, summary, created_at
         FROM checkpoints WHERE session_id = ? ORDER BY id ASC`
      )
      .all(sessionId) as Array<Record<string, unknown>>;

    return rows.map((row) => ({
      id: Number(row.id),
      sessionId: String(row.session_id),
      label: String(row.label),
      messageCount: Number(row.message_count),
      summary: String(row.summary),
      createdAt: String(row.created_at)
    }));
  }

  /**
   * Closes the SQLite database handle.
   */
  close(): void {
    this.db.close();
  }
}
