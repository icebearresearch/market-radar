export const universe = [
  ['BTC', 'Bitcoin', '#f7931a'], ['ETH', 'Ethereum', '#8e9ef7'], ['SOL', 'Solana', '#9b7cf7'],
  ['BNB', 'BNB', '#f3ba2f'], ['XRP', 'XRP', '#c1c9d6'], ['DOGE', 'Dogecoin', '#c5a54e'],
  ['ADA', 'Cardano', '#3975cf'], ['AVAX', 'Avalanche', '#e84142'], ['LINK', 'Chainlink', '#5578e9'],
  ['SUI', 'Sui', '#69b9eb'], ['PEPE', 'Pepe', '#78b54b'], ['NEAR', 'NEAR Protocol', '#e7e9ef'],
  ['LTC', 'Litecoin', '#98a4bb'], ['DOT', 'Polkadot', '#ed4f9b'], ['UNI', 'Uniswap', '#ff79be'],
  ['AAVE', 'Aave', '#b38bd0'], ['APT', 'Aptos', '#79d3bb'], ['ARB', 'Arbitrum', '#6ab6f4'],
  ['OP', 'Optimism', '#ff555c'], ['INJ', 'Injective', '#56a1f5'], ['TRX', 'TRON', '#e34f5a'],
  ['BCH', 'Bitcoin Cash', '#8dc351'], ['ATOM', 'Cosmos', '#a1a6c4'], ['FIL', 'Filecoin', '#498fff'],
  ['ICP', 'Internet Computer', '#de76d0'], ['ETC', 'Ethereum Classic', '#55b388'],
  ['SHIB', 'Shiba Inu', '#f78f4a'], ['WIF', 'dogwifhat', '#c2ab88'], ['BONK', 'Bonk', '#efb048'],
  ['FET', 'Artificial Superintelligence', '#82bcbc'], ['RENDER', 'Render', '#dc5555'],
  ['TIA', 'Celestia', '#9c71ef'], ['SEI', 'Sei', '#aa5454'], ['TON', 'Toncoin', '#44aadd'],
  ['WLD', 'Worldcoin', '#c4c9d2'], ['JUP', 'Jupiter', '#a8d481'], ['PYTH', 'Pyth', '#a699cd'],
  ['ENA', 'Ethena', '#c6c9d1'], ['PENDLE', 'Pendle', '#83baf8'], ['RUNE', 'THORChain', '#64dba7'],
  ['TAO', 'Bittensor', '#dddddd'], ['CRV', 'Curve', '#e9bd63'], ['LDO', 'Lido', '#4da0e9'],
  ['GRT', 'The Graph', '#9774e7'], ['ALGO', 'Algorand', '#bbbbbb'], ['VET', 'VeChain', '#65bddc'],
  ['HBAR', 'Hedera', '#c9ccd4'], ['XLM', 'Stellar', '#d4dae4'], ['IMX', 'Immutable', '#b0b3e5'],
  ['POL', 'Polygon', '#9674ee'],
].map(([base = '', name = '', color = '']) => ({ base, name, color, symbol: `${base}USDT` }));

export type Coin = (typeof universe)[number];
export const MARKET_LIMIT = 200;
export const CATALOG_REFRESH_MS = 15 * 60_000;
export const NEW_LISTING_MS = 24 * 60 * 60_000;
const stableBases = new Set(['USDC', 'FDUSD', 'TUSD', 'USDP', 'DAI', 'USDD', 'EUR', 'EURI', 'AEUR', 'USD1', 'USDE']);
export type ExchangeMarket = { symbol: string; baseAsset: string; quoteAsset: string; status: string; isSpotTradingAllowed: boolean };
export function eligibleMarkets(markets: ExchangeMarket[]) {
  return markets.filter(m => m.status === 'TRADING' && m.isSpotTradingAllowed && m.quoteAsset === 'USDT'
    && /^[A-Z0-9]{2,20}$/.test(m.baseAsset) && m.symbol === `${m.baseAsset}USDT` && !stableBases.has(m.baseAsset));
}
export function selectMarkets(markets: ExchangeMarket[], volumes: Map<string, number>, pinned: string[], recent: string[]): Coin[] {
  const eligible = eligibleMarkets(markets);
  const bySymbol = new Map(eligible.map(m => [m.symbol, m]));
  const ranked = [...eligible].sort((a,b) => (volumes.get(b.symbol) ?? 0) - (volumes.get(a.symbol) ?? 0) || a.symbol.localeCompare(b.symbol));
  const symbols = [...new Set([...pinned.filter(s => bySymbol.has(s)).sort(), ...recent.filter(s => bySymbol.has(s)).slice(0,20), ...ranked.map(m => m.symbol)])].slice(0, MARKET_LIMIT);
  return symbols.flatMap(symbol => {
    const market = bySymbol.get(symbol);
    if (!market) return [];
    return [universe.find(c => c.symbol === symbol) ?? {symbol, base: market.baseAsset, name: market.baseAsset, color: '#8e9ef7'}];
  });
}
