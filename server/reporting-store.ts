import { z } from 'zod';
import { bindingSchema, evidenceSchema, publicationSchema, type Binding, type Evidence } from '../shared/reporting.js';
import type { TriggerState } from '../shared/signals.js';
import { Database } from './database.js';
const triggerSchema=z.object({armed:z.boolean(),lastAlert:z.number(),lastWindow:z.number()});
const jobSchema=publicationSchema.extend({signedTx:z.string(),args:z.array(z.string()),gasFee:z.number()});
export type Job=z.infer<typeof jobSchema>;
export type Draft=Omit<Binding,'chainRuleId'|'txHash'>;
const draftSchema=bindingSchema.omit({chainRuleId:true,txHash:true});
const json=(value:unknown):unknown=>JSON.parse(z.string().parse(value));
const schema=`CREATE TABLE IF NOT EXISTS report_drafts(id TEXT PRIMARY KEY,owner TEXT NOT NULL,data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS report_bindings(id TEXT PRIMARY KEY,owner TEXT NOT NULL,tx TEXT UNIQUE NOT NULL,data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS report_triggers(id TEXT PRIMARY KEY,data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS report_jobs(id TEXT PRIMARY KEY,owner TEXT NOT NULL,created INTEGER NOT NULL,data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS report_evidence(hash TEXT PRIMARY KEY,owner TEXT NOT NULL,data TEXT NOT NULL);`;
export class ReportingStore {
  private db:Database;
  constructor(path='data/radar.sqlite'){this.db=new Database(path,schema);}
  async draft(owner:string,id:string){const row=await this.db.one('SELECT data FROM report_drafts WHERE id=? AND owner=?',id,owner);return row?draftSchema.parse(json(row.data)):null;}
  async saveDraft(owner:string,draft:Draft){await this.db.batch([{sql:'DELETE FROM report_drafts WHERE owner=?',params:[owner]},{sql:'INSERT INTO report_drafts VALUES(?,?,?)',params:[draft.id,owner,JSON.stringify(draft)]}]);}
  async bindings(owner?:string){const rows=owner===undefined?await this.db.rows('SELECT data FROM report_bindings'):await this.db.rows('SELECT data FROM report_bindings WHERE owner=?',owner);return rows.map(r=>bindingSchema.parse(json(r.data)));}
  async allBindings(){return (await this.db.rows('SELECT owner,data FROM report_bindings')).map(r=>({owner:z.string().parse(r.owner),binding:bindingSchema.parse(json(r.data))}));}
  async bind(owner:string,binding:Binding){
    const bindings=await this.bindings(owner),existing=bindings.find(b=>b.id===binding.id);if(existing)return existing;
    await this.db.batch([...bindings.filter(b=>b.localRuleId===binding.localRuleId).map(b=>({sql:'UPDATE report_bindings SET data=? WHERE id=? AND owner=?',params:[JSON.stringify({...b,enabled:false}),b.id,owner]})),{sql:'INSERT INTO report_bindings VALUES(?,?,?,?)',params:[binding.id,owner,binding.txHash,JSON.stringify(binding)]},{sql:'DELETE FROM report_drafts WHERE id=? AND owner=?',params:[binding.id,owner]}]);return binding;
  }
  async updateBinding(owner:string,binding:Binding){await this.db.rows('UPDATE report_bindings SET data=? WHERE id=? AND owner=?',JSON.stringify(binding),binding.id,owner);}
  async trigger(id:string):Promise<TriggerState>{const row=await this.db.one('SELECT data FROM report_triggers WHERE id=?',id);return row?triggerSchema.parse(json(row.data)):{armed:true,lastAlert:0,lastWindow:0};}
  async commit(owner:string,id:string,trigger:TriggerState,job?:Job,evidence?:Evidence){await this.db.batch([{sql:'INSERT OR REPLACE INTO report_triggers VALUES(?,?)',params:[id,JSON.stringify(trigger)]},...(job&&evidence?[{sql:'INSERT OR IGNORE INTO report_evidence VALUES(?,?,?)',params:[job.evidenceHash,owner,JSON.stringify(evidence)]},{sql:'INSERT OR IGNORE INTO report_jobs VALUES(?,?,?,?)',params:[job.id,owner,job.createdAt,JSON.stringify(job)]}]:[])]);}
  async jobs(owner?:string){const rows=owner===undefined?await this.db.rows('SELECT data FROM report_jobs ORDER BY created DESC LIMIT 500'):await this.db.rows('SELECT data FROM report_jobs WHERE owner=? ORDER BY created DESC LIMIT 50',owner);return rows.map(r=>jobSchema.parse(json(r.data)));}
  async pending(){return (await this.db.rows("SELECT data FROM report_jobs WHERE json_extract(data,'$.status') IN ('queued','submitted') ORDER BY created")).map(r=>jobSchema.parse(json(r.data)));}
  async updateJob(job:Job){await this.db.rows('UPDATE report_jobs SET data=? WHERE id=?',JSON.stringify(job),job.id);}
  async dailyUsed(now=Date.now()){return z.number().parse((await this.db.one('SELECT COUNT(*) AS n FROM report_jobs WHERE created>=?',Math.floor(now/86400000)*86400000))?.n);}
  async publications(owner:string){return (await this.jobs(owner)).map(j=>publicationSchema.parse(j));}
  async evidence(owner:string,hash:string){const row=await this.db.one('SELECT data FROM report_evidence WHERE hash=? AND owner=?',hash,owner);return row?evidenceSchema.parse(json(row.data)):null;}
  async receipts(){return (await this.db.rows("SELECT data FROM report_jobs WHERE json_extract(data,'$.status')='confirmed' ORDER BY created DESC LIMIT 100")).map(r=>publicationSchema.parse(json(r.data)));}
  async publicEvidence(hash:string){const row=await this.db.one("SELECT e.data FROM report_evidence e WHERE e.hash=? AND EXISTS (SELECT 1 FROM report_jobs j WHERE json_extract(j.data,'$.evidenceHash')=e.hash AND json_extract(j.data,'$.status')='confirmed')",hash);return row?evidenceSchema.parse(json(row.data)):null;}
  close(){this.db.close();}
}
