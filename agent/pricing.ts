import type { LanguageModelUsage } from "ai";

// USD per 1M tokens. Cache writes use the 5-minute TTL premium (1.25x input).
// Opus 5.5 and Sonnet 5.5 cache-read prices are published ($0.20); Haiku 5.5 cache read/write
// assume the standard 0.1x / 1.25x multipliers.
const PRICES: Record<string, { input: number; cacheRead: number; cacheWrite: number; output: number }> = {
  "claude-opus-5-5": { input: 4.0, cacheRead: 0.2, cacheWrite: 5.0, output: 20.0 },
  "claude-sonnet-5-5": { input: 2.0, cacheRead: 0.2, cacheWrite: 2.5, output: 10.0 },
  "claude-haiku-5-5": { input: 0.1, cacheRead: 0.01, cacheWrite: 0.125, output: 0.5 },
};

export function tokenBreakdown(usage: LanguageModelUsage) {
  const cacheRead = usage.inputTokenDetails?.cacheReadTokens ?? 0;
  const cacheWrite = usage.inputTokenDetails?.cacheWriteTokens ?? 0;
  const uncached = usage.inputTokenDetails?.noCacheTokens ?? Math.max(0, (usage.inputTokens ?? 0) - cacheRead - cacheWrite);
  return { uncached, cacheRead, cacheWrite, output: usage.outputTokens ?? 0 };
}

export function costUsd(modelId: string, usage: LanguageModelUsage): number {
  const p = PRICES[modelId];
  if (!p) throw new Error(`No price for model ${modelId}; add it to agent/pricing.ts`);
  const t = tokenBreakdown(usage);
  return (t.uncached * p.input + t.cacheRead * p.cacheRead + t.cacheWrite * p.cacheWrite + t.output * p.output) / 1_000_000;
}
