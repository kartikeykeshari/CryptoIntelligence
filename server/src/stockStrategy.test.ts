import { describe, expect, it } from 'vitest';
import { markStock, stockEntry, usableQuote, type StockQuote } from './stockStrategy.js';

const at = Date.parse('2026-12-15T05:20:00Z');
const observed = at + 15 * 60_000 + 20_000;
const quote: StockQuote = {symbol:'EXAMPLE',at,price:102,delay:900,signalAt:at-20*60_000,
  open:100,high:102.1,low:99.8,close:102,volume:400,fast:100,slow:99,
  hourFast:100,hourSlow:98,dailyFast:99,dailySlow:95,rsi:60,adx:28,atr:2};

describe('stock paper execution',()=>{
  it.each([true,false])('requires a completed aligned signal and prices whole shares (long=%s)',long=>{
    const q=long?quote:{...quote,price:98,high:100.2,low:97.9,close:98,slow:101,
      hourSlow:102,dailySlow:105,rsi:40};
    const plan=stockEntry(q,observed)!;
    expect(plan.direction).toBe(long?'LONG':'SHORT');
    expect(plan.quantity).toBeGreaterThanOrEqual(2);
    expect(Number.isInteger(plan.quantity)).toBe(true);
    expect(plan.entry*plan.quantity).toBeLessThanOrEqual(50_000);
    expect(stockEntry({...q,adx:22},observed)).toBeNull();
    expect(stockEntry({...q,signalAt:at},observed)).toBeNull();
    expect(stockEntry({...q,price:long?101.9:98.1},observed)).toBeNull();
    expect(stockEntry({...q,hourSlow:q.hourFast},observed)).toBeNull();
    const fee=plan.entry*plan.quantity*0.001;
    const initial={...plan,remaining:plan.quantity,fees:fee,realizedPnl:-fee,hitT1:false};
    const stop=markStock(initial,plan.stop);
    expect(stop.remaining).toBe(0);
    expect(stop.realizedPnl).toBeGreaterThanOrEqual(-500.000001);
    expect(stop.events[0].type).toBe('STOP_LOSS');
    const partial=markStock(initial,plan.targets[0]);
    expect(partial.remaining).toBe(plan.quantity-plan.firstQty);
    expect(partial.stop).toBe(plan.entry);
    const trail=markStock({...initial,...partial},plan.entry);
    expect(trail.remaining).toBe(0);
    expect(trail.realizedPnl).toBeGreaterThan(0);
    const done=markStock({...initial,...partial},plan.targets[1]);
    expect(done.events.map(e=>e.type)).toEqual(['T2']);
    expect(done.remaining).toBe(0);
    const both=markStock(initial,plan.targets[1]);
    expect(both.events.map(e=>e.type)).toEqual(['T1','T2']);
    expect(both.remaining).toBe(0);
  });
  it('sizes new positions using the saved notional and risk limits', () => {
    const typical = stockEntry(quote, observed)!;
    const capped = stockEntry(quote, observed, {maxNotional: 1_100, risk: 500})!;
    expect(capped.quantity).toBe(10);
    expect(capped.entry * capped.quantity).toBeLessThanOrEqual(1_100);
    const riskCapped = stockEntry(quote, observed, {maxNotional: 50_000, risk: 30})!;
    expect(riskCapped.quantity).toBeLessThan(typical.quantity);
    const fee = riskCapped.entry*riskCapped.quantity*0.001;
    const open = {...riskCapped, remaining:riskCapped.quantity, fees:fee, realizedPnl:-fee, hitT1:false};
    expect(markStock(open, open.stop).realizedPnl).toBeGreaterThanOrEqual(-30);
    expect(stockEntry(quote, observed, {maxNotional: 100, risk: 30})).toBeNull();
  });
  it('uses the live execution time independently of the indicator feed delay',()=>{
    const live = {...quote, at: observed, delay: 0, signalDelay: 900};
    expect(stockEntry(live,observed)?.direction).toBe('LONG');
    expect(stockEntry({...live,signalDelay:0},observed)).toBeNull();
    expect(stockEntry({...live,signalDelay:NaN},observed)).toBeNull();
    expect(stockEntry(live,observed+120_001)).toBeNull();
  });
  it('skips stale, future, unknown-delay and after-hours entry prices',()=>{
    expect(usableQuote(quote,observed)).toBe(true);
    expect(usableQuote(quote,observed+180_000)).toBe(false);
    expect(usableQuote(quote,at-1)).toBe(false);
    expect(usableQuote({...quote,delay:NaN},observed)).toBe(false);
    const last={...quote,at:Date.parse('2026-12-15T09:54:00Z'),signalAt:Date.parse('2026-12-15T09:30:00Z')};
    expect(usableQuote(last,last.at+900_000)).toBe(true);
    expect(stockEntry(last,last.at+900_000)).toBeNull();
  });
});
