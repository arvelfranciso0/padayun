import { logger } from "../lib/logger.js";

/**
 * List prices in US dollars per million tokens, for the outbound budget
 * guard (CLAUDE.md §7, layer 3). An estimate to stop runaway spend, not a
 * bill: the Console has the real one. Cache writes are the 5-minute kind,
 * 1.25× input. Update this when a model's price changes or one is added.
 */
type Price = { input: number; output: number; cacheRead: number; cacheWrite: number };

const PRICES: Record<string, Price> = {
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  "claude-opus-5": { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
  "claude-opus-4-8": { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
};

/** For a model not listed above: priced like the dearest one, so the guard errs towards stopping. */
const UNKNOWN: Price = { input: 10, output: 50, cacheRead: 1, cacheWrite: 12.5 };

export type TokenUsage = { inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number };

/** What a call cost, in millionths of a dollar: dollars per million tokens × tokens. */
export function costMicros(model: string, usage: TokenUsage): number {
  const price = PRICES[model];
  if (!price) logger.warn({ model }, "analysis: no list price for this model; counting it at the highest");
  const p = price ?? UNKNOWN;
  return Math.ceil(
    usage.inputTokens * p.input +
      usage.outputTokens * p.output +
      usage.cacheReadTokens * p.cacheRead +
      usage.cacheWriteTokens * p.cacheWrite,
  );
}
