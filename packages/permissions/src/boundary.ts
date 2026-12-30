import fs from "node:fs";
import path from "node:path";

/**
 * Error thrown when a tool attempts to access a path outside the workspace root.
 */
export class WorkspaceBoundaryError extends Error {
  readonly code = "WORKSPACE_BOUNDARY_VIOLATION";
  readonly targetPath: string;
  readonly workspaceRoot: string;

  constructor(targetPath: string, workspaceRoot: string) {
    super(
      `Access denied: "${targetPath}" resolves outside workspace root "${workspaceRoot}".`
    );
    this.name = "WorkspaceBoundaryError";
    this.targetPath = targetPath;
    this.workspaceRoot = workspaceRoot;
  }
}

function normalizeForCompare(p: string): string {
  const resolved = path.resolve(p);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

function resolveExistingAncestor(targetPath: string): string {
  const resolved = path.resolve(targetPath);
  if (fs.existsSync(resolved)) {
    return fs.realpathSync(resolved);
  }
  const parent = path.dirname(resolved);
  if (parent === resolved) {
    return resolved;
  }
  const realParent = resolveExistingAncestor(parent);
  return path.join(realParent, path.basename(resolved));
}

/**
 * Resolves `targetPath` relative to `workspaceRoot` and ensures it does not
 * escape the workspace via `..` traversal or symlinks.
 */
export function assertWithinWorkspace(
  targetPath: string,
  workspaceRoot: string
): string {
  const realRoot = fs.existsSync(workspaceRoot)
    ? fs.realpathSync(workspaceRoot)
    : path.resolve(workspaceRoot);

  const candidate = path.isAbsolute(targetPath)
    ? targetPath
    : path.resolve(realRoot, targetPath);

  const realTarget = resolveExistingAncestor(candidate);
  const normRoot = normalizeForCompare(realRoot);
  const normTarget = normalizeForCompare(realTarget);

  const relative = path.relative(normRoot, normTarget);
  const isOutside =
    relative.startsWith("..") || path.isAbsolute(relative);

  if (isOutside) {
    throw new WorkspaceBoundaryError(realTarget, realRoot);
  }

  return realTarget;
}
