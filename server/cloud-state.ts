import { gzipSync, gunzipSync } from 'node:zlib';
import { z } from 'zod';
import { candleSchema, gnoSchema, marketSchema, snapshotSchema } from '../shared/model.js';
import { calculateMetrics } from '../shared/signals.js';
import { siteRequest } from './database.js';
const schema=z.object({updatedAt:z.number(),feed:snapshotSchema.shape.feed,markets:z.array(marketSchema),gno:gnoSchema,
  histories:z.record(z.string(),z.array(candleSchema)),reporter:z.object({available:z.boolean(),address:z.string(),balance:z.string(),error:z.string()})});
export type CloudState=z.infer<typeof schema>;
let cache:CloudState|null=null,checkedAt=0;
export async function publishState(state:CloudState){await siteRequest('/objects/market-state.gz',{method:'PUT',body:new Uint8Array(gzipSync(JSON.stringify(state))),headers:{'Content-Type':'application/octet-stream'}});}
export async function readState(){
  if(cache&&Date.now()-checkedAt<15000)return cache;
  const response=await siteRequest('/objects/market-state.gz');
  cache=schema.parse(JSON.parse(gunzipSync(new Uint8Array(await response.arrayBuffer())).toString()));checkedAt=Date.now();return cache;
}
export function cloudMarkets(state:CloudState,priceMinutes:number,volumeMinutes:number){return state.markets.map(m=>({...m,metrics:calculateMetrics(state.histories[m.symbol]??[],Date.now(),priceMinutes,volumeMinutes)}));}
export function cloudFeed(state:CloudState){return Date.now()-state.updatedAt>90000?{...state.feed,status:'degraded' as const,message:'Background scanner is offline; showing the last stored market snapshot'}:state.feed;}
