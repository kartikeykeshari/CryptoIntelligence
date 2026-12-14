// After building the server, run: node server/scripts/replay.mjs <Binance-15m-CSV-directory> <start-UTC-date> <end-exclusive-UTC-date>
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { analyze } from '../dist/analysis.js';
import { initialExitStop, trailingStops } from '../dist/stops.js';

const [directory, first, end] = process.argv.slice(2);
const startTime = Date.parse(first), endTime = Date.parse(end);
if (!(startTime < endTime)) throw Error('Supply a CSV directory and a valid UTC date range.');
const interval = 900_000, feePercent = 0.1, slippagePercent = 0.05;
const markets = new Map();
for (const file of readdirSync(directory).filter(f => /^[A-Z0-9]+-15m-.*\.csv$/.test(f)).sort()) {
  const symbol = file.split('-')[0];
  const candles = markets.get(symbol) ?? [];
  for (const line of readFileSync(join(directory, file), 'utf8').trim().split(/\r?\n/)) {
    const [timestamp, open, high, low, close, volume] = line.split(',').slice(0, 6).map(Number);
    const time = timestamp > 1e14 ? timestamp / 1000 : timestamp;
    if (![time, open, high, low, close, volume].every(Number.isFinite)) throw Error('Invalid candle in ' + file);
    if (candles.length && time !== candles.at(-1).time + interval) throw Error('Non-contiguous candles in ' + file);
    candles.push({ time, open, high, low, close, volume });
  }
  markets.set(symbol, candles);
}

function aggregate(bars, count) {
  const result = new Map();
  for (let i = 0; i + count <= bars.length; i++) {
    const candle = bars[i];
    if (candle.time % (count * interval)) continue;
    const group = bars.slice(i, i + count);
    result.set(candle.time, { ...candle, high: Math.max(...group.map(c => c.high)), low: Math.min(...group.map(c => c.low)),
      close: group.at(-1).close, volume: group.reduce((n, c) => n + c.volume, 0) });
  }
  return result;
}
function history(series, time, step) {
  const boundary = Math.floor(time / step) * step;
  const output = [];
  for (let i = 99; i >= 1; i--) {
    const candle = series.get(boundary - step * i);
    if (candle) output.push(candle);
  }
  return output;
}
function openPosition(signal) {
  const sign = signal.recommendation === 'LONG' ? 1 : -1;
  const entry = signal.price * (1 + sign * slippagePercent / 100);
  const stop = initialExitStop(entry, signal.structureStop, sign === 1);
  const step = sign * Math.abs(entry - stop);
  return { sign, entry, stop, step, target: 1, fraction: 1, net: -100 * feePercent / 100 };
}
function fill(p, price, fraction) {
  const exit = price * (1 - p.sign * slippagePercent / 100);
  p.net += (p.sign * (exit - p.entry) - exit * feePercent / 100) * (100 / p.entry) * fraction;
  p.fraction -= fraction;
}
function advance(p, bar) {
  const favorable = p.sign === 1 ? bar.high : bar.low;
  const adverse = p.sign === 1 ? bar.low : bar.high;
  if (p.sign * (adverse - p.stop) <= 0) {
    fill(p, p.sign * (bar.open - p.stop) < 0 ? bar.open : p.stop, p.fraction);
    return;
  }
  while (p.target <= 3) {
    const targetPrice = p.entry + p.step * p.target;
    if (p.sign * (favorable - targetPrice) < 0) break;
    fill(p, targetPrice, p.target === 3 ? p.fraction : 0.3);
    p.stop = trailingStops(p.entry, p.entry + p.step, p.target++).stop2;
    // Conservative ordering if a new trailing stop also trades within this bar.
    if (p.fraction && p.sign * (adverse - p.stop) <= 0) {
      fill(p, p.stop, p.fraction);
      break;
    }
  }
}
if (!markets.has('BTCUSDT')) throw Error('BTCUSDT is required for the hourly market filter.');
const btc = aggregate(markets.get('BTCUSDT'), 4);
const variants = { baseline: undefined, costsAndRoom: { feePercent, slippagePercent },
  confirmed: { feePercent, slippagePercent, requireConfirmation: true } };
const results = Object.fromEntries(Object.keys(variants).map(key => [key, []]));
for (const [symbol, bars] of markets) {
  const hourly = aggregate(bars, 4), fourHourly = aggregate(bars, 16);
  const positions = {};
  let lastBar;
  for (let i = 99; i < bars.length; i++) {
    const bar = bars[i];
    if (bar.time < startTime || bar.time >= endTime) continue;
    lastBar = bar;
    const closed = bars.slice(i - 99, i);
    const context = { hourly: history(hourly, bar.time, interval * 4), fourHourly: history(fourHourly, bar.time, interval * 16),
      bitcoinHourly: history(btc, bar.time, interval * 4), fundingRate: null, openInterestRising: null, correlatedOpenPosition: false };
    for (const [key, rules] of Object.entries(variants)) {
      if (!positions[key]) {
        const snapshot = analyze(symbol, closed, { price: bar.open, change24h: 0, quoteVolume: 0 }, context, rules);
        if (snapshot?.score >= 85 && ['LONG', 'SHORT'].includes(snapshot.recommendation)) positions[key] = openPosition(snapshot);
      }
      const p = positions[key];
      if (!p) continue;
      advance(p, bar);
      if (!p.fraction) { results[key].push(p.net); delete positions[key]; }
    }
  }
  for (const [key, p] of Object.entries(positions)) { fill(p, lastBar.close, p.fraction); results[key].push(p.net); }
}
for (const [key, outcomes] of Object.entries(results)) {
  const wins = outcomes.filter(n => n > 0);
  const gains = wins.reduce((a, b) => a + b, 0), net = outcomes.reduce((a, b) => a + b, 0);
  console.log(key, { trades: outcomes.length, wins: wins.length, winPercent: 100 * wins.length / outcomes.length,
    net, profitFactor: gains / (gains - net) });
}
