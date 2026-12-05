import { useEffect, useState } from 'react';
import { z } from 'zod';
import { publicationSchema, evidenceSchema, realmUrl, type Publication, type Evidence } from '../shared/reporting';
import { api } from './api';
import { calculateMetrics } from '../shared/signals';
import { compact, metricValue, percent } from './format';

type Verification={evidence:Evidence;hash:string;chain:string;height:string};
export function Receipts(){
  const [records,setRecords]=useState<Publication[]>([]),[verified,setVerified]=useState<Verification|null>(null),[error,setError]=useState('');
  const id=new URLSearchParams(location.search).get('receipt');
  useEffect(()=>{void (async()=>{
    try{
      const items=z.array(publicationSchema).parse(await api('public/receipts'));setRecords(items);
      const record=items.find(r=>String(r.receiptId)===id);if(!record){if(id)setError('Confirmed receipt not found');return;}
      const response=await fetch(`/api/public/evidence/${record.evidenceHash}`);if(!response.ok)throw new Error('Evidence unavailable');
      const raw=await response.text(),evidence=evidenceSchema.parse(JSON.parse(raw));
      const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(raw));
      const hash=Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
      if(hash!==record.evidenceHash)throw new Error('Evidence file hash does not match the stored receipt');
      const chain=z.object({text:z.string(),height:z.string()}).parse(await api(`public/receipts/${record.receiptId}`));
      if(chain.text.split('|')[16]!==`sha256:${hash}`)throw new Error('On-chain evidence hash does not match this file');
      setVerified({evidence,hash,chain:chain.text,height:chain.height});
    }catch(e){setError(e instanceof Error?e.message:'Verification unavailable');}
  })();},[id]);
  const metrics=verified?calculateMetrics(verified.evidence.candles,verified.evidence.observedAt*1000,verified.evidence.rule.priceMinutes,verified.evidence.rule.volumeMinutes):null;
  return <main className="receipt-page"><a href="/">← Market Radar</a><span className="eyebrow">PUBLIC SIGNAL EVIDENCE · GNO ONYX</span><h1>Check the record.</h1><p>Each record preserves the rule and source candles behind a signal. Your browser hashes the evidence file and compares it with the Gno receipt.</p>
    {error&&<p role="alert" className="error-text">{error}. Verification has not passed.</p>}
    {verified&&metrics&&<section className="reporter-card"><span className="badge">HASH MATCHES GNO</span><h2>{verified.evidence.symbol} · receipt #{id}</h2><p>{new Date(verified.evidence.observedAt*1000).toLocaleString()} · Binance Spot</p><div className="receipt-metrics"><div><strong>{percent(metricValue(metrics.price))}</strong><small>Price · {verified.evidence.rule.priceMinutes} minutes</small></div><div><strong>{metricValue(metrics.rvol)?.toFixed(2)??'—'}×</strong><small>Volume · {verified.evidence.rule.volumeMinutes} minutes</small></div><div><strong>{compact(metricValue(metrics.quoteVolume)??0)} USDT</strong><small>Quote volume</small></div></div><h3>Rule at publication</h3><p>{verified.evidence.rule.name} · {verified.evidence.rule.mode}{verified.evidence.rule.mode!=='volume'&&<> · price ≥ {verified.evidence.rule.pricePercent}%</>}{verified.evidence.rule.mode!=='price'&&<> · volume ≥ {verified.evidence.rule.volumeMultiple}×</>} · minimum {compact(verified.evidence.rule.minQuoteVolume)} USDT</p><p className="small">SHA-256 <code>{verified.hash}</code></p><p className="small muted">Checked against live Onyx RPC{verified.height!=='0'&&<> at block {verified.height}</>}. This proves the file matches the recorded evidence. Gno verifies the arithmetic and reporter identity; it does not independently verify Binance prices or predict returns.</p><div className="publication-links"><a href={`${realmUrl}:${id}`} target="_blank" rel="noreferrer">View Gno receipt</a><a href={`/api/public/evidence/${verified.hash}`} target="_blank" rel="noreferrer">Download source evidence</a><button className="secondary" onClick={()=>void navigator.clipboard.writeText(location.href)}>Copy link</button></div></section>}
    <h2>Confirmed signals</h2><div className="reporting-list">{records.map(record=><article key={record.id}><a href={`?receipt=${record.receiptId}`}><strong>{record.symbol} · receipt #{record.receiptId}</strong><small>{record.ruleName} · {new Date(record.observedAt*1000).toLocaleString()}</small></a></article>)}{!records.length&&!error&&<p>No confirmed signals available yet.</p>}</div>
  </main>;
}
