import assert from 'node:assert/strict';
import {Store} from '../server/store.js';
import {BinanceFeed} from '../server/binance.js';
import {MARKET_LIMIT} from '../server/universe.js';
// Read-only provider check: isolated SQLite, no reporter, bot, or app environment.
process.env.RADAR_DATA_URL='';
const store=new Store(':memory:');
let closed=0;
const feed=new BinanceFeed(store,async()=>{closed++;});
const started=Date.now();
try{
 await feed.start();
 const markets=feed.markets(5,5),custom=feed.markets(13,17);
 assert.equal(markets.length,MARKET_LIMIT);
 assert.equal(new Set(markets.map(m=>m.symbol)).size,MARKET_LIMIT);
 const fresh=markets.filter(m=>m.metrics.fresh).length;
 assert(fresh>=190,`Only ${fresh} fresh markets`);
 assert(custom.filter(m=>m.metrics.rvol.kind==='ready').length>=190,'Insufficient historical baselines');
 assert(markets.some(m=>m.symbol==='BTCUSDT'));
 assert(markets.some(m=>m.symbol==='ETHUSDT'));
 const bytes=Buffer.byteLength(JSON.stringify(markets));assert(bytes<3500000);
 const history=await store.candles('BTCUSDT');assert(history.length>=1261&&history.length<=1400);
 const known=feed.catalog().known.length;
 console.log(JSON.stringify({passed:true,markets:markets.length,eligibleMarkets:known,fresh,customWindowReady:custom.filter(m=>m.metrics.rvol.kind==='ready').length,overviewBytes:bytes,btcHistory:history.length,observations:closed,elapsedSeconds:Math.round((Date.now()-started)/1000)}));
}finally{feed.stop();store.close();}
