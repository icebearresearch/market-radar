import { z } from 'zod';

export const MINUTE = 60_000;
export const BASELINE_WINDOWS = 20;
export const ruleInputSchema = z.object({
  name: z.string().trim().min(2).max(60),
  symbol: z.string().regex(/^(\*|[A-Z0-9]{2,20}USDT)$/),
  mode: z.enum(['both', 'either', 'price', 'volume']),
  priceMinutes: z.number().int().min(1).max(60),
  volumeMinutes: z.number().int().min(1).max(60),
  pricePercent: z.number().min(0.1).max(1000),
  volumeMultiple: z.number().min(1.1).max(100),
  minQuoteVolume: z.number().min(0).max(1e12),
  minTrades: z.number().int().min(1).max(1e7),
  cooldownMinutes: z.number().int().min(1).max(1440),
  enabled: z.boolean(),
});
export type RuleInput = z.infer<typeof ruleInputSchema>;
export const ruleSchema = ruleInputSchema.extend({ id: z.string(), version: z.number().int(), createdAt: z.number() });
export type Rule = z.infer<typeof ruleSchema>;
export const defaultRule: RuleInput = {
  name: 'Early momentum', symbol: '*', mode: 'both', priceMinutes: 5,
  volumeMinutes: 5, pricePercent: 5, volumeMultiple: 3,
  minQuoteVolume: 100_000, minTrades: 20, cooldownMinutes: 10, enabled: true,
};

export const candleSchema = z.object({
  time: z.number().int(), open: z.number().positive(), high: z.number().positive(),
  low: z.number().positive(), close: z.number().positive(),
  quoteVolume: z.number().nonnegative(), trades: z.number().int().nonnegative(),
});
export type Candle = z.infer<typeof candleSchema>;
const metricSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('ready'), value: z.number().finite() }),
  z.object({ kind: z.literal('unavailable'), reason: z.string() }),
]);
export type Metric = z.infer<typeof metricSchema>;
export const metricsSchema = z.object({
  asOf: z.number(), price: metricSchema, rvol: metricSchema,
  quoteVolume: metricSchema, trades: z.number(), baseline: metricSchema,
  fresh: z.boolean(),
});
export type Metrics = z.infer<typeof metricsSchema>;
export const marketSchema = z.object({
  symbol: z.string(), base: z.string(), name: z.string(), color: z.string(),
  price: z.number().nullable(), updatedAt: z.number(), metrics: metricsSchema,
  candles: z.array(candleSchema),
});
export type Market = z.infer<typeof marketSchema>;
export const alertSchema = z.object({
  id: z.string(), ruleId: z.string(), ruleName: z.string(), ruleVersion: z.number(),
  symbol: z.string(), detectedAt: z.number(), mode: z.enum(['live', 'replay']),
  metrics: metricsSchema, priceMinutes: z.number(), volumeMinutes: z.number(),
});
export type RadarAlert = z.infer<typeof alertSchema>;
export const gnoTokenSchema = z.object({
  id: z.string(), name: z.string(), symbol: z.string(), creator: z.string(),
  createdHeight: z.number(), status: z.string(), raised: z.string(),
  buyers: z.number().nullable(), sourceUrl: z.string(), details: z.string(),
  facts: z.array(z.object({ label: z.string(), value: z.string(), kind: z.enum(['observed', 'unknown', 'attention']) })),
});
export type GnoToken = z.infer<typeof gnoTokenSchema>;
export const gnoSchema = z.object({
  status: z.enum(['loading', 'live', 'error']), message: z.string(),
  height: z.string(), updatedAt: z.number(), chainId: z.string(), tokens: z.array(gnoTokenSchema),
  realm: z.string(), testnetRpc: z.string(),
});
export type GnoState = z.infer<typeof gnoSchema>;
export const snapshotSchema = z.object({
  mode: z.enum(['live', 'replay']), now: z.number(), source: z.string(),
  feed: z.object({ status: z.enum(['connecting', 'live', 'degraded']), message: z.string(), updatedAt: z.number() }),
  markets: z.array(marketSchema), rules: z.array(ruleSchema), alerts: z.array(alertSchema),
  gno: gnoSchema,
});
export type Snapshot = z.infer<typeof snapshotSchema>;
