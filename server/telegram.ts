import { createHash, randomBytes } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { Database } from './database.js';
import { alertSchema } from '../shared/model.js';

export const telegramSchema=`CREATE TABLE IF NOT EXISTS telegram_chats(owner TEXT PRIMARY KEY,chat TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS telegram_pairs(hash TEXT PRIMARY KEY,owner TEXT NOT NULL,expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS telegram_outbox(id TEXT PRIMARY KEY,owner TEXT NOT NULL,data TEXT NOT NULL,attempts INTEGER NOT NULL DEFAULT 0,next INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS telegram_state(id TEXT PRIMARY KEY,value INTEGER NOT NULL);`;
class TelegramRetry extends Error {constructor(readonly seconds:number){super('Telegram is rate limited');}}
const hash=(value:string)=>createHash('sha256').update(value).digest('hex');
export class Telegram {
  readonly router=Router();
  private db:Database;
  private busy=false;
  private nextPoll=0;
  constructor(path='data/radar.sqlite'){
    this.db=new Database(path,telegramSchema);
    this.router.get('/status',async(_req,res)=>{const owner=z.string().parse(res.locals.owner);res.json({configured:!!process.env.TELEGRAM_BOT_TOKEN,connected:!!await this.db.one('SELECT chat FROM telegram_chats WHERE owner=?',owner)});});
    this.router.post('/link',async(_req,res)=>{
      if(!process.env.TELEGRAM_BOT_TOKEN){res.status(409).json({error:'Bot is not configured yet. Follow the Telegram setup guide.'});return;}
      const owner=z.string().parse(res.locals.owner),nonce=randomBytes(24).toString('hex');
      const me=z.object({username:z.string()}).parse(await this.call('getMe',{}));
      await this.db.batch([{sql:'DELETE FROM telegram_pairs WHERE owner=? OR expires<?',params:[owner,Date.now()]},{sql:'INSERT INTO telegram_pairs VALUES(?,?,?)',params:[hash(nonce),owner,Date.now()+600000]}]);
      res.json({url:`https://t.me/${me.username}?start=${nonce}`,expiresIn:600});
    });
    this.router.post('/disconnect',async(_req,res)=>{
      const owner=z.string().parse(res.locals.owner);
      await this.db.batch(['telegram_chats','telegram_pairs','telegram_outbox'].map(table=>({sql:`DELETE FROM ${table} WHERE owner=?`,params:[owner]})));res.json({disconnected:true});
    });
  }
  private async call(method:string,body:unknown):Promise<unknown>{
    const token=process.env.TELEGRAM_BOT_TOKEN;if(!token)throw new Error('Telegram bot is not configured');
    let response:Response;
    try{response=await fetch(`https://api.telegram.org/bot${token}/${method}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(12000)});}catch{throw new Error('Telegram connection failed');}
    const payload=z.object({ok:z.boolean(),result:z.unknown().optional(),parameters:z.object({retry_after:z.number()}).optional()}).parse(await response.json());
    if(payload.parameters?.retry_after)throw new TelegramRetry(payload.parameters.retry_after);
    if(!payload.ok)throw new Error(`Telegram request failed (${response.status}); retry later`);
    return payload.result;
  }
  async tick(){
    if(this.busy||!process.env.TELEGRAM_BOT_TOKEN||Date.now()<this.nextPoll)return;this.busy=true;
    try{
      const offset=z.coerce.number().parse((await this.db.one("SELECT value FROM telegram_state WHERE id='offset'"))?.value??0);
      const updates=z.array(z.object({update_id:z.number(),message:z.object({text:z.string().optional(),chat:z.object({id:z.number(),type:z.string()})}).optional()})).parse(await this.call('getUpdates',{offset,timeout:0,allowed_updates:['message']}));
      for(const update of updates){
        const message=update.message,nonce=message?.text?.match(/^\/start ([a-f0-9]{48})$/)?.[1];
        if(message?.chat.type==='private'&&nonce){
          const pair=await this.db.one('SELECT owner FROM telegram_pairs WHERE hash=? AND expires>?',hash(nonce),Date.now());
          if(pair){const owner=z.string().parse(pair.owner);await this.db.batch([{sql:'INSERT OR REPLACE INTO telegram_chats VALUES(?,?)',params:[owner,String(message.chat.id)]},{sql:'DELETE FROM telegram_pairs WHERE owner=?',params:[owner]}]);}
        }
        await this.db.rows("INSERT OR REPLACE INTO telegram_state VALUES('offset',?)",update.update_id+1);
      }
      await this.db.rows('DELETE FROM telegram_outbox WHERE attempts>=5 OR json_extract(data,\'$.detectedAt\')<?',Date.now()-3600000);
      const jobs=await this.db.rows('SELECT o.*,c.chat FROM telegram_outbox o JOIN telegram_chats c ON c.owner=o.owner WHERE o.next<=? ORDER BY o.next LIMIT 5',Date.now());
      for(const job of jobs){
        const id=z.string().parse(job.id),alert=alertSchema.parse(JSON.parse(z.string().parse(job.data)));
        if(alert.mode!=='live'){await this.db.rows('DELETE FROM telegram_outbox WHERE id=?',id);continue;}
        const price=alert.metrics.price.kind==='ready'?`${alert.metrics.price.value.toFixed(2)}%`:'unavailable';
        const volume=alert.metrics.rvol.kind==='ready'?`${alert.metrics.rvol.value.toFixed(2)}x`:'unavailable';
        try{
          await this.call('sendMessage',{chat_id:z.string().parse(job.chat),text:`Market Radar · ${alert.symbol}\n${alert.ruleName}\nPrice ${price} / ${alert.priceMinutes}m · volume ${volume} / ${alert.volumeMinutes}m\n${new Date(alert.detectedAt).toISOString()}\nA threshold matched, not a profit prediction.\n${process.env.RADAR_PUBLIC_URL??'https://market-radar-lake.vercel.app'}`,disable_web_page_preview:true});
          await this.db.rows('DELETE FROM telegram_outbox WHERE id=?',id);
        }catch(error){const delay=Math.max(error instanceof TelegramRetry?error.seconds*1000:0,Math.min(900000,60000*2**z.number().parse(job.attempts)));await this.db.rows('UPDATE telegram_outbox SET attempts=attempts+1,next=? WHERE id=?',Date.now()+delay,id);}
      }
    }catch(error){if(error instanceof TelegramRetry)this.nextPoll=Date.now()+error.seconds*1000;process.stderr.write(JSON.stringify({event:'telegram_retry',message:'Telegram delivery will retry; check bot configuration if this persists'})+'\n');}
    finally{this.busy=false;}
  }
  async stop(){while(this.busy)await new Promise(resolve=>setTimeout(resolve,20));this.db.close();}
}
