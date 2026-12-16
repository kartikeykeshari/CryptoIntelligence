type Candle = { time:number; open:number; high:number; low:number; close:number };
import { yahooTicker } from './yahooQuotes.js';
export const stockRanges = { '5m':'5d', '15m':'5d', '1h':'1mo', '1d':'1y' } as const;
type Interval = keyof typeof stockRanges;
const cache = new Map<string, { expires:number; data:Candle[] }>();

export async function stockCandles(symbol:string, interval:Interval) {
  const key = symbol + ':' + interval;
  const cached = cache.get(key);
  if (cached && cached.expires > Date.now()) return cached.data;
  const ticker = yahooTicker(symbol);
  const url = new URL('https://query1.finance.yahoo.com/v8/finance/chart/' + encodeURIComponent(ticker));
  url.search = new URLSearchParams({interval,range:stockRanges[interval]}).toString();
  const response = await fetch(url,{signal:AbortSignal.timeout(12_000)});
  if (!response.ok) throw Error('NSE chart feed unavailable');
  const body = await response.json() as {chart:{result?:{meta:{symbol:string;currency:string};timestamp:number[];
    indicators:{quote:{open:number[];high:number[];low:number[];close:number[]}[]}}[]}};
  const result = body.chart.result?.[0], quote=result?.indicators.quote[0];
  if (result?.meta.symbol !== ticker || result.meta.currency !== 'INR' || !quote) throw Error('Invalid NSE chart');
  const bars:Candle[]=[];
  for (const [i,time] of result.timestamp.entries()) {
    const open=quote.open[i],high=quote.high[i],low=quote.low[i],close=quote.close[i];
    if ([time,open,high,low,close].every(n=>Number.isFinite(n)&&n>0) && low<=Math.min(open,close) && high>=Math.max(open,close) && time>(bars.at(-1)?.time??0))
      bars.push({time,open,high,low,close});
  }
  if (!bars.length) throw Error('No NSE candles available');
  cache.set(key,{expires:Date.now()+60_000,data:bars});
  return bars;
}
