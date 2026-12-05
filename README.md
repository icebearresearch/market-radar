# Market Radar

Track crypto price momentum and unusual trading volume, create custom alerts, and inspect public signal records on Gno.

[Open Market Radar](https://market-radar-lake.vercel.app/) · [View a verified signal](https://market-radar-lake.vercel.app/?receipt=1)

## Features

- Up to 200 live Binance Spot/USDT markets, with charts, search and a watchlist.
- Market selection refreshes every 15 minutes: enabled single-market rules take priority, up to 20 places prioritize newly detected listings for 24 hours, and remaining places follow 24-hour quote volume. Non-trading pairs and configured stablecoin bases are excluded. If more than 200 markets have enabled rules, only the first 200 eligible symbols alphabetically are selected; rules outside coverage cannot trigger.
- Independent price and volume windows from 1 to 60 minutes.
- Price-only, volume-only or combined alerts, with volume floors and cooldowns.
- Browser notifications and optional Telegram delivery.
- Gno launch discovery with creator, backing and listing information.
- Adena wallet connection and optional automatic signal records on Gno Onyx, with downloadable evidence and hash verification.
- A clearly labeled synthetic replay for trying alert settings.

## Use the dashboard

Choose a market and time window, then create an alert with your price-change or relative-volume threshold. Enable browser notifications to receive alerts while the dashboard is open. Telegram delivery requires a configured bot.

Rules belong to your browser workspace. Clearing cookies loses access to that workspace; connecting Adena does not provide account recovery. Gno reporting is optional and requires a funded testnet wallet to create a public rule. The application does not execute trades.

## How signals work

Price change is `(latest completed close / close N minutes earlier - 1) × 100`.

Relative volume (RVOL) is the current quote volume divided by the median of 20 preceding, non-overlapping windows of the same length. The current window is excluded. Missing candles, insufficient history, a zero baseline or stale data suppress the relevant metric.

Alerts evaluate completed one-minute candles. The displayed spot price may update sooner. High RVOL indicates activity; it does not establish buying pressure or explain why a price moved.

## Data and verification

Price and volume alerts currently use Binance Spot data. Gno launch discovery is separate and does not provide Gno-native price alerts. Discovery information is not a contract audit; unknown liquidity rights, holder concentration and creator history are shown as unknown.

Public signal records use the Onyx testnet. The realm checks reporter identity, arithmetic and observation windows; it trusts the reporter about external market data. Evidence hashes let readers compare the published dataset with the recorded signal. Public rules and receipts are visible on-chain.

## Run locally

Requires Node.js 24+. No paid market-data API key is needed.

```sh
npm ci
npm run dev
```

Open http://127.0.0.1:4173. The initial history download requires network access. Optional settings are listed in `.env.example`; copy it to `.env` and set only what you need. Local data stays in the ignored `data/` directory.

```sh
npm test
npm run build
npm start
```

Self-hosting guides: [Cloud deployment](docs/CLOUD-DEPLOYMENT.md), [Gno realm](docs/GNO-DEPLOYMENT.md), [Automatic reporting](docs/AUTOMATIC-REPORTING.md), [Telegram](docs/TELEGRAM.md).

Keep secrets in server-side configuration, never frontend variables or Git. Browser workspaces are not authenticated user accounts; operators should configure rate limits and monitor quotas before opening a deployment to unrestricted traffic.

## License

[MIT](LICENSE)
