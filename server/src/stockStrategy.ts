import { planEntry, netAfterFirstTarget, reachedStop } from './stops.js';

export const stockLimits = { maxOpen: 5, maxNotional: 50_000, risk: 500, feePercent: 0.1, slippagePercent: 0.05 };
export type StockEntryLimits = Pick<typeof stockLimits, 'maxOpen' | 'maxNotional' | 'risk'>;
const minute = 60_000;
export type Side = 'LONG' | 'SHORT';
export type StockQuote = {
  symbol: string; at: number; price: number; delay: number;
  signalAt: number; signalDelay?: number; open: number; high: number; low: number; close: number; volume: number;
  fast: number; slow: number; rsi: number; adx: number; atr: number;
  hourFast: number; hourSlow: number; dailyFast: number; dailySlow: number;
};

export function regularSession(at: number) {
  const ist = new Date(at + 330 * minute);
  const minutes = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  return ist.getUTCDay() >= 1 && ist.getUTCDay() <= 5 && minutes >= 555 && minutes < 930;
}

export function usableQuote(q: Pick<StockQuote, 'at' | 'price' | 'delay'>, now: number) {
  const age = now - q.at;
  return q.price > 0 && Number.isFinite(q.price) && Number.isFinite(q.delay) && q.delay >= 0 &&
    q.delay <= 20 * 60 && regularSession(q.at) && age >= 0 &&
    age <= q.delay * 1000 + 2 * minute && age >= q.delay * 1000 - minute;
}

export function stockEntry(q: StockQuote, now: number, limits: Pick<StockEntryLimits, 'maxNotional' | 'risk'> = stockLimits) {
  // The indicator feed can lag behind the execution quote.
  const lag = q.signalDelay ?? q.delay;
  const signalAge = q.at + (q.delay - lag) * 1000 - q.signalAt;
  if (!regularSession(now) || !usableQuote(q, now) || !regularSession(q.signalAt) ||
      !Number.isFinite(lag) || lag < 0 || lag > 20 * 60 ||
      signalAge < 15 * minute || signalAge >= 30 * minute) return null;
  const inputs = [q.open,q.high,q.low,q.close,q.volume,q.fast,q.slow,q.atr,q.adx,q.rsi,q.hourFast,q.hourSlow,q.dailyFast,q.dailySlow];
  if (!inputs.every(n => Number.isFinite(n) && n > 0) || q.adx <= 22 ||
      q.low > Math.min(q.open,q.close) || q.high < Math.max(q.open,q.close) || q.high <= q.low) return null;
  const long = q.close > q.open;
  const sign = long ? 1 : -1;
  const extreme = long ? q.low : q.high;
  const aligned = [q.fast-q.slow,q.hourFast-q.hourSlow,q.dailyFast-q.dailySlow,q.close-q.fast].every(d => sign*d > 0);
  const pullback = sign * (extreme-q.fast) <= q.atr*0.15 && Math.abs(q.price-q.fast) <= 1.5*q.atr;
  const momentum = long ? q.rsi >= 50 && q.rsi < 70 : q.rsi <= 50 && q.rsi > 30;
  if (!aligned || !momentum || !pullback || sign*(q.close-extreme) < (q.high-q.low)*2/3 ||
      sign*(q.price-q.close) < 0) return null;
  const stop = extreme - sign*q.atr*0.2;
  const plan = planEntry(q.price, stop, long, stockLimits.slippagePercent);
  const stopFill = stop * (1 - sign * stockLimits.slippagePercent / 100);
  const lossPerShare = sign * (plan.entry - stopFill) + (plan.entry + stopFill) * stockLimits.feePercent / 100;
  const quantity = Math.floor(Math.min(limits.maxNotional/plan.entry, limits.risk/lossPerShare));
  if (stop <= 0 || plan.targets[1] <= 0 || quantity < 2 || !Number.isSafeInteger(quantity)) return null;
  const firstQty = Math.max(1, Math.floor(quantity*0.3));
  if (netAfterFirstTarget(plan.entry, plan.targets[0], long, stockLimits.feePercent, stockLimits.slippagePercent, firstQty/quantity) <= 0) return null;
  return { ...plan, direction: (long ? 'LONG' : 'SHORT') as Side, quantity, firstQty };
}

export type Position = { direction: string; entry: number; stop: number; targets: number[];
  remaining: number; firstQty: number; hitT1: boolean; fees: number; realizedPnl: number };
export function markStock(p: Position, price: number) {
  const long = p.direction === 'LONG', sign = long ? 1 : -1;
  let { remaining, stop, hitT1, fees, realizedPnl } = p;
  const events: { type: string; price: number; quantity: number; fee: number }[] = [];
  function exit(type: string, quantity: number) {
    const fill = price * (1-sign*stockLimits.slippagePercent/100);
    const fee = fill*quantity*stockLimits.feePercent/100;
    remaining -= quantity;
    realizedPnl += sign*(fill-p.entry)*quantity-fee;
    fees += fee;
    events.push({ type, price: fill, quantity, fee });
  }
  if (reachedStop(price, stop, long)) exit('STOP_LOSS',remaining);
  else {
    if (!hitT1 && sign*(price-p.targets[0]) >= 0) {
      exit('T1',p.firstQty); stop=p.entry; hitT1=true;
    }
    if (hitT1 && sign*(price-p.targets[1]) >= 0) exit('T2',remaining);
  }
  return { remaining, stop, hitT1, fees, realizedPnl, events };
}
