import type { ModelPrice } from "./model-gateway/policy.js";

/**
 * Anthropic list prices (first-party API, December 2026), micro-USD per
 * million tokens. Used to account spend against the database budget; they do
 * not authorise anything. MODEL_GATEWAY_PRICES_JSON overrides them. A model
 * missing here is refused.
 */
export const DEFAULT_MODEL_PRICES: Record<string, ModelPrice> = {
  "claude-opus-5-5": { inputMicrosPerMTok: 4_000_000, outputMicrosPerMTok: 20_000_000, cacheWriteMicrosPerMTok: 5_000_000, cacheReadMicrosPerMTok: 200_000 },
  "claude-sonnet-5-5": { inputMicrosPerMTok: 2_000_000, outputMicrosPerMTok: 10_000_000, cacheWriteMicrosPerMTok: 2_500_000, cacheReadMicrosPerMTok: 100_000 },
  // Server-side fallback targets ("default" routing): billed at their own rates.
  "claude-opus-5": { inputMicrosPerMTok: 5_000_000, outputMicrosPerMTok: 25_000_000 },
  "claude-opus-4-8": { inputMicrosPerMTok: 5_000_000, outputMicrosPerMTok: 25_000_000 },
  "claude-sonnet-5": { inputMicrosPerMTok: 2_000_000, outputMicrosPerMTok: 10_000_000 },
  // Haiku 5.5 doubles above 100K input tokens; the higher rate is used as the bound.
  "claude-haiku-5-5": { inputMicrosPerMTok: 500_000, outputMicrosPerMTok: 2_500_000 },
};

/** Cost of one call's usage at a price (rounded up). */
export function usageCostMicros(price: ModelPrice, u: { inputTokens: number; outputTokens: number; cacheWriteTokens?: number; cacheReadTokens?: number }): number {
  const write = price.cacheWriteMicrosPerMTok ?? price.inputMicrosPerMTok * 1.25;
  const read = price.cacheReadMicrosPerMTok ?? price.inputMicrosPerMTok * 0.1;
  return Math.ceil((u.inputTokens * price.inputMicrosPerMTok + u.outputTokens * price.outputMicrosPerMTok + (u.cacheWriteTokens ?? 0) * write + (u.cacheReadTokens ?? 0) * read) / 1_000_000);
}
