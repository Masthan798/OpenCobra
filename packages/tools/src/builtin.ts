import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import {
  assertWithinWorkspace,
  WorkspaceBoundaryError
} from "@opencobra/permissions";
import { z } from "zod";
import {
  ToolRegistry,
  type ToolDefinition,
  type ToolExecutionOutput
} from "./types.js";

function formatToolError(err: unknown): ToolExecutionOutput {
  if (err instanceof WorkspaceBoundaryError) {
    return { ok: false, output: err.message, errorCode: err.code };
  }
  const message = err instanceof Error ? err.message : String(err);
  return { ok: false, output: message, errorCode: "TOOL_EXECUTION_ERROR" };
}

const ReadFileSchema = z.object({
  path: z.string().min(1),
  startLine: z.number().int().positive().optional(),
  endLine: z.number().int().positive().optional()
});

export const readFileTool: ToolDefinition<typeof ReadFileSchema> = {
  name: "read_file",
  description: "Read a file inside the workspace with optional 1-based line range.",
  riskLevel: "read",
  inputSchema: ReadFileSchema,
  jsonSchema: {
    type: "object",
    properties: {
      path: { type: "string", description: "Path relative to workspace root" },
      startLine: { type: "integer", description: "1-based start line" },
      endLine: { type: "integer", description: "1-based end line (inclusive)" }
    },
    required: ["path"]
  },
  async execute(input, ctx) {
    try {
      const target = assertWithinWorkspace(input.path, ctx.workspaceRoot);
      const raw = await fs.readFile(target, "utf8");
      const lines = raw.split(/\r?\n/);
      const start = Math.max(1, input.startLine ?? 1);
      const end = Math.min(lines.length, input.endLine ?? lines.length);
      const slice = lines
        .slice(start - 1, end)
        .map((line, idx) => `${start + idx}: ${line}`)
        .join("\n");
      return { ok: true, output: slice };
    } catch (err) {
      return formatToolError(err);
    }
  }
};

const WriteFileSchema = z.object({
  path: z.string().min(1),
  content: z.string()
});

export const writeFileTool: ToolDefinition<typeof WriteFileSchema> = {
  name: "write_file",
  description: "Create or overwrite a file inside the workspace.",
  riskLevel: "write",
  inputSchema: WriteFileSchema,
  jsonSchema: {
    type: "object",
    properties: {
      path: { type: "string", description: "Path relative to workspace root" },
      content: { type: "string", description: "Full file content" }
    },
    required: ["path", "content"]
  },
  async execute(input, ctx) {
    try {
      const target = assertWithinWorkspace(input.path, ctx.workspaceRoot);
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(target, input.content, "utf8");
      return { ok: true, output: `Wrote ${input.path}` };
    } catch (err) {
      return formatToolError(err);
    }
  }
};

const EditFileSchema = z.object({
  path: z.string().min(1),
  target: z.string().min(1),
  replacement: z.string()
});

export const editFileTool: ToolDefinition<typeof EditFileSchema> = {
  name: "edit_file",
  description: "Replace an exact unique text block in a workspace file.",
  riskLevel: "write",
  inputSchema: EditFileSchema,
  jsonSchema: {
    type: "object",
    properties: {
      path: { type: "string" },
      target: { type: "string" },
      replacement: { type: "string" }
    },
    required: ["path", "target", "replacement"]
  },
  async execute(input, ctx) {
    try {
      const targetPath = assertWithinWorkspace(input.path, ctx.workspaceRoot);
      const original = await fs.readFile(targetPath, "utf8");
      const firstIdx = original.indexOf(input.target);
      if (firstIdx === -1) {
        return {
          ok: false,
          output: `Target text not found in ${input.path}.`,
          errorCode: "TARGET_NOT_FOUND"
        };
      }
      if (original.indexOf(input.target, firstIdx + 1) !== -1) {
        return {
          ok: false,
          output: `Target text appears multiple times in ${input.path}; provide more context.`,
          errorCode: "TARGET_AMBIGUOUS"
        };
      }
      const updated =
        original.slice(0, firstIdx) +
        input.replacement +
        original.slice(firstIdx + input.target.length);
      await fs.writeFile(targetPath, updated, "utf8");
      return { ok: true, output: `Edited ${input.path}` };
    } catch (err) {
      return formatToolError(err);
    }
  }
};

const GlobSchema = z.object({
  directory: z.string().default("."),
  extension: z.string().optional(),
  maxResults: z.number().int().positive().max(500).default(200)
});

const IGNORED_DIRS = new Set(["node_modules", ".git", "dist", "target", ".turbo"]);

export const globTool: ToolDefinition<typeof GlobSchema> = {
  name: "glob",
  description: "List files inside a workspace directory recursively.",
  riskLevel: "read",
  inputSchema: GlobSchema,
  jsonSchema: {
    type: "object",
    properties: {
      directory: { type: "string", description: "Relative directory path" },
      extension: { type: "string", description: "Optional extension filter (e.g. .ts)" },
      maxResults: { type: "integer", description: "Maximum files to return" }
    }
  },
  async execute(input, ctx) {
    try {
      const baseDir = assertWithinWorkspace(input.directory, ctx.workspaceRoot);
      const results: string[] = [];

      async function walk(dir: string): Promise<void> {
        if (results.length >= input.maxResults) return;
        const entries = await fs.readdir(dir, { withFileTypes: true });
        for (const entry of entries) {
          if (results.length >= input.maxResults) break;
          if (entry.isDirectory()) {
            if (!IGNORED_DIRS.has(entry.name)) {
              await walk(path.join(dir, entry.name));
            }
            continue;
          }
          if (input.extension && !entry.name.endsWith(input.extension)) {
            continue;
          }
          const rel = path
            .relative(ctx.workspaceRoot, path.join(dir, entry.name))
            .replace(/\\/g, "/");
          results.push(rel);
        }
      }

      await walk(baseDir);
      return { ok: true, output: results.join("\n") };
    } catch (err) {
      return formatToolError(err);
    }
  }
};

const ShellSchema = z.object({
  command: z.string().min(1),
  timeoutMs: z.number().int().positive().max(300_000).default(30_000)
});

export const shellTool: ToolDefinition<typeof ShellSchema> = {
  name: "shell",
  description: "Execute a shell command in the workspace root (PowerShell on Windows, zsh/sh on macOS/Linux).",
  riskLevel: "execute",
  inputSchema: ShellSchema,
  jsonSchema: {
    type: "object",
    properties: {
      command: { type: "string" },
      timeoutMs: { type: "integer" }
    },
    required: ["command"]
  },
  async execute(input, ctx) {
    const isWin = process.platform === "win32";
    const shellBin = isWin ? "powershell.exe" : process.env.SHELL || "/bin/sh";
    const shellArgs = isWin
      ? ["-NoProfile", "-NonInteractive", "-Command", input.command]
      : ["-c", input.command];

    return new Promise<ToolExecutionOutput>((resolve) => {
      const child = spawn(shellBin, shellArgs, {
        cwd: ctx.workspaceRoot,
        windowsHide: true
      });

      let stdout = "";
      let stderr = "";
      let timedOut = false;

      const timer = setTimeout(() => {
        timedOut = true;
        child.kill();
      }, input.timeoutMs);

      const onAbort = () => {
        child.kill();
      };
      ctx.signal?.addEventListener("abort", onAbort, { once: true });

      child.stdout.on("data", (chunk: Buffer) => {
        stdout += chunk.toString("utf8");
      });
      child.stderr.on("data", (chunk: Buffer) => {
        stderr += chunk.toString("utf8");
      });

      child.on("close", (code) => {
        clearTimeout(timer);
        ctx.signal?.removeEventListener("abort", onAbort);

        const combined = [stdout, stderr].filter(Boolean).join("\n").trim();
        if (timedOut) {
          resolve({
            ok: false,
            output: `Command timed out after ${input.timeoutMs}ms.\n${combined}`,
            errorCode: "TIMEOUT"
          });
          return;
        }
        resolve({
          ok: code === 0,
          output: combined || `(exit code ${code ?? 0})`,
          ...(code === 0 ? {} : { errorCode: `EXIT_${code ?? 1}` })
        });
      });

      child.on("error", (err) => {
        clearTimeout(timer);
        ctx.signal?.removeEventListener("abort", onAbort);
        resolve({
          ok: false,
          output: err.message,
          errorCode: "SPAWN_ERROR"
        });
      });
    });
  }
};

/**
 * Creates a `ToolRegistry` pre-populated with OpenCobra's built-in coding tools.
 */
export function createDefaultToolRegistry(): ToolRegistry {
  const registry = new ToolRegistry();
  registry.register(readFileTool);
  registry.register(writeFileTool);
  registry.register(editFileTool);
  registry.register(globTool);
  registry.register(shellTool);
  return registry;
}
