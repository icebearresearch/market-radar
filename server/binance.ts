import WebSocket from 'ws';
import { z } from 'zod';
import { candleSchema, MINUTE, type Candle, type Market, type Snapshot } from '../shared/model.js';
import { calculateMetrics } from '../shared/signals.js';
import { universe } from './universe.js';
import type { Store } from './store.js';

const numberString = z.string().transform(Number).pipe(z.number().finite());
const restCandle = z.tuple([z.number(), numberString, numberString, numberString, numberString, numberString,
  z.number(), numberString, z.number(), numberString, numberString, z.string()]);
const klineMessage = z.object({ data: z.object({ E: z.number(), s: z.string(), k: z.object({
  t: z.number(), o: numberString, h: numberString, l: numberString, c: numberString,
  q: numberString, n: z.number(), x: z.boolean(),
}) }) });

export class BinanceFeed {
  private candles = new Map<string, Candle[]>();
  private prices = new Map<string, { price: number; updatedAt: number }>();
  private ws: WebSocket | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private reconnect: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;
  private syncing = false;
  private activeSymbols = new Set<string>();
  private receivedAt = 0;
  private error = 'Loading 21 hours of minute candles';
  private rest = process.env.BINANCE_REST ?? 'https://data-api.binance.vision';
  constructor(private store: Store, private onClose: (symbol: string, candles: Candle[]) => Promise<void>) {

  }
  async start() {
    for (const coin of universe) this.candles.set(coin.symbol, await this.store.candles(coin.symbol));
    try {
      const response = await fetch(`${this.rest}/api/v3/exchangeInfo?permissions=SPOT`, { signal: AbortSignal.timeout(15_000) });
      if (!response.ok) throw new Error(`Market list HTTP ${response.status}`);
      const data = z.object({ symbols: z.array(z.object({ symbol: z.string(), status: z.string() })) }).parse(await response.json());
      this.activeSymbols = new Set(data.symbols.filter(s => s.status === 'TRADING' && universe.some(c => c.symbol === s.symbol)).map(s => s.symbol));
      if (!this.activeSymbols.size) throw new Error('No supported spot markets are trading');
      this.connect();
      await this.sync();
    } catch (error) { this.error = error instanceof Error ? error.message : 'Market feed unavailable'; }
    this.timer = setInterval(() => {
      if (!this.activeSymbols.size) { void this.retryStart(); return; }
      if (Date.now() - this.receivedAt > 20_000) void this.sync();
      if (this.ws?.readyState === WebSocket.OPEN && Date.now() - this.receivedAt > 45_000) this.ws.terminate();
    }, 30_000);
  }
  private async retryStart() {
    if (this.syncing) return;
    if (this.timer) clearInterval(this.timer);
    await this.start();
  }
  private connect() {
    if (this.stopped) return;
    const streams = [...this.activeSymbols].map(s => `${s.toLowerCase()}@kline_1m`).join('/');
    this.ws = new WebSocket(`${process.env.BINANCE_WS ?? 'wss://data-stream.binance.vision'}/stream?streams=${streams}`);
    this.ws.on('open', () => { void this.sync(); });
    this.ws.on('message', async raw => {
      try {
        const parsed = klineMessage.safeParse(JSON.parse(raw.toString()));
        if (!parsed.success) return;
        const { s, E, k } = parsed.data.data;
        if (!this.activeSymbols.has(s)) return;
        this.receivedAt = Date.now();
        this.prices.set(s, { price: k.c, updatedAt: E });
        if (k.x) await this.merge(s, [candleSchema.parse({ time: k.t, open: k.o, high: k.h, low: k.l, close: k.c, quoteVolume: k.q, trades: k.n })]);
      } catch { this.error = 'Rejected malformed market message'; }
    });
    this.ws.on('error', () => { this.error = 'WebSocket unavailable; retrying with REST backfill'; });
    this.ws.on('close', () => {
      if (!this.stopped) this.reconnect = setTimeout(() => this.connect(), 5000);
    });
  }
  private async history(symbol: string, endTime?: number, limit = 1000): Promise<Candle[]> {
    const query = new URLSearchParams({ symbol, interval: '1m', limit: String(limit) });
    if (endTime !== undefined) query.set('endTime', String(endTime));
    const response = await fetch(`${this.rest}/api/v3/klines?${query}`, { signal: AbortSignal.timeout(12_000) });
    if (!response.ok) throw new Error(`Binance HTTP ${response.status}`);
    const rows = z.array(restCandle).parse(await response.json());
    const latest = rows.at(-1);
    if (latest && endTime === undefined) this.prices.set(symbol, { price: latest[4], updatedAt: Math.min(latest[6], Date.now()) });
    return rows.filter(row => row[6] < Date.now()).map(row => candleSchema.parse({
      time: row[0], open: row[1], high: row[2], low: row[3], close: row[4], quoteVolume: row[7], trades: row[8],
    }));
  }
  private async sync() {
    if (this.syncing || this.stopped) return;
    this.syncing = true;
    const queue = [...this.activeSymbols];
    await Promise.all(Array.from({ length: 3 }, async () => {
      while (queue.length && !this.stopped) {
        const symbol = queue.shift();
        if (!symbol) break;
        try {
          const existing = this.candles.get(symbol) ?? [];
          const last = existing.at(-1);
          const needed = last ? Math.ceil((Date.now() - last.time) / MINUTE) + 2 : 1400;
          const candles = await this.history(symbol, undefined, Math.min(1000, needed));
          if (existing.length + candles.length < 1261 && candles[0]) {
            candles.unshift(...await this.history(symbol, candles[0].time - 1, 400));
          }
          await this.merge(symbol, candles);
        } catch (error) { this.error = error instanceof Error ? error.message : 'Backfill failed'; }
      }
    }));
    this.syncing = false;
  }
  private async merge(symbol: string, incoming: Candle[]) {
    const byTime = new Map((this.candles.get(symbol) ?? []).map(c => [c.time, c]));
    for (const candle of incoming) byTime.set(candle.time, candle);
    const sorted = [...byTime.values()].sort((a, b) => a.time - b.time).slice(-1400);
    this.candles.set(symbol, sorted);
    await this.store.saveCandles(symbol, incoming);
    await this.onClose(symbol, sorted);
  }
  markets(priceMinutes: number, volumeMinutes: number): Market[] {
    return universe.filter(c => !this.activeSymbols.size || this.activeSymbols.has(c.symbol)).map(coin => {
      const candles = this.candles.get(coin.symbol) ?? [];
      const ticker = this.prices.get(coin.symbol);
      return { ...coin, price: ticker?.price ?? candles.at(-1)?.close ?? null,
        updatedAt: ticker?.updatedAt ?? 0, metrics: calculateMetrics(candles, Date.now(), priceMinutes, volumeMinutes), candles: candles.slice(-120) };
    });
  }
  status(): Snapshot['feed'] {
    const now = Date.now();
    if (now - this.receivedAt < 20_000) return { status: 'live', message: 'Binance Spot · WebSocket connected', updatedAt: this.receivedAt };
    const latest = Math.max(0, ...[...this.prices.values()].map(p => p.updatedAt));
    return { status: latest ? 'degraded' : 'connecting', message: this.error, updatedAt: latest };
  }
  stop() {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    if (this.reconnect) clearTimeout(this.reconnect);
    this.ws?.close();
  }
}
