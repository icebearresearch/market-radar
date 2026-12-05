import { useEffect, useRef, useState } from 'react';
import { Send, X } from 'lucide-react';
import { z } from 'zod';
import { api } from './api';
const statusSchema=z.object({configured:z.boolean(),connected:z.boolean()});
export function TelegramPanel(){
  const [open,setOpen]=useState(false),[status,setStatus]=useState<z.infer<typeof statusSchema>|null>(null),[error,setError]=useState(''),[link,setLink]=useState('');
  const dialog=useRef<HTMLDialogElement>(null);
  async function refresh(){setStatus(statusSchema.parse(await api('telegram/status')));}
  useEffect(()=>{if(!open)return;dialog.current?.showModal();void refresh().catch(e=>setError(String(e)));const timer=setInterval(()=>void refresh().catch(e=>setError(String(e))),5000);return()=>clearInterval(timer);},[open]);
  async function connect(){try{setError('');const value=z.object({url:z.string().url()}).parse(await api('telegram/link','POST'));setLink(value.url);}catch(e){setError(e instanceof Error?e.message:String(e));}}
  async function disconnect(){try{await api('telegram/disconnect','POST');setLink('');await refresh();}catch(e){setError(String(e));}}
  return <><button className="nav-item" onClick={()=>setOpen(true)}><Send size={18}/>Telegram alerts</button>{open&&<dialog ref={dialog} className="detail-dialog" onCancel={()=>setOpen(false)}><div className="section-heading"><div><span className="eyebrow">ALERTS WHILE YOU ARE AWAY</span><h2>Connect Telegram</h2></div><button className="icon-button" aria-label="Close Telegram" onClick={()=>setOpen(false)}><X/></button></div><p>Receive matching live signals when this dashboard is closed. The cloud scanner must be running. Replay signals are never sent.</p>{status?.configured?(status.connected?<><p className="badge">CONNECTED</p><p>Your private Telegram chat is linked to this browser workspace.</p><button className="secondary" onClick={()=>void disconnect()}>Disconnect Telegram</button></>:<><button className="primary" onClick={()=>void connect()}>Create connection link</button>{link&&<p><a href={link} target="_blank" rel="noreferrer">Open Telegram and press Start</a><br/><small>This private link expires in 10 minutes. Keep it to yourself.</small></p>}</>):<><p className="reporter-card">Telegram is prepared, but the project owner has not configured a bot yet.</p><ol><li>Open <a href="https://t.me/BotFather" target="_blank" rel="noreferrer">@BotFather</a> and use /newbot.</li><li>Store its token as the secret TELEGRAM_BOT_TOKEN in the Vercel project.</li><li>Redeploy Market Radar, then return here to connect your chat.</li></ol></>}{error&&<p role="alert" className="error-text">{error}</p>}<p className="small muted">Delivery retries temporary errors. An uncertain network response can cause a duplicate message.</p></dialog>}</>;
}
