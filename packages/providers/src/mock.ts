import type { ProviderId } from "@opencobra/protocol";
import type {
  ChatRequest,
  NormalizedStreamChunk,
  ProviderAdapter
} from "./types.js";

/**
 * Deterministic mock provider for unit and harness integration tests.
 */
export class MockProvider implements ProviderAdapter {
  readonly id: ProviderId;
  private readonly turns: NormalizedStreamChunk[][];
  private turnIndex = 0;

  constructor(turns: NormalizedStreamChunk[][], id: ProviderId = "openai") {
    this.turns = turns;
    this.id = id;
  }

  async *streamChat(
    _request: ChatRequest,
    signal?: AbortSignal
  ): AsyncIterable<NormalizedStreamChunk> {
    const chunks = this.turns[this.turnIndex] ?? [];
    this.turnIndex += 1;

    for (const chunk of chunks) {
      if (signal?.aborted) {
        return;
      }
      yield chunk;
    }
  }
}
