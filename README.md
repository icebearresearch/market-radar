# Market Radar

Live crypto momentum and relative-volume alerts, with Gno token discovery and a Gno realm for public signal records.

**Live demo:** https://market-radar-lake.vercel.app/ · **Verified evidence:** https://market-radar-lake.vercel.app/?receipt=1

The dashboard/API and one background scanner run on Vercel. A private Sites service stores rules, queues and receipts in D1, and compressed market history in R2. See [cloud deployment](docs/CLOUD-DEPLOYMENT.md) and [Telegram setup](docs/TELEGRAM.md).

## Run locally

Requires Node.js 24+. No paid API keys.

```sh
npm ci
npm run dev
```

Open http://127.0.0.1:4173. The first startup loads approximately 21 hours of minute candles. SQLite persists candles, browser-profile rules, alerts and trigger state under `data/` (gitignored). Rules are private to a random HttpOnly browser cookie, not a wallet identity. The public MVP also uses browser workspaces. Clearing cookies loses access to that workspace; wallet login/account recovery and production abuse controls remain future work.

```sh
npm run build
npm start
npm test
```

Live-provider verification requires network access. Unit tests cover signal arithmetic, session isolation, persistent delivery and Telegram pairing.

## Implemented

- Up to 50 configured Binance Spot/USDT pairs, intersected with the exchange's currently trading list.
- Live price updates, completed minute candles, historical backfill, persistent candle upserts and reconnect recovery.
- Independent price and volume windows; alert builder accepts integer windows from 1 to 60 minutes. Table presets: 1/5/15/30/60.
- Price-only, volume-only, AND/OR, quote-volume and trade-count floors, cooldown and 80% reset hysteresis.
- Watchlist, charts, per-browser rule create/edit/pause/delete, signal history, opt-in browser notifications while the app is open.
- Synthetic scenario replay through the actual engine, clearly labeled and isolated from live alerts.
- Latest 12 launches from Gnomi padv3 on Gno mainnet, with creator, curve backing, buyer count, listing state and explicit unknown risk fields.
- Gno realm source and VM tests: owned/versioned rules, designated reporters, bounded integer arithmetic, report freshness/window checks, deduplication and immutable-through-API receipt strings.
- Adena connection in the dashboard, Onyx network selection, and one-time signing of a single-market public rule.
- Automatic Binance observation reporting to Onyx: a separate test wallet, persistent signed transaction outbox, source-evidence hashes, receipt links, and a stop control. See [automatic reporting setup](docs/AUTOMATIC-REPORTING.md).

- Public evidence pages with browser SHA-256 verification against the Onyx receipt.
- Telegram private-chat pairing, persistent delivery queue and retries; requires an owner-provided bot token.
- Vercel daemon with a database lease; overlapping deployments cannot both publish new reports.

## Signal definitions

Price change is `(latest completed close / close N minutes earlier - 1) × 100`.
RVOL is current quote volume divided by the median of 20 preceding, non-overlapping windows of the same length. The current window is excluded. Missing minutes, insufficient history, zero baseline and stale data suppress the relevant metric. A large RVOL is activity, not proof of buying pressure or a cause of a pump.

Signals evaluate on completed one-minute candles, rather than exact second-by-second sliding windows. The displayed spot price can update sooner. Prices and volumes are in USDT, not USD. Each window stays within one venue and market type.

## Gno status and trust

Discovery reads mainnet data. **The application realm is live on Onyx.** The Chrome/Adena flow deployed it, created rule #0, and recorded synthetic receipt #0; all three transactions were independently verified through RPC, and deployed source matches SHA-256. Local configuration points to this realm. See [Gno deployment and transaction IDs](docs/GNO-DEPLOYMENT.md).

Automatic live reporting was verified on December 6, 2026: the dashboard connected Adena, created ALGO rule #2, and the separate reporter submitted a real Binance observation accepted as receipt #1 at block 1648836. The 60-minute quote volume was independently re-fetched from Binance and matched the reported conservative integer amount; the stored evidence SHA-256 matched the receipt. Both verification bindings are paused after the test.

The realm validates submitted arithmetic and reporter identity; the reporter remains trusted about observations. It does not fetch HTTP or establish that external prices are true. It stores enough report values and frozen thresholds to inspect accepted signals. The off-chain engine provides crossing/cooldown behavior; the realm independently provides acceptance and monotonic-window deduplication, not a complete crossing detector. No funds or trades are handled by this realm.

Current Gno risk output is a registry fact view, not an audit. Curve backing is not DEX liquidity. LP rights, complete holder concentration and creator rug history are unknown. The automatic reporter uses Binance Spot observations; Gno discovery does not yet produce Gno-native price/RVOL signals. Token/source identifiers must be preserved when implementing that adapter.

## Still needed before hackathon submission

- Implement a Gno-native market-observation adapter; current alerts and automatic reports operate on Binance markets.
- DEX pool discovery beyond the launchpad's reported listing state.
- Recorded-market replay and demo video (the implemented scenario is synthetic).
- Final hackathon submission and demo video.

Telegram integration is implemented, but no bot token is configured yet. Predictive liquidation heatmaps, a liquidation event tape, generic vulnerability detection and automatic trading are not implemented. CoinGlass is not required or purchased.

## Configuration and data

Copy `.env.example` to `.env` if needed. Do not put a wallet seed or private key in frontend files or the environment file. `GNO_RADAR_REALM` controls the public realm reference. Source data comes from Binance's public market-data endpoints and Gno RPC; availability and terms remain provider-dependent.

Primary references: [Binance streams](https://developers.binance.com/docs/binance-spot-api-docs/web-socket-streams), [Gno JSON state](https://docs.gno.land/builders/query-state-api/), [Gno networks](https://docs.gno.land/resources/gnoland-networks/), [Gnomi source](https://gno.land/r/g1n4pl5uc4yt5r96m9w6fmdznx3x0jyg8l6arhmt/gnomi/padv3$source).
