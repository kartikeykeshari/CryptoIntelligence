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
  columns: ['description', 'sector', 'market_cap_basic', 'close', 'change', 'volume', 'RSI', 'EMA20', 'EMA50', 'time', 'update_mode'],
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
  const data = payload.data.map(({ s, d }, i) => {
    if (typeof s !== 'string' || !s.startsWith('NSE:') || s.length <= 4 || symbols.has(s) || !Array.isArray(d)) throw Error('Invalid stock identity');
    symbols.add(s);
    const [company, sector, cap, close, dayChange, volume, rsi, fast, slow, time, mode] = d;
    const marketCap = numberOrNull(cap);
    if (marketCap === null || marketCap <= 0 || marketCap > previousCap) throw Error('Invalid market-cap ranking');
    previousCap = marketCap;
    const price = numberOrNull(close), ema20 = numberOrNull(fast), ema50 = numberOrNull(slow);
    const trend = price === null || ema20 === null || ema50 === null ? 'Unavailable'
      : price > ema20 && ema20 > ema50 ? 'Uptrend' : price < ema20 && ema20 < ema50 ? 'Downtrend' : 'Mixed';
    const delay = typeof mode === 'string' && /^delayed_streaming_\d+$/.test(mode) ? Number(mode.split('_').pop()) : null;
    const barTime = numberOrNull(time);
    return { rank: i + 1, symbol: s.slice(4), company: typeof company === 'string' ? company : s.slice(4),
      sector: typeof sector === 'string' ? sector : null, price, change: numberOrNull(dayChange),
      volume: numberOrNull(volume), rsi: numberOrNull(rsi), trend,
      session: barTime && barTime > 0 ? new Date(barTime * 1000).toISOString() : null, delaySeconds: delay };
  });
  return { data, fetchedAt: new Date().toISOString() };
}

let cached: Awaited<ReturnType<typeof fetchStocks>> | undefined;
let pending: Promise<void> | undefined;
let refreshAfter = 0;
let stale = false;

export async function stockScanner() {
  if (Date.now() >= refreshAfter) {
    pending ??= fetchStocks().then(result => {
      cached = result;
      stale = false;
      refreshAfter = Date.now() + cacheMs;
    }).catch(() => {
      stale = true;
      refreshAfter = Date.now() + 15_000;
    }).finally(() => { pending = undefined; });
    await pending;
  }
  if (!cached) return null;
  return { ...cached, stale };
}
