import { Telegram } from './telegram.js';
import { Store } from './store.js';
import { Reporter } from './reporter.js';
import { GnoFeed } from './gno.js';
import { BinanceFeed } from './binance.js';
import { advanceTrigger, calculateMetrics } from '../shared/signals.js';
import type { RadarAlert } from '../shared/model.js';
export const store = new Store();
export const telegram = new Telegram();
export const reporter = new Reporter(store);
export const gno = new GnoFeed();
let ruleCache: Awaited<ReturnType<Store['allRules']>> = [];
let rulesAt=0, loadingRules:Promise<void>|null=null;
async function currentRules(){
  if(Date.now()-rulesAt>10000){
    if(!loadingRules)loadingRules=store.allRules().then(rows=>{ruleCache=rows;rulesAt=Date.now();}).finally(()=>{loadingRules=null;});
    await loadingRules;
  }
  return ruleCache;
}
export const feed = new BinanceFeed(store, async (symbol, candles) => {
  for (const { owner, rule } of await currentRules()) {
    if (!rule.enabled || (rule.symbol !== '*' && rule.symbol !== symbol)) continue;
    const metrics = calculateMetrics(candles, Date.now(), rule.priceMinutes, rule.volumeMinutes);
    const key = `${rule.id}:${rule.version}:${symbol}`;
    const previous=await store.trigger(key);
    const next = advanceTrigger(rule, metrics, previous);
    const alert: RadarAlert | null = next.fire ? {
      id: `${key}:${metrics.asOf}`, ruleId: rule.id, ruleName: rule.name, ruleVersion: rule.version,
      symbol, detectedAt: Date.now(), mode: 'live', metrics, priceMinutes: rule.priceMinutes, volumeMinutes: rule.volumeMinutes,
    } : null;
    if(alert||next.state.armed!==previous.armed)await store.commitTrigger(owner,key,next.state,alert);
  }
});
