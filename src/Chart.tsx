import { useId } from 'react';
import type { Candle } from '../shared/model';

export function Chart({ candles, small = false, positive = true }: { candles: Candle[]; small?: boolean; positive?: boolean }) {
  const id = useId().replace(/:/g, '');
  const width = small ? 120 : 740, height = small ? 36 : 250;
  if (candles.length < 2) return <div className={small ? 'spark-empty' : 'chart-empty'}>Waiting for candles</div>;
  const min = Math.min(...candles.map(c => c.close)), max = Math.max(...candles.map(c => c.close));
  const range = max - min || max * 0.01;
  const points = candles.map((c, i) => [i / (candles.length - 1) * width, (height - (small ? 4 : 45)) - (c.close - min) / range * (height - (small ? 8 : 65))]);
  const line = points.map(p => p.join(',')).join(' ');
  const color = positive ? '#b9ed73' : '#f4798b';
  const maxVolume = Math.max(...candles.map(c => c.quoteVolume), 1);
  return <svg className={small ? 'sparkline' : 'price-chart'} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`${candles.length}-minute price ${small ? 'sparkline' : 'and volume chart'}`} preserveAspectRatio="none">
    <defs><linearGradient id={id} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={color} stopOpacity=".18"/><stop offset="100%" stopColor={color} stopOpacity="0"/></linearGradient></defs>
    {!small && [45, 90, 135, 180].map(y => <line key={y} x1="0" x2={width} y1={y} y2={y} stroke="#222a2e" strokeDasharray="3 5"/>)}
    <polygon points={`0,${height} ${line} ${width},${height}`} fill={`url(#${id})`}/>
    {!small && candles.map((c, i) => <rect key={c.time} x={i / candles.length * width} y={height - c.quoteVolume / maxVolume * 30} width={width / candles.length - 1} height={c.quoteVolume / maxVolume * 30} fill={c.close >= c.open ? '#6c945866' : '#a7677066'}/>)}
    <polyline points={line} fill="none" stroke={color} strokeWidth={small ? 1.7 : 2} vectorEffect="non-scaling-stroke"/>
  </svg>;
}
