import { Router } from 'express';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { queryGno, queryString } from './gno.js';

export const deploymentOwner = 'g1cuamdtv2hqd573gkdd7uc638sm83a333jh8hu7';
export const deploymentRealm = `gno.land/r/${deploymentOwner}/market_radar_v1`;
const rpc = 'https://rpc.onyx.testnets.gno.land';
export const deploymentRouter = Router();
export function validateDeploymentPackage(path: string, name: string, source: {name: string; body: string}[]) {
  let previousName: string | undefined;
  for (const file of source) {
    if (previousName !== undefined && previousName >= file.name) throw new Error('Package files must be sorted by name and unique');
    previousName = file.name;
  }
  const expected = path.split('/').at(-1);
  if (name !== expected) throw new Error(`Package name ${name} does not match path ${expected}`);
  const module = source.find(file => file.name === 'gnomod.toml')?.body.match(/^module\s*=\s*"([^"]+)"/m)?.[1];
  if (module !== path) throw new Error('Module path does not match deployment path');
  const code = source.filter(file => file.name.endsWith('.gno'));
  if (!code.length) throw new Error('No deployable Gno source');
  for (const file of code) {
    const declared = file.body.match(/^package\s+([a-zA-Z_][a-zA-Z0-9_]*)\s*$/m)?.[1];
    if (declared !== name) throw new Error(`${file.name}: package declaration does not match ${name}`);
  }
}
async function files() {
  const source = await Promise.all(['gnomod.toml', 'radar.gno'].map(async name => ({ name,
    body: (await readFile(`gno/radar/${name}`, 'utf8')).replace('gno.land/r/market_radar_v1', deploymentRealm),
  })));
  validateDeploymentPackage(deploymentRealm, 'market_radar_v1', source);
  return source;
}
const digest = (text: string) => createHash('sha256').update(text).digest('hex');
deploymentRouter.get('/manifest', async (_req, res) => {
  const source = await files();
  const gas = JSON.parse((await queryGno(rpc, 'auth/gasprice', '')).text);
  const storage = JSON.parse((await queryGno(rpc, 'params/vm:p:storage_price', '')).text);
  res.json({ owner: deploymentOwner, realm: deploymentRealm, chainId: 'onyx-1', rpc,
    gasPrice: gas, storagePrice: storage, maxDeposit: '10000000ugnot',
    files: source.map(file => ({ ...file, sha256: digest(file.body) })),
    message: { type: '/vm.m_addpkg', value: { creator: deploymentOwner, send: '', max_deposit: '10000000ugnot',
      package: { name: 'market_radar_v1', path: deploymentRealm, files: source } } },
  });
});
deploymentRouter.get('/status', async (_req, res) => {
  const meta = z.object({ status: z.enum(['absent', 'inert', 'live']), reason: z.string().optional(), height: z.number().optional() })
    .parse(JSON.parse((await queryGno(rpc, 'vm/qpkgmeta_json', deploymentRealm)).text));
  const balance = z.string().parse(JSON.parse((await queryGno(rpc, `bank/balances/${deploymentOwner}`, '')).text));
  if (meta.status !== 'live') { res.json({ ...meta, balance, realm: deploymentRealm, sourceVerified: false }); return; }
  const source = await files();
  const deployed = await queryGno(rpc, 'vm/qfile', `${deploymentRealm}/radar.gno`);
  const expected = source.find(file => file.name === 'radar.gno');
  const sourceVerified = !!expected && digest(deployed.text) === digest(expected.body);
  const countResult = await queryGno(rpc, 'vm/qeval', `${deploymentRealm}.RuleCount()`);
  const countMatch = countResult.text.match(/^\((\d+) int\)/);
  const ruleCount = countMatch ? Number(countMatch[1]) : null;
  const receipt = await queryGno(rpc, 'vm/qrender', `${deploymentRealm}:`);
  res.json({ ...meta, balance, realm: deploymentRealm, sourceVerified, ruleCount, render: receipt.text });
});
deploymentRouter.get('/rule/:id', async (req, res) => {
  const id = z.coerce.number().int().min(0).max(9999).parse(req.params.id);
  res.json(await queryString(rpc, `${deploymentRealm}.RuleInfo(${id})`));
});
