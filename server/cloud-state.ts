import { gzipSync, gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { candleSchema, gnoSchema, marketSchema, snapshotSchema, type Candle } from '../shared/model.js';
import { calculateMetrics } from '../shared/signals.js';
import { siteRequest } from './database.js';

const historiesSchema = z.record(z.string(), z.array(candleSchema));
const shardSchema = z.object({key:z.string().regex(/^history-[0-3]-[01]\.gz$/),hash:z.string().regex(/^[a-f0-9]{64}$/)});
const catalogSchema = z.object({known:z.array(z.string()),recent:z.record(z.string(),z.number()),updatedAt:z.number()});
const schema = z.object({updatedAt:z.number(),feed:snapshotSchema.shape.feed,markets:z.array(marketSchema),gno:gnoSchema,
  histories:historiesSchema.default({}),historyShards:z.array(shardSchema).default([]),catalog:catalogSchema.default({known:[],recent:{},updatedAt:0}),
  reporter:z.object({available:z.boolean(),address:z.string(),balance:z.string(),error:z.string()})});
export type CloudState = z.infer<typeof schema>;
const compactCandle = z.tuple([z.number().int(),z.number().positive(),z.number().positive(),z.number().positive(),z.number().positive(),z.number().nonnegative(),z.number().int().nonnegative()]);
const compactHistory = z.record(z.string(),z.array(compactCandle));
export function encodeHistory(histories: Record<string,Candle[]>) {
  return JSON.stringify(Object.fromEntries(Object.entries(histories).sort(([a],[b])=>a.localeCompare(b)).map(([symbol,candles]) =>
    [symbol,candles.map(c=>[c.time,c.open,c.high,c.low,c.close,c.quoteVolume,c.trades])])));
}
export function decodeHistory(raw: string): Record<string,Candle[]> {
  return Object.fromEntries(Object.entries(compactHistory.parse(JSON.parse(raw))).map(([symbol,rows]) =>
    [symbol,rows.map(([time,open,high,low,close,quoteVolume,trades])=>({time,open,high,low,close,quoteVolume,trades}))]));
}
export function historyShard(symbol: string) {return [...symbol].reduce((n,c)=>(n*31+c.charCodeAt(0))>>>0,0)%4;}
const digest = (raw:string)=>createHash('sha256').update(raw).digest('hex');
let cache:CloudState|null=null, checkedAt=0;
let reading:Promise<CloudState>|null=null;
let published:CloudState['historyShards']=[];
const historyCache = new Map<string, {hash:string;data:Record<string,Candle[]>}>();
const pending = new Map<string,Promise<Record<string,Candle[]>>>();
export function restorePublication(state:CloudState) {published=state.historyShards;}
export async function publishState(state:CloudState) {
  const groups:Record<string,Candle[]>[] = Array.from({length:4},()=>({}));
  for(const [symbol,candles] of Object.entries(state.histories)) {const group=groups[historyShard(symbol)];if(group)group[symbol]=candles;}
  const shards=await Promise.all(groups.map(async(group,index)=>{
    const raw=encodeHistory(group),hash=digest(raw),previous=published[index];
    if(previous?.hash===hash)return previous;
    const slot=previous?.key===`history-${index}-0.gz`?1:0;
    const key=`history-${index}-${slot}.gz`;
    await siteRequest(`/objects/${key}`,{method:'PUT',body:new Uint8Array(gzipSync(raw)),headers:{'Content-Type':'application/octet-stream'}});
    return {key,hash};
  }));
  const next={...state,histories:{},historyShards:shards};
  await siteRequest('/objects/market-state-v2.gz',{method:'PUT',body:new Uint8Array(gzipSync(JSON.stringify(next))),headers:{'Content-Type':'application/octet-stream'}});
  published=shards;
}
export async function readState():Promise<CloudState> {
  if(cache&&Date.now()-checkedAt<15000)return cache;
  if(reading)return reading;
  reading=(async()=>{
    let response:Response;
    try{response=await siteRequest('/objects/market-state-v2.gz');}
    catch(error){if(!(error instanceof Error)||error.message!=='Data service HTTP 404')throw error;response=await siteRequest('/objects/market-state.gz');}
    const state=schema.parse(JSON.parse(gunzipSync(new Uint8Array(await response.arrayBuffer())).toString()));
    cache=state;checkedAt=Date.now();return state;
  })();
  try{return await reading;}finally{reading=null;}
}
export async function readHistories(state:CloudState,symbol?:string):Promise<Record<string,Candle[]>> {
  if(!state.historyShards.length)return symbol?{[symbol]:state.histories[symbol]??[]}:state.histories;
  const refs=symbol?state.historyShards.filter((_,i)=>i===historyShard(symbol)):state.historyShards;
  const groups=await Promise.all(refs.map(async ref=>{
    const saved=historyCache.get(ref.key);if(saved?.hash===ref.hash)return saved.data;
    const inflight=pending.get(ref.hash);if(inflight)return inflight;
    const work=(async()=>{
      const response=await siteRequest(`/objects/${ref.key}`);
      const raw=gunzipSync(new Uint8Array(await response.arrayBuffer())).toString();
      if(digest(raw)!==ref.hash){checkedAt=0;throw new Error('Market history changed; retry the snapshot');}
      const data=decodeHistory(raw);historyCache.set(ref.key,{hash:ref.hash,data});return data;
    })();
    pending.set(ref.hash,work);try{return await work;}finally{pending.delete(ref.hash);}
  }));
  return Object.fromEntries(groups.flatMap(group=>Object.entries(group)));
}
export async function cloudMarkets(state:CloudState,priceMinutes:number,volumeMinutes:number) {
  if(priceMinutes===5&&volumeMinutes===5)return state.markets.map(m=>Date.now()-m.metrics.asOf<=90000?m:{...m,metrics:calculateMetrics([],Date.now(),5,5)});
  const histories=await readHistories(state);
  return state.markets.map(m=>({...m,metrics:calculateMetrics(histories[m.symbol]??[],Date.now(),priceMinutes,volumeMinutes)}));
}
export function cloudFeed(state:CloudState){return Date.now()-state.updatedAt>90000?{...state.feed,status:'degraded' as const,message:'Background scanner is offline; showing the last stored market snapshot'}:state.feed;}
