import type { LiveStockQuote } from './liveStockFeed.js';

// TradingView's NSE symbol for Bajaj Auto uses an underscore.
export const yahooTicker = (symbol: string) => (symbol === 'BAJAJ_AUTO' ? 'BAJAJ-AUTO' : symbol) + '.NS';

type SparkResult = { symbol?: string; response?: { meta?: Record<string, unknown> }[] };
const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

export async function yahooQuotes(symbols: string[]) {
  const quotes = new Map<string, LiveStockQuote>();
  const requested = new Map(symbols.map(symbol => [yahooTicker(symbol), symbol]));
  const tickers = [...requested.keys()];
  for (let i = 0; i < tickers.length; i += 20) {
    const batch = tickers.slice(i, i + 20);
    const url = new URL('https://query1.finance.yahoo.com/v7/finance/spark');
    url.search = new URLSearchParams({ symbols: batch.join(','), range: '1d', interval: '1d' }).toString();
    const response = await fetch(url, { signal: AbortSignal.timeout(12_000) });
    if (!response.ok) throw Error('Yahoo Finance quotes HTTP ' + response.status);
    const body = await response.json() as { spark?: { error?: unknown; result?: SparkResult[] } };
    if (body.spark?.error || !Array.isArray(body.spark?.result)) throw Error('Yahoo Finance quotes unavailable');
    for (const row of body.spark.result) {
      const ticker = row?.symbol, meta = row?.response?.[0]?.meta;
      if (!ticker || !batch.includes(ticker) || meta?.symbol !== ticker || meta.currency !== 'INR' ||
          meta.exchangeName !== 'NSI' || meta.instrumentType !== 'EQUITY') continue;
      const { regularMarketPrice: price, regularMarketTime: time, regularMarketVolume: volume,
        regularMarketChangePercent: percent, chartPreviousClose: prior } = meta;
      if (!finite(price) || price <= 0 || !finite(time) || !Number.isSafeInteger(time) ||
          time <= 0 || !Number.isFinite(new Date(time * 1000).getTime())) continue;
      const change = finite(percent) ? percent : finite(prior) && prior > 0 ? (price - prior) / prior * 100 : null;
      const symbol = requested.get(ticker)!;
      quotes.set(symbol, {symbol, price, at: time * 1000, change, volume: finite(volume) && volume >= 0 ? volume : null});
    }
  }
  return quotes;
}
