import { useEffect, useRef, useState } from 'react';
import { Wallet, X, ExternalLink, Pause, Radio, LoaderCircle } from 'lucide-react';
import { z } from 'zod';
import type { Rule } from '../shared/model';
import { bindingSchema, hashSchema, ONYX_REALM, reportingStatusSchema, realmUrl, type ReportingStatus } from '../shared/reporting';
import { api } from './api';
import { coins } from './format';
import { connectWallet, getAccount, signRule, switchOnyx, type WalletAccount } from './adena';

const pendingSchema=z.object({draftId:z.string().uuid(),txHash:hashSchema});
function restorePending(){try{return pendingSchema.parse(JSON.parse(sessionStorage.getItem('radar-pending-rule')??'null'));}catch{return null;}}
const short=(address:string)=>`${address.slice(0,7)}…${address.slice(-5)}`;

export function WalletPanel({rules,mode}:{rules:Rule[];mode:'live'|'replay'}){
  const [open,setOpen]=useState(false),[account,setAccount]=useState<WalletAccount|null>(null);
  const [status,setStatus]=useState<ReportingStatus|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const [selected,setSelected]=useState(''),[pending,setPending]=useState(restorePending);
  const [notice,setNotice]=useState('');const dialog=useRef<HTMLDialogElement>(null);
  const eligible=rules.filter(r=>r.enabled&&r.symbol!=='*');
  async function refresh(){setStatus(reportingStatusSchema.parse(await api('reporting/status')));}
  useEffect(()=>{if(!open)return;dialog.current?.showModal();void refresh().catch(e=>setError(String(e)));const timer=setInterval(()=>void refresh().catch(e=>setError(String(e))),5000);return()=>clearInterval(timer);},[open]);
  useEffect(()=>{if(!account)return;const timer=setInterval(()=>void getAccount().then(setAccount).catch(()=>setAccount(null)),10000);return()=>clearInterval(timer);},[account?.address]);
  async function action(fn:()=>Promise<void>){if(busy)return;setBusy(true);setError('');setNotice('');try{await fn();await refresh();}catch(e){setError(e instanceof Error?e.message:String(e));}finally{setBusy(false);}}
  async function confirm(value:z.infer<typeof pendingSchema>){
    let last:unknown;
    for(let i=0;i<8;i++){
      try{bindingSchema.parse(await api('reporting/confirm','POST',value));setPending(null);sessionStorage.removeItem('radar-pending-rule');setNotice('Automatic reporting enabled. The next matching live observation will be published.');return;}
      catch(e){last=e;if(!(e instanceof Error)||!e.message.includes('Waiting for Onyx'))throw e;await new Promise(resolve=>setTimeout(resolve,1500));}
    }
    throw last;
  }
  async function enable(){
    if(!account||account.chainId!=='onyx-1'||mode!=='live')throw new Error('Connect an Onyx wallet and switch to Live mode.');
    const draft=z.object({id:z.string().uuid(),realm:z.literal(ONYX_REALM),chainId:z.literal('onyx-1'),message:z.unknown()}).parse(await api('reporting/prepare','POST',{wallet:account.address,ruleId:selected}));
    const txHash=await signRule(draft.message,account.address),next={draftId:draft.id,txHash};
    sessionStorage.setItem('radar-pending-rule',JSON.stringify(next));setPending(next);await confirm(next);
  }
  return <><button className="secondary wallet-trigger" onClick={()=>setOpen(true)}><Wallet size={16}/>{account?short(account.address):'Connect Adena'}</button>
    {open&&<dialog ref={dialog} className="detail-dialog wallet-dialog" onCancel={event=>{if(busy)event.preventDefault();else setOpen(false);}}>
      <div className="section-heading"><div><span className="eyebrow">GNO · ONYX TESTNET</span><h2>Put your signals on record.</h2></div><button className="icon-button" disabled={busy} onClick={()=>setOpen(false)} aria-label="Close wallet"><X size={20}/></button></div>
      <p className="muted">Connect your wallet, choose one market alert, and sign its public rule once. A dedicated reporter publishes matching live Binance observations while the server is running.</p>
      <div className="wallet-account"><Wallet size={21}/><div><strong>{account?short(account.address):'Your Adena wallet'}</strong><small>{account?`${account.chainId} · ${coins(account.coins??'Balance unavailable')}`:'Your seed stays in Adena'}</small></div><button className="secondary" disabled={busy} onClick={()=>void action(async()=>setAccount(await connectWallet()))}>{account?'Reconnect':'Connect wallet'}</button>{account&&account.chainId!=='onyx-1'&&<button className="primary" disabled={busy} onClick={()=>void action(async()=>setAccount(await switchOnyx()))}>Switch to Onyx</button>}</div>
      <section className="reporter-card"><div className="section-heading"><h3><Radio size={17}/> Automatic reporter</h3><span className="badge">{status?.available?'READY':'UNAVAILABLE'}</span></div><p>{status?.address?`Reporter ${short(status.address)} · ${coins(status.balance)||'Reading balance…'}`:'Loading reporter…'}</p><small>Reporter pays from its separate test wallet. Up to {status?.dailyLimit??20} attempts per UTC day; {status?.dailyUsed??0} used. Each report is capped at 0.02 GNOT gas and 2 GNOT storage. Your rule creation has a separate Adena fee.</small>
      <label className="report-rule-select">Alert to publish<select value={selected} onChange={e=>setSelected(e.target.value)}><option value="">Choose a single-market alert</option>{eligible.map(r=><option key={r.id} value={r.id}>{r.name} · {r.symbol} · v{r.version}</option>)}</select></label>
      {!eligible.length&&<p>Create an alert for one coin in My alerts first. “All supported markets” stays local.</p>}
      <button className="primary" disabled={busy||!selected||!account||account.chainId!=='onyx-1'||!status?.available||mode!=='live'||!!pending} onClick={()=>void action(enable)}>{busy?<LoaderCircle size={16}/>:<Wallet size={16}/>}Sign rule & enable automatic reporting</button>
      {mode==='replay'&&<p className="error-text">Switch to Live to enable reporting. Replay data is never submitted.</p>}
      <p className="small muted">Rule settings and accepted observations become public. Editing or pausing the local rule stops future submissions; sign its new version to resume. Already submitted transactions may still confirm. Closing this panel does not stop the server reporter.</p>
      {pending&&<button className="secondary" disabled={busy} onClick={()=>void action(()=>confirm(pending))}>Finish linking confirmed transaction · {short(pending.txHash)}</button>}</section>
      {error&&<p className="error-text" role="alert">{error}</p>}{notice&&<p className="positive" role="status">{notice}</p>}{status?.error&&<p className="muted small">Reporter: {status.error}</p>}
      <h3>Published rules</h3><div className="reporting-list">{status?.bindings.map(b=><article key={b.id}><div><strong>{b.rule.name} · {b.rule.symbol}</strong><small>Rule #{b.chainRuleId} · v{b.localVersion} · {b.enabled?'Watching live data':'Paused / local version changed'} · owner {short(b.wallet)}</small></div>{b.enabled&&<button className="secondary" disabled={busy} onClick={()=>void action(async()=>{await api(`reporting/bindings/${b.id}/pause`,'POST');})}><Pause size={14}/>Stop reporting</button>}</article>)}{!status?.bindings.length&&<p className="muted">No automatic rules enabled yet.</p>}</div>
      <h3>On-chain delivery</h3><div className="reporting-list">{status?.publications.map(p=><article key={p.id}><div><strong>{p.symbol} · {p.status}{p.receiptId!==null?` · receipt #${p.receiptId}`:''}</strong><small>{p.ruleName} · {new Date(p.observedAt*1000).toLocaleString()}</small>{p.error&&<small className="error-text">{p.error}</small>}<div className="publication-links"><a href={`/api/reporting/evidence/${p.evidenceHash}`} target="_blank" rel="noreferrer">Source evidence ↗</a>{p.receiptId!==null&&<a href={`?receipt=${p.receiptId}`} target="_blank" rel="noreferrer">On-chain receipt ↗</a>}</div></div></article>)}{!status?.publications.length&&<p className="muted">Matching live signals will appear here. No sample observations are substituted.</p>}</div>
      <p className="small muted">The chain verifies reporter identity and arithmetic. It trusts the reporter’s market data. Confirmed evidence is stored on Sites and can be checked on the public receipt page.</p><a className="secondary" href={realmUrl} target="_blank" rel="noreferrer">Open public realm <ExternalLink size={14}/></a>
    </dialog>}
  </>;
}
