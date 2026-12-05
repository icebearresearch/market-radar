import { z } from 'zod';
import { ruleSchema, candleSchema } from './model.js';

export const ONYX_RPC = 'https://rpc.onyx.testnets.gno.land';
export const ONYX_REALM = 'gno.land/r/g1cuamdtv2hqd573gkdd7uc638sm83a333jh8hu7/market_radar_v1';
export const realmUrl = `https://onyx.testnets.gno.land/${ONYX_REALM.replace('gno.land/', '')}`;
export const addressSchema = z.string().regex(/^g1[023456789acdefghjklmnpqrstuvwxyz]{38}$/);
export const hashSchema = z.string().regex(/^[a-fA-F0-9]{64}$/).transform(v => v.toLowerCase());
export const bindingSchema = z.object({
  id: z.string(), localRuleId: z.string(), localVersion: z.number().int(),
  wallet: addressSchema, reporter: addressSchema, market: z.string(), priceScale: z.number().int().positive(),
  chainRuleId: z.number().int().nonnegative(), chainVersion: z.literal(1), txHash: hashSchema,
  rule: ruleSchema, enabled: z.boolean(), createdAt: z.number(),
});
export type Binding = z.infer<typeof bindingSchema>;
export const evidenceSchema = z.object({
  source: z.literal('Binance Spot public klines'), symbol: z.string(), interval: z.literal('1m'),
  observedAt: z.number(), priceScale: z.number(), quoteScale: z.literal(1),
  rule: ruleSchema, candles: z.array(candleSchema),
  args: z.array(z.string()).length(9),
});
export type Evidence = z.infer<typeof evidenceSchema>;
export const publicationSchema = z.object({
  id: z.string(), bindingId: z.string(), symbol: z.string(), ruleName: z.string(), observedAt: z.number(),
  status: z.enum(['queued','submitted','confirmed','failed','expired','cancelled']),
  evidenceHash: hashSchema, txHash: z.string(), receiptId: z.number().int().nullable(),
  error: z.string(), createdAt: z.number(),
});
export type Publication = z.infer<typeof publicationSchema>;
export const reportingStatusSchema = z.object({
  available: z.boolean(), address: z.string(), balance: z.string(), error: z.string(),
  dailyLimit: z.number(), dailyUsed: z.number(), bindings: z.array(bindingSchema), publications: z.array(publicationSchema),
});
export type ReportingStatus = z.infer<typeof reportingStatusSchema>;

export function ruleArgs(rule: Binding['rule'], reporter: string, market: string): string[] {
  return [market, reporter, String(rule.priceMinutes), String(rule.volumeMinutes),
    String(Math.ceil(rule.pricePercent * 100)), String(Math.ceil(rule.volumeMultiple * 1000)), String(Math.ceil(rule.minQuoteVolume)), rule.mode];
}
