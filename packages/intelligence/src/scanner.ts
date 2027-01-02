import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import {
  IndexSnapshotSchema,
  type FileIndexEntry,
  type IndexSnapshot,
  type ScanResult
} from "./types.js";

/**
 * Directories always excluded from scanning (gitignore-style defaults).
 */
const DEFAULT_EXCLUDE_DIRS = new Set([
  "node_modules",
  "dist",
  "build",
  "out",
  ".git",
  ".opencobra",
  "target",
  ".venv",
  "__pycache__"
]);

/**
 * File extensions never indexed (treated as binary/irrelevant).
 */
const BINARY_EXTENSIONS = new Set([
  ".png", ".jpg", ".jpeg", ".gif", ".bmp", ".ico", ".webp", ".pdf",
  ".zip", ".gz", ".tar", ".7z", ".rar", ".exe", ".dll", ".so", ".dylib",
  ".wasm", ".bin", ".woff", ".woff2", ".ttf", ".otf", ".mp3", ".mp4",
  ".mov", ".avi", ".sqlite", ".db", ".lock"
]);

/**
 * Directory (relative to workspace root) where the index snapshot is stored.
 */
export const INDEX_DIR = ".opencobra";

/** Compute the SHA-256 hex hash of file content. */
export function hashContent(content: string): string {
  return createHash("sha256").update(content, "utf8").digest("hex");
}

/** Normalize a path to forward slashes for cross-platform comparisons. */
export function normalizePath(p: string): string {
  return p.split(path.sep).join("/");
}

/** Detect a binary/ignored extension. */
export function isIgnoredExtension(filePath: string): boolean {
  return BINARY_EXTENSIONS.has(path.extname(filePath).toLowerCase());
}

/** True if the directory should be skipped while walking. */
export function isExcludedDir(dirName: string): boolean {
  return DEFAULT_EXCLUDE_DIRS.has(dirName);
}

/** Resolve the snapshot file location for a workspace root. */
export function snapshotPath(workspaceRoot: string): string {
  return path.join(workspaceRoot, INDEX_DIR, "index.json");
}

/** Load a persisted snapshot, returning an empty snapshot if missing/corrupt. */
export async function loadSnapshot(workspaceRoot: string): Promise<IndexSnapshot> {
  try {
    const raw = await fs.readFile(snapshotPath(workspaceRoot), "utf8");
    return IndexSnapshotSchema.parse(JSON.parse(raw));
  } catch {
    return { version: 1, files: {} };
  }
}

/** Persist the snapshot to `<workspaceRoot>/.opencobra/index.json`. */
export async function saveSnapshot(workspaceRoot: string, snapshot: IndexSnapshot): Promise<void> {
  const target = snapshotPath(workspaceRoot);
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, JSON.stringify(snapshot, null, 2), "utf8");
}

/** Recursively list candidate files (workspace-relative, forward slashes). */
async function walkFiles(root: string, rel = ""): Promise<string[]> {
  const abs = rel === "" ? root : path.join(root, rel);
  let entries: import("node:fs").Dirent[];
  try {
    entries = await fs.readdir(abs, { withFileTypes: true });
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const entry of entries) {
    const relPath = rel === "" ? entry.name : `${rel}/${entry.name}`;
    if (entry.isDirectory()) {
      if (isExcludedDir(entry.name)) continue;
      out.push(...(await walkFiles(root, relPath)));
    } else if (entry.isFile()) {
      if (isIgnoredExtension(entry.name)) continue;
      out.push(relPath);
    }
  }
  return out;
}

/**
 * Incrementally scan the workspace, comparing current file hashes against the
 * persisted snapshot and returning added/changed/removed sets.
 */
export async function scanWorkspace(
  workspaceRoot: string,
  previous?: IndexSnapshot,
  save = true
): Promise<ScanResult> {
  const prev = previous ?? (await loadSnapshot(workspaceRoot));
  const currentFiles = await walkFiles(workspaceRoot);
  const nextFiles: Record<string, FileIndexEntry> = {};
  const added: string[] = [];
  const changed: string[] = [];

  const { languageForFile, extractSymbols } = await import("./parser.js");

  for (const rel of currentFiles) {
    const abs = path.join(workspaceRoot, rel);
    let content: string;
    let stat: import("node:fs").Stats;
    try {
      content = await fs.readFile(abs, "utf8");
      stat = await fs.stat(abs);
    } catch {
      continue;
    }
    if (content.includes("\u0000")) continue; // binary heuristic
    const hash = hashContent(content);
    const old = prev.files[rel];
    if (old === undefined) {
      added.push(rel);
    } else if (old.hash !== hash) {
      changed.push(rel);
    }
    const language = languageForFile(rel);
    const symbolCount = language ? extractSymbols(content, rel, language).length : 0;
    nextFiles[rel] = {
      path: rel,
      mtimeMs: stat.mtimeMs,
      hash,
      language: language ?? "unknown",
      symbolCount
    };
  }

  const removed: string[] = [];
  for (const key of Object.keys(prev.files)) {
    if (nextFiles[key] === undefined) removed.push(key);
  }

  const snapshot: IndexSnapshot = { version: 1, files: nextFiles };
  if (save) await saveSnapshot(workspaceRoot, snapshot);
  return { added, changed, removed, snapshot };
}
