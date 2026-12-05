import { afterEach, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defaultRule, MINUTE } from '../shared/model';
import type { Binding } from '../shared/reporting';
import { Store } from '../server/store';
import { ReportingStore } from '../server/reporting-store';
import { Reporter } from '../server/reporter';

const helper=vi.hoisted(()=>({prepare:0}));
vi.mock('node:child_process',()=>({spawn:()=>{
  const child=new EventEmitter(),stdout=new PassThrough(),stderr=new PassThrough(),stdin=new PassThrough();
  let input='';stdin.on('data',data=>{input+=String(data);});
  stdin.on('finish',async()=>{
    const request=JSON.parse(input);
    if(request.action==='prepare')helper.prepare++;
    const result=request.action==='info'?{address:'g1vvr3gj8hvcc5ys7rew7jda2whpl2jk8pyexef6',chainId:'onyx-1'}:{tx:Buffer.from('signed-once').toString('base64'),hash:'a'.repeat(64),gasFee:1000};
    stdout.write(JSON.stringify(result));child.emit('close',0);
  });
  return Object.assign(child,{stdin,stdout,stderr,kill:()=>{}});
}}));
vi.mock('../server/gno',()=>({
  queryGno:vi.fn(async(_rpc:string,path:string)=>({text:path==='vm/qpkgmeta_json'?'{"status":"live"}':'"50000000ugnot"'})),
  queryString:vi.fn(async()=>({text:'g1cuamdtv2hqd573gkdd7uc638sm83a333jh8hu7|g1vvr3gj8hvcc5ys7rew7jda2whpl2jk8pyexef6|binance:spot:BTCUSDT:p100:q1|1|true'})),
}));
afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});

it('recovers an uncertain broadcast after restart using identical signed bytes, then confirms only once',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'radar-delivery-')),path=join(dir,'radar.sqlite');
  vi.stubEnv('GNO_REPORTER_BIN',join(dir,'reporter.exe'));vi.stubEnv('GNO_REPORTER_KEY_PATH',join(dir,'key.dpapi'));
  const store=new Store(path),queue=new ReportingStore(path);
  let worker=new Reporter(store,path),broadcasts:string[]=[];
  helper.prepare=0;
  const now=Math.floor(Date.now()/MINUTE)*MINUTE;
  const rule=(await store.saveRule('owner',{...defaultRule,symbol:'BTCUSDT',minQuoteVolume:100}));
  const binding:Binding={id:'test-binding',localRuleId:rule.id,localVersion:1,wallet:'g1cuamdtv2hqd573gkdd7uc638sm83a333jh8hu7',reporter:'g1vvr3gj8hvcc5ys7rew7jda2whpl2jk8pyexef6',market:'binance:spot:BTCUSDT:p100:q1',priceScale:100,chainRuleId:1,chainVersion:1,txHash:'b'.repeat(64),rule,enabled:true,createdAt:now};
  (await queue.bind('owner',binding));
  (await store.saveCandles('BTCUSDT',Array.from({length:106},(_,i)=>({time:now-(106-i)*MINUTE,open:100,high:106,low:99,close:i===105?106:100,quoteVolume:i>=101?400:100,trades:10}))));
  let confirmed=false;
  vi.stubGlobal('fetch',vi.fn(async(input:string)=>{
    const url=new URL(input);
    if(url.pathname==='/broadcast_tx_sync'){
      broadcasts.push(url.searchParams.get('tx')??'');
      throw new Error('Connection lost after broadcast');
    }
    return Response.json(confirmed?{result:{height:'123',hash:Buffer.from('a'.repeat(64),'hex').toString('base64'),tx:Buffer.from('signed-once').toString('base64'),tx_result:{ResponseBase:{Error:null,Data:Buffer.from('(7 int64)').toString('base64'),Log:''}}}}:{error:{message:'transaction not found'}});
  }));
  try{
    await worker.start();
    await vi.waitFor(()=>expect(broadcasts).toHaveLength(1));
    expect((await queue.pending())[0]?.status).toBe('submitted');await worker.stop();
    worker=new Reporter(store,path);await worker.start();
    await vi.waitFor(()=>expect(broadcasts).toHaveLength(2));
    expect(broadcasts[0]).toBe(broadcasts[1]);expect(helper.prepare).toBe(1);await worker.stop();
    confirmed=true;worker=new Reporter(store,path);await worker.start();
    await vi.waitFor(async()=>expect((await queue.publications('owner'))[0]?.status).toBe('confirmed'));
    expect((await queue.publications('owner'))[0]?.receiptId).toBe(7);
    expect((await queue.jobs())).toHaveLength(1);expect(broadcasts).toHaveLength(2);expect(helper.prepare).toBe(1);
  }finally{await worker.stop();store.close();queue.close();rmSync(dir,{recursive:true,force:true});}
});
