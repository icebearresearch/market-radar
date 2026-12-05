# Vercel + Sites

Public dashboard: https://market-radar-lake.vercel.app/

The Vercel project is `photo-booth-test/market-radar`. The Sites data service is owner-private. Keep that access policy: its SQL/object endpoints are exclusively for authenticated backend calls.

```mermaid
flowchart LR
  User[Browser + Adena] --> Web[Vercel dashboard / API]
  Web --> Data[Sites D1 + R2]
  Binance[Binance Spot] --> Scanner[Vercel scanner daemon]
  Scanner --> Data
  Scanner --> Gno[Gno Onyx receipts]
  Scanner --> Telegram[Telegram bot]
  User --> Gno
```

## Responsibilities

- D1 stores browser rules, trigger state, immutable evidence records, signed transaction outbox, Telegram pairings and delivery jobs.
- R2 stores compressed current market history and the scanner heartbeat. History is rebuildable from Binance. Evidence in D1 is frozen per report.
- The scanner consumes closed one-minute candles, calculates alerts, publishes snapshots every 15 seconds and submits eligible Gno reports. One database lease coordinates overlapping deploys. A reporter with less than 60 seconds of lease validity cannot broadcast.
- API functions handle browser requests without starting scanners. They recompute metrics for the selected 1–60 minute windows from the stored history. A heartbeat older than 90 seconds marks the feed degraded and disables new reporting setup.
- The Go helper can only sign `SubmitReport` on the configured Onyx realm. It cannot sign transfers or arbitrary contract calls. It also decodes confirmed rule transactions.

## Build and deploy

Requires Node 24+, Go 1.25.9+ and the Gno v1.8.1 source checkout. Build the Linux helper from `tools/reporter/main.go` and `tools/reporter/key_linux.go` against that checkout; place the output at `bin/reporter`. See the reproducible build command in `scripts/build-signer.mjs`.

```sh
npm ci
npm run build:signer
npm test
npm run build
vercel link --project market-radar --scope photo-booth-test
vercel project inspect --non-interactive
vercel deploy --prod
```

Set these runtime environment variables before deployment:

| Variable | Purpose |
| --- | --- |
| `RADAR_DATA_URL` | Private Sites service origin |
| `RADAR_DATA_TOKEN` | Sites service access token, stored as a Secret |
| `GNO_RADAR_REALM` | Deployed Onyx realm path |
| `GNO_REPORTER_KEY_HEX` | Dedicated testnet reporter's 32-byte key, stored as a Secret; never the user's Adena seed |
| `TELEGRAM_BOT_TOKEN` | Optional Telegram Secret |
| `RADAR_PUBLIC_URL` | Optional public dashboard origin |

Windows local reporting retains its existing DPAPI-encrypted key outside the repository. Never commit keys, `.env` files, database files, source-access credentials or Vercel environment downloads.

The Sites source is under `services/sites-data`. Its hosting manifest attaches D1 and R2. Ordered SQL migrations are under `drizzle`; build with `node build.mjs`, then publish through Sites. Migration files already applied to hosted storage must not be modified.

## Free-tier operation

The scanner uses one 1 GiB instance in Singapore. Vercel Hobby currently grants 420 GB-hours of provisioned memory and five active CPU-hours per month. This does **not** cover continuous operation for a whole month; Vercel stops daemons when either quota is exhausted. Monitor the project usage before demos. There is no paid upgrade configured by this project.

See [Vercel daemon limits](https://vercel.com/docs/daemons/limits). Sites storage quotas depend on the connected account. No paid market-data API is needed.

## Verification and limits

Run `scripts/cloud-smoke.ts` with server-side Sites credentials to verify owner isolation, persistence, atomic rollback and R2 readback. It creates and removes its own test rule. `scripts/migrate-receipts.ts` copies only confirmed historical receipts/evidence from local SQLite; it does not enable reporting bindings.

Browser sessions identify workspaces; a connected wallet authorizes Gno rules but does not provide account recovery. Clearing cookies creates a new workspace. Telegram still needs a bot token. Gno-native market prices, liquidation heatmaps and a hackathon demo video remain outside this release.
