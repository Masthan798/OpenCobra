/**
 * Per-token pricing table (USD). Editable by users at
 * `~/.opencobra/pricing.json` — structure: { "<model>": { input, output } }
 * where rates are USD per 1M tokens.
 */
export interface ModelPricing {
  input: number;
  output: number;
}

export const DEFAULT_PRICING: Record<string, ModelPricing> = {
  "gpt-4o": { input: 2.5, output: 10 },
  "gpt-4o-mini": { input: 0.15, output: 0.6 },
  "gpt-4.1": { input: 2, output: 8 },
  "gpt-4.1-mini": { input: 0.4, output: 1.6 },
  "o3-mini": { input: 1.1, output: 4.4 },
  "claude-sonnet-4-5": { input: 3, output: 15 },
  "claude-haiku-3-5": { input: 0.8, output: 4 },
  "gemini-2.0-flash": { input: 0.1, output: 0.4 },
  "llama3.1": { input: 0, output: 0 }
};

/**
 * Computes the USD cost for token usage, or null when the model is not
 * in the pricing table (never fabricate a cost).
 */
export function estimateCostUsd(
  model: string,
  inputTokens: number,
  outputTokens: number,
  pricing: Record<string, ModelPricing> = DEFAULT_PRICING
): number | null {
  const entry = pricing[model];
  if (!entry) return null;
  return (
    (inputTokens / 1_000_000) * entry.input +
    (outputTokens / 1_000_000) * entry.output
  );
}
