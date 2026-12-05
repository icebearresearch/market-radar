import { BASELINE_WINDOWS, MINUTE, type Candle, type Metrics, type RuleInput } from './model.js';

const unavailable = (reason: string) => ({ kind: 'unavailable', reason }) as const;
const ready = (value: number) => ({ kind: 'ready', value }) as const;

export function calculateMetrics(candles: readonly Candle[], now: number, priceMinutes: number, volumeMinutes: number): Metrics {
  const last = candles.at(-1);
  const asOf = last ? last.time + MINUTE : 0;
  const fresh = asOf <= now + 2000 && now - asOf <= 90_000;
  const missing = unavailable(fresh ? 'Not enough continuous history' : 'Waiting for fresh market data');
  const result: Metrics = { asOf, fresh, price: missing, rvol: missing, quoteVolume: missing, baseline: missing, trades: 0 };
  if (!last || !fresh) return result;
  const byTime = new Map(candles.map(c => [c.time, c]));
  const previous = byTime.get(last.time - priceMinutes * MINUTE);
  const priceWindow = windowCandles(byTime, last.time, priceMinutes);
  if (previous && priceWindow) result.price = ready((last.close / previous.close - 1) * 100);
  const current = windowCandles(byTime, last.time, volumeMinutes);
  if (!current) return result;
  const volume = current.reduce((sum, c) => sum + c.quoteVolume, 0);
  result.quoteVolume = ready(volume);
  result.trades = current.reduce((sum, c) => sum + c.trades, 0);
  const baselines: number[] = [];
  for (let i = 1; i <= BASELINE_WINDOWS; i++) {
    const group = windowCandles(byTime, last.time - i * volumeMinutes * MINUTE, volumeMinutes);
    if (!group) return result;
    baselines.push(group.reduce((sum, c) => sum + c.quoteVolume, 0));
  }
  baselines.sort((a, b) => a - b);
  const left = baselines[9], right = baselines[10];
  if (left === undefined || right === undefined) return result;
  const median = left + (right - left) / 2;
  result.baseline = ready(median);
  result.rvol = median > 0 ? ready(volume / median) : unavailable('Baseline volume is zero');
  return result;
}

function windowCandles(byTime: Map<number, Candle>, end: number, minutes: number): Candle[] | null {
  const result: Candle[] = [];
  for (let i = 0; i < minutes; i++) {
    const candle = byTime.get(end - i * MINUTE);
    if (!candle) return null;
    result.push(candle);
  }
  return result;
}

export function matchesRule(rule: RuleInput, metrics: Metrics, reset = false): boolean {
  if (!rule.enabled || !metrics.fresh || metrics.quoteVolume.kind !== 'ready'
      || metrics.quoteVolume.value < rule.minQuoteVolume || metrics.trades < rule.minTrades) return false;
  const factor = reset ? 0.8 : 1;
  const price = metrics.price.kind === 'ready' && metrics.price.value >= rule.pricePercent * factor;
  const volume = metrics.rvol.kind === 'ready' && metrics.rvol.value >= rule.volumeMultiple * factor;
  switch (rule.mode) {
    case 'both': return price && volume;
    case 'either': return price || volume;
    case 'price': return price;
    case 'volume': return volume;
  }
}

export type TriggerState = { armed: boolean; lastAlert: number; lastWindow: number };
export function advanceTrigger(rule: RuleInput, metrics: Metrics, state: TriggerState): { fire: boolean; state: TriggerState } {
  if (!metrics.fresh || metrics.asOf <= state.lastWindow) return { fire: false, state };
  const matched = matchesRule(rule, metrics);
  const armed = state.armed || !matchesRule(rule, metrics, true);
  const fire = armed && matched && metrics.asOf - state.lastAlert >= rule.cooldownMinutes * MINUTE;
  return { fire, state: { armed: matched ? false : armed, lastAlert: fire ? metrics.asOf : state.lastAlert, lastWindow: metrics.asOf } };
}
