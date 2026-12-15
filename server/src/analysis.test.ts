import { describe, expect, it } from 'vitest';
import { analyze, atr, ema, rsi, type Candle } from './analysis.js';
import { netAfterFirstTarget, planEntry } from './stops.js';

describe('indicator calculations', () => {
  it('calculates an EMA over a fixed series', () => { expect(ema([1, 2, 3, 4, 5], 3)).toBeCloseTo(4); });
  it('returns 100 RSI for a persistent advance', () => { expect(rsi(Array.from({ length: 20 }, (_, i) => i + 1))).toBe(100); });
  it('returns 50 RSI for a flat market', () => { expect(rsi(Array.from({ length: 20 }, () => 7))).toBe(50); });
  it('calculates average true range from candle ranges', () => {
    const candles: Candle[] = Array.from({ length: 4 }, (_, i) => ({ time: i, open: 9, high: 11, low: 8, close: 10, volume: 1 }));
    expect(atr(candles, 3)).toBe(3);
  });
  it('requires enough samples before returning a value', () => { expect(ema([1, 2], 3)).toBeNaN(); expect(rsi([1, 2], 14)).toBeNaN(); });
});

describe('entry planning', () => {
  it.each([true, false])('requires volume and a quote holding the directional close (long=%s)', long => {
    const sign = long ? 1 : -1;
    const candles = Array.from({ length: 100 }, (_, i) => {
      const close = 100 + sign * (0.09 * i + (i % 2 ? 0.4 : -0.4));
      return { time: i * 900_000, open: close - sign * 0.2, high: close + 0.3, low: close - 0.3, close, volume: 100 };
    });
    const last = candles[99]!;
    if (long) last.low = last.close - 1.8;
    else last.high = last.close + 1.8;
    last.volume = 150;
    const trend = candles.map((bar, i) => {
      const close = 100 + sign * i * 0.25;
      return { ...bar, close, high: close + 0.1, low: close - 0.1 };
    });
    const context = { hourly: trend, fourHourly: trend, bitcoinHourly: trend,
      fundingRate: null, openInterestRising: null, correlatedOpenPosition: false };
    const decision = (price: number) => analyze('TEST', candles, { price, quoteVolume: 100, change24h: 0 },
      context, { feePercent: 0.1, slippagePercent: 0.05 })?.recommendation;
    expect(decision(last.close)).toBe(long ? 'LONG' : 'SHORT');
    expect(decision(last.close - sign * 0.01)).toBe('WAIT');
    last.volume = 149;
    expect(decision(last.close)).toBe('WAIT');
  });
  it.each([true, false])('sets one swing stop and targets at one and two times risk (long=%s)', long => {
    const sign = long ? 1 : -1;
    const swing = 100 - sign * 3;
    const { entry, stop, risk, targets } = planEntry(100, swing, long, 0.05);
    expect(stop).toBe(swing);
    expect(entry).toBeCloseTo(100 + sign * 0.05);
    expect(targets).toEqual([entry + sign * risk, entry + sign * risk * 2]);
  });
  it.each([true, false])('accounts for both exits when T1 is followed by a stop at entry (long=%s)', long => {
    const sign = long ? 1 : -1;
    for (const distance of [0.5, 2]) {
      const t1 = 100 + sign * distance;
      const exitNet = (price: number) => {
        const fill = price * (1 - sign * 0.0005);
        return sign * (fill - 100) - fill * 0.001;
      };
      const expected = -0.1 + 0.3 * exitNet(t1) + 0.7 * exitNet(100);
      const net = netAfterFirstTarget(100, t1, long, 0.1, 0.05);
      expect(net).toBeCloseTo(expected);
      expect(net > 0).toBe(distance === 2);
    }
  });
});
