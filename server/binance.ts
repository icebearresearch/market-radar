import WebSocket from 'ws';
import { z } from 'zod';
import { candleSchema, MINUTE, type Candle, type Market, type Snapshot } from '../shared/model.js';
import { calculateMetrics } from '../shared/signals.js';
import { CATALOG_REFRESH_MS, NEW_LISTING_MS, eligibleMarkets, selectMarkets, type Coin } from './universe.js';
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
  private coins: Coin[] = [];
  private backfilled = new Set<string>();
  private catalogAt = 0;
  private refreshing = false;
  private known = new Set<string>();
  private recent: Record<string, number> = {};
  private nextRequest = 0;
  private blockedUntil = 0;
  private lastRepair = 0;
  catalog() { return { known: [...this.known], recent: this.recent, updatedAt: this.catalogAt }; }
  restoreCatalog(value: {known: string[]; recent: Record<string, number>; updatedAt: number}) {
    this.known = new Set(value.known); this.recent = value.recent;
  }
  supports(symbol: string) { return this.activeSymbols.has(symbol); }
  private async restRequest(path: string) {
    const at = Math.max(Date.now(), this.nextRequest, this.blockedUntil);
    this.nextRequest = at + 180;
    if (at > Date.now()) await new Promise(resolve => setTimeout(resolve, at - Date.now()));
    if (this.stopped) throw new Error('Scanner stopped');
    if (Date.now() < this.blockedUntil) throw new Error('Market provider cooling down');
    const response = await fetch(`${this.rest}${path}`, {signal: AbortSignal.timeout(15000)});
    if (response.status === 429 || response.status === 418) {
      const retry = Number(response.headers.get('retry-after'));
      this.blockedUntil = Date.now() + (Number.isFinite(retry) && retry > 0 ? retry * 1000 : 60000);
    }
    if (!response.ok) throw new Error(`Binance HTTP ${response.status}`);
    return response.json();
  }
  async refreshCatalog() {
    if (this.refreshing || this.stopped) return;
    this.refreshing = true;
    try {
      const listing = z.object({symbols: z.array(z.object({symbol: z.string(), status: z.string(), baseAsset: z.string(), quoteAsset: z.string(), isSpotTradingAllowed: z.boolean()}))})
        .parse(await this.restRequest('/api/v3/exchangeInfo?permissions=SPOT'));
      const tickers = z.array(z.object({symbol:z.string(),quoteVolume:numberString})).parse(await this.restRequest('/api/v3/ticker/24hr?type=MINI'));
      const eligible = eligibleMarkets(listing.symbols), now = Date.now();
      const nextRecent = Object.fromEntries(Object.entries(this.recent).filter(([,time]) => now-time < NEW_LISTING_MS));
      if (this.known.size) for (const item of eligible) if (!this.known.has(item.symbol)) nextRecent[item.symbol] = now;
      const pinned = (await this.store.allRules()).filter(({rule}) => rule.enabled && rule.symbol !== '*').map(({rule}) => rule.symbol);
      const coins = selectMarkets(listing.symbols, new Map(tickers.map(t => [t.symbol,t.quoteVolume])), pinned,
        Object.entries(nextRecent).sort((a,b) => b[1]-a[1] || a[0].localeCompare(b[0])).map(([symbol]) => symbol));
      if (!coins.length) throw new Error('No eligible spot markets are trading');
      const changed = coins.map(c => c.symbol).sort().join(',') !== [...this.activeSymbols].sort().join(',');
      for (const coin of coins) if (!this.candles.has(coin.symbol)) {const cached=await this.store.candles(coin.symbol);this.candles.set(coin.symbol,cached);if(cached.length>=1261)this.backfilled.add(coin.symbol);}
      if (this.stopped) return;
      this.coins = coins; this.activeSymbols = new Set(coins.map(c => c.symbol));
      this.known = new Set(eligible.map(m => m.symbol)); this.recent = nextRecent; this.catalogAt = now;
      for (const symbol of this.candles.keys()) if (!this.activeSymbols.has(symbol)) {this.candles.delete(symbol); this.prices.delete(symbol); this.backfilled.delete(symbol);}
      await this.store.retainMarkets(this.activeSymbols);
      if (changed || !this.ws) this.connect();
    } finally { this.refreshing = false; }
  }
  private receivedAt = 0;
  private error = 'Loading 21 hours of minute candles';
  private rest = process.env.BINANCE_REST ?? 'https://data-api.binance.vision';
  constructor(private store: Store, private onClose: (symbol: string, candles: Candle[]) => Promise<void>) {

  }
  async start() {
    try { await this.refreshCatalog(); await this.sync(); }
    catch (error) { this.error = error instanceof Error ? error.message : 'Market feed unavailable'; }
    if (this.stopped) return;
    this.timer = setInterval(() => {
      if (Date.now() - this.catalogAt > CATALOG_REFRESH_MS) void this.refreshCatalog().then(() => this.sync()).catch(error => {this.error = error instanceof Error ? error.message : 'Market refresh failed';});
      if (Date.now() - this.receivedAt > 20000 || Date.now() - this.lastRepair > 5 * MINUTE) void this.sync();
      if (this.ws?.readyState === WebSocket.OPEN && Date.now() - this.receivedAt > 45000) this.ws.terminate();
    }, 30000);
  }
  private connect() {
    if (this.stopped) return;
    if (this.reconnect) clearTimeout(this.reconnect);
    this.ws?.removeAllListeners(); this.ws?.on('error', () => {}); this.ws?.close();
    const streams = [...this.activeSymbols].map(s => `${s.toLowerCase()}@kline_1m`).join('/');
    this.ws = new WebSocket(`${process.env.BINANCE_WS ?? 'wss://data-stream.binance.vision'}/stream?streams=${streams}`);
    this.ws.on('open', () => { this.error = ''; void this.sync(); });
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
    const rows = z.array(restCandle).parse(await this.restRequest(`/api/v3/klines?${query}`));
    const latest = rows.at(-1);
    if (latest && endTime === undefined) this.prices.set(symbol, { price: latest[4], updatedAt: Math.min(latest[6], Date.now()) });
    return rows.filter(row => row[6] < Date.now()).map(row => candleSchema.parse({
      time: row[0], open: row[1], high: row[2], low: row[3], close: row[4], quoteVolume: row[7], trades: row[8],
    }));
  }
  private async sync() {
    if (this.syncing || this.stopped) return;
    this.syncing = true; this.lastRepair = Date.now();
    const queue = [...this.activeSymbols];
    await Promise.all(Array.from({ length: 3 }, async () => {
      while (queue.length && !this.stopped) {
        const symbol = queue.shift();
        if (!symbol) break;
        try {
          const existing = this.candles.get(symbol) ?? [];
          const last = existing.at(-1);
          const gap = existing.findIndex((c,i) => i > 0 && c.time !== (existing[i-1]?.time ?? 0) + MINUTE);
          if (gap < 0 && this.backfilled.has(symbol) && last && last.time >= Math.floor(Date.now()/MINUTE)*MINUTE-MINUTE) continue;
          const needed = !this.backfilled.has(symbol) || gap > 0 ? 1400 : last ? Math.ceil((Date.now() - last.time) / MINUTE) + 2 : 1400;
          const candles = await this.history(symbol, undefined, Math.min(1000, needed));
          if ((needed > 1000 || (!last && candles.length < 1261)) && candles[0]) {
            candles.unshift(...await this.history(symbol, candles[0].time - 1, 400));
          }
          await this.merge(symbol, candles);
          if(this.activeSymbols.has(symbol))this.backfilled.add(symbol);
        } catch (error) { this.error = error instanceof Error ? error.message : 'Backfill failed'; }
      }
    }));
    this.syncing = false;
  }
  private async merge(symbol: string, incoming: Candle[]) {
    if (!this.activeSymbols.has(symbol) || this.stopped) return;
    const byTime = new Map((this.candles.get(symbol) ?? []).map(c => [c.time, c]));
    for (const candle of incoming) byTime.set(candle.time, candle);
    const sorted = [...byTime.values()].sort((a, b) => a.time - b.time).slice(-1400);
    this.candles.set(symbol, sorted);
    if (!incoming.length) return;
    await this.store.saveCandles(symbol, incoming);
    await this.onClose(symbol, sorted);
  }
  markets(priceMinutes: number, volumeMinutes: number): Market[] {
    return this.coins.map(coin => {
      const candles = this.candles.get(coin.symbol) ?? [];
      const ticker = this.prices.get(coin.symbol);
      return { ...coin, price: ticker?.price ?? candles.at(-1)?.close ?? null,
        updatedAt: ticker?.updatedAt ?? 0, metrics: calculateMetrics(candles, Date.now(), priceMinutes, volumeMinutes), candles: candles.slice(-30) };
    });
  }
  status(): Snapshot['feed'] {
    const now = Date.now();
    if (now - this.receivedAt < 20_000) return { status: 'live', message: `Binance Spot · ${this.coins.length} markets · refreshed every 15m`, updatedAt: this.receivedAt };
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
