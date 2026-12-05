import { randomUUID } from 'node:crypto';
import { alertSchema, candleSchema, ruleSchema, type Candle, type RadarAlert, type RuleInput } from '../shared/model.js';
import type { TriggerState } from '../shared/signals.js';
import { z } from 'zod';
import { Database } from './database.js';
import { telegramSchema } from './telegram.js';
const schema=`CREATE TABLE IF NOT EXISTS candles(symbol TEXT,time INTEGER,data TEXT NOT NULL,PRIMARY KEY(symbol,time));
CREATE TABLE IF NOT EXISTS rules(id TEXT PRIMARY KEY,owner TEXT NOT NULL,data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS alerts(id TEXT PRIMARY KEY,owner TEXT NOT NULL,created INTEGER,data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS triggers(id TEXT PRIMARY KEY,data TEXT NOT NULL);`;
const json=(value:unknown):unknown=>JSON.parse(z.string().parse(value));
export class Store {
  private db:Database;
  private history=new Map<string,Candle[]>();
  constructor(path='data/radar.sqlite'){this.db=new Database(path,schema+telegramSchema);}
  async candles(symbol:string):Promise<Candle[]>{
    if(process.env.RADAR_DATA_URL)return this.history.get(symbol)??[];
    return (await this.db.rows('SELECT data FROM candles WHERE symbol=? ORDER BY time DESC LIMIT 1400',symbol)).map(row=>candleSchema.parse(json(row.data))).reverse();
  }
  async saveCandles(symbol:string,candles:Candle[]){
    if(process.env.RADAR_DATA_URL){
      const all=new Map((this.history.get(symbol)??[]).map(c=>[c.time,c]));
      for(const candle of candles)all.set(candle.time,candle);
      this.history.set(symbol,[...all.values()].sort((a,b)=>a.time-b.time).slice(-1400));return;
    }
    const last=candles.at(-1);
    await this.db.batch([...candles.map(c=>({sql:'INSERT OR REPLACE INTO candles VALUES(?,?,?)',params:[symbol,c.time,JSON.stringify(c)]})),{sql:'DELETE FROM candles WHERE symbol=? AND time<?',params:[symbol,(last?.time??0)-1400*60_000]}]);
  }
  async retainMarkets(symbols: Set<string>) {
    for (const symbol of this.history.keys()) if (!symbols.has(symbol)) this.history.delete(symbol);
    if (!process.env.RADAR_DATA_URL && symbols.size) await this.db.rows(`DELETE FROM candles WHERE symbol NOT IN (${[...symbols].map(() => '?').join(',')})`, ...symbols);
  }
  histories(){return Object.fromEntries(this.history);}
  async rules(owner:string){return (await this.db.rows('SELECT data FROM rules WHERE owner=?',owner)).map(row=>ruleSchema.parse(json(row.data)));}
  async allRules(){return (await this.db.rows('SELECT owner,data FROM rules')).map(row=>({owner:z.string().parse(row.owner),rule:ruleSchema.parse(json(row.data))}));}
  async saveRule(owner:string,input:RuleInput,id?:string){
    const existing=id?(await this.rules(owner)).find(rule=>rule.id===id):undefined;
    if(id&&!existing)throw new Error('Rule not found');
    const rule={...input,id:existing?.id??randomUUID(),version:(existing?.version??0)+1,createdAt:existing?.createdAt??Date.now()};
    await this.db.rows('INSERT OR REPLACE INTO rules VALUES(?,?,?)',rule.id,owner,JSON.stringify(rule));return rule;
  }
  async deleteRule(owner:string,id:string){await this.db.rows('DELETE FROM rules WHERE id=? AND owner=?',id,owner);}
  async alerts(owner:string){return (await this.db.rows('SELECT data FROM alerts WHERE owner=? ORDER BY created DESC LIMIT 100',owner)).map(row=>alertSchema.parse(json(row.data)));}
  async trigger(key:string):Promise<TriggerState>{const row=await this.db.one('SELECT data FROM triggers WHERE id=?',key);return row?z.object({armed:z.boolean(),lastAlert:z.number(),lastWindow:z.number()}).parse(json(row.data)):{armed:true,lastAlert:0,lastWindow:0};}
  async commitTrigger(owner:string,key:string,state:TriggerState,alert:RadarAlert|null){
    await this.db.batch([{sql:'INSERT OR REPLACE INTO triggers VALUES(?,?)',params:[key,JSON.stringify(state)]},...(alert?[{sql:'INSERT OR IGNORE INTO alerts VALUES(?,?,?,?)',params:[alert.id,owner,alert.detectedAt,JSON.stringify(alert)]},...(alert.mode==='live'?[{sql:'INSERT OR IGNORE INTO telegram_outbox(id,owner,data) SELECT ?,?,? WHERE EXISTS (SELECT 1 FROM telegram_chats WHERE owner=?)',params:[alert.id,owner,JSON.stringify(alert),owner]}]:[])]:[])]);
  }
  close(){this.db.close();}
}
