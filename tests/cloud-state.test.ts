import {describe,it,expect,vi,beforeEach} from 'vitest';
import {gunzipSync} from 'node:zlib';
import {encodeHistory,decodeHistory,publishState,readHistories,restorePublication,cloudMarkets,type CloudState} from '../server/cloud-state.js';
import {scenarioCandles} from '../server/replay.js';
import {calculateMetrics} from '../shared/signals.js';
const objects=vi.hoisted(()=>new Map<string,Uint8Array>());
const writes=vi.hoisted(()=>[] as string[]);
vi.mock('../server/database.js',()=>({siteRequest:vi.fn(async(path:string,init:RequestInit={})=>{
 if(init.method==='PUT'){if(!(init.body instanceof Uint8Array))throw new Error('Expected binary');objects.set(path,new Uint8Array(init.body));writes.push(path);return new Response('{}');}
 const data=objects.get(path);if(!data)throw new Error('Data service HTTP 404');return new Response(new Uint8Array(data));
})}));
const end=Math.floor(Date.now()/60000)*60000;
function state():CloudState {
 const candles=scenarioCandles(2,end);
 return {updatedAt:Date.now(),feed:{status:'live',message:'test',updatedAt:Date.now()},markets:[{symbol:'NEWUSDT',base:'NEW',name:'NEW',color:'#fff',price:1,updatedAt:Date.now(),metrics:calculateMetrics(candles,Date.now(),5,5),candles:candles.slice(-30)}],histories:{NEWUSDT:candles},historyShards:[],catalog:{known:['NEWUSDT'],recent:{},updatedAt:Date.now()},gno:{status:'loading',message:'',height:'',updatedAt:0,chainId:'',tokens:[],realm:'',testnetRpc:''},reporter:{available:false,address:'',balance:'',error:''}};
}
function stored():CloudState {const data=objects.get('/objects/market-state-v2.gz');if(!data)throw new Error('Missing state');return JSON.parse(gunzipSync(data).toString());}
beforeEach(()=>{objects.clear();writes.length=0;restorePublication(state());});
describe('bounded cloud history',()=>{
 it('round-trips compact candles without changing arithmetic or precision',()=>{
  const history=state().histories,packed=encodeHistory(history);expect(decodeHistory(packed)).toEqual(history);expect(packed.length).toBeLessThan(JSON.stringify(history).length*.7);
 });
 it('writes history only when changed and keeps at most two objects per shard',async()=>{
  const initial=state();await publishState(initial);expect(writes).toHaveLength(5);expect(stored().histories).toEqual({});
  writes.length=0;await publishState({...initial,updatedAt:Date.now()+15000});expect(writes).toEqual(['/objects/market-state-v2.gz']);
  for(let i=0;i<5;i++){const last=initial.histories.NEWUSDT?.at(-1);if(last)last.quoteVolume+=1;await publishState(initial);}
  expect(objects.size).toBeLessThanOrEqual(9);expect((await readHistories(stored(),'NEWUSDT')).NEWUSDT).toEqual(initial.histories.NEWUSDT);
 });
 it('calculates custom windows from the full history, not the short chart',async()=>{
  const initial=state();await publishState(initial);
  expect((await cloudMarkets(stored(),13,17))[0]?.metrics).toEqual(calculateMetrics(initial.histories.NEWUSDT??[],Date.now(),13,17));
 });
 it('rejects overwritten history instead of displaying inconsistent metrics',async()=>{
  await publishState(state());const saved=stored();const ref=saved.historyShards[0];if(!ref)throw new Error('Missing shard');
  ref.hash='0'.repeat(64);await expect(readHistories(saved)).rejects.toThrow('Market history changed');
 });
});
