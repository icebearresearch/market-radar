# Deploying the Market Radar realm

Status (2026-12-06): deployed through Adena, automatically approved, and live on Onyx. Deployed source matches the local SHA-256. The real wallet flow created rule #0 and accepted synthetic report/receipt #0.

- Realm: `gno.land/r/g1cuamdtv2hqd573gkdd7uc638sm83a333jh8hu7/market_radar_v1`
- Deployment transaction: `42c2c59ad4f8077d9a2d0d1e6ac9326d4b6d6e41d2e41a56783c698f2d249acb`
- Confirmed block: `1648311`; execution succeeded. Fee: `10956ugnot` (0.010956 GNOT test).
- [Package approval status](https://gpas.onyx.testnets.gno.land/?path=gno.land/r/g1cuamdtv2hqd573gkdd7uc638sm83a333jh8hu7/market_radar_v1)
- [Live realm and receipt](https://onyx.testnets.gno.land/r/g1cuamdtv2hqd573gkdd7uc638sm83a333jh8hu7/market_radar_v1)
- CreateRule transaction: `f61277923a35af729bbbe35301c0e93fcc3a892f4feabb5d1c57853c94dc66c0`, block `1648345`.
- SubmitReport transaction: `de7a1e0fefb5bc30535cb456bd8444cbb0b5ee3ec281ece045e4aa3eff01b9fc`, block `1648350`.
- Receipt #0: `demo:synthetic:GNOT`, 5-minute windows, price 100 → 106 (+6%), volume 400 against 20 baseline windows of 100 (4×). This is explicitly synthetic data.
- Final test balance: `48244732ugnot` (48.244732 GNOT test). The 1.755268 GNOT difference from faucet funding includes gas and storage deposits across activation, rule creation, and reporting; it is not all gas.

Validation: 13 application tests and production build passed. The exact HTTP transaction package passes the official Gno package validator. The 12 local realm tests cover authorization, threshold arithmetic, freshness and duplicate rejection; these rejection cases were not broadcast as failing testnet transactions. The three successful transactions above were independently verified through Onyx RPC.

The local `/deploy.html` helper connects Adena, checks the account and Onyx chain before each signing request, and verifies deployed source before enabling the synthetic demo actions. Package files must be sorted lexicographically by filename in the transaction (`gnomod.toml`, then `radar.gno`); validating a directory alone does not check the serialized order sent to the wallet.

## Wallet and network

Install Adena from its official distribution and create a dedicated test wallet. Keep its seed entirely in your wallet's backup flow. Select the current Gno testnet, Onyx (`onyx-1`), and obtain faucet funds at https://onyx.testnets.gno.land/faucet. Verify current endpoints against https://docs.gno.land/resources/gnoland-networks/ before sending transactions.

This repository contains no signing key. If using gnokey, manage the key in an external keybase, never in this checkout. Do not paste recovery phrases into chat, shell command arguments, or logs.

## Prepare a personal namespace

```sh
node scripts/prepare-gno.mjs YOUR_PUBLIC_G1_ADDRESS
```

This copies only deployable source into `data/gno-deploy` and sets the module to `gno.land/r/<address>/market_radar_v1`. It sends no transaction. Inspect the generated source and module path.

Run tests with the official Gno toolchain (validated locally with v1.8.1):

```sh
cd gno/radar
gno test -v .
```

## Publish and activate

With your funded test key available to gnokey, inspect `gnokey maketx addpkg --help` for the installed version and prepare an addpkg transaction specifying the generated package directory/path, `onyx-1`, and `https://rpc.onyx.testnets.gno.land:443`. Estimate gas and storage deposit before signing; this guide deliberately does not assume a fixed fee.

Onyx's deployment configuration includes an inert-package approval policy. A successful addpkg may leave code inactive until the network's package approval process enables it. Follow the current documented process; do not treat successful upload as a working deployment.

After activation, query `Render("")`, create a rule through gnoweb's function interface, submit a clearly labeled test observation through its designated reporter, and read the returned receipt. Validate rejection of unauthorized, stale and duplicate reports before using the realm for live signals.

## Report conventions

- Unix seconds for observation/start times. Price and volume start times must match their rule windows.
- Price endpoints use the same fixed-point scale. Price threshold is basis points: 500 = 5%.
- Relative volume uses thousandths: 3000 = 3×. All volume fields share one explicitly documented source/quote scale.
- `baseline` is exactly 20 comma-separated prior-window volumes. `evidence` identifies the dataset/source/block. The reporter must preserve the full evidence off-chain.
- Values are bounded at 10 billion units to prevent integer overflow. Choose and document scale per market; this MVP rejects values beyond the bound.
- The report is an assertion by the designated reporter, not a decentralized oracle proof.

Receipt fields, separated by `|`: rule ID, version, owner, reporter, market, mode, price threshold, volume threshold, volume floor, observed time, price start, volume start, price before, price after, current volume, baseline CSV, evidence reference, recorded time.

Finally set `GNO_RADAR_REALM` in `.env` and restart the app. Dashboard wallet signing and automatic Binance reporting are implemented for the deployed Onyx realm. See [reporter setup and operating limits](AUTOMATIC-REPORTING.md). The reporter's fixed realm must match the deployed module; changing the display configuration alone does not retarget signing.
