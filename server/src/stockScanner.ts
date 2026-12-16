import { stockQuoteFeed } from './liveStockFeed.js';

const limit = 150;
const cacheMs = 60_000;
const request = {
  markets: ['india'],
  filter: [
    { left: 'exchange', operation: 'equal', right: 'NSE' },
    { left: 'type', operation: 'equal', right: 'stock' },
    { left: 'typespecs', operation: 'has', right: ['common'] },
    { left: 'currency', operation: 'equal', right: 'INR' },
    { left: 'market_cap_basic', operation: 'greater', right: 0 },
  ],
  columns: ['description', 'sector', 'market_cap_basic', 'RSI', 'EMA20', 'EMA50'],
  sort: { sortBy: 'market_cap_basic', sortOrder: 'desc' },
  range: [0, limit],
};

function numberOrNull(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

async function fetchStocks() {
  const response = await fetch('https://scanner.tradingview.com/global/scan', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request), signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw Error('Stock feed returned HTTP ' + response.status);
  const payload = await response.json() as { data?: { s: string; d: unknown[] }[] };
  if (!Array.isArray(payload.data) || payload.data.length !== limit) throw Error('Incomplete stock universe');
  const symbols = new Set<string>();
  let previousCap = Infinity;
  const ranked = payload.data.map(({ s, d }, i) => {
    if (typeof s !== 'string' || !s.startsWith('NSE:') || s.length <= 4 || symbols.has(s) || !Array.isArray(d)) throw Error('Invalid stock identity');
    symbols.add(s);
    const [company, sector, cap, rsi, fast, slow] = d;
    const marketCap = numberOrNull(cap);
    if (marketCap === null || marketCap <= 0 || marketCap > previousCap) throw Error('Invalid market-cap ranking');
    previousCap = marketCap;
    return { rank: i + 1, symbol: s.slice(4), company: typeof company === 'string' ? company : s.slice(4),
      sector: typeof sector === 'string' ? sector : null, rsi: numberOrNull(rsi),
      ema20: numberOrNull(fast), ema50: numberOrNull(slow) };
  });
  const feed = stockQuoteFeed();
  const quotes = await feed.quotes(ranked.map(row => row.symbol));
  if (!quotes.size) throw Error('No ' + feed.name + ' quotes available');
  const data = ranked.map(({ ema20, ema50, ...row }) => {
    const quote = quotes.get(row.symbol);
    const price = quote?.price ?? null;
    const trend = price === null || ema20 === null || ema50 === null ? 'Unavailable'
      : price > ema20 && ema20 > ema50 ? 'Uptrend' : price < ema20 && ema20 < ema50 ? 'Downtrend' : 'Mixed';
    return { ...row, price, change: quote?.change ?? null, volume: quote?.volume ?? null, trend,
      session: quote ? new Date(quote.at).toISOString() : null, delaySeconds: quote ? 0 : null };
  });
  return { data, provider: feed.name, fetchedAt: new Date().toISOString() };
}

let cached: Awaited<ReturnType<typeof fetchStocks>> | undefined;
let pending: Promise<void> | undefined;
let refreshAfter = 0;
let stale = false;

export async function stockScanner() {
  if (Date.now() >= refreshAfter) {
    const started = Date.now();
    pending ??= fetchStocks().then(result => {
      cached = result;
      stale = false;
      refreshAfter = started + cacheMs;
    }).catch((error: unknown) => {
      console.warn('Stock scanner refresh failed', error instanceof Error ? error.message : '');
      stale = true;
      refreshAfter = Date.now() + cacheMs;
    }).finally(() => { pending = undefined; });
    await pending;
  }
  if (!cached) return null;
  return { ...cached, stale };
}
