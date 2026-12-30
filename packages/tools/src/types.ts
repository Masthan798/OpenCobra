import type { ToolRiskLevel } from "@opencobra/protocol";
import type { z } from "zod";

/**
 * Execution context passed to every tool invocation.
 */
export interface ToolContext {
  workspaceRoot: string;
  signal?: AbortSignal;
}

/**
 * Result returned by a tool's `execute` handler before wrapping in `ToolResult`.
 */
export interface ToolExecutionOutput {
  ok: boolean;
  output: string;
  errorCode?: string;
}

/**
 * Definition of an executable coding-agent tool.
 */
export interface ToolDefinition<TSchema extends z.ZodTypeAny = z.ZodTypeAny> {
  name: string;
  description: string;
  riskLevel: ToolRiskLevel;
  inputSchema: TSchema;
  jsonSchema: Record<string, unknown>;
  execute(
    input: z.infer<TSchema>,
    ctx: ToolContext
  ): Promise<ToolExecutionOutput>;
}

const MAX_OUTPUT_CHARS = 32_000;

/**
 * Truncates oversized tool outputs so they do not blow up the model context window.
 */
export function truncateOutput(output: string): {
  text: string;
  truncated: boolean;
} {
  if (output.length <= MAX_OUTPUT_CHARS) {
    return { text: output, truncated: false };
  }
  const omitted = output.length - MAX_OUTPUT_CHARS;
  return {
    text: `${output.slice(0, MAX_OUTPUT_CHARS)}\n\n...[truncated ${omitted} characters]`,
    truncated: true
  };
}

/**
 * Registry of tools available to the agent harness.
 */
export class ToolRegistry {
  private readonly tools = new Map<string, ToolDefinition>();

  register<TSchema extends z.ZodTypeAny>(tool: ToolDefinition<TSchema>): void {
    this.tools.set(tool.name, tool as unknown as ToolDefinition);
  }

  get(name: string): ToolDefinition | undefined {
    return this.tools.get(name);
  }

  list(): ToolDefinition[] {
    return Array.from(this.tools.values());
  }
}
