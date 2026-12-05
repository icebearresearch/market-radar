# Vercel + Sites

Self-hosting reference for a Vercel application with a private Sites storage service. Keep the storage service owner-private: its SQL and object endpoints require server-to-server authentication.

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
- R2 stores a lightweight market snapshot and four compressed history shards. Each shard alternates between two bounded object slots; a SHA-256 reference rejects overwritten or mismatched history. Unchanged shards are not written again. Startup restores history before requesting missing Binance candles. Evidence in D1 is frozen per report.
- The scanner consumes closed one-minute candles, calculates alerts, publishes snapshots every 15 seconds and submits eligible Gno reports. One database lease coordinates overlapping deploys. A reporter with less than 60 seconds of lease validity cannot broadcast.
- API functions handle browser requests without starting scanners. The default 5-minute view uses precomputed metrics; other windows load cached history shards. Overview charts carry 30 candles per market and a detail request loads 120 candles for the selected market. A heartbeat older than 90 seconds marks the feed degraded and disables new reporting setup.
- The Go helper can only sign `SubmitReport` on the configured Onyx realm. It cannot sign transfers or arbitrary contract calls. It also decodes confirmed rule transactions.

## Build and deploy

Requires Node 24+, Go 1.25.9+ and the Gno v1.8.1 source checkout. Build the Linux helper from `tools/reporter/main.go` and `tools/reporter/key_linux.go` against that checkout; place the output at `bin/reporter`. See the reproducible build command in `scripts/build-signer.mjs`.

```sh
npm ci
npm run build:signer
npm test
npm run build
vercel link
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

The Sites source is under `services/sites-data`. Copy `.openai/hosting.example.json` to `.openai/hosting.json` and replace `YOUR_SITES_PROJECT_ID` with your own private Site ID. This local manifest is ignored by Git and attaches D1 and R2. Ordered SQL migrations are under `drizzle`; build with `node build.mjs`, then publish through Sites. Migration files already applied to hosted storage must not be modified.

## Hosting limits

Check current [Vercel daemon limits](https://vercel.com/docs/daemons/limits) and your Sites storage quotas before deploying. A free plan may not cover a continuously running scanner. Configure usage alerts and request rate limits for your deployment.

Run `scripts/cloud-smoke.ts` with your server-side Sites credentials to verify workspace isolation, persistence, transaction rollback and object storage. It creates and removes its own test data.

Browser sessions identify workspaces; connecting a wallet does not provide account recovery. Do not expose the storage service publicly or put its access token in browser code. Only confirmed signal evidence is intentionally public through the application API.
