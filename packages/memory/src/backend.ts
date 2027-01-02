import fs from "node:fs/promises";
import path from "node:path";
import type { MemoryRecord } from "./types.js";

const FORMAT_VERSION = 1;

interface MemoryFile {
  formatVersion: number;
  records: MemoryRecord[];
}

/**
 * Storage backend contract for persistent project memory.
 *
 * Backends are responsible only for persistence; scoping, provenance
 * stamping, conflict detection, and supersession live in `MemoryStore`.
 */
export interface MemoryBackend {
  /** Inserts or updates a record by id. */
  upsert(record: MemoryRecord): Promise<void>;
  /** Returns a record by id, or undefined. */
  get(id: string): Promise<MemoryRecord | undefined>;
  /** Returns all stored records. */
  list(): Promise<MemoryRecord[]>;
  /** Returns all records matching the query filter. */
  query(query: {
    scope?: "session" | "project";
    kinds?: string[];
    tags?: string[];
    text?: string;
    limit?: number;
  }): Promise<MemoryRecord[]>;
  /** Deletes a record by id. Returns false when it did not exist. */
  delete(id: string): Promise<boolean>;
  /** Releases backend resources (files, connections). */
  close(): Promise<void>;
}

/** Options for {@link JsonFileBackend}. */
export interface JsonFileBackendOptions {
  /** Directory that will contain the memory JSON file. */
  storageDir: string;
  /** File name inside storageDir. Default `memory.json`. */
  fileName?: string;
  /** When true a corrupted file is renamed aside and recreated. Default true. */
  recoverFromCorruption?: boolean;
}

function matchesQuery(record: MemoryRecord, query: {
  scope?: "session" | "project";
  kinds?: string[];
  tags?: string[];
  text?: string;
}): boolean {
  if (query.scope !== undefined && record.scope !== query.scope) return false;
  if (query.kinds !== undefined && !query.kinds.includes(record.kind)) return false;
  if (query.tags !== undefined && query.tags.length > 0) {
    const lowerTags = new Set(record.tags.map((t) => t.toLowerCase()));
    if (!query.tags.every((t) => lowerTags.has(t.toLowerCase()))) return false;
  }
  if (query.text !== undefined && query.text.length > 0) {
    const needle = query.text.toLowerCase();
    const inTitle = record.title.toLowerCase().includes(needle);
    const inContent = record.content.toLowerCase().includes(needle);
    if (!inTitle && !inContent) return false;
  }
  return true;
}

/**
 * Default JSON-file-backed memory backend.
 *
 * Persists all records in a single `memory.json` under `storageDir`,
 * written atomically (temp file + rename). Corrupted files are renamed
 * aside and the store starts empty, mirroring the `@opencobra/storage`
 * corruption-recovery pattern.
 */
export class JsonFileBackend implements MemoryBackend {
  private readonly filePath: string;
  private readonly recover: boolean;
  /** Corrupt-file events surfaced to callers via warnings. */
  readonly warnings: string[] = [];
  private cache: MemoryFile | undefined;

  constructor(options: JsonFileBackendOptions) {
    this.filePath = path.join(options.storageDir, options.fileName ?? "memory.json");
    this.recover = options.recoverFromCorruption !== false;
  }

  private async load(): Promise<MemoryFile> {
    if (this.cache) return this.cache;
    let raw: string;
    try {
      raw = await fs.readFile(this.filePath, "utf8");
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") {
        this.cache = { formatVersion: FORMAT_VERSION, records: [] };
        return this.cache;
      }
      throw err;
    }
    try {
      const parsed = JSON.parse(raw) as MemoryFile;
      if (parsed.formatVersion !== FORMAT_VERSION || !Array.isArray(parsed.records)) {
        throw new Error(`unsupported memory file format version`);
      }
      this.cache = parsed;
      return parsed;
    } catch (err) {
      if (!this.recover) throw err;
      const backup = `${this.filePath}.corrupt-${Date.now()}`;
      try {
        await fs.rename(this.filePath, backup);
        this.warnings.push(`Corrupted memory file moved to ${backup}.`);
      } catch {
        await fs.rm(this.filePath, { force: true });
        this.warnings.push("Corrupted memory file discarded.");
      }
      this.cache = { formatVersion: FORMAT_VERSION, records: [] };
      return this.cache;
    }
  }

  private async persist(data: MemoryFile): Promise<void> {
    await fs.mkdir(path.dirname(this.filePath), { recursive: true });
    const tmp = `${this.filePath}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(data, null, 2), "utf8");
    await fs.rename(tmp, this.filePath);
    this.cache = data;
  }

  async upsert(record: MemoryRecord): Promise<void> {
    const data = await this.load();
    const index = data.records.findIndex((r) => r.id === record.id);
    if (index >= 0) {
      data.records[index] = record;
    } else {
      data.records.push(record);
    }
    await this.persist(data);
  }

  async get(id: string): Promise<MemoryRecord | undefined> {
    const data = await this.load();
    return data.records.find((r) => r.id === id);
  }

  async list(): Promise<MemoryRecord[]> {
    const data = await this.load();
    return [...data.records];
  }

  async query(query: {
    scope?: "session" | "project";
    kinds?: string[];
    tags?: string[];
    text?: string;
    limit?: number;
  }): Promise<MemoryRecord[]> {
    const data = await this.load();
    const matched = data.records.filter((r) => matchesQuery(r, query));
    return query.limit !== undefined ? matched.slice(0, query.limit) : matched;
  }

  async delete(id: string): Promise<boolean> {
    const data = await this.load();
    const index = data.records.findIndex((r) => r.id === id);
    if (index < 0) return false;
    data.records.splice(index, 1);
    await this.persist(data);
    return true;
  }

  async close(): Promise<void> {
    this.cache = undefined;
  }
}

/** Options for {@link PgVectorBackend}. */
export interface PgVectorBackendOptions {
  /** PostgreSQL connection string. Must be provided for this backend to work. */
  connectionString: string;
  /** Optional table name. Default `memory_records`. */
  tableName?: string;
}

const DEFAULT_TABLE = "memory_records";

const INITIAL_SCHEMA_SQL = (table: string): string => `
CREATE TABLE IF NOT EXISTS ${table} (
  id TEXT PRIMARY KEY,
  scope TEXT NOT NULL,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  tags TEXT[] NOT NULL DEFAULT '{}',
  provenance JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  superseded_by TEXT
);
CREATE INDEX IF NOT EXISTS idx_${table}_scope_kind ON ${table}(scope, kind);
`;

/**
 * EXPERIMENTAL PostgreSQL-backed memory backend.
 *
 * Requires `pg` to be installed by the parent application; the dependency
 * is imported lazily so consumers (and offline tests) that only use the
 * JSON backend never need Postgres or the `pg` package. Pass
 * `connectionString` (typically from `process.env.DATABASE_URL`).
 */
export class PgVectorBackend implements MemoryBackend {
  private readonly connectionString: string;
  private readonly table: string;
  private pool: unknown | undefined;

  constructor(options: PgVectorBackendOptions) {
    this.connectionString = options.connectionString;
    this.table = options.tableName ?? DEFAULT_TABLE;
  }

  /**
   * Lazily loads `pg` and creates a connection pool.
   * Throws a structured error when `pg` is unavailable.
   */
  private async getPool(): Promise<{ query: (sql: string, values?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> , end: () => Promise<void> }> {
    if (this.pool !== undefined) return this.pool as { query: (sql: string, values?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>, end: () => Promise<void> };
    let pgModule: { Pool: new (opts: { connectionString: string }) => { query: (sql: string, values?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>, end: () => Promise<void> } };
    try {
      pgModule = (await import("pg")) as typeof pgModule;
    } catch {
      throw new Error(
        "PgVectorBackend requires the 'pg' package. Install it or use JsonFileBackend."
      );
    }
    const pool = new pgModule.Pool({ connectionString: this.connectionString });
    this.pool = pool;
    return pool;
  }

  /** Runs the idempotent schema migration. */
  async migrate(): Promise<void> {
    const pool = await this.getPool();
    await pool.query(INITIAL_SCHEMA_SQL(this.table));
  }

  async upsert(record: MemoryRecord): Promise<void> {
    const pool = await this.getPool();
    await pool.query(
      `INSERT INTO ${this.table} (id, scope, kind, title, content, tags, provenance, created_at, updated_at, superseded_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
       ON CONFLICT (id) DO UPDATE SET
         title = EXCLUDED.title,
         content = EXCLUDED.content,
         tags = EXCLUDED.tags,
         provenance = EXCLUDED.provenance,
         updated_at = EXCLUDED.updated_at,
         superseded_by = EXCLUDED.superseded_by`,
      [
        record.id,
        record.scope,
        record.kind,
        record.title,
        record.content,
        record.tags,
        JSON.stringify(record.provenance),
        record.createdAt,
        record.updatedAt,
        record.supersededBy ?? null
      ]
    );
  }

  private rowToRecord(row: Record<string, unknown>): MemoryRecord {
    const provenance = row["provenance"] as MemoryRecord["provenance"];
    const supersededBy = row["superseded_by"];
    return {
      id: String(row["id"]),
      scope: row["scope"] as MemoryRecord["scope"],
      kind: row["kind"] as MemoryRecord["kind"],
      title: String(row["title"]),
      content: String(row["content"]),
      tags: (row["tags"] as string[]) ?? [],
      provenance:
        typeof provenance === "string"
          ? (JSON.parse(provenance) as MemoryRecord["provenance"])
          : provenance,
      createdAt: String(row["created_at"]),
      updatedAt: String(row["updated_at"]),
      ...(supersededBy !== null && supersededBy !== undefined
        ? { supersededBy: String(supersededBy) }
        : {})
    };
  }

  async get(id: string): Promise<MemoryRecord | undefined> {
    const pool = await this.getPool();
    const res = await pool.query(
      `SELECT * FROM ${this.table} WHERE id = $1`,
      [id]
    );
    const row = res.rows[0];
    return row !== undefined ? this.rowToRecord(row) : undefined;
  }

  async list(): Promise<MemoryRecord[]> {
    const pool = await this.getPool();
    const res = await pool.query(`SELECT * FROM ${this.table} ORDER BY updated_at DESC`);
    return res.rows.map((r) => this.rowToRecord(r));
  }

  async query(query: {
    scope?: "session" | "project";
    kinds?: string[];
    tags?: string[];
    text?: string;
    limit?: number;
  }): Promise<MemoryRecord[]> {
    const pool = await this.getPool();
    const res = await pool.query(
      `SELECT * FROM ${this.table}
       WHERE ($1::text IS NULL OR scope = $1)
         AND ($2::text[] IS NULL OR kind = ANY($2))
         AND ($3::text[] IS NULL OR tags @> $3)
         AND ($4::text IS NULL OR title ILIKE '%' || $4 || '%' OR content ILIKE '%' || $4 || '%')
       ORDER BY updated_at DESC
       LIMIT COALESCE($5, 100)`,
      [
        query.scope ?? null,
        query.kinds ?? null,
        query.tags ?? null,
        query.text ?? null,
        query.limit ?? null
      ]
    );
    return res.rows.map((r) => this.rowToRecord(r));
  }

  async delete(id: string): Promise<boolean> {
    const pool = await this.getPool();
    const res = await pool.query(`DELETE FROM ${this.table} WHERE id = $1`, [id]);
    const rowCount = (res as { rowCount?: number }).rowCount;
    return rowCount !== undefined ? rowCount > 0 : false;
  }

  async close(): Promise<void> {
    if (this.pool === undefined) return;
    const pool = this.pool as { end: () => Promise<void> };
    this.pool = undefined;
    await pool.end();
  }
}

/** Creates a backend from a DATABASE_URL when available, else a JSON backend. */
export function createBackend(
  options: { storageDir: string; databaseUrl?: string }
): MemoryBackend {
  if (options.databaseUrl !== undefined && options.databaseUrl.length > 0) {
    return new PgVectorBackend({ connectionString: options.databaseUrl });
  }
  return new JsonFileBackend({ storageDir: options.storageDir });
}
