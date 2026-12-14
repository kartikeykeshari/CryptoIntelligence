import { describe, expect, it } from 'vitest';
import { atr, ema, rsi, type Candle } from './analysis.js';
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
  it.each([true, false])('uses the executable SL2 distance for every target (long=%s)', long => {
    const sign = long ? 1 : -1;
    const warning = 100 - sign * 2;
    const { entry, stop2, targets } = planEntry(100, warning, long, 0.05);
    expect(entry).toBeCloseTo(100 + sign * 0.05);
    expect(stop2).toBeCloseTo(warning - (entry - warning) / 2);
    targets.forEach((price, index) => expect(price).toBeCloseTo(entry + (entry - stop2) * (index + 1)));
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
