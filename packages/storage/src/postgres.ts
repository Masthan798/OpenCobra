import type { TokenUsage } from "@opencobra/protocol";
import { Pool } from "pg";
import type { SessionSummary, SessionUsage, StoredMessage } from "./store.js";

const INITIAL_SCHEMA_SQL = `
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  title TEXT,
  workspace_root TEXT NOT NULL,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS messages (
  id BIGSERIAL PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  tool_call_id TEXT,
  tool_name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_messages_session_id ON messages(session_id, id);

CREATE TABLE IF NOT EXISTS usage_records (
  id BIGSERIAL PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  input_tokens BIGINT NOT NULL DEFAULT 0,
  output_tokens BIGINT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_usage_session_id ON usage_records(session_id);
`;

/**
 * PostgreSQL-backed session, message, and usage store.
 */
export class PostgresSessionStore {
  private readonly pool: Pool;

  constructor(connectionString: string) {
    this.pool = new Pool({ connectionString });
  }

  /**
   * Verifies database connectivity.
   */
  async ping(): Promise<void> {
    await this.pool.query("SELECT 1");
  }

  /**
   * Runs the idempotent schema migration.
   */
  async migrate(customSql?: string): Promise<void> {
    await this.pool.query(customSql ?? INITIAL_SCHEMA_SQL);
  }

  /**
   * Creates or ensures a session record exists.
   */
  async createSession(input: {
    id: string;
    workspaceRoot: string;
    provider: string;
    model: string;
    title?: string;
  }): Promise<void> {
    await this.pool.query(
      `INSERT INTO sessions (id, title, workspace_root, provider, model)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (id) DO NOTHING`,
      [input.id, input.title ?? null, input.workspaceRoot, input.provider, input.model]
    );
  }

  /**
   * Appends a message to a session and updates `updated_at`.
   */
  async appendMessage(input: {
    sessionId: string;
    role: string;
    content: string;
    toolCallId?: string;
    toolName?: string;
  }): Promise<void> {
    await this.pool.query(
      `INSERT INTO messages (session_id, role, content, tool_call_id, tool_name)
       VALUES ($1, $2, $3, $4, $5)`,
      [
        input.sessionId,
        input.role,
        input.content,
        input.toolCallId ?? null,
        input.toolName ?? null
      ]
    );
    await this.pool.query(
      `UPDATE sessions SET updated_at = NOW() WHERE id = $1`,
      [input.sessionId]
    );
  }

  /**
   * Returns all messages for a session in chronological order.
   */
  async getMessages(sessionId: string): Promise<StoredMessage[]> {
    const res = await this.pool.query<{
      id: string;
      session_id: string;
      role: string;
      content: string;
      tool_call_id: string | null;
      tool_name: string | null;
      created_at: Date;
    }>(
      `SELECT id, session_id, role, content, tool_call_id, tool_name, created_at
       FROM messages WHERE session_id = $1 ORDER BY id ASC`,
      [sessionId]
    );

    return res.rows.map((r) => ({
      id: Number(r.id),
      sessionId: r.session_id,
      role: r.role,
      content: r.content,
      toolCallId: r.tool_call_id,
      toolName: r.tool_name,
      createdAt: r.created_at.toISOString()
    }));
  }

  /**
   * Lists recent sessions, optionally filtered by `workspaceRoot`.
   */
  async listSessions(workspaceRoot?: string, limit = 20): Promise<SessionSummary[]> {
    const res = await this.pool.query<{
      id: string;
      title: string | null;
      workspace_root: string;
      provider: string;
      model: string;
      created_at: Date;
      updated_at: Date;
      message_count: string;
    }>(
      `SELECT s.id, s.title, s.workspace_root, s.provider, s.model, s.created_at, s.updated_at,
              COUNT(m.id)::text AS message_count
       FROM sessions s
       LEFT JOIN messages m ON m.session_id = s.id
       WHERE ($1::text IS NULL OR s.workspace_root = $1)
       GROUP BY s.id
       ORDER BY s.updated_at DESC
       LIMIT $2`,
      [workspaceRoot ?? null, limit]
    );

    return res.rows.map((r) => ({
      id: r.id,
      title: r.title,
      workspaceRoot: r.workspace_root,
      provider: r.provider,
      model: r.model,
      createdAt: r.created_at.toISOString(),
      updatedAt: r.updated_at.toISOString(),
      messageCount: Number(r.message_count)
    }));
  }

  /**
   * Records token usage for a turn.
   */
  async recordUsage(input: {
    sessionId: string;
    provider: string;
    model: string;
    usage: TokenUsage;
  }): Promise<void> {
    await this.pool.query(
      `INSERT INTO usage_records (session_id, provider, model, input_tokens, output_tokens)
       VALUES ($1, $2, $3, $4, $5)`,
      [
        input.sessionId,
        input.provider,
        input.model,
        input.usage.inputTokens,
        input.usage.outputTokens
      ]
    );
  }

  /**
   * Aggregates token usage for a session.
   */
  async getUsage(sessionId: string): Promise<SessionUsage> {
    const res = await this.pool.query<{
      input_tokens: string;
      output_tokens: string;
    }>(
      `SELECT COALESCE(SUM(input_tokens), 0)::text AS input_tokens,
              COALESCE(SUM(output_tokens), 0)::text AS output_tokens
       FROM usage_records WHERE session_id = $1`,
      [sessionId]
    );

    const row = res.rows[0];
    return {
      inputTokens: Number(row?.input_tokens ?? 0),
      outputTokens: Number(row?.output_tokens ?? 0),
      estimatedCostUsd: null
    };
  }

  /**
   * Closes the PostgreSQL connection pool.
   */
  async close(): Promise<void> {
    await this.pool.end();
  }
}
