import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { isAbsolute, relative } from 'node:path';
import { Router } from 'express';
import { z } from 'zod';
import { addressSchema, hashSchema, ONYX_REALM, ONYX_RPC, ruleArgs, type Binding } from '../shared/reporting.js';
import { advanceTrigger, calculateMetrics } from '../shared/signals.js';
import { queryGno, queryString } from './gno.js';
import { ReportingStore, type Draft, type Job } from './reporting-store.js';
import { buildEvidence, evidenceDigest } from './report-evidence.js';
import type { Store } from './store.js';

const DAILY_LIMIT=20;
const message=(error:unknown)=>error instanceof Error?error.message:'Reporter unavailable';
export async function signer(request:unknown):Promise<unknown>{
  const binary=process.env.GNO_REPORTER_BIN ?? (process.env.VERCEL ? `${process.cwd()}/bin/reporter` : undefined), key=process.env.GNO_REPORTER_KEY_PATH;
  const decode=z.object({action:z.literal('decode')}).safeParse(request).success;
  if(!binary||!isAbsolute(binary)||(!decode&&!process.env.GNO_REPORTER_KEY_HEX&&(!key||!isAbsolute(key)||!relative(process.cwd(),key).startsWith('..')))) throw new Error('Configure an external Onyx reporter signer and key path');
  return new Promise((resolve,reject)=>{
    const child=spawn(binary,[],{windowsHide:true,stdio:['pipe','pipe','pipe']});
    let output=''; const timeout=setTimeout(()=>child.kill(),45000);
    child.stdout.on('data',(data:Buffer)=>{output+=data.toString();if(output.length>500000)child.kill();});
    child.stderr.resume();
    child.on('error',()=>{clearTimeout(timeout);reject(new Error('Reporter signer could not start'));});
    child.on('close',code=>{clearTimeout(timeout);try{const data:unknown=JSON.parse(output);const error=z.object({error:z.string()}).safeParse(data);if(code!==0||error.success)reject(new Error(error.success?error.data.error.slice(0,500):'Reporter signer failed'));else resolve(data);}catch{reject(new Error('Invalid reporter signer response'));}});
    child.stdin.on('error',()=>{});child.stdin.end(JSON.stringify(request));
  });
}
const baseSchema=z.object({Error:z.unknown(),Data:z.string().nullable(),Log:z.string()});
const transactionSchema=z.object({height:z.string(),hash:z.string(),tx:z.string(),tx_result:z.object({ResponseBase:baseSchema})});
export async function transaction(hash:string){
  const response=await fetch(`${ONYX_RPC}/tx?hash=0x${hashSchema.parse(hash)}`,{signal:AbortSignal.timeout(10000)});
  const payload:unknown=await response.json();
  const error=z.object({error:z.object({data:z.string().optional(),message:z.string()})}).safeParse(payload);
  if(error.success){if(/not found/i.test(`${error.data.error.message} ${error.data.error.data}`))return null;throw new Error('Onyx transaction query failed');}
  if(!response.ok)throw new Error('Onyx transaction query failed');
  const result=z.object({result:transactionSchema}).parse(payload).result;
  if(Buffer.from(result.hash,'base64').toString('hex')!==hash.toLowerCase())throw new Error('RPC transaction hash mismatch');
  return result;
}
function returnedId(data:string|null){const match=Buffer.from(data??'','base64').toString().match(/^\((\d+) int64\)/);if(!match?.[1])throw new Error('Missing on-chain result ID');return z.coerce.number().int().min(0).parse(match[1]);}
const callSchema=z.object({'@type':z.literal('/vm.m_call'),caller:addressSchema,pkg_path:z.string(),func:z.string(),args:z.array(z.string()),send:z.string()});
export function verifyRuleTransaction(decoded:unknown,draft:Draft){
  const tx=z.object({msg:z.array(callSchema).length(1)}).parse(decoded);const call=tx.msg[0];
  if(!call||call.caller!==draft.wallet||call.pkg_path!==ONYX_REALM||call.func!=='CreateRule'||call.send!==''||JSON.stringify(call.args)!==JSON.stringify(ruleArgs(draft.rule,draft.reporter,draft.market)))throw new Error('Confirmed transaction does not match this rule and reporter');
}

export class Reporter {
  readonly router=Router();
  private db:ReportingStore;
  private canPublish=()=>true;
  setPublishGuard(guard:()=>boolean){this.canPublish=guard;}
  private address=''; private balance=''; private lastError=''; private available=false;
  private running=false; private stopped=false; private timer:ReturnType<typeof setInterval>|null=null;
  constructor(private store:Store, database='data/radar.sqlite'){
    this.db=new ReportingStore(database);
    this.routes();
  }
  runtime(){return {available:this.available,address:this.address,balance:this.balance,error:this.lastError};}
  restoreRuntime(value:{available:boolean;address:string;balance:string;error:string}){this.available=value.available;this.address=value.address;this.balance=value.balance;this.lastError=value.error;}
  async start(){
    try{
      const info=z.object({address:addressSchema,chainId:z.literal('onyx-1')}).parse(await signer({action:'info'}));
      this.address=info.address;
      const meta=JSON.parse((await queryGno(ONYX_RPC,'vm/qpkgmeta_json',ONYX_REALM)).text);
      if(z.object({status:z.string()}).parse(meta).status!=='live')throw new Error('Onyx realm is not active');
      this.available=true;
    }catch(e){this.lastError=message(e);}
    if(this.stopped)return;
    void this.tick(); this.timer=setInterval(()=>void this.tick(),10000);
  }
  async stop(){
    this.stopped=true;if(this.timer)clearInterval(this.timer);
    while(this.running)await new Promise(resolve=>setTimeout(resolve,10));
    this.db.close();
  }
  private async current(owner:string,binding:Binding){const rule=(await this.store.rules(owner)).find(r=>r.id===binding.localRuleId);return binding.enabled&&rule?.enabled&&rule.version===binding.localVersion&&JSON.stringify(rule)===JSON.stringify(binding.rule);}
  private async collect(){
    for(const {owner,binding} of await this.db.allBindings()){
      if(!await this.current(owner,binding))continue;
      const candles=await this.store.candles(binding.rule.symbol);
      const metrics=calculateMetrics(candles,Date.now(),binding.rule.priceMinutes,binding.rule.volumeMinutes);
      const next=advanceTrigger(binding.rule,metrics,await this.db.trigger(binding.id));
      if(!next.fire){await this.db.commit(owner,binding.id,next.state);continue;}
      if((await this.db.dailyUsed())>=DAILY_LIMIT){this.lastError='Daily limit reached (20 report attempts). Resumes next UTC day.';continue;}
      try{
        const evidence=buildEvidence(binding,candles,Date.now()), hash=evidenceDigest(evidence);
        const job:Job={id:`${binding.id}:${evidence.observedAt}`,bindingId:binding.id,symbol:binding.rule.symbol,ruleName:binding.rule.name,
          observedAt:evidence.observedAt,status:'queued',evidenceHash:hash,txHash:'',receiptId:null,error:'',createdAt:Date.now(),signedTx:'',gasFee:0,args:[...evidence.args,`sha256:${hash}`]};
        await this.db.commit(owner,binding.id,next.state,job,evidence);
      }catch(e){this.lastError=`${binding.rule.symbol}: ${message(e)}`;await this.db.commit(owner,binding.id,next.state);}
    }
  }
  private async tick(){
    if(this.running||this.stopped||!this.available||!this.canPublish())return;
    this.running=true;
    try{
      await this.collect();
      const pending=await this.db.pending();
      // Resolve a persisted signed transaction before using the reporter's sequence again.
      const job=pending.find(j=>j.status==='submitted')??pending[0];
      if(job)await this.deliver(job);
      this.balance=z.string().parse(JSON.parse((await queryGno(ONYX_RPC,`bank/balances/${this.address}`,'')).text));
    }catch(e){this.lastError=message(e);}
    finally{this.running=false;}
  }
  private async deliver(job:Job){
    if(job.status==='submitted'){
      const confirmed=await transaction(job.txHash);
      if(confirmed){
        const result=confirmed.tx_result.ResponseBase;
        await this.db.updateJob({...job,status:result.Error?'failed':'confirmed',receiptId:result.Error?null:returnedId(result.Data),error:result.Error?result.Log.slice(0,500):''});
        if(!result.Error)this.lastError='';
        return;
      }
      // An unresolved broadcast is never re-signed. Retries use identical bytes/hash.
      if(Date.now()/1000-job.observedAt>240){await this.db.updateJob({...job,status:'expired',error:'Transaction not found after observation expired'});return;}
    }else{
      const item=(await this.db.allBindings()).find(b=>b.binding.id===job.bindingId);
      if(!item||!await this.current(item.owner,item.binding)){await this.db.updateJob({...job,status:'cancelled',error:'Rule paused, edited or removed before signing'});return;}
      if(Date.now()/1000-job.observedAt>95){await this.db.updateJob({...job,status:'expired',error:'Observation expired before signing'});return;}
      const binding=item.binding;
      const rule=await queryString(ONYX_RPC,`${ONYX_REALM}.RuleInfo(${binding.chainRuleId})`);
      if(rule.text!==`${binding.wallet}|${this.address}|${binding.market}|1|true`){await this.db.updateJob({...job,status:'cancelled',error:'On-chain rule changed or reporter revoked'});return;}
      try{
        const signed=z.object({tx:z.string(),hash:hashSchema,gasFee:z.number().int().min(0).max(20000)}).parse(await signer({action:'prepare',args:job.args}));
        if(!await this.current(item.owner,item.binding)){await this.db.updateJob({...job,status:'cancelled',error:'Rule changed while preparing transaction'});return;}
        job={...job,status:'submitted',txHash:signed.hash,signedTx:signed.tx,gasFee:signed.gasFee};
        await this.db.updateJob(job);
      }catch(e){await this.db.updateJob({...job,status:'failed',error:message(e)});return;}
    }
    if(!this.canPublish()||this.stopped)return;
    const response=await fetch(`${ONYX_RPC}/broadcast_tx_sync?tx=0x${Buffer.from(job.signedTx,'base64').toString('hex')}`,{signal:AbortSignal.timeout(10000)});
    const result=z.object({result:z.object({error:z.unknown(),log:z.string(),hash:z.string()})}).parse(await response.json()).result;
    if(result.error&&!/cache|already|sequence/i.test(result.log))await this.db.updateJob({...job,status:'failed',error:result.log.slice(0,500)});
  }
  private routes(){
    const owner=(res:{locals:Record<string,unknown>})=>z.string().parse(res.locals.owner);
    this.router.get('/status',async(_req,res)=>{
      const session=owner(res);
      res.json({available:this.available,address:this.address,balance:this.balance,error:this.lastError,dailyLimit:DAILY_LIMIT,dailyUsed:await this.db.dailyUsed(),
        bindings:await Promise.all((await this.db.bindings(session)).map(async b=>({...b,enabled:!!await this.current(session,b)}))),publications:await this.db.publications(session)});
    });
    this.router.post('/prepare',async(req,res)=>{
      if(!this.available){res.status(409).json({error:this.lastError||'Reporter unavailable'});return;}
      const input=z.object({ruleId:z.string(),wallet:addressSchema}).parse(req.body), session=owner(res);
      const rule=(await this.store.rules(session)).find(r=>r.id===input.ruleId);
      if(!rule||!rule.enabled||rule.symbol==='*'){res.status(400).json({error:'Choose an active single-market alert before publishing to Gno'});return;}
      if(rule.minQuoteVolume>1e10){res.status(400).json({error:'On-chain volume limit is 10 billion USDT'});return;}
      const candles=await this.store.candles(rule.symbol),last=candles.at(-1);
      if(!last||Date.now()-last.time>150000){res.status(409).json({error:'Wait for fresh market history'});return;}
      const priceScale=10**Math.max(0,Math.min(8,Math.floor(Math.log10(1e9/last.close))));
      const draft:Draft={id:randomUUID(),localRuleId:rule.id,localVersion:rule.version,wallet:input.wallet,reporter:this.address,
        market:`binance:spot:${rule.symbol}:p${priceScale}:q1`,priceScale,chainVersion:1,rule,enabled:true,createdAt:Date.now()};
      await this.db.saveDraft(session,draft);
      res.json({id:draft.id,realm:ONYX_REALM,chainId:'onyx-1',reporter:this.address,
        message:{type:'/vm.m_call',value:{caller:input.wallet,send:'',max_deposit:'2000000ugnot',pkg_path:ONYX_REALM,func:'CreateRule',args:ruleArgs(rule,this.address,draft.market)}}});
    });
    this.router.post('/confirm',async(req,res)=>{
      const {draftId,txHash}=z.object({draftId:z.string().uuid(),txHash:hashSchema}).parse(req.body),session=owner(res);
      const existing=(await this.db.bindings(session)).find(b=>b.id===draftId&&b.txHash===txHash);if(existing){res.json(existing);return;}
      const draft=await this.db.draft(session,draftId);if(!draft){res.status(404).json({error:'Rule draft not found'});return;}
      const tx=await transaction(txHash);
      if(!tx){res.status(409).json({error:'Waiting for Onyx confirmation; retry linking this transaction'});return;}
      if(tx.tx_result.ResponseBase.Error)throw new Error('Rule transaction failed on-chain');
      const decoded=await signer({action:'decode',tx:tx.tx});
      try{verifyRuleTransaction(decoded,draft);}catch{res.status(400).json({error:'Confirmed transaction does not match this rule and reporter'});return;}
      const binding:Binding={...draft,chainRuleId:returnedId(tx.tx_result.ResponseBase.Data),txHash};
      const info=await queryString(ONYX_RPC,`${ONYX_REALM}.RuleInfo(${binding.chainRuleId})`);
      if(info.text!==`${draft.wallet}|${draft.reporter}|${draft.market}|1|true`)throw new Error('On-chain owner, reporter or version mismatch');
      if(!await this.current(session,binding)){res.status(409).json({error:'Local rule changed; publish its current version'});return;}
      res.json(await this.db.bind(session,binding));void this.tick();
    });
    this.router.post('/bindings/:id/pause',async(req,res)=>{
      const session=owner(res),binding=(await this.db.bindings(session)).find(b=>b.id===req.params.id);
      if(!binding){res.status(404).json({error:'Binding not found'});return;}
      await this.db.updateBinding(session,{...binding,enabled:false});res.json({paused:true});
    });
    this.router.get('/evidence/:hash',async(req,res)=>{
      const hash=hashSchema.parse(req.params.hash),evidence=await this.db.evidence(owner(res),hash);
      if(!evidence){res.status(404).json({error:'Evidence not found in this workspace'});return;}
      res.type('application/json').send(JSON.stringify(evidence));
    });
  }
}
