import { MINUTE, type Candle, type Market, type RadarAlert, type Rule } from '../shared/model.js';
import { advanceTrigger, calculateMetrics, type TriggerState } from '../shared/signals.js';
import { universe } from './universe.js';

const prices = [97000, 3400, 180, 650, 2.4, 0.34, 0.94, 38, 23, 4.2, 0.000021];
export function scenarioCandles(index: number, end: number): Candle[] {
  const base = prices[index] ?? 3 + index * 1.4;
  return Array.from({ length: 1320 }, (_, i) => {
    const momentum = index % 7 === 2 ? 0.013 : index % 7 === 3 ? 0.006 : index % 7 === 1 ? -0.004 : 0.0008;
    const wave = Math.sin(i * 0.19 + index) * 0.002 + Math.cos(i * 0.07) * 0.001;
    const burst = Math.max(0, i - 1313);
    const close = base * (1 + wave + burst * momentum);
    const open = base * (1 + wave + Math.max(0, burst - 1) * momentum);
    const volume = (50_000 + (50 - index) * 5000) * (1 + Math.sin(i * 0.45) * 0.12) * (burst > 0 && index % 7 === 2 ? 4.8 : 1);
    return { time: end - (1320 - i) * MINUTE, open, high: Math.max(open, close) * 1.001,
      low: Math.min(open, close) * 0.999, close, quoteVolume: volume, trades: Math.floor(volume / 350) };
  });
}
export function replayMarkets(priceMinutes: number, volumeMinutes: number, end: number): Market[] {
  return universe.map((coin, index) => {
    const candles = scenarioCandles(index, end);
    return { ...coin, price: candles.at(-1)?.close ?? null, updatedAt: end,
      metrics: calculateMetrics(candles, end, priceMinutes, volumeMinutes), candles: candles.slice(-120) };
  });
}
export function runReplay(rules: Rule[], end: number, runId: string): RadarAlert[] {
  const alerts: RadarAlert[] = [];
  universe.forEach((coin, index) => {
    const candles = scenarioCandles(index, end);
    for (const rule of rules.filter(r => r.enabled && (r.symbol === '*' || r.symbol === coin.symbol))) {
      let state: TriggerState = { armed: true, lastAlert: 0, lastWindow: 0 };
      for (let count = 1310; count <= candles.length; count++) {
        const slice = candles.slice(0, count);
        const at = (slice.at(-1)?.time ?? 0) + MINUTE;
        const metrics = calculateMetrics(slice, at, rule.priceMinutes, rule.volumeMinutes);
        const next = advanceTrigger(rule, metrics, state);
        state = next.state;
        if (next.fire) alerts.push({ id: `${runId}:${rule.id}:${coin.symbol}:${at}`, ruleId: rule.id,
          ruleName: rule.name, ruleVersion: rule.version, symbol: coin.symbol, detectedAt: at, mode: 'replay',
          metrics, priceMinutes: rule.priceMinutes, volumeMinutes: rule.volumeMinutes });
      }
    }
  });
  return alerts.sort((a, b) => b.detectedAt - a.detectedAt);
}
