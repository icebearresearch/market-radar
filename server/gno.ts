import { z } from 'zod';
import { type GnoState, type GnoToken } from '../shared/model.js';

export const GNOMI = 'gno.land/r/g1n4pl5uc4yt5r96m9w6fmdznx3x0jyg8l6arhmt/gnomi/padv3';
const responseSchema = z.object({ result: z.object({ response: z.object({
  ResponseBase: z.object({ Error: z.unknown(), Data: z.string().nullable(), Log: z.string() }),
  Height: z.string(),
}) }) });

export async function queryGno(rpc: string, path: string, expression: string): Promise<{ text: string; height: string }> {
  const url = new URL('/abci_query', rpc);
  url.searchParams.set('path', JSON.stringify(path));
  url.searchParams.set('data', `0x${Buffer.from(expression).toString('hex')}`);
  const response = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error(`Gno RPC HTTP ${response.status}`);
  const parsed = responseSchema.parse(await response.json()).result.response;
  if (parsed.ResponseBase.Error) throw new Error(parsed.ResponseBase.Log.slice(0, 180) || 'Gno query rejected');
  return { text: Buffer.from(parsed.ResponseBase.Data ?? '', 'base64').toString(), height: parsed.Height };
}
export async function queryString(rpc: string, expression: string) {
  const response = await queryGno(rpc, 'vm/qeval_json', expression);
  const value = z.object({ results: z.array(z.object({ V: z.object({ value: z.string() }) })) }).parse(JSON.parse(response.text)).results[0];
  if (!value) throw new Error('Empty Gno result');
  return { text: value.V.value, height: response.height };
}

export function parseLaunch(text: string): GnoToken {
  const parts = z.array(z.string()).min(21).parse(text.split('|'));
  const numeric = (index: number) => z.coerce.number().finite().nonnegative().parse(parts[index]);
  const id = z.string().regex(/^[A-Za-z0-9_-]+$/).parse(parts[0]);
  const creator = z.string().regex(/^g1[a-z0-9]+$/).parse(parts[11]);
  const graduated = parts[3] === '1';
  const venue = parts[20] || (parts[17] === '1' ? 'gnoswap' : '');
  return {
    id, name: z.string().parse(parts[1]), symbol: z.string().parse(parts[2]), creator,
    createdHeight: numeric(14), status: venue ? `Listed · ${venue}` : graduated ? 'Graduated' : 'Bonding curve',
    raised: `${(numeric(4) / 1e6).toLocaleString('en-US', { maximumFractionDigits: 2 })} GNOT`,
    buyers: numeric(6), sourceUrl: `https://${GNOMI}$source`, details: text,
    facts: [
      { label: 'Creator', value: creator, kind: 'observed' },
      { label: 'Curve backing', value: `${(numeric(4) / 1e6).toFixed(2)} GNOT · not DEX liquidity`, kind: 'observed' },
      { label: 'Mint mechanism', value: 'Gnomi padv3 mints on buys and burns on sells; not a security audit', kind: 'attention' },
      { label: 'Pool listing', value: venue || 'No external DEX listing reported', kind: venue ? 'observed' : 'attention' },
      { label: 'Holder concentration', value: 'Unknown · complete holder set not indexed', kind: 'unknown' },
      { label: 'LP withdrawal rights', value: 'Unknown · verify actual pool and position ownership', kind: 'unknown' },
      { label: 'Creator rug history', value: 'Unknown · no verified attribution dataset', kind: 'unknown' },
    ],
  };
}

export class GnoFeed {
  state: GnoState = { status: 'loading', message: 'Reading Gnomi launch registry', height: '', updatedAt: 0,
    chainId: 'gnoland-1', tokens: [], realm: process.env.GNO_RADAR_REALM ?? '',
    testnetRpc: process.env.GNO_TESTNET_RPC ?? 'https://rpc.onyx.testnets.gno.land' };
  private timer: ReturnType<typeof setInterval> | null = null;
  private loading = false;
  async refresh() {
    if (this.loading) return;
    this.loading = true;
    try {
      const rpc = process.env.GNO_RPC ?? 'https://rpc.gno.land';
      const statusResponse = await fetch(`${rpc}/status`, { signal: AbortSignal.timeout(10_000) });
      const status = z.object({ result: z.object({ sync_info: z.object({ latest_block_height: z.string() }), node_info: z.object({ network: z.string() }) }) }).parse(await statusResponse.json());
      const ids = await queryString(rpc, `${GNOMI}.ListIDs()`);
      const latest = ids.text.split('\n').filter(Boolean).slice(-12).reverse();
      const tokens: GnoToken[] = [];
      const height = status.result.sync_info.latest_block_height;
      for (const id of latest) {
        const validId = z.string().regex(/^[A-Za-z0-9_-]+$/).parse(id);
        const info = await queryString(rpc, `${GNOMI}.LaunchInfo(${JSON.stringify(validId)})`);
        tokens.push(parseLaunch(info.text));
      }
      this.state = { ...this.state, tokens, height, chainId: status.result.node_info.network, updatedAt: Date.now(), status: 'live', message: `Latest ${tokens.length} Gnomi launches · direct RPC` };
    } catch (error) {
      this.state = { ...this.state, status: 'error', message: error instanceof Error ? error.message : 'Gno unavailable' };
    } finally { this.loading = false; }
  }
  start() { void this.refresh(); this.timer = setInterval(() => void this.refresh(), 60_000); }
  stop() { if (this.timer) clearInterval(this.timer); }
}
