import { describe,it,expect,vi,afterEach } from 'vitest';
import { EventEmitter } from 'node:events';
import { selectMarkets, eligibleMarkets, type ExchangeMarket, NEW_LISTING_MS } from '../server/universe.js';
import { Store } from '../server/store.js';
import { BinanceFeed } from '../server/binance.js';
vi.mock('ws',()=>({default:class extends EventEmitter {static OPEN=1;readyState=1;close(){}terminate(){}}}));
const market=(base:string):ExchangeMarket=>({symbol:`${base}USDT`,baseAsset:base,quoteAsset:'USDT',status:'TRADING',isSpotTradingAllowed:true});
const list=Array.from({length:240},(_,i)=>market(`COIN${i}`));
const volumes=new Map(list.map((m,i)=>[m.symbol,10000-i]));
afterEach(()=>vi.unstubAllGlobals());
describe('market coverage',()=>{
 it('selects 200 liquid markets, preserving rules and reserving recent listings',()=>{
   const selected=selectMarkets(list,volumes,['COIN239USDT'],['COIN238USDT']);
   expect(selected).toHaveLength(200);expect(selected[0]?.symbol).toBe('COIN239USDT');expect(selected[1]?.symbol).toBe('COIN238USDT');
   expect(new Set(selected.map(c=>c.symbol)).size).toBe(200);expect(selected.some(c=>c.symbol==='COIN199USDT')).toBe(false);
 });
 it('excludes halted, non-spot, non-USDT and stablecoin pairs without excluding JUP',()=>{
   expect(eligibleMarkets([market('JUP'),market('USDC'),{...market('AA'),status:'BREAK'},{...market('BB'),isSpotTradingAllowed:false},{...market('CC'),quoteAsset:'BTC'}]).map(m=>m.symbol)).toEqual(['JUPUSDT']);
 });
 it('limits recent-listing reservations to 20 and handles >200 pinned rules deterministically',()=>{
   const recent=list.slice(210).map(m=>m.symbol);const selected=selectMarkets(list,volumes,[],recent);
   expect(selected.filter(c=>recent.includes(c.symbol))).toHaveLength(20);
   expect(selectMarkets(list,volumes,list.map(m=>m.symbol),recent).map(c=>c.symbol)).toEqual(list.map(m=>m.symbol).sort().slice(0,200));
 });
 it('backfills a market even when a fresh candle already arrived before history loading',async()=>{
   const now=Math.floor(Date.now()/60000)*60000;
   const store=new Store(':memory:'),feed=new BinanceFeed(store,async()=>{});
   await store.saveCandles('BTCUSDT',[{time:now-60000,open:1,high:1,low:1,close:1,quoteVolume:10,trades:1}]);
   const requests:string[]=[];
   vi.stubGlobal('fetch',vi.fn(async(url:string)=>{
     if(url.includes('exchangeInfo'))return new Response(JSON.stringify({symbols:[market('BTC')]}));
     if(url.includes('ticker'))return new Response(JSON.stringify([{symbol:'BTCUSDT',quoteVolume:'100'}]));
     requests.push(url);const query=new URL(url).searchParams;
     const end=query.has('endTime')?Number(query.get('endTime'))+1:now;
     const count=Number(query.get('limit'));
     const rows=Array.from({length:count},(_,i)=>[end-(count-i)*60000,'1','1','1','1','10',end-(count-i)*60000+59999,'10',1,'5','5','0']);
     return new Response(JSON.stringify(rows));
   }));
   try{await feed.start();expect(requests.some(url=>url.includes('limit=1000'))).toBe(true);expect((await store.candles('BTCUSDT')).length).toBe(1400);expect(feed.markets(60,60)[0]?.metrics.rvol.kind).toBe('ready');}
   finally{feed.stop();store.close();}
 });
 it('refreshes new listings, removes delisted markets and keeps coverage after an upstream failure',async()=>{
   let listing=list;
   vi.stubGlobal('fetch',vi.fn(async(url:string)=>new Response(JSON.stringify(url.includes('exchangeInfo')?{symbols:listing}:listing.map((m,i)=>({symbol:m.symbol,quoteVolume:String(10000-i)}))))));
   const store=new Store(':memory:'), feed=new BinanceFeed(store,async()=>{});
   try{
     await feed.refreshCatalog();expect(feed.markets(5,5)).toHaveLength(200);expect(Object.keys(feed.catalog().recent)).toHaveLength(0);
     listing=[...list.filter(m=>m.symbol!=='COIN0USDT'),market('NEW')];
     await feed.refreshCatalog();expect(feed.supports('NEWUSDT')).toBe(true);expect(feed.supports('COIN0USDT')).toBe(false);
     expect(feed.catalog().recent.NEWUSDT).toBeGreaterThan(Date.now()-NEW_LISTING_MS);
     vi.stubGlobal('fetch',vi.fn(async()=>new Response('',{status:429,headers:{'Retry-After':'60'}})));
     await expect(feed.refreshCatalog()).rejects.toThrow('429');expect(feed.supports('NEWUSDT')).toBe(true);
   }finally{feed.stop();store.close();}
 });
});
