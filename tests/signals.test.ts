import { describe, expect, it } from 'vitest';
import { advanceTrigger, calculateMetrics, matchesRule } from '../shared/signals';
import { defaultRule, MINUTE, type Candle } from '../shared/model';
import { Store } from '../server/store';
import { parseLaunch } from '../server/gno';

const now = 1_800_000_000_000;
function history(): Candle[] {
  return Array.from({ length: 106 }, (_, i) => ({ time: now - (106 - i) * MINUTE,
    open: 100, high: 110, low: 100, close: i >= 101 ? 106 : 100, quoteVolume: i >= 101 ? 400 : 100, trades: 20 }));
}
const rule = { ...defaultRule, minQuoteVolume: 0 };
describe('signal math and trigger lifecycle', async () => {
  it('compares exact close boundaries and excludes current volume from the median', async () => {
    const result = calculateMetrics(history(), now, 5, 5);
    expect(result.price.kind === 'ready' && result.price.value).toBeCloseTo(6);
    expect(result.rvol).toEqual({ kind: 'ready', value: 4 });
    expect(result.quoteVolume).toEqual({ kind: 'ready', value: 2000 });
    expect(result.baseline).toEqual({ kind: 'ready', value: 500 });
    expect(matchesRule(rule, result)).toBe(true);
  });
  it('rejects incomplete baselines, internal gaps, stale and future windows', async () => {
    expect(calculateMetrics(history().slice(-40), now, 5, 5).rvol.kind).toBe('unavailable');
    expect(calculateMetrics(history().filter((_, i) => i !== 60), now, 5, 5).rvol.kind).toBe('unavailable');
    expect(calculateMetrics(history(), now + 91_000, 5, 5).fresh).toBe(false);
    expect(calculateMetrics(history(), now - 10_000, 5, 5).fresh).toBe(false);
  });
  it('handles independent windows, zero baseline and OR when only one condition has enough data', async () => {
    const result = calculateMetrics(history().slice(-10), now, 5, 60);
    expect(result.rvol.kind).toBe('unavailable');
    const withVolume = { ...result, quoteVolume: { kind: 'ready', value: 2000 } as const, trades: 50 };
    expect(matchesRule({ ...rule, mode: 'either' }, withVolume)).toBe(true);
    expect(matchesRule({ ...rule, mode: 'both' }, withVolume)).toBe(false);
    const zero = history().map((c, i) => ({ ...c, quoteVolume: i < 101 ? 0 : c.quoteVolume }));
    expect(calculateMetrics(zero, now, 5, 5).rvol).toEqual({ kind: 'unavailable', reason: 'Baseline volume is zero' });
  });
  it('fires once, requires reset, enforces cooldown, and ignores old/out-of-order windows', async () => {
    const metrics = calculateMetrics(history(), now, 5, 5);
    const first = advanceTrigger(rule, metrics, { armed: true, lastAlert: 0, lastWindow: 0 });
    expect(first.fire).toBe(true);
    expect(advanceTrigger(rule, metrics, first.state).fire).toBe(false);
    expect(advanceTrigger(rule, { ...metrics, asOf: now + 20 * MINUTE }, first.state).fire).toBe(false);
    const reset = advanceTrigger(rule, { ...metrics, asOf: now + MINUTE, price: { kind: 'ready', value: 1 } }, first.state);
    expect(reset.state.armed).toBe(true);
    expect(advanceTrigger(rule, { ...metrics, asOf: now + 2 * MINUTE }, reset.state).fire).toBe(false);
    expect(advanceTrigger(rule, { ...metrics, asOf: now + 11 * MINUTE }, reset.state).fire).toBe(true);
  });
  it('rejects a large relative spike with negligible volume or no trades', async () => {
    const metrics = calculateMetrics(history(), now, 5, 5);
    expect(matchesRule(defaultRule, metrics)).toBe(false);
    expect(matchesRule(rule, { ...metrics, trades: 0 })).toBe(false);
  });
});
describe('persistent state', async () => {
  it('upserts candle snapshots rather than counting repeated volume and isolates rule owners', async () => {
    const store = new Store(':memory:');
    (await store.saveCandles('BTCUSDT', history())); (await store.saveCandles('BTCUSDT', history()));
    expect(await store.candles('BTCUSDT')).toHaveLength(106);
    const saved = (await store.saveRule('alice', defaultRule));
    expect((await store.rules('bob'))).toHaveLength(0);
    await expect(store.saveRule('bob', defaultRule, saved.id)).rejects.toThrow('Rule not found');
    expect((await store.saveRule('alice', { ...defaultRule, pricePercent: 3 }, saved.id)).version).toBe(2);
    (await store.deleteRule('bob', saved.id));
    expect((await store.rules('alice'))).toHaveLength(1);
    store.close();
  });
});
describe('Gno facts', async () => {
  it('preserves missing risk evidence instead of producing a safety label', async () => {
    const token = parseLaunch('0000001|Example|EX|0|1000000|100|2|100|0|0||g1abcdef|1000|1000|123|token|0|0|||');
    expect(token.raised).toBe('1 GNOT');
    expect(token.facts.find(f => f.label === 'Holder concentration')?.kind).toBe('unknown');
    expect(token.status).toBe('Bonding curve');
  });
});
