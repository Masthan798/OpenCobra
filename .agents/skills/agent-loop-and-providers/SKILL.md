---
name: agent-loop-and-providers
description: Build and maintain the OpenCobra core agent turn loop, streaming LLM provider adapters (Anthropic, OpenAI, Gemini, Ollama), tool-call orchestration, and automatic context compaction.
---

# Agent Loop & LLM Providers Skill

Use this skill when implementing `packages/core` and `packages/providers`.

## 1. Core Agent Loop Architecture

The agent loop in `packages/core` must be a deterministic, event-driven state machine:

1. **Session & Context Assembly**:
   - Load system prompt, hierarchical `AGENTS.md` rules, active `SKILL.md` instructions, conversation history from `packages/storage`, and enabled tool schemas.
2. **Turn Execution (`runTurn`)**:
   - Stream response chunks from the active `ProviderAdapter`.
   - Emit typed `AgentEvent`s (`text_delta`, `reasoning_delta`, `tool_call_start`, `tool_call_delta`, `approval_required`, `tool_result`, `turn_complete`, `error`).
   - Support `AbortSignal` so the user can cancel mid-stream from either CLI or Desktop.
3. **Tool-Call Cycle**:
   - When the model returns tool calls, validate inputs via `zod`, run through `packages/permissions`, execute via `packages/tools`, persist results, and continue the loop until no tool calls remain or max-steps is reached.
4. **Context Compaction**:
   - Track input/output/cached tokens per turn.
   - When approaching the model's context threshold (e.g., 80%), compact older tool outputs and summarize earlier turns while preserving recent messages and active file state.

## 2. Provider Adapter Contract (`packages/providers`)

All providers MUST implement a single normalized `ProviderAdapter` interface:
- `streamChat(request, signal) -> AsyncIterable<NormalizedStreamChunk>`
- Normalize:
  - Text deltas and thinking/reasoning blocks
  - Incremental tool-call arguments (JSON chunk assembly)
  - Token usage (`inputTokens`, `outputTokens`, `cacheReadTokens`, `cacheWriteTokens`)
  - Errors (`RateLimitError`, `AuthError`, `ContextLengthError`, `NetworkError`) with retryability flags.
- Implement exponential backoff with jitter for transient `429` / `5xx` errors.

## 3. Verification

- Write unit tests with mocked SSE/HTTP streams verifying:
  - Multi-tool-call streaming assembly
  - Mid-turn `AbortSignal` cancellation
  - Context compaction trigger and summary preservation
  - Provider error normalization
