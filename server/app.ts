import express from 'express';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { defaultRule, ruleInputSchema, MINUTE, type Snapshot } from '../shared/model.js';
import { replayMarkets, runReplay } from './replay.js';
import { deploymentRouter } from './deployment.js';

try { process.loadEnvFile(); } catch { /* .env is optional. */ }
import { store, reporter, gno, feed, telegram } from './runtime.js';
import { readState, readHistories, cloudMarkets, cloudFeed, type CloudState } from './cloud-state.js';
import { ReportingStore } from './reporting-store.js';
import { hashSchema } from '../shared/reporting.js';
let cloud:CloudState|null=null;
export const app = express();
const publicRecords=new ReportingStore();
app.disable('x-powered-by');
app.use(express.json({ limit: '20kb' }));
app.use('/api', (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET' && req.header('x-radar-client') !== 'browser') { res.status(403).json({ error: 'Same-origin client header required' }); return; }
  const origin = req.header('origin');
  if (origin && new URL(origin).host !== req.header('host')) { res.status(403).json({ error: 'Cross-origin request rejected' }); return; }
  const raw = req.headers.cookie?.split(';').map(c => c.trim()).find(c => c.startsWith('radar_session='))?.slice(14);
  const owner = z.string().uuid().safeParse(raw);
  const session = owner.success ? owner.data : randomUUID();
  if (!owner.success) res.cookie('radar_session', session, { httpOnly: true, secure: !!process.env.VERCEL, sameSite: 'strict', maxAge: 365 * 86400_000 });
  res.locals.owner = session;
  next();
});

const querySchema = z.object({
  mode: z.enum(['live', 'replay']).default('live'),
  priceMinutes: z.coerce.number().int().min(1).max(60).default(5),
  volumeMinutes: z.coerce.number().int().min(1).max(60).default(5),
});
app.use('/api/deployment', deploymentRouter);
app.use('/api/telegram',telegram.router);
app.use('/api/reporting',async(req,_res,next)=>{
  if(process.env.RADAR_CLOUD_MODE==='api'){try{cloud=await readState();reporter.restoreRuntime({...cloud.reporter,available:cloud.reporter.available&&Date.now()-cloud.updatedAt<90000});if(req.path==='/prepare'){const rule=(await store.rules(z.string().parse(_res.locals.owner))).find(r=>r.id===req.body?.ruleId);if(rule)for(const [symbol,candles] of Object.entries(await readHistories(cloud,rule.symbol)))if(symbol===rule.symbol)await store.saveCandles(symbol,candles);}}catch{reporter.restoreRuntime({available:false,address:'',balance:'',error:'Cloud scanner has not published a fresh heartbeat yet'});}}
  next();
},reporter.router);
app.get('/api/health', async (_req,res)=>{if(process.env.RADAR_CLOUD_MODE==='api'){try{cloud=await readState();}catch{cloud=null;}}res.json({status:'ok',storage:process.env.RADAR_DATA_URL?'sites':'local',feed:cloud?cloudFeed(cloud):feed.status(),gno:(cloud?.gno??gno.state).status,workerUpdatedAt:cloud?.updatedAt??null});});
app.get('/api/snapshot', async (req, res) => {
  if(process.env.RADAR_CLOUD_MODE==='api'){try{cloud=await readState();}catch{cloud=null;}}
  const { mode, priceMinutes, volumeMinutes } = querySchema.parse(req.query);
  const owner = z.string().parse(res.locals.owner);
  if (!(await store.rules(owner)).length && !req.headers.cookie?.includes('radar_initialized=1')) {
    await store.saveRule(owner, defaultRule);
    res.cookie('radar_initialized', '1', { httpOnly: true, secure: !!process.env.VERCEL, sameSite: 'strict', maxAge: 365 * 86400_000 });
  }
  const now = Date.now(), end = Math.floor(now / MINUTE) * MINUTE;
  const rules = await store.rules(owner);
  const snapshot: Snapshot = {
    mode, now, source: mode === 'live' ? 'Binance Spot · USDT pairs' : 'Synthetic scenario · not market history',
    feed: mode === 'live' ? (cloud?cloudFeed(cloud):feed.status()) : { status: 'live', message: 'Deterministic demo · isolated from live alerts', updatedAt: end },
    markets: mode === 'live' ? (cloud?await cloudMarkets(cloud,priceMinutes,volumeMinutes):feed.markets(priceMinutes,volumeMinutes)) : replayMarkets(priceMinutes, volumeMinutes, end),
    rules, alerts: mode === 'live' ? await store.alerts(owner) : runReplay(rules, end, 'scenario'), gno: cloud?.gno ?? gno.state,
  };
  res.json(snapshot);
});
app.get('/api/markets/:symbol/candles',async(req,res)=>{
  const symbol=z.string().regex(/^[A-Z0-9]{2,20}USDT$/).parse(req.params.symbol);
  if(process.env.RADAR_CLOUD_MODE==='api'){
    const state=await readState();if(!state.markets.some(m=>m.symbol===symbol)){res.status(404).json({error:'Market not found'});return;}
    res.json((await readHistories(state,symbol))[symbol]?.slice(-120)??[]);
  }else{if(!feed.supports(symbol)){res.status(404).json({error:'Market not found'});return;}res.json((await store.candles(symbol)).slice(-120));}
});
app.post('/api/rules', async (req, res) => {
  const owner = z.string().parse(res.locals.owner);
  if ((await store.rules(owner)).length >= 20) { res.status(400).json({ error: 'Maximum 20 rules per browser profile' }); return; }
  const rule = ruleInputSchema.parse(req.body);
  if (rule.symbol !== '*' && !(process.env.RADAR_CLOUD_MODE==='api'?(await readState()).markets.some(m=>m.symbol===rule.symbol):feed.supports(rule.symbol))) { res.status(400).json({ error: 'Unsupported market' }); return; }
  res.status(201).json(await store.saveRule(owner, rule));
});
app.put('/api/rules/:id', async (req, res) => {
  const owner = z.string().parse(res.locals.owner);
  if (!(await store.rules(owner)).some(r => r.id === req.params.id)) { res.status(404).json({ error: 'Rule not found' }); return; }
  const rule=ruleInputSchema.parse(req.body);
  if(rule.enabled&&rule.symbol!=='*'&&!(process.env.RADAR_CLOUD_MODE==='api'?(await readState()).markets.some(m=>m.symbol===rule.symbol):feed.supports(rule.symbol))){res.status(400).json({error:'Unsupported market'});return;}
  res.json(await store.saveRule(owner, rule, req.params.id));
});
app.delete('/api/rules/:id', async (req, res) => { await store.deleteRule(z.string().parse(res.locals.owner), req.params.id); res.status(204).end(); });
app.get('/api/gno/receipt', async (_req, res) => {
  if (!gno.state.realm) { res.status(409).json({ error: 'A deployed testnet realm has not been configured yet' }); return; }
  const { queryGno } = await import('./gno.js');
  res.json(await queryGno(gno.state.testnetRpc, 'vm/qrender', `${gno.state.realm}:`));
});
app.get('/api/public/receipts/:id',async(req,res)=>{const id=z.coerce.number().int().min(0).parse(req.params.id);const {queryString}=await import('./gno.js');const {ONYX_RPC,ONYX_REALM}=await import('../shared/reporting.js');res.json(await queryString(ONYX_RPC,`${ONYX_REALM}.Receipt(${id})`));});
app.get('/api/public/receipts',async(_req,res)=>res.json(await publicRecords.receipts()));
app.get('/api/public/evidence/:hash',async(req,res)=>{const evidence=await publicRecords.publicEvidence(hashSchema.parse(req.params.hash));if(!evidence){res.status(404).json({error:'Confirmed evidence not found'});return;}res.json(evidence);});
app.use('/api', (_req, res) => res.status(404).json({ error: 'Endpoint not found' }));
app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  if (error instanceof z.ZodError) { res.status(400).json({ error: error.issues.map(i => `${i.path.join('.')}: ${i.message}`).join('; ') }); return; }
  process.stderr.write(`${JSON.stringify({ event: 'request_error', message: error instanceof Error ? error.message : String(error) })}\n`);
  res.status(500).json({ error: 'Request failed. Check the server log.' });
});
