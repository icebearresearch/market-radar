import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defaultRule, MINUTE, type Candle } from '../shared/model';
import { ONYX_REALM, ruleArgs, type Binding } from '../shared/reporting';
import { buildEvidence, evidenceDigest } from '../server/report-evidence';
import { ReportingStore, type Job } from '../server/reporting-store';
import { verifyRuleTransaction } from '../server/reporter';
import { signRule } from '../src/adena';

const now=1800000000000;
const wallet='g1cuamdtv2hqd573gkdd7uc638sm83a333jh8hu7';
const reporter='g1vvr3gj8hvcc5ys7rew7jda2whpl2jk8pyexef6';
const binding:Binding={id:'binding-a',localRuleId:'rule-a',localVersion:1,wallet,reporter,market:'binance:spot:BTCUSDT:p100:q1',priceScale:100,chainRuleId:5,chainVersion:1,txHash:'a'.repeat(64),enabled:true,createdAt:now,
  rule:{...defaultRule,id:'rule-a',version:1,createdAt:now,name:'BTC live',symbol:'BTCUSDT',minQuoteVolume:100}};
function history():Candle[]{return Array.from({length:106},(_,i)=>({time:now-(106-i)*MINUTE,open:100,high:106,low:99,close:i===105?106:100,quoteVolume:i>=101?400:100,trades:10}));}

describe('on-chain market evidence',async()=>{
  it('uses exact close endpoints and 20 preceding windows, with independent durations',async()=>{
    const evidence=buildEvidence(binding,history(),now);
    expect(evidence.args.slice(5,8)).toEqual(['10000','10600','2000']);
    expect(evidence.args[8]?.split(',')).toEqual(Array(20).fill('500'));
    expect(evidence.observedAt).toBe(now/1000);
    const independent=buildEvidence({...binding,rule:{...binding.rule,priceMinutes:1,volumeMinutes:2}},history(),now);
    expect(Number(independent.args[2])-Number(independent.args[3])).toBe(60);
    expect(Number(independent.args[2])-Number(independent.args[4])).toBe(120);
    expect(evidenceDigest(evidence)).toBe(evidenceDigest(JSON.parse(JSON.stringify(evidence))));
    expect(evidenceDigest({...evidence,symbol:'ETHUSDT'})).not.toBe(evidenceDigest(evidence));
  });
  it('refuses stale, future, gapped, under-threshold and out-of-range observations',async()=>{
    expect(()=>buildEvidence(binding,history(),now+91000)).toThrow('Stale');
    expect(()=>buildEvidence(binding,history(),now-1)).toThrow('Stale');
    expect(()=>buildEvidence(binding,history().filter((_,i)=>i!==50),now)).toThrow('Incomplete');
    expect(()=>buildEvidence(binding,history().map(c=>({...c,close:100})),now)).toThrow('Conditions');
    expect(()=>buildEvidence(binding,history().map(c=>({...c,quoteVolume:1e10})),now)).toThrow('range');
  });
  it('rounds conservatively near thresholds and preserves tiny coin price precision',async()=>{
    const edge=history().map((c,i)=>({...c,close:i===105?105.00001:100.00009}));
    expect(()=>buildEvidence(binding,edge,now)).toThrow('Conditions');
    const small=history().map(c=>({...c,close:c.close*1e-7}));
    const evidence=buildEvidence({...binding,priceScale:1e8},small,now);
    expect(Number(evidence.args[5])).toBe(1000);
    expect(Number(evidence.args[6])).toBe(1060);
  });
});

describe('report queue persistence',async()=>{
  it('atomically persists evidence, trigger and one signed outbox item across restart; isolates owners',async()=>{
    const dir=mkdtempSync(join(tmpdir(),'radar-report-test-')),path=join(dir,'queue.sqlite');
    let store=new ReportingStore(path);
    try{
      (await store.saveDraft('alice',binding));expect((await store.draft('bob',binding.id))).toBeNull();
      (await store.bind('alice',binding));
      const evidence=buildEvidence(binding,history(),now), hash=evidenceDigest(evidence);
      const job:Job={id:'job-a',bindingId:binding.id,symbol:'BTCUSDT',ruleName:'BTC live',observedAt:now/1000,status:'queued',evidenceHash:hash,txHash:'',receiptId:null,error:'',createdAt:now,signedTx:'',gasFee:0,args:[...evidence.args,`sha256:${hash}`]};
      const trigger={armed:false,lastAlert:now,lastWindow:now};
      (await store.commit('alice',binding.id,trigger,job,evidence));(await store.commit('alice',binding.id,trigger,job,evidence));
      (await store.updateJob({...job,status:'submitted',signedTx:'same-signed-bytes',txHash:'b'.repeat(64)}));
      store.close();store=new ReportingStore(path);
      expect((await store.pending())).toHaveLength(1);expect((await store.pending())[0]?.signedTx).toBe('same-signed-bytes');
      expect((await store.trigger(binding.id))).toEqual(trigger);expect((await store.dailyUsed(now))).toBe(1);
      expect((await store.publications('bob'))).toEqual([]);expect((await store.evidence('bob',hash))).toBeNull();
      const storedEvidence=(await store.evidence('alice',hash));
      if(!storedEvidence)throw new Error('Persisted evidence missing');
      expect(evidenceDigest(storedEvidence)).toBe(hash);
      expect((await store.publications('alice'))[0]).not.toHaveProperty('signedTx');
    }finally{store.close();rmSync(dir,{recursive:true,force:true});}
  });
});

describe('confirmed rule ownership',async()=>{
  const call={'@type':'/vm.m_call',caller:wallet,pkg_path:ONYX_REALM,func:'CreateRule',send:'',args:ruleArgs(binding.rule,reporter,binding.market)};
  it('accepts the real Amino JSON shape and rejects substituted owner, thresholds, reporter, realm or extra calls',async()=>{
    expect(()=>verifyRuleTransaction({msg:[call]},binding)).not.toThrow();
    for(const change of [{caller:reporter},{pkg_path:'gno.land/r/other'},{args:ruleArgs({...binding.rule,pricePercent:1},reporter,binding.market)},{args:ruleArgs(binding.rule,wallet,binding.market)},{func:'UpdateRule'},{send:'1ugnot'}])expect(()=>verifyRuleTransaction({msg:[{...call,...change}]},binding)).toThrow();
    expect(()=>verifyRuleTransaction({msg:[call,call]},binding)).toThrow();
  });
});

afterEach(()=>vi.unstubAllGlobals());
describe('dashboard signing boundary',async()=>{
  it('checks the current account and Onyx immediately before every signing request',async()=>{
    const send=vi.fn(async()=>({status:'success',data:{hash:'c'.repeat(64)}}));
    const account=vi.fn(async()=>({status:'success',data:{address:wallet,chainId:'gnoland-1'}}));
    vi.stubGlobal('window',{adena:{GetAccount:account,DoContract:send}});
    await expect(signRule({},wallet)).rejects.toThrow('Onyx');expect(send).not.toHaveBeenCalled();
    account.mockResolvedValue({status:'success',data:{address:reporter,chainId:'onyx-1'}});
    await expect(signRule({},wallet)).rejects.toThrow('changed');expect(send).not.toHaveBeenCalled();
    account.mockResolvedValue({status:'success',data:{address:wallet,chainId:'onyx-1'}});
    expect(await signRule({},wallet)).toBe('c'.repeat(64));
    expect(send).toHaveBeenCalledWith(expect.objectContaining({networkInfo:{chainId:'onyx-1',rpcUrl:'https://rpc.onyx.testnets.gno.land:443'}}));
  });
});
