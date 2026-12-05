import { useState, useEffect, useRef } from 'react';
import { X, SlidersHorizontal, BellRing, Info } from 'lucide-react';
import { defaultRule, ruleInputSchema, type Rule, type RuleInput } from '../shared/model';
import type { Market } from '../shared/model';

export function RuleDialog({ initial, markets, onClose, onSave }: {
  initial: Rule | null; markets: Market[]; onClose: () => void; onSave: (rule: RuleInput, id?: string) => Promise<void>;
}) {
  const [form, setForm] = useState<RuleInput>(initial ?? defaultRule);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  const field = <K extends keyof RuleInput>(key: K, value: RuleInput[K]) => setForm(previous => ({ ...previous, [key]: value }));
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const parsed = ruleInputSchema.safeParse(form);
    if (!parsed.success) { setError(parsed.error.issues.map(i => `${i.path.join('.')}: ${i.message}`).join(' · ')); return; }
    setSaving(true);
    try { await onSave(parsed.data, initial?.id); onClose(); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not save rule'); }
    finally { setSaving(false); }
  }
  return <dialog ref={dialog} className="rule-dialog" onCancel={onClose}>
    <div className="dialog-top"><span className="icon-box"><SlidersHorizontal size={21}/></span><button className="icon-button" onClick={onClose} aria-label="Close alert builder"><X size={20}/></button></div>
    <h2>{initial ? 'Edit your alert' : 'Build your edge.'}</h2><p className="muted">You set the conditions. Radar watches the market.</p>
    <form onSubmit={submit}>
      <label>Alert name<input autoFocus value={form.name} onChange={e => field('name', e.target.value)} maxLength={60} required/></label>
      <label>Watch<select value={form.symbol} onChange={e => field('symbol', e.target.value)}><option value="*">All supported markets</option>{markets.map(m => <option key={m.symbol} value={m.symbol}>{m.base} / USDT</option>)}</select></label>
      <fieldset><legend>Trigger when</legend><div className="condition-grid">{(['both', 'either', 'price', 'volume'] as const).map(mode => <button type="button" key={mode} className={form.mode === mode ? 'condition active' : 'condition'} onClick={() => field('mode', mode)}>{({ both: 'Price AND volume', either: 'Price OR volume', price: 'Price only', volume: 'Volume only' })[mode]}</button>)}</div></fieldset>
      <div className="form-row"><label>Price increase (%)<input type="number" min="0.1" max="1000" step="0.1" value={form.pricePercent} onChange={e => field('pricePercent', e.target.valueAsNumber)} required/></label><label>Price window (minutes)<input type="number" min="1" max="60" value={form.priceMinutes} onChange={e => field('priceMinutes', e.target.valueAsNumber)} required/></label></div>
      <div className="form-row"><label>Relative volume (×)<input type="number" min="1.1" max="100" step="0.1" value={form.volumeMultiple} onChange={e => field('volumeMultiple', e.target.valueAsNumber)} required/></label><label>Volume window (minutes)<input type="number" min="1" max="60" value={form.volumeMinutes} onChange={e => field('volumeMinutes', e.target.valueAsNumber)} required/></label></div>
      <div className="form-row"><label>Minimum volume (USDT)<input type="number" min="0" max="1000000000000" value={form.minQuoteVolume} onChange={e => field('minQuoteVolume', e.target.valueAsNumber)} required/></label><label>Cooldown (minutes)<input type="number" min="1" max="1440" value={form.cooldownMinutes} onChange={e => field('cooldownMinutes', e.target.valueAsNumber)} required/></label></div>
      <label>Minimum trades in volume window<input type="number" min="1" max="10000000" value={form.minTrades} onChange={e => field('minTrades', e.target.valueAsNumber)} required/></label>
      <div className="info-note"><Info size={16}/><span>RVOL compares against 20 previous windows. Signals evaluate every minute on completed candles. A rule rearms below 80% of its threshold.</span></div>
      {error && <p className="error-text" role="alert">{error}</p>}
      <button className="primary full" disabled={saving}><BellRing size={16}/>{saving ? 'Saving…' : initial ? 'Save new version' : 'Create alert'}</button>
    </form>
  </dialog>;
}
