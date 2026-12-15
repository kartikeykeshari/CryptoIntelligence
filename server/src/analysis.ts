import { netAfterFirstTarget, planEntry } from './stops.js';

export type EntryRules = { feePercent: number; slippagePercent: number; firstFraction?: number; swingBars?: number };
export type SignalProfile = '15m-pullback' | '1h-pullback' | '4h-pullback' | '1h-breakout' | '4h-breakout';
export function timeframes(profile: SignalProfile) {
  if (profile === '15m-pullback') return { signal: 15, trend: 60, higher: 240, bitcoin: 60 };
  return { signal: profile.startsWith('1h') ? 60 : 240, trend: 240, higher: 1440, bitcoin: 240 };
}
const label = (minutes: number) => minutes === 1440 ? '1d' : minutes >= 60 ? minutes / 60 + 'h' : minutes + 'm';
export type Candle = { time: number; open: number; high: number; low: number; close: number; volume: number };
export type StrategyContext = {
  hourly: Candle[];
  fourHourly: Candle[];
  bitcoinHourly: Candle[];
  fundingRate: number | null;
  openInterestRising: boolean | null;
  correlatedOpenPosition: boolean;
};
export type Snapshot = { symbol: string; price: number; change24h: number; quoteVolume: number; rsi: number; ema20: number; ema50: number; atr: number; trend: 'BULLISH' | 'BEARISH' | 'SIDEWAYS'; score: number; recommendation: 'LONG' | 'SHORT' | 'WAIT' | 'NO_TRADE'; reasons: string[]; updatedAt: string; structureStop?: number | null; signalCloseTime?: number };

export function ema(values: number[], period: number): number {
  if (values.length < period) return NaN;
  const alpha = 2 / (period + 1);
  let value = values.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (const price of values.slice(period)) value = price * alpha + value * (1 - alpha);
  return value;
}

export function rsi(values: number[], period = 14): number {
  if (values.length <= period) return NaN;
  let gains = 0, losses = 0;
  for (let i = 1; i <= period; i++) { const d = values[i]! - values[i - 1]!; gains += Math.max(d, 0); losses += Math.max(-d, 0); }
  let avgGain = gains / period, avgLoss = losses / period;
  for (let i = period + 1; i < values.length; i++) { const d = values[i]! - values[i - 1]!; avgGain = (avgGain * (period - 1) + Math.max(d, 0)) / period; avgLoss = (avgLoss * (period - 1) + Math.max(-d, 0)) / period; }
  if (avgLoss === 0) return avgGain === 0 ? 50 : 100;
  return 100 - 100 / (1 + avgGain / avgLoss);
}

export function atr(candles: Candle[], period = 14): number {
  if (candles.length <= period) return NaN;
  const trs = candles.slice(1).map((c, i) => Math.max(c.high - c.low, Math.abs(c.high - candles[i]!.close), Math.abs(c.low - candles[i]!.close)));
  return trs.slice(-period).reduce((a, b) => a + b, 0) / period;
}

export function adx(candles: Candle[], period = 14): number {
  if (candles.length < period * 2 + 1) return NaN;
  const trs: number[] = [], plus: number[] = [], minus: number[] = [];
  for (let i = 1; i < candles.length; i++) {
    const prev = candles[i - 1]!, current = candles[i]!;
    const up = current.high - prev.high, down = prev.low - current.low;
    trs.push(Math.max(current.high - current.low, Math.abs(current.high - prev.close), Math.abs(current.low - prev.close)));
    plus.push(up > down && up > 0 ? up : 0); minus.push(down > up && down > 0 ? down : 0);
  }
  let smoothTr = trs.slice(0, period).reduce((a, b) => a + b, 0);
  let smoothPlus = plus.slice(0, period).reduce((a, b) => a + b, 0);
  let smoothMinus = minus.slice(0, period).reduce((a, b) => a + b, 0);
  const dx: number[] = [];
  for (let i = period; i < trs.length; i++) {
    smoothTr = smoothTr - smoothTr / period + trs[i]!; smoothPlus = smoothPlus - smoothPlus / period + plus[i]!; smoothMinus = smoothMinus - smoothMinus / period + minus[i]!;
    const pdi = smoothTr ? 100 * smoothPlus / smoothTr : 0, mdi = smoothTr ? 100 * smoothMinus / smoothTr : 0;
    dx.push(pdi + mdi === 0 ? 0 : 100 * Math.abs(pdi - mdi) / (pdi + mdi));
  }
  if (dx.length < period) return NaN;
  let value = dx.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (const item of dx.slice(period)) value = (value * (period - 1) + item) / period;
  return value;
}

function closedCandles(candles: Candle[], interval: number, asOf: number): Candle[] { return candles.filter(c => c.time + interval <= asOf); }
function trendFor(candles: Candle[]) {
  const closes = candles.map(c => c.close);
  if (closes.length < 55) return null;
  const fast = ema(closes, 20), slow = ema(closes, 50), last = closes.at(-1)!;
  return { bullish: last > slow && fast > slow, bearish: last < slow && fast < slow, fast, slow, last };
}
function averageVolume(candles: Candle[]) { return candles.length ? candles.reduce((sum, candle) => sum + candle.volume, 0) / candles.length : 0; }
function structure(candles: Candle[], direction: 'LONG' | 'SHORT', entry: number, stop: number) {
  const recent = candles.slice(-40, -1);
  const pivots = recent.filter((c, i) => i > 1 && i < recent.length - 2 && (direction === 'LONG'
    ? c.high >= Math.max(...recent.slice(i - 2, i + 3).map(x => x.high))
    : c.low <= Math.min(...recent.slice(i - 2, i + 3).map(x => x.low))));
  const risk = Math.abs(entry - stop);
  const opposing = pivots.map(c => direction === 'LONG' ? c.high : c.low).filter(level => direction === 'LONG' ? level > entry : level < entry);
  const nearest = opposing.length ? (direction === 'LONG' ? Math.min(...opposing) : Math.max(...opposing)) : null;
  const roomR = nearest === null || risk <= 0 ? Infinity : Math.abs(nearest - entry) / risk;
  const swing = direction === 'LONG' ? Math.min(...recent.slice(-20).map(c => c.low)) : Math.max(...recent.slice(-20).map(c => c.high));
  return { roomR, swing };
}

export function analyze(symbol: string, candles: Candle[], ticker: { price: number; change24h: number; quoteVolume: number }, context?: StrategyContext, rules?: EntryRules, profile: SignalProfile = '15m-pullback', asOf = Date.now()): Snapshot | null {
  const frame = timeframes(profile);
  const breakout = profile.endsWith('breakout');
  const closed = closedCandles(candles, frame.signal * 60_000, asOf);
  const closes = closed.map(c => c.close);
  if (closes.length < 60) return null;
  const e20 = ema(closes, 20), e50 = ema(closes, 50), strength = rsi(closes), volatility = atr(closed);
  if (![e20, e50, strength, volatility].every(Number.isFinite) || volatility <= 0) return null;
  const baseLong = ticker.price > e20 && e20 > e50 && strength >= 50 && strength < 70;
  const baseShort = ticker.price < e20 && e20 < e50 && strength <= 50 && strength > 30;
  const trend = baseLong ? 'BULLISH' : baseShort ? 'BEARISH' : 'SIDEWAYS';
  const reasons = [`${label(frame.signal)} EMA20/50 ${e20 > e50 ? 'bullish' : e20 < e50 ? 'bearish' : 'mixed'}; RSI(14) ${strength.toFixed(1)}`, `${label(frame.signal)} ATR(14): ${volatility.toPrecision(5)}`, `24h quote volume: ${ticker.quoteVolume.toLocaleString('en-US', { maximumFractionDigits: 0 })} USDT`];
  const candidate: 'LONG' | 'SHORT' | null = baseLong ? 'LONG' : baseShort ? 'SHORT' : null;
  if (!context || !candidate || !rules) return { symbol, price: ticker.price, change24h: ticker.change24h, quoteVolume: ticker.quoteVolume, rsi: strength, ema20: e20, ema50: e50, atr: volatility, trend, score: candidate ? 15 : 0, recommendation: 'WAIT', reasons: [...reasons, 'Waiting for higher-timeframe and entry-quality confirmation'], updatedAt: new Date().toISOString() };

  const hourlies = closedCandles(context.hourly, frame.trend * 60_000, asOf), fourHourlies = closedCandles(context.fourHourly, frame.higher * 60_000, asOf), btc = closedCandles(context.bitcoinHourly, frame.bitcoin * 60_000, asOf);
  const h1 = trendFor(hourlies), h4 = trendFor(fourHourlies), btcTrend = trendFor(btc);
  if (!h1 || !h4 || !btcTrend) return null;
  const long = candidate === 'LONG';
  const htfAgrees = long ? h1.bullish && h4.bullish : h1.bearish && h4.bearish;
  const btcAgrees = long ? btcTrend.bullish : btcTrend.bearish;
  const strengthAdx = adx(hourlies);
  const trending = Number.isFinite(strengthAdx) && strengthAdx > 22;
  const last = closed.at(-1)!;
  const pullback = long ? last.low <= e20 + volatility * 0.15 && last.close > e20 && last.close > last.open
    : last.high >= e20 - volatility * 0.15 && last.close < e20 && last.close < last.open;
  const distanceFromEma = Math.abs(ticker.price - e20);
  const extensionLimit = breakout ? 2.5 : 1.5;
  const notExtended = distanceFromEma <= volatility * extensionLimit;
  const previous = closed.slice(-21, -1);
  const crossedRange = long ? last.close > Math.max(...previous.map(c => c.high)) && last.close > last.open
    : last.close < Math.min(...previous.map(c => c.low)) && last.close < last.open;
  const setup = breakout ? crossedRange : pullback;
  const signalVolume = last.volume > 0 && last.volume >= averageVolume(closed.slice(-21, -1)) * 1.5;
  const stopBars = closed.slice(-(rules.swingBars ?? (breakout ? 5 : 20)));
  const preliminaryStop = long ? Math.min(...stopBars.map(c => c.low)) - volatility * 0.2 : Math.max(...stopBars.map(c => c.high)) + volatility * 0.2;
  const sign = long ? 1 : -1;
  const plan = planEntry(ticker.price, preliminaryStop, long, rules.slippagePercent);
  const { roomR } = structure(closed, candidate, plan.entry, plan.stop);
  const roomClear = roomR >= 1;
  const funding = context.fundingRate;
  const crowdedAgainst = funding !== null && (long ? funding >= 0.001 : funding <= -0.001);
  const fundingNeutral = funding === null || !crowdedAgainst;
  const derivativesAgree = funding !== null && fundingNeutral && (context.openInterestRising !== false);
  const roomPoints = roomR >= 2 ? 10 : roomClear ? 5 : 0;
  const score = (htfAgrees ? 25 : 0) + 15 + (trending ? 10 : 0) + (setup && notExtended ? 15 : 0) + (signalVolume ? 10 : 0) + (btcAgrees ? 10 : 0) + (derivativesAgree ? 5 : 0) + roomPoints;
  reasons.push(`Higher-timeframe trend: ${htfAgrees ? 'aligned' : 'conflicting'} (${label(frame.trend) + (h1.bullish ? ' up' : h1.bearish ? ' down' : ' mixed')}, ${label(frame.higher) + (h4.bullish ? ' up' : h4.bearish ? ' down' : ' mixed')}) — ${htfAgrees ? 25 : 0}/25`);
  reasons.push(`${label(frame.signal)} EMA20/50 + RSI direction: aligned — 15/15`);
  reasons.push(`${label(frame.trend)} ADX(14): ${Number.isFinite(strengthAdx) ? strengthAdx.toFixed(1) : 'unavailable'} (must exceed 22) — ${trending ? 10 : 0}/10`);
  reasons.push(`${label(frame.signal)} ${breakout ? 'range breakout' : 'pullback'} ${setup ? 'confirmed' : 'not confirmed'}; extension ${(distanceFromEma / volatility).toFixed(2)} ATR (maximum ${extensionLimit}) — ${setup && notExtended ? 15 : 0}/15`);
  reasons.push(`Signal volume ${signalVolume ? 'at least 1.5x' : 'below 1.5x'} the preceding 20-bar average — ${signalVolume ? 10 : 0}/10`);
  reasons.push(`BTC ${label(frame.bitcoin)} direction ${btcAgrees ? 'agrees' : 'conflicts'} — ${btcAgrees ? 10 : 0}/10`);
  reasons.push(`Funding ${funding === null ? 'unavailable' : `${(funding * 100).toFixed(4)}%`}; OI ${context.openInterestRising === null ? 'unavailable' : context.openInterestRising ? 'rising' : 'not rising'} — ${derivativesAgree ? 5 : 0}/5`);
  reasons.push(`Nearest opposing structure ${Number.isFinite(roomR) ? `${roomR.toFixed(2)}R away` : 'not found'} — ${roomPoints}/10`);
  reasons.push(`Checklist total: ${score}/100 (rule confluence score, not a probability)`);
  const netPerUnit = netAfterFirstTarget(plan.entry, plan.targets[0]!, long, rules.feePercent, rules.slippagePercent, rules.firstFraction);
  const validPlan = sign * (plan.entry - plan.stop) > 0 && plan.stop > 0 && plan.targets[1]! > 0;
  const prior = closed.at(-2)!;
  const confirmed = setup && notExtended && sign * (last.close - prior.close) > 0 &&
    sign * (last.close - (long ? last.low : last.high)) >= (last.high - last.low) * 2 / 3 &&
    sign * (ticker.price - last.close) >= 0;
  const hardFiltersPass = htfAgrees && trending && btcAgrees && !crowdedAgainst && roomClear &&
    !context.correlatedOpenPosition && confirmed && signalVolume && validPlan && netPerUnit > 0;
  if (!confirmed) reasons.push('Blocked: a confirmed directional close and a quote holding that close are required');
  if (!signalVolume) reasons.push('Blocked: the signal candle needs volume confirmation');
  if (!roomClear) reasons.push('Blocked: opposing swing before T1');
  if (!validPlan || !(netPerUnit > 0)) reasons.push('Blocked: invalid levels or insufficient profit after costs');
  if (context.correlatedOpenPosition) reasons.push('Blocked: highly correlated same-direction position is already open');
  if (crowdedAgainst) reasons.push('Blocked: funding is crowded against this direction');
  const structureStop = preliminaryStop;
  return { symbol, price: ticker.price, change24h: ticker.change24h, quoteVolume: ticker.quoteVolume, rsi: strength, ema20: e20, ema50: e50, atr: volatility, trend, score, recommendation: hardFiltersPass && score >= 70 ? candidate : 'WAIT', reasons, updatedAt: new Date().toISOString(), structureStop, signalCloseTime: last.time + frame.signal * 60_000 };
}
