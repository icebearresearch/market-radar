import { randomUUID } from 'node:crypto';
import { Database } from './database.js';
import { publishState, readState, readHistories, restorePublication } from './cloud-state.js';
import { store, reporter, feed, gno, telegram } from './runtime.js';

const db=new Database('data/lease.sqlite','CREATE TABLE IF NOT EXISTS leases(id TEXT PRIMARY KEY,holder TEXT NOT NULL,expires INTEGER NOT NULL);');
const holder=randomUUID();
let leaseUntil=0;
reporter.setPublishGuard(()=>Date.now()<leaseUntil-60000);
let stopping=false,heartbeat:ReturnType<typeof setInterval>|undefined,renewing=false;
async function acquire(){
  const now=Date.now();
  const rows=await db.rows("INSERT INTO leases VALUES('scanner',?,?) ON CONFLICT(id) DO UPDATE SET holder=excluded.holder,expires=excluded.expires WHERE leases.expires<? OR leases.holder=? RETURNING holder",holder,now+180000,now,holder);
  if(rows[0]?.holder===holder){leaseUntil=now+180000;return true;}return false;
}
async function publish(){await publishState({updatedAt:Date.now(),feed:feed.status(),markets:feed.markets(5,5),histories:store.histories(),historyShards:[],catalog:feed.catalog(),gno:gno.state,reporter:reporter.runtime()});}
async function stop(){
  if(stopping)return;stopping=true;if(heartbeat)clearInterval(heartbeat);
  feed.stop();gno.stop();await reporter.stop();await telegram.stop();
  await db.rows("DELETE FROM leases WHERE id='scanner' AND holder=?",holder).catch(()=>{});
  store.close();db.close();process.exit(0);
}
process.on('SIGINT',()=>void stop());process.on('SIGTERM',()=>void stop());
while(!await acquire())await new Promise(resolve=>setTimeout(resolve,10000));
try {
  const previous=await readState();restorePublication(previous);feed.restoreCatalog(previous.catalog);
  for(const [symbol,candles] of Object.entries(await readHistories(previous)))await store.saveCandles(symbol,candles);
} catch(error) {process.stderr.write(JSON.stringify({event:'history_restore_skipped',message:error instanceof Error?error.message:'failed'})+'\n');}
heartbeat=setInterval(()=>{
  if(renewing||stopping)return;renewing=true;
  void (async()=>{try{if(!await acquire())throw new Error('Scanner lease lost');await publish();await telegram.tick();}catch(error){process.stderr.write(JSON.stringify({event:'worker_storage_failure',message:error instanceof Error?error.message:'failed'})+'\n');await stop();}finally{renewing=false;}})();
},15000);
gno.start();await reporter.start();void feed.start();
await publish();
process.stdout.write(JSON.stringify({event:'scanner_started',reporter:reporter.runtime().address})+'\n');
