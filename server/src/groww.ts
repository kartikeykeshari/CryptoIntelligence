import { setTimeout as sleep } from 'node:timers/promises';

import type { LiveStockQuote } from './liveStockFeed.js';

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
let nextRequestAt = 0;
let retryAfter = 0;

async function fetchQuote(symbol: string, token: string): Promise<LiveStockQuote | null> {
  // Share the request budget between scanner refreshes and open-position marks.
  while (Date.now() < nextRequestAt && Date.now() >= retryAfter) await sleep(nextRequestAt - Date.now());
  if (Date.now() < retryAfter) throw Error('Groww quote rate limit reached');
  nextRequestAt = Date.now() + 105;
  const url = new URL('https://api.groww.in/v1/live-data/quote');
  url.search = new URLSearchParams({ exchange: 'NSE', segment: 'CASH', trading_symbol: symbol }).toString();
  const response = await fetch(url, {
    headers: { Accept: 'application/json', Authorization: 'Bearer ' + token, 'X-API-VERSION': '1.0' },
    signal: AbortSignal.timeout(12_000),
  });
  if (response.status === 429) retryAfter = Date.now() + 60_000;
  if (response.status === 404) return null;
  if (!response.ok && response.status !== 400) throw Error('Groww quote HTTP ' + response.status);
  const body = await response.json();
  if (body?.status === 'FAILURE' && ['GA001', 'GA004'].includes(body.error?.code)) return null;
  if (!response.ok || body?.status !== 'SUCCESS' || !body.payload) throw Error('Groww quote unavailable');
  const { last_price, last_trade_time, day_change_perc, volume } = body.payload;
  if (!finite(last_price) || last_price <= 0 || !Number.isSafeInteger(last_trade_time) ||
      last_trade_time <= 0 || !Number.isFinite(new Date(last_trade_time).getTime())) return null;
  return { symbol, price: last_price, at: last_trade_time,
    change: finite(day_change_perc) ? day_change_perc : null, volume: finite(volume) && volume >= 0 ? volume : null };
}

export async function growwQuotes(symbols: string[]) {
  const quotes = new Map<string, LiveStockQuote>();
  if (!symbols.length) return quotes;
  const token = process.env.GROWW_ACCESS_TOKEN?.trim();
  if (!token) throw Error('GROWW_ACCESS_TOKEN is required for stock quotes');
  const unique = [...new Set(symbols)];
  for (let i = 0; i < unique.length; i += 8) {
    const batch = await Promise.all(unique.slice(i, i + 8).map(symbol => fetchQuote(symbol, token)));
    for (const quote of batch) if (quote) quotes.set(quote.symbol, quote);
  }
  return quotes;
}
