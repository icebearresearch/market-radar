import { createHash } from 'node:crypto';
import { MINUTE, type Candle } from '../shared/model.js';
import { type Binding, type Evidence } from '../shared/reporting.js';

// Conservative quantization: rounding cannot turn a nonmatching price/volume into a match.
export function buildEvidence(binding: Binding, candles: readonly Candle[], now: number): Evidence {
  const last = candles.at(-1);
  if (!last) throw new Error('No completed candles');
  const end = last.time + MINUTE;
  if (end > now || now - end > 90_000 || end % MINUTE !== 0) throw new Error('Stale or unaligned observation');
  const { rule, priceScale } = binding;
  const byTime = new Map(candles.map(c => [c.time, c]));
  const start = end - Math.max(rule.priceMinutes + 1, rule.volumeMinutes * 21) * MINUTE;
  const used: Candle[] = [];
  for (let t = start; t < end; t += MINUTE) {
    const candle = byTime.get(t);
    if (!candle) throw new Error('Incomplete price or volume history');
    used.push(candle);
  }
  const previous = byTime.get(last.time - rule.priceMinutes * MINUTE);
  if (!previous) throw new Error('Missing price endpoint');
  const integer = (n: number) => {
    if (!Number.isSafeInteger(n) || n < 0 || n > 1e10) throw new Error('Observation exceeds on-chain numeric range');
    return n;
  };
  const before = integer(Math.ceil(previous.close * priceScale));
  const after = integer(Math.floor(last.close * priceScale));
  if (!before || !after) throw new Error('Price too small for selected scale');
  const volumes: number[] = [];
  for (let window = 0; window <= 20; window++) {
    const lower = end - (window + 1) * rule.volumeMinutes * MINUTE;
    const upper = end - window * rule.volumeMinutes * MINUTE;
    const sum = used.filter(c => c.time >= lower && c.time < upper).reduce((n, c) => n + c.quoteVolume, 0);
    volumes.push(integer(window === 0 ? Math.floor(sum) : Math.ceil(sum)));
  }
  const volume = volumes.shift();
  if (volume === undefined) throw new Error('Missing volume');
  const sorted = [...volumes].sort((a, b) => a - b);
  const l = sorted[9], r = sorted[10];
  if (l === undefined || r === undefined) throw new Error('Missing baseline');
  const priceOK = BigInt(after - before) * 10000n >= BigInt(before) * BigInt(Math.ceil(rule.pricePercent * 100));
  const volumeOK = l + r > 0 && BigInt(volume) * 2000n >= BigInt(l + r) * BigInt(Math.ceil(rule.volumeMultiple * 1000));
  const meets = rule.mode === 'price' ? priceOK : rule.mode === 'volume' ? volumeOK : rule.mode === 'both' ? priceOK && volumeOK : priceOK || volumeOK;
  const trades = used.filter(c => c.time >= end - rule.volumeMinutes * MINUTE).reduce((n,c) => n + c.trades,0);
  if (!meets || volume < Math.ceil(rule.minQuoteVolume) || trades < rule.minTrades) throw new Error('Conditions not met after on-chain rounding');
  const observed = end / 1000;
  return { source:'Binance Spot public klines', symbol:rule.symbol, interval:'1m', observedAt:observed, priceScale, quoteScale:1,
    rule, candles:used, args:[String(binding.chainRuleId),'1',String(observed),String(observed-rule.priceMinutes*60),String(observed-rule.volumeMinutes*60),String(before),String(after),String(volume),volumes.join(',')] };
}
export const evidenceDigest = (evidence: Evidence) => createHash('sha256').update(JSON.stringify(evidence)).digest('hex');
