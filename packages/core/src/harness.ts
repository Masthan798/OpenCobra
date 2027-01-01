import { randomUUID } from "node:crypto";
import {
  evaluatePermission,
  type ApprovalHandler
} from "@opencobra/permissions";
import type {
  AgentEvent,
  SessionConfig,
  TokenUsage,
  ToolCall,
  ToolResult
} from "@opencobra/protocol";
import {
  ProviderError,
  type ChatMessage,
  type ProviderRegistry
} from "@opencobra/providers";
import { truncateOutput, type ToolRegistry } from "@opencobra/tools";
import { CheckpointManager } from "./checkpoint.js";
import { compactMessages } from "./compaction.js";
import { loadProjectInstructions } from "./instructions.js";

/**
 * Dependencies required to construct an `AgentHarness`.
 */
export interface AgentHarnessOptions {
  sessionId: string;
  config: SessionConfig;
  providers: ProviderRegistry;
  tools: ToolRegistry;
  approvalHandler?: ApprovalHandler;
  systemPrompt?: string;
  /** When true, project instruction files (OPENCOBRA.md/AGENTS.md) are loaded into the system prompt. */
  loadInstructions?: boolean;
}

const MUTATING_FILE_TOOLS = new Set(["write_file", "edit_file", "delete_file"]);

/**
 * Core OpenCobra agent harness orchestrating the LLM turn loop,
 * permission checks, tool execution, checkpointing, and context compaction.
 */
export class AgentHarness {
  private readonly sessionId: string;
  private readonly config: SessionConfig;
  private readonly providers: ProviderRegistry;
  private readonly tools: ToolRegistry;
  private readonly approvalHandler: ApprovalHandler | undefined;
  private readonly checkpoints: CheckpointManager;
  private readonly history: ChatMessage[] = [];
  /** Cumulative token usage across all turns in this session. */
  private sessionUsage: TokenUsage = { inputTokens: 0, outputTokens: 0 };
  /** Resolves once the async project-instruction load attempt finishes. */
  private instructionsReady: Promise<void>;

  constructor(options: AgentHarnessOptions) {
    this.sessionId = options.sessionId;
    this.config = options.config;
    this.providers = options.providers;
    this.tools = options.tools;
    this.approvalHandler = options.approvalHandler;
    this.checkpoints = new CheckpointManager(options.config.workspaceRoot);

    const basePrompt =
      options.systemPrompt ??
      `You are OpenCobra, an AI coding agent working in "${options.config.workspaceRoot}" on ${process.platform}. Use tools carefully and verify changes.`;

    this.history.push({ role: "system", content: basePrompt });

    if (options.loadInstructions !== false) {
      this.instructionsReady = this.loadInstructionsIntoPrompt().catch(() => {
        // instructions are best-effort; failures are non-fatal
      });
    } else {
      this.instructionsReady = Promise.resolve();
    }
  }

  private async loadInstructionsIntoPrompt(): Promise<void> {
    const instructions = await loadProjectInstructions(this.config.workspaceRoot);
    if (!instructions) return;
    this.history.push({
      role: "system",
      content: `Project instructions from ${instructions.file} — follow these conventions:\n\n${instructions.content}`
    });
  }

  /**
   * Returns the cumulative token usage recorded in this session.
   */
  getSessionUsage(): TokenUsage {
    return { ...this.sessionUsage };
  }

  /**
   * Returns a shallow copy of the current conversation history.
   */
  getHistory(): readonly ChatMessage[] {
    return this.history;
  }

  /**
   * Updates the active model for subsequent turns in this session.
   */
  setModel(model: string): void {
    this.config.model = model;
  }

  /**
   * Compacts older messages in-place and returns before/after counts.
   */
  compactHistory(maxChars = 40_000): { before: number; after: number } {
    const before = this.history.length;
    const compacted = compactMessages(this.history, maxChars);
    this.history.length = 0;
    this.history.push(...compacted);
    return { before, after: this.history.length };
  }

  /**
   * Rolls back all file mutations captured by this harness instance.
   */
  async rollbackCheckpoints(): Promise<string[]> {
    return this.checkpoints.rollback();
  }

  /**
   * Undoes the `count` most recent file mutations captured by this harness.
   */
  async undoLast(count: number): Promise<string[]> {
    return this.checkpoints.undo(count);
  }

  /**
   * Workspace-relative paths with pending checkpoints, oldest first.
   */
  pendingCheckpointFiles(): string[] {
    return this.checkpoints.pendingFiles();
  }

  /**
   * Runs a full agent turn for a user prompt, yielding `AgentEvent`s
   * until the model finishes without tool calls or hits `maxSteps`.
   */
  async *runTurn(
    userPrompt: string,
    signal?: AbortSignal
  ): AsyncIterable<AgentEvent> {
    this.history.push({ role: "user", content: userPrompt });

    const provider = this.providers.get(this.config.provider);
    const toolSpecs = this.tools.list().map((t) => ({
      name: t.name,
      description: t.description,
      parameters: t.jsonSchema
    }));

    const totalUsage: TokenUsage = { inputTokens: 0, outputTokens: 0 };

    for (let step = 0; step < this.config.maxSteps; step += 1) {
      if (signal?.aborted) {
        return;
      }

      // Ensure project instructions (loaded async in constructor) are in place
      // before the first provider call of this turn.
      await this.instructionsReady;

      const compacted = compactMessages(this.history);
      let assistantText = "";
      const toolCalls: ToolCall[] = [];

      try {
        for await (const chunk of provider.streamChat(
          {
            model: this.config.model,
            messages: compacted,
            tools: toolSpecs
          },
          signal
        )) {
          if (chunk.type === "text_delta") {
            assistantText += chunk.delta;
            yield {
              type: "text_delta",
              sessionId: this.sessionId,
              delta: chunk.delta
            };
          } else if (chunk.type === "reasoning_delta") {
            yield {
              type: "reasoning_delta",
              sessionId: this.sessionId,
              delta: chunk.delta
            };
          } else if (chunk.type === "tool_call") {
            toolCalls.push(chunk.toolCall);
            yield {
              type: "tool_call_start",
              sessionId: this.sessionId,
              toolCall: chunk.toolCall
            };
          } else if (chunk.type === "usage") {
            totalUsage.inputTokens += chunk.usage.inputTokens;
            totalUsage.outputTokens += chunk.usage.outputTokens;
          }
        }
      } catch (err) {
        const isProviderErr = err instanceof ProviderError;
        yield {
          type: "error",
          sessionId: this.sessionId,
          code: isProviderErr ? err.code : "HARNESS_ERROR",
          message: err instanceof Error ? err.message : String(err),
          retryable: isProviderErr ? err.retryable : false
        };
        return;
      }

      this.history.push({
        role: "assistant",
        content: assistantText,
        ...(toolCalls.length > 0 ? { toolCalls } : {})
      });

      if (toolCalls.length === 0) {
        this.sessionUsage = {
          inputTokens: this.sessionUsage.inputTokens + totalUsage.inputTokens,
          outputTokens: this.sessionUsage.outputTokens + totalUsage.outputTokens
        };
        yield {
          type: "turn_complete",
          sessionId: this.sessionId,
          usage: totalUsage
        };
        return;
      }

      for (const tc of toolCalls) {
        const toolEvents: AgentEvent[] = [];
        const result = await this.executeToolCall(tc, signal, (ev) =>
          toolEvents.push(ev)
        );
        for (const ev of toolEvents) {
          yield ev;
        }
        yield {
          type: "tool_result",
          sessionId: this.sessionId,
          result
        };
        this.history.push({
          role: "tool",
          toolCallId: tc.id,
          toolName: tc.name,
          content: result.output
        });
      }
    }

    yield {
      type: "error",
      sessionId: this.sessionId,
      code: "MAX_STEPS_REACHED",
      message: `Agent stopped after reaching maxSteps (${this.config.maxSteps}).`,
      retryable: false
    };
  }

  private async executeToolCall(
    toolCall: ToolCall,
    signal: AbortSignal | undefined,
    emit: (event: AgentEvent) => void
  ): Promise<ToolResult> {
    const tool = this.tools.get(toolCall.name);
    if (!tool) {
      return {
        toolCallId: toolCall.id,
        name: toolCall.name,
        ok: false,
        output: `Unknown tool "${toolCall.name}".`,
        truncated: false,
        errorCode: "UNKNOWN_TOOL"
      };
    }

    const parsed = tool.inputSchema.safeParse(toolCall.arguments);
    if (!parsed.success) {
      return {
        toolCallId: toolCall.id,
        name: toolCall.name,
        ok: false,
        output: `Invalid tool arguments: ${parsed.error.message}`,
        truncated: false,
        errorCode: "INVALID_ARGUMENTS"
      };
    }

    const policy = evaluatePermission(
      toolCall,
      tool.riskLevel,
      this.config.permissions
    );

    if (policy.decision === "deny") {
      return {
        toolCallId: toolCall.id,
        name: toolCall.name,
        ok: false,
        output: `Permission denied: ${policy.reason}`,
        truncated: false,
        errorCode: "PERMISSION_DENIED"
      };
    }

    if (policy.decision === "ask") {
      const requestId = randomUUID();
      emit({
        type: "approval_required",
        sessionId: this.sessionId,
        requestId,
        toolCall,
        riskLevel: tool.riskLevel,
        reason: policy.reason
      });

      const approved = this.approvalHandler
        ? await this.approvalHandler({
            requestId,
            toolCall,
            riskLevel: tool.riskLevel,
            reason: policy.reason
          })
        : false;

      if (!approved) {
        return {
          toolCallId: toolCall.id,
          name: toolCall.name,
          ok: false,
          output: "User denied tool execution.",
          truncated: false,
          errorCode: "USER_DENIED"
        };
      }
    }

    if (MUTATING_FILE_TOOLS.has(tool.name)) {
      const targetPath = (parsed.data as { path?: string }).path;
      if (typeof targetPath === "string") {
        await this.checkpoints.capture(targetPath);
      }
    }

    const rawResult = await tool.execute(parsed.data, {
      workspaceRoot: this.config.workspaceRoot,
      ...(signal ? { signal } : {})
    });

    const { text, truncated } = truncateOutput(rawResult.output);
    return {
      toolCallId: toolCall.id,
      name: toolCall.name,
      ok: rawResult.ok,
      output: text,
      truncated,
      ...(rawResult.errorCode ? { errorCode: rawResult.errorCode } : {})
    };
  }
}
