import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { CommandSpec, VerificationLevel } from "../src/index.js";

/**
 * Creates a tiny fixture workspace with a package.json and (optionally) a
 * pnpm lockfile marker, so package-manager detection has something to find.
 */
export function createFixtureWorkspace(lockfile = true): string {
  const root = mkdtempSync(path.join(tmpdir(), "oc-verification-"));
  writeFileSync(
    path.join(root, "package.json"),
    JSON.stringify({ name: "fixture", private: true, type: "module", scripts: {} })
  );
  if (lockfile) writeFileSync(path.join(root, "pnpm-lock.yaml"), "lockfileVersion: 9\n");
  return root;
}

/** Removes a fixture workspace, ignoring errors. */
export function disposeFixtureWorkspace(root: string): void {
  rmSync(root, { recursive: true, force: true });
}

/**
 * Builds a CommandSpec that runs a small inline Node script (fully
 * cross-platform: uses process.execPath, no shell).
 */
export function nodeCommand(script: string, timeoutMs?: number): CommandSpec {
  return {
    argv: [process.execPath, "-e", script],
    ...(timeoutMs !== undefined ? { timeoutMs } : {})
  };
}

/** Registry override where each provided level runs the given inline script. */
export function overrideRegistry(
  specs: Partial<Record<VerificationLevel, CommandSpec>>
): Partial<Record<VerificationLevel, CommandSpec>> {
  return specs;
}
