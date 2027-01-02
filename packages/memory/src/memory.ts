import { randomUUID } from "node:crypto";
import type { MemoryBackend } from "./backend.js";
import {
  ConflictInfo,
  MemoryQuery,
  MemoryRecord,
  MemoryScope,
  normalizeTitle,
  type RecordResult
} from "./types.js";

/** Input accepted by {@link MemoryStore.record}. */
export interface RecordInput {
  scope: MemoryScope;
  kind: MemoryRecord["kind"];
  title: string;
  content: string;
  tags?: string[];
  /** Provenance overrides; `timestamp` is always stamped automatically. */
  sessionId?: string;
  gitCommit?: string;
  file?: string;
  line?: number;
  /** Overwrite a conflicting record instead of returning a ConflictInfo. */
  force?: boolean;
  /** Explicit record id (used for supersession/replacement flows). */
  id?: string;
}

/** Options for {@link MemoryStore}. */
export interface MemoryStoreOptions {
  /** Session id stamped onto session-scoped provenance records. */
  sessionId?: string;
}

/**
 * Facade over a {@link MemoryBackend} implementing memory policy:
 * session/project scoping, provenance stamping, tag/text search,
 * conflict detection (no silent overwrites of project truth), and
 * record supersession chains.
 */
export class MemoryStore {
  private readonly backend: MemoryBackend;
  private readonly sessionId: string | undefined;

  constructor(backend: MemoryBackend, options: MemoryStoreOptions = {}) {
    this.backend = backend;
    this.sessionId = options.sessionId;
  }

  /**
   * Records a new memory. Returns a ConflictInfo when a record with the
   * same kind and normalized title already exists in the same scope,
   * unless `force` is set, in which case the existing record is
   * superseded by this one.
   */
  async record(input: RecordInput): Promise<RecordResult> {
    const now = new Date().toISOString();
    const existing = await this.findConflict(input.scope, input.kind, input.title);
    const record: MemoryRecord = {
      id: input.id ?? randomUUID(),
      scope: input.scope,
      kind: input.kind,
      title: input.title,
      content: input.content,
      tags: input.tags ?? [],
      provenance: {
        timestamp: now,
        ...(input.sessionId !== undefined ? { sessionId: input.sessionId } : {}),
        ...(input.gitCommit !== undefined ? { gitCommit: input.gitCommit } : {}),
        ...(input.file !== undefined ? { file: input.file } : {}),
        ...(input.line !== undefined ? { line: input.line } : {})
      },
      createdAt: now,
      updatedAt: now
    };

    if (existing !== undefined && existing.id !== record.id) {
      if (input.force !== true) {
        const conflict: ConflictInfo = {
          existingId: existing.id,
          incomingTitle: input.title,
          reason: `An active ${input.kind} record with a matching title already exists in ${input.scope} memory.`
        };
        return { status: "conflict", conflict };
      }
      // Force: mark the existing record superseded by the new one.
      await this.backend.upsert({
        ...existing,
        updatedAt: now,
        supersededBy: record.id
      });
    }

    await this.backend.upsert(record);
    return { status: "recorded", record };
  }

  private async findConflict(
    scope: MemoryScope,
    kind: MemoryRecord["kind"],
    title: string
  ): Promise<MemoryRecord | undefined> {
    const candidates = await this.backend.query({ scope, kinds: [kind] });
    const normalized = normalizeTitle(title);
    return candidates.find(
      (r) => r.supersededBy === undefined && normalizeTitle(r.title) === normalized
    );
  }

  /** Returns a record by id, or undefined. */
  async get(id: string): Promise<MemoryRecord | undefined> {
    return this.backend.get(id);
  }

  /** Lists all records, most recently updated first. */
  async list(scope?: MemoryScope): Promise<MemoryRecord[]> {
    return scope !== undefined ? this.backend.query({ scope }) : this.backend.list();
  }

  /**
   * Queries records by scope, kind, tags (case-insensitive exact match,
   * all tags required), and case-insensitive substring text over title
   * and content. `query` is validated with {@link MemoryQuery}.
   */
  async query(query: MemoryQuery): Promise<MemoryRecord[]> {
    const parsed = MemoryQuery.parse(query);
    // exactOptionalPropertyTypes: drop undefined values before forwarding.
    const filter: Parameters<MemoryBackend["query"]>[0] = {};
    if (parsed.scope !== undefined) filter.scope = parsed.scope;
    if (parsed.kinds !== undefined) filter.kinds = parsed.kinds;
    if (parsed.tags !== undefined) filter.tags = parsed.tags;
    if (parsed.text !== undefined) filter.text = parsed.text;
    if (parsed.limit !== undefined) filter.limit = parsed.limit;
    return this.backend.query(filter);
  }

  /** Deletes a record by id. Returns false when it did not exist. */
  async delete(id: string): Promise<boolean> {
    return this.backend.delete(id);
  }

  /**
   * Marks `oldId` as superseded by `newId`, returning false when either
   * record cannot be found or the chain would be circular.
   */
  async supersede(oldId: string, newId: string): Promise<boolean> {
    if (oldId === newId) return false;
    const oldRecord = await this.backend.get(oldId);
    const newRecord = await this.backend.get(newId);
    if (oldRecord === undefined || newRecord === undefined) return false;
    // Refuse to create a cycle: walk the new record's supersession chain.
    let current: MemoryRecord | undefined = newRecord;
    while (current !== undefined) {
      if (current.id === oldId) return false;
      current =
        current.supersededBy !== undefined
          ? await this.backend.get(current.supersededBy)
          : undefined;
    }
    await this.backend.upsert({
      ...oldRecord,
      updatedAt: new Date().toISOString(),
      supersededBy: newId
    });
    return true;
  }

  /** Releases backend resources. */
  async close(): Promise<void> {
    await this.backend.close();
  }
}
