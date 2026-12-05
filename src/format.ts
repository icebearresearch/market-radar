import type { Metric } from '../shared/model';
export const compact = (value: number) => new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 }).format(value);
export const price = (value: number | null) => value === null ? '—' : value < 0.01
  ? value.toLocaleString('en-US', { maximumSignificantDigits: 5 })
  : value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: value < 1 ? 4 : 2 });
export const metricValue = (metric: Metric) => metric.kind === 'ready' ? metric.value : null;
export const percent = (value: number | null) => value === null ? '—' : `${value >= 0 ? '+' : ''}${value.toFixed(2)}%`;
export const age = (timestamp: number) => !timestamp ? 'Awaiting data' : Date.now() - timestamp < 60_000
  ? `${Math.max(0, Math.floor((Date.now() - timestamp) / 1000))}s ago`
  : `${Math.floor((Date.now() - timestamp) / 60_000)}m ago`;

export const coins = (value:string) => value.replace(/(\d+)ugnot/g,(_match,amount:string)=>`${(Number(amount)/1e6).toLocaleString('en-US',{maximumFractionDigits:6})} GNOT`);

