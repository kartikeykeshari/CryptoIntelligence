import type { StockQuote } from './stockStrategy.js';

const columns = ['time|1','close|1','update_mode','time[1]|15','open[1]|15','high[1]|15','low[1]|15',
  'close[1]|15','volume[1]|15','EMA20[1]|15','EMA50[1]|15','RSI[1]|15','ADX[1]|15',
  'ATR[1]|15','EMA20|60','EMA50|60','EMA20','EMA50'];
const numeric = (v: unknown) => typeof v === 'number' && Number.isFinite(v) ? v : NaN;

export async function stockQuotes(symbols: string[]) {
  const result = new Map<string, StockQuote>();
  if (!symbols.length) return result;
  const tickers = symbols.map(s => 'NSE:' + s);
  const response = await fetch('https://scanner.tradingview.com/global/scan', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(15_000),
    body: JSON.stringify({ symbols: { tickers }, columns, range: [0, tickers.length] }),
  });
  if (!response.ok) throw Error('Stock quote feed HTTP ' + response.status);
  const body = await response.json() as { data: { s: string; d: unknown[] }[] };
  for (const row of body.data) {
    if (!tickers.includes(row.s) || !Array.isArray(row.d)) continue;
    const [at,price,,signalAt,open,high,low,close,volume,fast,slow,rsi,adx,atr,hourFast,hourSlow,dailyFast,dailySlow] = row.d.map(numeric);
    const mode = String(row.d[2]);
    const delay = mode === 'streaming' ? 0 : /^delayed_streaming_\d+$/.test(mode) ? Number(mode.split('_').pop()) : NaN;
    const symbol = row.s.slice(4);
    result.set(symbol, {symbol, at:at*1000, price, delay, signalAt:signalAt*1000, open,high,low,close,volume,
      fast,slow,rsi,adx,atr,hourFast,hourSlow,dailyFast,dailySlow});
  }
  return result;
}
