# Automatic market reporting on Onyx

The dashboard connects Adena and asks the owner to sign a public single-market rule. A separate reporter pays testnet fees and submits matching Binance Spot observations. The owner does not sign each observation. This implementation is pinned to `onyx-1` and the deployed `market_radar_v1` realm in `shared/reporting.ts` and `tools/reporter/main.go`.

## Verified live result — December 6, 2026

The full Chrome/Adena dashboard flow succeeded on Onyx. A low-threshold verification alert used ALGOUSDT, volume-only mode, a 60-minute volume window, a 1.1× threshold and a 1,000 USDT floor. This threshold exercises delivery and is not a recommended trading strategy.

- Owner-signed rule #2: `80a4b099bbe994c3063d919ce1c6c5c964c4563f28b65626864795b069e16444`.
- Automatically signed report: `800bbcd1b661d8e3e9c9be9fe39be29c29697da8d2586837bddeee83062a03c0`, accepted at block **1648836**, receipt **#1**.
- [Public receipt](https://onyx.testnets.gno.land/r/g1cuamdtv2hqd573gkdd7uc638sm83a333jh8hu7/market_radar_v1:1).
- Observation ended at **01:47 on December 6, 2026, Asia/Saigon**. Binance's 60 closed candles independently returned **3,278,787.7488 USDT** quote volume, matching the conservative on-chain value **3,278,787**. Reported RVOL was approximately **2.5519×**.
- Evidence SHA-256: `6cc36ed183f39feeb8047c0da5be1095dd64ec8fbbebe9d6f6ac1d0af846f25d`. Both the stored JSON digest and receipt reference matched.
- The reporter spent **0.069015 GNOT test**: 0.010415 gas plus 0.058600 storage. The owner signed rule creation only; no Adena prompt was needed for the report.
- The dashboard displayed `confirmed · receipt #1`; **Stop reporting** was then exercised successfully. Both this ALGO binding and the earlier PENDLE verification binding are paused. PENDLE rule #1 was created successfully but its market conditions fell below threshold before a report was generated.

The automated checks also cover evidence windows, conservative rounding, invalid observations, owner isolation, transaction ownership verification, wallet/network changes, and an uncertain broadcast across restart that reuses exactly the same signed bytes and confirms once. Live network interruption was not induced; that recovery case uses controlled RPC/signing responses with a real SQLite file.

## Use the configured local installation

1. Run `npm run dev` and open http://127.0.0.1:4173 in Chrome with Adena installed.
2. In Live mode, create an alert for one symbol. “All supported markets” alerts remain local.
3. Choose **Connect Adena**, then **Connect wallet**. Select Onyx if prompted.
4. Check that the dedicated reporter is ready and funded. Choose the alert and select **Sign rule & enable automatic reporting**.
5. Review the CreateRule transaction in Adena, including its market, thresholds and reporter. After confirmation, the server verifies the transaction and starts watching.
6. A matching completed candle produces an entry under **On-chain delivery**, with source evidence and an accepted receipt link. Use **Stop reporting** to pause further signing.

The browser can close while the server continues. The computer and server must remain running. Editing, deleting or pausing the local alert invalidates its binding; publish the current rule again to enable it. Stop reporting pauses this local worker; it does not revoke the reporter in the public realm. Already submitted transactions can still confirm. Use the realm owner's UpdateRule function to revoke a reporter on-chain.

If rule creation confirms but linking is interrupted, **Finish linking confirmed transaction** retries without asking for another signature. Keep the same browser tab/session. Rules and evidence use the local browser's HttpOnly workspace cookie; connecting a wallet does not migrate another browser profile's data.

## Install the Windows signer on another machine

Requires Go compatible with Gno v1.8.1, Node.js 24+, Git and Windows. The Windows key adapter uses DPAPI; the cloud deployment uses the separate Linux adapter. The already configured workstation has its binary and encrypted key outside the repository.

In PowerShell, replace the source path with your checkout. Build against the official pinned Gno checkout:

```powershell
$radarSource = (Resolve-Path .).Path
$radarTools = Join-Path $env:LOCALAPPDATA 'MarketRadar'
New-Item -ItemType Directory -Force -Path $radarTools | Out-Null
git clone --branch v1.8.1 --depth 1 https://github.com/gnolang/gno.git "$radarTools/gno"
Push-Location "$radarTools/gno"
go build -o "$radarTools/reporter.exe" "$radarSource/tools/reporter/main.go" "$radarSource/tools/reporter/key_windows.go"
Pop-Location
$env:GNO_REPORTER_KEY_PATH = "$radarTools/reporter.dpapi"
'{"action":"init"}' | & "$radarTools/reporter.exe"
```

The command prints only a public address and chain ID. Fund that address from the [Onyx test faucet](https://onyx.testnets.gno.land/faucet). Put the absolute binary and encrypted-key paths into `.env`:

```dotenv
GNO_REPORTER_BIN=C:/Users/YOUR_USER/AppData/Local/MarketRadar/reporter.exe
GNO_REPORTER_KEY_PATH=C:/Users/YOUR_USER/AppData/Local/MarketRadar/reporter.dpapi
```

Restart the server after changing these values. The key is encrypted for the Windows user and never sent to the frontend. Losing the encrypted file or its Windows decryption context requires a new reporter and new owner-signed rules. DPAPI does not protect against another process already running as that same Windows user. Keep this development server on localhost and run one server instance per database/reporter key.

## Data and delivery semantics

- Source: Binance Spot, USDT pairs, completed one-minute candles. Independent price and volume windows use the same definitions as local alerts; RVOL compares against the median of 20 earlier non-overlapping windows.
- The report contains integer price endpoints and volumes. The market identifier records the price scale; quote volumes use whole USDT (`q1`). The adapter rounds conservatively and refuses a rounded observation that fails the rule. Very small price moves may be suppressed by precision limits.
- Evidence contains the source, symbol, exact rule, required candles, scales and submitted arguments. SHA-256 covers the exact compact JSON returned by the Source evidence endpoint. The realm stores `sha256:<digest>`. Evidence remains on this server; download it for independent preservation.
- Triggers and jobs persist atomically in SQLite. Signed bytes are persisted before broadcast. After interruption, the worker checks that transaction hash and retries identical bytes before using another account sequence. A queued job is checked against the current local and on-chain rule before signing.
- Queued observations older than 95 seconds are dropped; the realm independently enforces freshness. Missing candles and stale feeds suppress reporting. No synthetic or replay candles are substituted. Expired/failed attempts remain visible; a rule re-arms using its cooldown and hysteresis rather than automatically replaying old signals.
- At most 20 report attempts per UTC day across the local server, with at most 0.02 GNOT gas and 2 GNOT storage deposit per report. Those are caps, not estimated costs. Rule creation has a separate owner-paid Adena fee and a 2 GNOT storage cap. All signing is Onyx testnet only.
- The realm verifies the designated reporter, arithmetic, windows and duplicate observations. It trusts the reporter about Binance data. This is a traceable observation record, not a decentralized price oracle or an investment recommendation.

## Troubleshooting

- **Unavailable reporter:** verify both absolute external paths, the current Windows user, network access and realm activation; restart after correcting setup.
- **Waiting for Onyx:** use the linking retry button; do not sign another rule while that transaction is pending.
- **No report:** check Live mode, fresh history, single-market selection, the exact rule conditions, cooldown, daily quota and reporter balance. Existing enabled reports keep running even if you view the separate replay screen.
- **Paused / local version changed:** sign the current alert to create a fresh binding. This preserves the previous public rule and receipts.
- **Simulation rejected:** the delivery entry includes the chain's error. Correct funding or rule state before enabling a new attempt.

No CoinGlass subscription is required. Gno launchpad discovery is a separate read-only source; native Gno token price/volume reporting is not implemented here.
