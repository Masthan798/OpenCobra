import fs from "node:fs/promises";
import path from "node:path";
import type { TokenUsage } from "@opencobra/protocol";

/**
 * A stored conversation message row.
 */
export interface StoredMessage {
  id: number;
  sessionId: string;
  role: string;
  content: string;
  toolCallId: string | null;
  toolName: string | null;
  createdAt: string;
}

/**
 * Session metadata summary.
 */
export interface SessionSummary {
  id: string;
  title: string | null;
  workspaceRoot: string;
  provider: string;
  model: string;
  createdAt: string;
  updatedAt: string;
  messageCount: number;
}

/**
 * Token usage aggregated per session, with optional cost estimate.
 */
export interface SessionUsage {
  inputTokens: number;
  outputTokens: number;
  estimatedCostUsd: number | null;
}

/** File snapshot recorded before a mutation, used for `/undo`. */
export interface StoredCheckpoint {
  id: number;
  sessionId: string;
  filePath: string;
  existed: boolean;
  content: string;
  createdAt: string;
}

const FORMAT_VERSION = 1;

interface SessionIndexEntry {
  id: string;
  title: string | null;
  workspaceRoot: string;
  provider: string;
  model: string;
  createdAt: string;
  updatedAt: string;
}

interface SessionFile {
  formatVersion: number;
  session: SessionIndexEntry;
  nextMessageId: number;
  nextCheckpointId: number;
  messages: StoredMessage[];
  usage: Array<{ inputTokens: number; outputTokens: number; createdAt: string }>;
  checkpoints: StoredCheckpoint[];
}

export interface OpenStorageOptions {
  /** Directory that will contain per-session JSON files under `sessions/`. */
  storageDir: string;
  /** When true a corrupted session file is renamed aside and recreated. Default true. */
  recoverFromCorruption?: boolean;
}

/**
 * Result of opening the session store.
 */
export interface OpenStorageResult {
  store: SessionStore | undefined;
  /** Non-fatal problems encountered while opening. */
  warnings: string[];
}

function emptySessionFile(entry: SessionIndexEntry): SessionFile {
  return {
    formatVersion: FORMAT_VERSION,
    session: entry,
    nextMessageId: 1,
    nextCheckpointId: 1,
    messages: [],
    usage: [],
    checkpoints: []
  };
}

/**
 * JSON-file-backed persistent session store for OpenCobra.
 *
 * Layout under `storageDir`:
 * - `sessions/<id>.json` — one file per session (messages, usage, checkpoints)
 *
 * The store is intentionally simple and dependency-free: every mutation
 * rewrites the single session file atomically (write temp + rename).
 */
export class SessionStore {
  private readonly sessionsDir: string;
  private readonly recover: boolean;
  /** In-memory cache of loaded session files keyed by session id. */
  private readonly cache = new Map<string, SessionFile>();
  /** Corrupt files encountered; surfaced once via warnings. */
  readonly warnings: string[] = [];

  constructor(options: OpenStorageOptions) {
    this.sessionsDir = path.join(options.storageDir, "sessions");
    this.recover = options.recoverFromCorruption !== false;
  }

  /**
   * Opens the store, ensuring directories exist. Corruption is detected
   * lazily per session file and handled by renaming the file aside.
   */
  static open(options: OpenStorageOptions): OpenStorageResult {
    const store = new SessionStore(options);
    const warnings: string[] = [...store.warnings];
    return { store, warnings };
  }

  private sessionPath(sessionId: string): string {
    // Session ids are generated UUIDs; sanitize defensively anyway.
    const safe = sessionId.replace(/[^a-zA-Z0-9_-]/g, "_");
    return path.join(this.sessionsDir, `${safe}.json`);
  }

  private async loadSession(sessionId: string): Promise<SessionFile | undefined> {
    const cached = this.cache.get(sessionId);
    if (cached) return cached;

    const file = this.sessionPath(sessionId);
    let raw: string;
    try {
      raw = await fs.readFile(file, "utf8");
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      this.warnings.push(
        `Could not read session file for ${sessionId}: ${err instanceof Error ? err.message : String(err)}`
      );
      return undefined;
    }

    try {
      const parsed = JSON.parse(raw) as SessionFile;
      if (parsed.formatVersion !== FORMAT_VERSION || !parsed.session) {
        throw new Error(`unsupported format version ${parsed.formatVersion}`);
      }
      this.cache.set(sessionId, parsed);
      return parsed;
    } catch (err) {
      if (!this.recover) throw err;
      const backup = `${file}.corrupt-${Date.now()}`;
      try {
        await fs.rename(file, backup);
        this.warnings.push(
          `Corrupted session file for ${sessionId} moved to ${backup}.`
        );
      } catch {
        await fs.rm(file, { force: true });
        this.warnings.push(`Corrupted session file for ${sessionId} discarded.`);
      }
      return undefined;
    }
  }

  private async persist(sessionId: string, data: SessionFile): Promise<void> {
    data.session.updatedAt = new Date().toISOString();
    await fs.mkdir(this.sessionsDir, { recursive: true });
    const file = this.sessionPath(sessionId);
    const tmp = `${file}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(data, null, 2), "utf8");
    await fs.rename(tmp, file);
    this.cache.set(sessionId, data);
  }

  /* ---------------- Sessions ---------------- */

  /**
   * Creates a new session row and returns its id.
   */
  async createSession(input: {
    id: string;
    workspaceRoot: string;
    provider: string;
    model: string;
    title?: string;
  }): Promise<string> {
    const now = new Date().toISOString();
    const entry: SessionIndexEntry = {
      id: input.id,
      title: input.title ?? null,
      workspaceRoot: input.workspaceRoot,
      provider: input.provider,
      model: input.model,
      createdAt: now,
      updatedAt: now
    };
    await this.persist(input.id, emptySessionFile(entry));
    return input.id;
  }

  private async touchSession(sessionId: string, data: SessionFile): Promise<void> {
    await this.persist(sessionId, data);
  }

  /**
   * Renames a session; returns false when the session does not exist.
   */
  async renameSession(sessionId: string, title: string): Promise<boolean> {
    const data = await this.loadSession(sessionId);
    if (!data) return false;
    data.session.title = title;
    await this.touchSession(sessionId, data);
    return true;
  }

  /**
   * Deletes a session file. Returns false when it did not exist.
   */
  async deleteSession(sessionId: string): Promise<boolean> {
    this.cache.delete(sessionId);
    try {
      await fs.rm(this.sessionPath(sessionId), { force: false });
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Lists all sessions, most recently updated first.
   * Optionally filtered by workspace root.
   */
  async listSessions(workspaceRoot?: string): Promise<SessionSummary[]> {
    let entries: string[];
    try {
      entries = await fs.readdir(this.sessionsDir);
    } catch {
      return [];
    }

    const summaries: SessionSummary[] = [];
    for (const name of entries) {
      if (!name.endsWith(".json") || name.includes(".corrupt-")) continue;
      const id = name.slice(0, -".json".length);
      const data = await this.loadSession(id);
      if (!data) continue;
      if (workspaceRoot !== undefined && data.session.workspaceRoot !== workspaceRoot) {
        continue;
      }
      summaries.push({
        id: data.session.id,
        title: data.session.title,
        workspaceRoot: data.session.workspaceRoot,
        provider: data.session.provider,
        model: data.session.model,
        createdAt: data.session.createdAt,
        updatedAt: data.session.updatedAt,
        messageCount: data.messages.length
      });
    }
    summaries.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
    return summaries;
  }

  /**
   * Returns true when the session exists on disk.
   */
  async hasSession(sessionId: string): Promise<boolean> {
    return (await this.loadSession(sessionId)) !== undefined;
  }

  /* ---------------- Messages ---------------- */

  /**
   * Appends a message to a session's conversation history.
   */
  async appendMessage(input: {
    sessionId: string;
    role: string;
    content: string;
    toolCallId?: string;
    toolName?: string;
  }): Promise<number> {
    const data = await this.loadSession(input.sessionId);
    if (!data) throw new Error(`Session "${input.sessionId}" does not exist.`);
    const id = data.nextMessageId;
    data.nextMessageId += 1;
    data.messages.push({
      id,
      sessionId: input.sessionId,
      role: input.role,
      content: input.content,
      toolCallId: input.toolCallId ?? null,
      toolName: input.toolName ?? null,
      createdAt: new Date().toISOString()
    });
    await this.touchSession(input.sessionId, data);
    return id;
  }

  /**
   * Loads a session's full ordered message history.
   */
  async loadMessages(sessionId: string): Promise<StoredMessage[]> {
    const data = await this.loadSession(sessionId);
    return data ? [...data.messages] : [];
  }

  /**
   * Removes every message belonging to a session (used by `/clear`).
   */
  async clearMessages(sessionId: string): Promise<void> {
    const data = await this.loadSession(sessionId);
    if (!data) return;
    data.messages = [];
    await this.touchSession(sessionId, data);
  }

  /* ---------------- Usage ---------------- */

  /**
   * Records token usage for a turn.
   */
  async recordUsage(sessionId: string, usage: TokenUsage): Promise<void> {
    const data = await this.loadSession(sessionId);
    if (!data) return;
    data.usage.push({
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      createdAt: new Date().toISOString()
    });
    await this.touchSession(sessionId, data);
  }

  /**
   * Aggregates token usage for a session, with cost when pricing is given
   * (per-token rates in USD).
   */
  async sessionUsage(
    sessionId: string,
    costPerInputToken = 0,
    costPerOutputToken = 0
  ): Promise<SessionUsage> {
    const data = await this.loadSession(sessionId);
    if (!data) return { inputTokens: 0, outputTokens: 0, estimatedCostUsd: null };
    const inputTokens = data.usage.reduce((s, u) => s + u.inputTokens, 0);
    const outputTokens = data.usage.reduce((s, u) => s + u.outputTokens, 0);
    const hasPricing = costPerInputToken > 0 || costPerOutputToken > 0;
    return {
      inputTokens,
      outputTokens,
      estimatedCostUsd: hasPricing
        ? inputTokens * costPerInputToken + outputTokens * costPerOutputToken
        : null
    };
  }

  /* ---------------- Checkpoints ---------------- */

  /**
   * Persists a file snapshot for a session (pre-mutation backup).
   */
  async saveCheckpoint(input: {
    sessionId: string;
    filePath: string;
    existed: boolean;
    content: string;
  }): Promise<number> {
    const data = await this.loadSession(input.sessionId);
    if (!data) throw new Error(`Session "${input.sessionId}" does not exist.`);
    const id = data.nextCheckpointId;
    data.nextCheckpointId += 1;
    data.checkpoints.push({
      id,
      sessionId: input.sessionId,
      filePath: input.filePath,
      existed: input.existed,
      content: input.content,
      createdAt: new Date().toISOString()
    });
    await this.touchSession(input.sessionId, data);
    return id;
  }

  /**
   * Loads the most recent snapshot for each file in a session.
   */
  async latestCheckpoints(
    sessionId: string
  ): Promise<Array<{ id: number; filePath: string; existed: boolean; content: string }>> {
    const data = await this.loadSession(sessionId);
    if (!data) return [];
    const latest = new Map<string, StoredCheckpoint>();
    for (const cp of data.checkpoints) {
      latest.set(cp.filePath, cp);
    }
    return Array.from(latest.values()).map((cp) => ({
      id: cp.id,
      filePath: cp.filePath,
      existed: cp.existed,
      content: cp.content
    }));
  }

  /**
   * Exports a session as a portable JSON document.
   */
  async exportSession(sessionId: string): Promise<string> {
    const data = await this.loadSession(sessionId);
    if (!data) throw new Error(`Session "${sessionId}" does not exist.`);
    return JSON.stringify(
      {
        session: data.session,
        messages: data.messages,
        usage: data.usage,
        checkpoints: data.checkpoints.map((c) => ({
          ...c,
          content: `[${c.content.length} chars omitted]`
        }))
      },
      null,
      2
    );
  }
}
