import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';

const address = process.argv[2];
if (!address || !/^g1[023456789acdefghjklmnpqrstuvwxyz]{38}$/.test(address)) {
  throw new Error('Usage: node scripts/prepare-gno.mjs <public-g1-address>. Never supply a seed or private key.');
}
const realm = `gno.land/r/${address}/market_radar_v1`;
const destination = resolve('data', 'gno-deploy');
await mkdir(destination, { recursive: true });
for (const name of ['radar.gno', 'gnomod.toml']) {
  const source = await readFile(resolve('gno/radar', name), 'utf8');
  await writeFile(resolve(destination, name), source.replace('gno.land/r/market_radar_v1', realm));
}
process.stdout.write(JSON.stringify({ realm, directory: destination, chain: 'onyx-1',
  next: 'Review the source, fund your test wallet, and follow docs/GNO-DEPLOYMENT.md. No transaction has been sent.' }, null, 2) + '\n');
