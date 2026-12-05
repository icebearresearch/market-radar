import { afterEach, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { Telegram } from '../server/telegram';
import { Store } from '../server/store';
import { Database } from '../server/database';
import { calculateMetrics } from '../shared/signals';
import type { RadarAlert } from '../shared/model';
afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});

it('pairs a private chat once, persists one live delivery, excludes replay and disconnects',async()=>{
  const directory=mkdtempSync(join(tmpdir(),'radar-telegram-')),path=join(directory,'test.sqlite');
  const telegram=new Telegram(path),store=new Store(path),db=new Database(path,'');
  const app=express();app.use(express.json());app.use((req,res,next)=>{res.locals.owner=req.header('x-test-owner')??'alice';next();});app.use(telegram.router);
  const server=app.listen(0,'127.0.0.1');await new Promise<void>(resolve=>server.once('listening',resolve));
  const address=server.address();if(!address||typeof address==='string')throw new Error('No test port');
  const base=`http://127.0.0.1:${address.port}`,realFetch=fetch;
  let updates:unknown[]=[],sent=0;
  vi.stubEnv('TELEGRAM_BOT_TOKEN','test-only-not-a-real-token');
  vi.stubGlobal('fetch',vi.fn(async(input:string|URL|Request,init?:RequestInit)=>{
    const url=String(input);if(!url.startsWith('https://api.telegram.org/'))return realFetch(input,init);
    if(url.endsWith('/getMe'))return Response.json({ok:true,result:{username:'test_radar_bot'}});
    if(url.endsWith('/getUpdates')){const result=updates;updates=[];return Response.json({ok:true,result});}
    if(url.endsWith('/sendMessage')){sent++;return Response.json({ok:true,result:{message_id:sent}});}
    throw new Error('Unexpected bot call');
  }));
  try{
    const response=await fetch(`${base}/link`,{method:'POST'}),link=await response.json();
    const nonce=new URL(link.url).searchParams.get('start');
    updates=[{update_id:1,message:{text:`/start ${nonce}`,chat:{id:123,type:'group'}}}];await telegram.tick();
    expect((await (await fetch(`${base}/status`)).json()).connected).toBe(false);
    updates=[{update_id:2,message:{text:`/start ${nonce}`,chat:{id:123,type:'private'}}}];await telegram.tick();
    expect((await (await fetch(`${base}/status`)).json()).connected).toBe(true);
    expect((await (await fetch(`${base}/status`,{headers:{'x-test-owner':'bob'}})).json()).connected).toBe(false);
    updates=[{update_id:3,message:{text:`/start ${nonce}`,chat:{id:999,type:'private'}}}];await telegram.tick();
    expect((await db.one('SELECT chat FROM telegram_chats WHERE owner=?','alice'))?.chat).toBe('123');
    const alert:RadarAlert={id:'live-a',ruleId:'rule-a',ruleName:'Price alert',ruleVersion:1,symbol:'BTCUSDT',detectedAt:Date.now(),mode:'live',priceMinutes:5,volumeMinutes:5,metrics:calculateMetrics([],Date.now(),5,5)};
    const state={armed:false,lastAlert:Date.now(),lastWindow:Date.now()};
    await store.commitTrigger('alice','key',state,alert);await store.commitTrigger('alice','key',state,alert);
    await store.commitTrigger('alice','key',state,{...alert,id:'demo',mode:'replay'});
    expect(await db.rows('SELECT id FROM telegram_outbox')).toHaveLength(1);
    await telegram.tick();expect(sent).toBe(1);expect(await db.rows('SELECT id FROM telegram_outbox')).toHaveLength(0);
    await fetch(`${base}/disconnect`,{method:'POST'});
    await store.commitTrigger('alice','key',state,{...alert,id:'after-disconnect'});await telegram.tick();expect(sent).toBe(1);
  }finally{await telegram.stop();store.close();db.close();server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));rmSync(directory,{recursive:true,force:true});}
});
