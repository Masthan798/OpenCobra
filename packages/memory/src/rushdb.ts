import type { MemoryBackend } from "./backend.js";
import { MemoryRecord } from "./types.js";

/**
 * Options for {@link RushDbBackend}.
 */
export interface RushDbBackendOptions {
  /** RushDB engine base URL (e.g. `http://127.0.0.1:3000` or RushDB Cloud). */
  engineUrl: string;
  /** Bearer token (`local-token` for local `rushdb up`, or Cloud API key). */
  token: string;
  /** Record label used in RushDB. Default `"MEMORY_RECORD"`. */
  label?: string;
  /** Optional custom fetch implementation (useful for tests or edge runtimes). */
  fetch?: typeof globalThis.fetch;
}

interface RushDbRecordPayload {
  __id?: string;
  data?: Record<string, unknown>;
}

interface RushDbFindResponse {
  data?: RushDbRecordPayload[];
}

function normalizeBaseUrl(url: string): string {
  return url.replace(/\/+$/, "");
}

function recordToProperties(record: MemoryRecord): Record<string, unknown> {
  return {
    memoryId: record.id,
    scope: record.scope,
    kind: record.kind,
    title: record.title,
    content: record.content,
    tags: record.tags,
    provenanceSessionId: record.provenance.sessionId ?? null,
    provenanceGitCommit: record.provenance.gitCommit ?? null,
    provenanceFile: record.provenance.file ?? null,
    provenanceLine: record.provenance.line ?? null,
    provenanceTimestamp: record.provenance.timestamp,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    supersededBy: record.supersededBy ?? null
  };
}

function propertiesToRecord(props: Record<string, unknown>): MemoryRecord | undefined {
  const candidate = {
    id: props.memoryId,
    scope: props.scope,
    kind: props.kind,
    title: props.title,
    content: props.content,
    tags: Array.isArray(props.tags) ? props.tags : [],
    provenance: {
      ...(typeof props.provenanceSessionId === "string"
        ? { sessionId: props.provenanceSessionId }
        : {}),
      ...(typeof props.provenanceGitCommit === "string"
        ? { gitCommit: props.provenanceGitCommit }
        : {}),
      ...(typeof props.provenanceFile === "string"
        ? { file: props.provenanceFile }
        : {}),
      ...(typeof props.provenanceLine === "number"
        ? { line: props.provenanceLine }
        : {}),
      timestamp:
        typeof props.provenanceTimestamp === "string"
          ? props.provenanceTimestamp
          : String(props.createdAt ?? new Date().toISOString())
    },
    createdAt: props.createdAt,
    updatedAt: props.updatedAt,
    ...(typeof props.supersededBy === "string" ? { supersededBy: props.supersededBy } : {})
  };
  const parsed = MemoryRecord.safeParse(candidate);
  return parsed.success ? parsed.data : undefined;
}

/**
 * RushDB-backed {@link MemoryBackend} using RushDB's HTTP API.
 *
 * Stores each `MemoryRecord` as a typed graph node (`MEMORY_RECORD` by default)
 * with live schema catalog indexing for labels, properties, and values.
 */
export class RushDbBackend implements MemoryBackend {
  private readonly baseUrl: string;
  private readonly token: string;
  private readonly label: string;
  private readonly fetchImpl: typeof globalThis.fetch;

  constructor(options: RushDbBackendOptions) {
    this.baseUrl = normalizeBaseUrl(options.engineUrl);
    this.token = options.token;
    this.label = options.label ?? "MEMORY_RECORD";
    this.fetchImpl = options.fetch ?? globalThis.fetch;
  }

  private async request<T>(method: string, route: string, body?: unknown): Promise<T> {
    const res = await this.fetchImpl(`${this.baseUrl}${route}`, {
      method,
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${this.token}`
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {})
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      throw new Error(
        `RushDB ${method} ${route} failed (${res.status})${detail ? `: ${detail.slice(0, 200)}` : ""}`
      );
    }
    return (await res.json()) as T;
  }

  private async findRaw(where: Record<string, unknown>, limit?: number): Promise<RushDbRecordPayload[]> {
    const res = await this.request<RushDbFindResponse>("POST", "/api/v1/records/find", {
      labels: [this.label],
      where,
      ...(limit !== undefined ? { limit } : {})
    });
    return Array.isArray(res.data) ? res.data : [];
  }

  /**
   * Inserts or updates a memory record by `record.id`.
   */
  async upsert(record: MemoryRecord): Promise<void> {
    const existing = await this.findRaw({ memoryId: record.id }, 1);
    const props = recordToProperties(record);
    const internalId = existing[0]?.__id;
    if (internalId) {
      await this.request("PUT", `/api/v1/records/${encodeURIComponent(internalId)}`, {
        label: this.label,
        data: props
      });
      return;
    }
    await this.request("POST", "/api/v1/records", {
      label: this.label,
      data: props
    });
  }

  /**
   * Returns a single memory record by `id`, or `undefined`.
   */
  async get(id: string): Promise<MemoryRecord | undefined> {
    const rows = await this.findRaw({ memoryId: id }, 1);
    const data = rows[0]?.data;
    return data ? propertiesToRecord(data) : undefined;
  }

  /**
   * Lists all stored memory records.
   */
  async list(): Promise<MemoryRecord[]> {
    const rows = await this.findRaw({});
    const out: MemoryRecord[] = [];
    for (const row of rows) {
      if (!row.data) continue;
      const parsed = propertiesToRecord(row.data);
      if (parsed) out.push(parsed);
    }
    return out;
  }

  /**
   * Queries memory records by scope, kinds, tags, and substring text.
   */
  async query(query: {
    scope?: "session" | "project";
    kinds?: string[];
    tags?: string[];
    text?: string;
    limit?: number;
  }): Promise<MemoryRecord[]> {
    const where: Record<string, unknown> = {};
    if (query.scope !== undefined) where.scope = query.scope;
    if (query.kinds !== undefined && query.kinds.length > 0) {
      where.kind = { $in: query.kinds };
    }
    const rows = await this.findRaw(where);
    const out: MemoryRecord[] = [];
    for (const row of rows) {
      if (!row.data) continue;
      const rec = propertiesToRecord(row.data);
      if (!rec) continue;
      if (query.tags && query.tags.length > 0) {
        const lower = new Set(rec.tags.map((t) => t.toLowerCase()));
        if (!query.tags.every((t) => lower.has(t.toLowerCase()))) continue;
      }
      if (query.text && query.text.length > 0) {
        const needle = query.text.toLowerCase();
        if (
          !rec.title.toLowerCase().includes(needle) &&
          !rec.content.toLowerCase().includes(needle)
        ) {
          continue;
        }
      }
      out.push(rec);
    }
    return query.limit !== undefined ? out.slice(0, query.limit) : out;
  }

  /**
   * Deletes a memory record by `id`. Returns `false` if it did not exist.
   */
  async delete(id: string): Promise<boolean> {
    const rows = await this.findRaw({ memoryId: id }, 1);
    const internalId = rows[0]?.__id;
    if (!internalId) return false;
    await this.request("DELETE", `/api/v1/records/${encodeURIComponent(internalId)}`);
    return true;
  }

  /**
   * Fetches RushDB's live schema catalog as markdown for agent query planning.
   */
  async getSchemaMarkdown(labels?: string[]): Promise<string> {
    const res = await this.request<{ data?: string }>("POST", "/api/v1/ai/schema-markdown", {
      ...(labels && labels.length > 0 ? { labels } : {})
    });
    return typeof res.data === "string" ? res.data : "";
  }

  /**
   * No-op for stateless HTTP client; satisfies `MemoryBackend`.
   */
  async close(): Promise<void> {
    // HTTP client holds no persistent socket pool
  }
}
