import { netAfterFirstTarget, planEntry } from './stops.js';

export type EntryRules = { feePercent: number; slippagePercent: number; requireConfirmation?: boolean };
export type Candle = { time: number; open: number; high: number; low: number; close: number; volume: number };
export type StrategyContext = {
  hourly: Candle[];
  fourHourly: Candle[];
  bitcoinHourly: Candle[];
  fundingRate: number | null;
  openInterestRising: boolean | null;
  correlatedOpenPosition: boolean;
};
export type Snapshot = { symbol: string; price: number; change24h: number; quoteVolume: number; rsi: number; ema20: number; ema50: number; atr: number; trend: 'BULLISH' | 'BEARISH' | 'SIDEWAYS'; score: number; recommendation: 'LONG' | 'SHORT' | 'WAIT' | 'NO_TRADE'; reasons: string[]; updatedAt: string; structureStop?: number | null };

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

function closedCandles(candles: Candle[], interval: number): Candle[] { return candles.filter(c => c.time + interval < Date.now()); }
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

export function analyze(symbol: string, candles: Candle[], ticker: { price: number; change24h: number; quoteVolume: number }, context?: StrategyContext, rules?: EntryRules): Snapshot | null {
  const closed = closedCandles(candles, 15 * 60_000);
  const closes = closed.map(c => c.close);
  if (closes.length < 60) return null;
  const e20 = ema(closes, 20), e50 = ema(closes, 50), strength = rsi(closes), volatility = atr(closed);
  if (![e20, e50, strength, volatility].every(Number.isFinite) || volatility <= 0) return null;
  const baseLong = ticker.price > e20 && e20 > e50 && strength >= 50 && strength < 70;
  const baseShort = ticker.price < e20 && e20 < e50 && strength <= 50 && strength > 30;
  const trend = baseLong ? 'BULLISH' : baseShort ? 'BEARISH' : 'SIDEWAYS';
  const reasons = [`15m EMA20/50 ${e20 > e50 ? 'bullish' : e20 < e50 ? 'bearish' : 'mixed'}; RSI(14) ${strength.toFixed(1)}`, `15m ATR(14): ${volatility.toPrecision(5)}`, `24h quote volume: ${ticker.quoteVolume.toLocaleString('en-US', { maximumFractionDigits: 0 })} USDT`];
  const candidate: 'LONG' | 'SHORT' | null = baseLong ? 'LONG' : baseShort ? 'SHORT' : null;
  if (!context || !candidate) return { symbol, price: ticker.price, change24h: ticker.change24h, quoteVolume: ticker.quoteVolume, rsi: strength, ema20: e20, ema50: e50, atr: volatility, trend, score: candidate ? 15 : 0, recommendation: 'WAIT', reasons: [...reasons, 'Waiting for higher-timeframe and entry-quality confirmation'], updatedAt: new Date().toISOString() };

  const hourlies = closedCandles(context.hourly, 60 * 60_000), fourHourlies = closedCandles(context.fourHourly, 4 * 60 * 60_000), btc = closedCandles(context.bitcoinHourly, 60 * 60_000);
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
  const notExtended = distanceFromEma <= volatility * 1.5;
  const signalVolume = last.volume >= averageVolume(closed.slice(-21, -1)) * 1.5;
  const stopDistanceFallback = Math.max(volatility * 1.5, ticker.price * 0.004);
  const preliminaryStop = long ? Math.min(...closed.slice(-20).map(c => c.low)) - volatility * 0.2 : Math.max(...closed.slice(-20).map(c => c.high)) + volatility * 0.2;
  const preliminaryRisk = Math.max(Math.abs(ticker.price - preliminaryStop), stopDistanceFallback);
  const sign = long ? 1 : -1;
  const plan = planEntry(ticker.price, preliminaryStop, long, rules?.slippagePercent ?? 0);
  const { roomR } = rules ? structure(closed, candidate, plan.entry, plan.stop2)
    : structure(closed, candidate, ticker.price, ticker.price - sign * preliminaryRisk);
  const roomClear = roomR >= 1;
  const funding = context.fundingRate;
  const crowdedAgainst = funding !== null && (long ? funding >= 0.001 : funding <= -0.001);
  const fundingNeutral = funding === null || !crowdedAgainst;
  const derivativesAgree = funding !== null && fundingNeutral && (context.openInterestRising !== false);
  const roomPoints = roomR >= 2 ? 10 : roomClear ? 5 : 0;
  const score = (htfAgrees ? 25 : 0) + 15 + (trending ? 10 : 0) + (pullback && notExtended ? 15 : 0) + (signalVolume ? 10 : 0) + (btcAgrees ? 10 : 0) + (derivativesAgree ? 5 : 0) + roomPoints;
  reasons.push(`Higher-timeframe trend: ${htfAgrees ? 'aligned' : 'conflicting'} (${h1.bullish ? '1h up' : h1.bearish ? '1h down' : '1h mixed'}, ${h4.bullish ? '4h up' : h4.bearish ? '4h down' : '4h mixed'}) — ${htfAgrees ? 25 : 0}/25`);
  reasons.push(`15m EMA20/50 + RSI direction: aligned — 15/15`);
  reasons.push(`1h ADX(14): ${Number.isFinite(strengthAdx) ? strengthAdx.toFixed(1) : 'unavailable'} (must exceed 22) — ${trending ? 10 : 0}/10`);
  reasons.push(`15m pullback ${pullback ? 'confirmed' : 'not confirmed'}; extension ${(distanceFromEma / volatility).toFixed(2)} ATR (maximum 1.5) — ${pullback && notExtended ? 15 : 0}/15`);
  reasons.push(`Signal volume ${signalVolume ? 'at least 1.5x' : 'below 1.5x'} the preceding 20-bar average — ${signalVolume ? 10 : 0}/10`);
  reasons.push(`BTC 1h direction ${btcAgrees ? 'agrees' : 'conflicts'} — ${btcAgrees ? 10 : 0}/10`);
  reasons.push(`Funding ${funding === null ? 'unavailable' : `${(funding * 100).toFixed(4)}%`}; OI ${context.openInterestRising === null ? 'unavailable' : context.openInterestRising ? 'rising' : 'not rising'} — ${derivativesAgree ? 5 : 0}/5`);
  reasons.push(`Nearest opposing structure ${Number.isFinite(roomR) ? `${roomR.toFixed(2)}R away` : 'not found'} — ${roomPoints}/10`);
  reasons.push(`Checklist total: ${score}/100 (rule confluence score, not a probability)`);
  let hardFiltersPass = htfAgrees && trending && btcAgrees && !crowdedAgainst && roomClear && !context.correlatedOpenPosition;
  if (rules) {
    const netPerUnit = netAfterFirstTarget(plan.entry, plan.targets[0]!, long, rules.feePercent, rules.slippagePercent);
    const validPlan = sign * (plan.entry - preliminaryStop) > 0 && plan.stop2 > 0 && plan.targets[2]! > 0;
    const prior = closed.at(-2)!;
    const confirmed = pullback && notExtended && sign * (last.close - prior.close) > 0 &&
      sign * (last.close - (long ? last.low : last.high)) >= (last.high - last.low) * 2 / 3;
    if (!validPlan || !(netPerUnit > 0) || (rules.requireConfirmation && !confirmed)) hardFiltersPass = false;
    if (!roomClear) reasons.push('Blocked: opposing swing before the actual SL2-based T1');
    if (!validPlan || !(netPerUnit > 0)) reasons.push('Blocked: invalid exit levels or T1 followed by the entry stop would lose after costs');
    if (rules.requireConfirmation && !confirmed) reasons.push('Blocked: EMA pullback lacks a strong directional close');
  }
  if (context.correlatedOpenPosition) reasons.push('Blocked: highly correlated same-direction position is already open');
  if (crowdedAgainst) reasons.push('Blocked: funding is crowded against this direction');
  const structureStop = preliminaryStop;
  return { symbol, price: ticker.price, change24h: ticker.change24h, quoteVolume: ticker.quoteVolume, rsi: strength, ema20: e20, ema50: e50, atr: volatility, trend, score, recommendation: hardFiltersPass && score >= 70 ? candidate : 'WAIT', reasons, updatedAt: new Date().toISOString(), structureStop };
}
