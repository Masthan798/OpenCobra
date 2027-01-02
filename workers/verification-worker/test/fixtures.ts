import path from "node:path";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";

/**
 * Creates a tiny workspace fixture for the worker test.
 */
export function createWorkerFixture(scriptExitCode: number): string {
  const root = mkdtempSync(path.join(tmpdir(), "oc-verify-worker-"));
  writeFileSync(
    path.join(root, "package.json"),
    JSON.stringify({
      name: "fixture",
      private: true,
      type: "module",
      scripts: {
        test: `node -e "process.exit(${scriptExitCode})"`
      }
    })
  );
  return root;
}

/** Removes a fixture workspace. */
export function disposeWorkerFixture(root: string): void {
  rmSync(root, { recursive: true, force: true });
}
