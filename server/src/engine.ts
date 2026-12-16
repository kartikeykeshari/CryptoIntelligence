import { outcomeCountsFrom, outcomeStages } from './tradeOutcomes.js';
import { planEntry, reachedStop } from './stops.js';
import { Account, MarketSnapshot, Notification, Trade } from './models.js';
import { analyze, type Candle, type EntryRules, type Snapshot, type StrategyContext } from './analysis.js';
import { Server } from 'socket.io';
import { getClientOrigins } from './config.js';

const base = process.env.BINANCE_REST_URL ?? 'https://data-api.binance.vision';
const fallbackSymbols = 'BTCUSDT,ETHUSDT,SOLUSDT,BNBUSDT,XRPUSDT,ADAUSDT,DOGEUSDT,AVAXUSDT,LINKUSDT,DOTUSDT,LTCUSDT,TRXUSDT,SUIUSDT,NEARUSDT,UNIUSDT'.split(',');
const customSymbols = (process.env.WATCHLIST ?? fallbackSymbols.join(',')).split(',').map(s => s.trim().toUpperCase()).filter(Boolean);
const customMode = process.env.WATCHLIST_MODE === 'custom';
export let symbols = customMode ? customSymbols : fallbackSymbols;
const universeSize = Math.max(200, Number(process.env.WATCHLIST_SIZE ?? 200));
export const state = { status: 'starting', lastUpdate: null as string | null, provider: 'binance', error: null as string | null };
let io: Server | undefined;
let tickerBySymbol = new Map<string, any>();
const candleCache = new Map<string, { at: number; candles: Candle[] }>();
const openInterestCache = new Map<string, { at: number; value: number }>();
let bitcoinHourlyCache: { at: number; candles: Candle[] } | null = null;
let tradePriceSocket: WebSocket | null = null;
let tradePriceSocketSymbols = '';
let tradePriceReconnectTimer: NodeJS.Timeout | undefined;
const latestQuoteTime = new Map<string, number>();
const priceQueues = new Map<string, Promise<void>>();
let lastExchangeInfoAt = 0;
const stableBases = new Set(['USDC', 'FDUSD', 'TUSD', 'USDP', 'DAI', 'BUSD', 'USDE', 'USD1', 'USTC', 'EUR', 'TRY', 'BRL', 'GBP', 'AUD']);
const getJson = async (url: string) => { const response = await fetch(url, { signal: AbortSignal.timeout(12_000) }); if (!response.ok) throw new Error(`Binance API ${response.status}`); return response.json() as Promise<any>; };
const getOptionalJson = async (url: string) => { const response = await fetch(url, { signal: AbortSignal.timeout(4_000) }); if (!response.ok) throw new Error(`Binance API ${response.status}`); return response.json() as Promise<any>; };
const configuredMaxOpenTrades = () => { const value = Number(process.env.MAX_OPEN_TRADES ?? 20); return Number.isSafeInteger(value) && value > 0 ? value : 20; };
export const emit = (event: string, data: unknown) => io?.emit(event, data);

async function refreshMarketInputs() {
  const allTickers = await getJson(`${base}/api/v3/ticker/24hr`);
  if (!Array.isArray(allTickers)) throw new Error('Binance returned an invalid 24-hour ticker list');
  let available: Set<string>;
  if (Date.now() - lastExchangeInfoAt > 12 * 60 * 60_000) {
    const info = await getJson(`${base}/api/v3/exchangeInfo`);
    available = new Set((info.symbols ?? []).filter((item: any) => item.status === 'TRADING' && item.quoteAsset === 'USDT' && item.isSpotTradingAllowed !== false).map((item: any) => String(item.symbol)));
    lastExchangeInfoAt = Date.now();
  } else available = new Set(allTickers.filter((item: any) => String(item.symbol).endsWith('USDT')).map((item: any) => String(item.symbol)));
  const eligible = allTickers.filter((item: any) => {
    const symbol = String(item.symbol ?? ''); const quoteVolume = Number(item.quoteVolume); const asset = symbol.endsWith('USDT') ? symbol.slice(0, -4) : '';
    return available.has(symbol) && Number.isFinite(quoteVolume) && quoteVolume > 0 && !stableBases.has(asset) && !/(UP|DOWN|BULL|BEAR)$/.test(asset);
  });
  tickerBySymbol = new Map(eligible.map((item: any) => [String(item.symbol), item]));
  const selected = customMode ? customSymbols.filter(symbol => available.has(symbol) && tickerBySymbol.has(symbol)) : eligible.sort((a: any, b: any) => Number(b.quoteVolume) - Number(a.quoteVolume)).slice(0, universeSize).map((item: any) => String(item.symbol));
  const openSymbols = await Trade.distinct('symbol', { status: { $in: ['OPEN', 'PARTIALLY_CLOSED'] } });
  symbols = [...new Set([...selected, ...openSymbols.filter((symbol: string) => tickerBySymbol.has(symbol))])];
  emit('market:universe:update', { symbols, count: symbols.length, mode: customMode ? 'custom' : 'top_volume' });
}

export async function ensureAccount() {
  const initial = Number(process.env.INITIAL_CAPITAL ?? 10_000);
  let account = await Account.findOne({ key: 'default' });
  if (!account) account = await Account.create({ key: 'default', initialCapital: initial, cash: initial, realizedPnl: 0, dailyPnl: 0, fees: 0, settings: { autoTrading: process.env.AUTO_TRADING_ENABLED === 'true', riskPerTrade: Number(process.env.RISK_PER_TRADE ?? 1), maxOpenTrades: configuredMaxOpenTrades(), minSignalScore: Number(process.env.MIN_SIGNAL_SCORE ?? 85), feePercent: Number(process.env.TRADING_FEE_PERCENT ?? 0.1), slippagePercent: Number(process.env.SLIPPAGE_PERCENT ?? 0.05), maxDailyLoss: Number(process.env.MAX_DAILY_LOSS ?? 3), maxPositionNotional: Math.min(100, Number(process.env.MAX_POSITION_NOTIONAL ?? 100)), displayCurrency: 'USD' }, dayStartEquity: initial, dayKey: dayKey(), paused: false });
  else if (!Number.isSafeInteger(Number(account.settings.maxOpenTrades)) || Number(account.settings.maxOpenTrades) < 1 || !account.settings.maxPositionNotional || !account.settings.displayCurrency) { account.settings = { ...account.settings, maxOpenTrades: Number.isSafeInteger(Number(account.settings.maxOpenTrades)) && Number(account.settings.maxOpenTrades) >= 1 ? Number(account.settings.maxOpenTrades) : configuredMaxOpenTrades(), maxPositionNotional: account.settings.maxPositionNotional ?? 100, displayCurrency: account.settings.displayCurrency ?? 'USD' }; await account.save(); }
  return account;
}
function dayKey() { return new Intl.DateTimeFormat('en-CA', { timeZone: process.env.APP_TIMEZONE ?? 'Asia/Kolkata' }).format(new Date()); }
export function attachSocket(server: any) { io = new Server(server, { cors: { origin: getClientOrigins() } }); io.on('connection', socket => socket.emit('system:status', state)); }

function connectTradePriceStream(streamSymbols: string) {
  if (!streamSymbols) return;
  const streams = streamSymbols.split(',').map(symbol => `${symbol.toLowerCase()}@ticker`).join('/');
  const socket = new WebSocket(`wss://stream.binance.com:9443/stream?streams=${streams}`);
  tradePriceSocket = socket;
  socket.addEventListener('message', event => {
    try {
      const message = JSON.parse(String(event.data));
      const symbol = String(message.data?.s ?? '').toUpperCase();
      const price = Number(message.data?.c);
      if (symbol) void monitorTrade(symbol, price, Number(message.data.C)).catch(error => console.error(`Live trade update failed for ${symbol}:`, error instanceof Error ? error.message : 'Unknown error'));
    } catch { /* Ignore malformed live ticker messages. */ }
  });
  socket.addEventListener('error', () => socket.close());
  socket.addEventListener('close', () => {
    if (tradePriceSocket !== socket) return;
    tradePriceSocket = null;
    if (tradePriceReconnectTimer) clearTimeout(tradePriceReconnectTimer);
    tradePriceReconnectTimer = setTimeout(() => connectTradePriceStream(tradePriceSocketSymbols), 2_000);
  });
}

async function syncTradePriceStream() {
  try {
    const activeSymbols = (await Trade.distinct('symbol', { status: { $in: ['OPEN', 'PARTIALLY_CLOSED'] } })).map((symbol: string) => String(symbol).toUpperCase()).sort();
    const streamSymbols = activeSymbols.join(',');
    if (streamSymbols === tradePriceSocketSymbols && (tradePriceSocket || !streamSymbols)) return;
    tradePriceSocketSymbols = streamSymbols;
    if (tradePriceReconnectTimer) { clearTimeout(tradePriceReconnectTimer); tradePriceReconnectTimer = undefined; }
    if (tradePriceSocket) { const previous = tradePriceSocket; tradePriceSocket = null; previous.close(); }
    if (streamSymbols) connectTradePriceStream(streamSymbols);
  } catch (error) { console.warn('Could not sync live trade price stream:', error instanceof Error ? error.message : 'Unknown error'); }
}

export async function migrateOpenTradeLevels() {
  // Keep each existing position's executable stop, including any trailing adjustment.
  await Trade.updateMany({
    status: { $in: ['OPEN', 'PARTIALLY_CLOSED'] },
    $or: [{ stop2: { $ne: null } }, { 'targets.2': { $exists: true } }]
  }, [
    { $set: { stop: { $ifNull: ['$stop2', '$stop'] }, targets: { $slice: ['$targets', 2] } } },
    { $unset: 'stop2' }
  ]);
}

export function startLiveTradePriceStream() {
  void syncTradePriceStream();
  setInterval(() => void syncTradePriceStream(), 5_000);
}

async function scanOne(symbol: string, rules: EntryRules): Promise<Snapshot | null> {
  try {
    const ticker = tickerBySymbol.get(symbol);
    if (!ticker) return null;
    const candles = await getCandles(symbol, '15m', 100);
    const quote = { price: Number(ticker.lastPrice), change24h: Number(ticker.priceChangePercent), quoteVolume: Number(ticker.quoteVolume) };
    const preliminary = analyze(symbol, candles, quote);
    let result = preliminary;
    let context: StrategyContext | undefined;
    if (preliminary && preliminary.trend !== 'SIDEWAYS') {
      const [hourly, fourHourly, bitcoinHourly, fundingRate, openInterestRising, correlatedOpenPosition] = await Promise.all([
        getCandles(symbol, '1h', 100), getCandles(symbol, '4h', 100), getBitcoinHourly(), getFundingRate(symbol), getOpenInterestTrend(symbol), hasCorrelatedOpenPosition(symbol, preliminary.trend === 'BULLISH' ? 'LONG' : 'SHORT')
      ]);
      context = { hourly, fourHourly, bitcoinHourly, fundingRate, openInterestRising, correlatedOpenPosition };
      result = analyze(symbol, candles, quote, context, rules);
    }
    if (result) {
      await MarketSnapshot.updateOne({ symbol }, { $set: { data: result, updatedAt: new Date() } }, { upsert: true });
      emit('scanner:analysis:update', result);
      const quoteTime = Number(ticker.closeTime);
      await monitorTrade(symbol, result.price, quoteTime);
      if (context && result.signalCloseTime && quoteTime >= result.signalCloseTime &&
          (result.recommendation === 'LONG' || result.recommendation === 'SHORT')) {
        await maybeOpen(result, rules, candles, context);
      }
    }
    return result;
  } catch (error) { state.error = error instanceof Error ? error.message : 'Market data error'; return null; }
}

async function getCandles(symbol: string, interval: string, limit: number): Promise<Candle[]> {
  const key = `${symbol}:${interval}:${limit}`, cached = candleCache.get(key);
  if (cached && Date.now() - cached.at < 50_000) return cached.candles;
  const requestedAt = Date.now();
  const raw = await getJson(`${base}/api/v3/klines?symbol=${symbol}&interval=${interval}&limit=${limit}`);
  const candles: Candle[] = raw.filter((k: any[]) => Number(k[6]) < requestedAt)
    .map((k: any[]) => ({ time: Number(k[0]), open: Number(k[1]), high: Number(k[2]), low: Number(k[3]), close: Number(k[4]), volume: Number(k[5]) }));
  candleCache.set(key, { at: Date.now(), candles });
  return candles;
}
async function getBitcoinHourly(): Promise<Candle[]> {
  if (bitcoinHourlyCache && Date.now() - bitcoinHourlyCache.at < 50_000) return bitcoinHourlyCache.candles;
  const candles = await getCandles('BTCUSDT', '1h', 100);
  bitcoinHourlyCache = { at: Date.now(), candles };
  return candles;
}
async function getFundingRate(symbol: string): Promise<number | null> {
  try {
    const data = await getOptionalJson(`https://fapi.binance.com/fapi/v1/premiumIndex?symbol=${symbol}`);
    const rate = Number(data.lastFundingRate);
    return Number.isFinite(rate) ? rate : null;
  } catch { return null; }
}
async function getOpenInterestTrend(symbol: string): Promise<boolean | null> {
  try {
    const data = await getOptionalJson(`https://fapi.binance.com/fapi/v1/openInterest?symbol=${symbol}`);
    const value = Number(data.openInterest), now = Date.now(), previous = openInterestCache.get(symbol);
    openInterestCache.set(symbol, { at: now, value });
    if (!Number.isFinite(value) || !previous || now - previous.at < 4 * 60_000 || now - previous.at > 12 * 60_000) return null;
    return value > previous.value;
  } catch { return null; }
}
function pearsonCorrelation(left: number[], right: number[]) {
  const length = Math.min(left.length, right.length);
  if (length < 12) return null;
  const a = left.slice(-length), b = right.slice(-length), meanA = a.reduce((x, y) => x + y, 0) / length, meanB = b.reduce((x, y) => x + y, 0) / length;
  const numerator = a.reduce((sum, value, i) => sum + (value - meanA) * (b[i]! - meanB), 0);
  const denA = Math.sqrt(a.reduce((sum, value) => sum + (value - meanA) ** 2, 0)), denB = Math.sqrt(b.reduce((sum, value) => sum + (value - meanB) ** 2, 0));
  return denA && denB ? numerator / (denA * denB) : null;
}
async function hasCorrelatedOpenPosition(symbol: string, direction: 'LONG' | 'SHORT') {
  const active = await Trade.find({ symbol: { $ne: symbol }, direction, status: { $in: ['OPEN', 'PARTIALLY_CLOSED'] } }).select('symbol').lean();
  if (!active.length) return false;
  try {
    const candidate = await getCandles(symbol, '1h', 40);
    const returns = (items: Candle[]) => items.slice(1).map((item, index) => item.close / items[index]!.close - 1);
    const candidateReturns = returns(candidate);
    for (const trade of active) {
      const other = await getCandles(String(trade.symbol), '1h', 40);
      const correlation = pearsonCorrelation(candidateReturns, returns(other));
      if (correlation !== null && correlation >= 0.8) return true;
    }
  } catch { /* Missing correlation data does not suppress an otherwise valid paper signal. */ }
  return false;
}

let entryQueue: Promise<void> = Promise.resolve();
async function maybeOpen(s: Snapshot, rules: EntryRules, candles: Candle[], context: StrategyContext) {
  const queued = entryQueue.then(() => attemptOpen(s, rules, candles, context));
  entryQueue = queued.then(() => undefined, () => undefined);
  await queued;
}

async function attemptOpen(s: Snapshot, rules: EntryRules, candles: Candle[], context: StrategyContext) {
  const account = await ensureAccount();
  if (!account.settings.autoTrading || account.paused || (s.recommendation !== 'LONG' && s.recommendation !== 'SHORT') || s.score < account.settings.minSignalScore) return;
  if (Number(account.settings.slippagePercent) !== rules.slippagePercent || Number(account.settings.feePercent) !== rules.feePercent) return;
  const open = await Trade.countDocuments({ status: { $in: ['OPEN', 'PARTIALLY_CLOSED'] } });
  if (!s.signalCloseTime || Date.now() >= s.signalCloseTime + 15 * 60_000) return;
  if (open >= account.settings.maxOpenTrades || await Trade.exists({ symbol: s.symbol, $or: [
    { status: { $in: ['OPEN', 'PARTIALLY_CLOSED'] } },
    { openedAt: { $gte: new Date(s.signalCloseTime) } }
  ] })) return;
  const day = dayKey();
  if (account.dayKey !== day) { account.dayKey = day; account.dailyPnl = 0; account.dayStartEquity = Number(account.initialCapital) + Number(account.realizedPnl); await account.save(); }
  const maxLoss = Number(account.dayStartEquity) * Number(account.settings.maxDailyLoss) / 100;
  if (-Number(account.dailyPnl) >= maxLoss) { account.paused = true; await account.save(); emit('system:status', { ...state, warning: 'Daily loss limit reached' }); return; }
  const direction = s.recommendation;
  const [latest] = await getJson(`${base}/api/v3/trades?symbol=${s.symbol}&limit=1`);
  const quoteTime = Number(latest?.time);
  const now = Date.now();
  if (!Number.isFinite(quoteTime) || quoteTime < s.signalCloseTime || quoteTime > now ||
      now - quoteTime > 60_000 || now >= s.signalCloseTime + 15 * 60_000) return;
  const checked = analyze(s.symbol, candles, { ...s, price: Number(latest.price) }, context, rules);
  if (checked?.recommendation !== direction || checked.score < account.settings.minSignalScore) return;
  s = checked;
  const structureStop = s.structureStop;
  if (structureStop == null || !(structureStop > 0)) return;
  const { entry, stop, targets, risk: stopDistance } = planEntry(s.price, structureStop, direction === 'LONG', rules.slippagePercent);
  const riskCash = (Number(account.initialCapital) + Number(account.realizedPnl)) * Number(account.settings.riskPerTrade) / 100;
  const maxPositionNotional = Math.min(100, Math.max(0, Number(account.settings.maxPositionNotional ?? 100)));
  const quantity = Math.min(riskCash / stopDistance, maxPositionNotional / entry, Number(account.cash) / entry);
  if (!Number.isFinite(quantity) || quantity <= 0) return;
  const fee = entry * quantity * Number(account.settings.feePercent) / 100;
  if (entry * quantity + fee > account.cash) return;
  const strategyVersion = 'confirmed-two-target-v1';
  const trade = await Trade.create({ symbol: s.symbol, strategyVersion, direction, status: 'OPEN', entry, stop, targets, quantity, remaining: quantity, currentPrice: s.price, realizedPnl: -fee, fees: fee, score: s.score, reasons: s.reasons, hitTargets: [], provider: 'binance', openedAt: new Date(), events: [{ at: new Date(), type: 'OPEN', price: entry, quantity, fee }] });
  account.cash = Number(account.cash) - entry * quantity - fee;
  account.realizedPnl = Number(account.realizedPnl) - fee; account.dailyPnl = Number(account.dailyPnl) - fee;
  account.fees = Number(account.fees) + fee; await account.save();
  await createUiNotification(`trade:${trade.id}:opened`, 'TRADE_OPENED', `Paper trade executed: ${s.symbol} ${direction}`, trade._id);
  emit('trade:opened', trade);
  const telegramPrice = (price: number) => price.toLocaleString('en-US', { maximumSignificantDigits: 10 });
  await notify(`📊 Paper trade executed\n${s.symbol} · ${direction}\nEntry: ${telegramPrice(entry)} USDT\nStop-loss: ${telegramPrice(stop)} USDT\nT1: ${telegramPrice(targets[0])} USDT\nT2: ${telegramPrice(targets[1])} USDT\nScore: ${s.score}/100`);
}

async function monitorTrade(symbol: string, price: number, quoteTime: number) {
  if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(quoteTime) || quoteTime <= (latestQuoteTime.get(symbol) ?? 0)) return;
  latestQuoteTime.set(symbol, quoteTime);
  const previous = priceQueues.get(symbol) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(() => monitorTradeAtPrice(symbol, price, quoteTime));
  priceQueues.set(symbol, next);
  try {
    await next;
  } finally {
    if (priceQueues.get(symbol) === next) priceQueues.delete(symbol);
  }
}

async function monitorTradeAtPrice(symbol: string, price: number, quoteTime: number) {
  const trades = await Trade.find({ symbol, openedAt: { $lte: new Date(quoteTime) }, status: { $in: ['OPEN', 'PARTIALLY_CLOSED'] } });
  for (const trade of trades) {
    trade.currentPrice = price;
    const long = trade.direction === 'LONG';
    const hit = (level: number) => long ? price >= level : price <= level;
    // Legacy positions that already took a partial T2 settle their balance at the next quote.
    if (trade.hitTargets.includes(2) || trade.events.some((event: { type: string }) => event.type === 'TARGET_2_HIT')) {
      await exitQuantity(trade, Number(trade.remaining), price, 'TWO_TARGET_PLAN_CLOSE');
      continue;
    }
    if (reachedStop(price, Number(trade.stop), long)) {
      await exitQuantity(trade, Number(trade.remaining), price, 'STOP_LOSS_HIT');
      continue;
    }
    for (const level of [1, 2]) {
      if (trade.hitTargets.includes(level) || trade.events.some((event: { type: string }) => event.type === `TARGET_${level}_HIT`)) continue;
      if (!hit(Number(trade.targets[level - 1]))) break;
      const qty = level === 2 ? Number(trade.remaining) : Math.min(Number(trade.remaining), Number(trade.quantity) * 0.3);
      trade.hitTargets.push(level);
      if (level === 1) trade.stop = trade.entry;
      await exitQuantity(trade, qty, price, `TARGET_${level}_HIT`);
      emit('trade:target:hit', trade);
      if (trade.remaining <= 0) break;
    }
    if (trade.status === 'OPEN' || trade.status === 'PARTIALLY_CLOSED') { await trade.save(); emit('trade:updated', trade); }
  }
}
async function exitQuantity(trade: any, quantity: number, price: number, reason: string) {
  if (quantity <= 0 || trade.remaining <= 0) return;
  const fill = price * (1 + (trade.direction === 'LONG' ? -1 : 1) * Number((await ensureAccount()).settings.slippagePercent) / 100);
  const gross = (fill - Number(trade.entry)) * quantity * (trade.direction === 'LONG' ? 1 : -1);
  const account = await ensureAccount();
  const fee = fill * quantity * Number(account.settings.feePercent) / 100;
  trade.realizedPnl = Number(trade.realizedPnl) + gross - fee;
  trade.fees = Number(trade.fees) + fee; trade.remaining = Math.max(0, Number(trade.remaining) - quantity);
  trade.events.push({ at: new Date(), type: reason, price: fill, quantity, grossPnl: gross, fee });
  if (account.dayKey !== dayKey()) { account.dayKey = dayKey(); account.dailyPnl = 0; account.dayStartEquity = Number(account.initialCapital) + Number(account.realizedPnl); }
  account.cash = Number(account.cash) + (trade.direction === 'LONG' ? fill * quantity : gross + Number(trade.entry) * quantity) - fee;
  account.realizedPnl = Number(account.realizedPnl) + gross - fee; account.dailyPnl = Number(account.dailyPnl) + gross - fee; account.fees = Number(account.fees) + fee;
  const dailyLimit = Number(account.dayStartEquity) * Number(account.settings.maxDailyLoss) / 100;
  if (-Number(account.dailyPnl) >= dailyLimit && !account.paused) { account.paused = true; emit('system:status', { ...state, warning: 'Daily loss limit reached' }); }
  if (trade.remaining <= Number(trade.quantity) * 0.000001) { trade.remaining = 0; trade.status = 'CLOSED'; trade.closedAt = new Date(); }
  else trade.status = 'PARTIALLY_CLOSED';
  await account.save(); await trade.save(); emit('trade:updated', trade);
  await createUiNotification(`trade:${trade.id}:${reason}`, reason, `${trade.symbol}: ${reason.replaceAll('_', ' ')} at ${fill}`, trade._id);
  await notify(`${trade.symbol}: ${reason.replaceAll('_', ' ')} at ${fill}; net trade P&L ${Number(trade.realizedPnl).toFixed(2)} USDT`);
}
async function createUiNotification(key: string, type: string, message: string, tradeId: unknown) {
  try {
    const notification = await Notification.findOneAndUpdate({ key }, { $setOnInsert: { key, type, message, tradeId, readAt: null } }, { upsert: true, new: true });
    emit('notification:new', notification);
  } catch {
    emit('notification:new', { key, type, message, tradeId, readAt: null, createdAt: new Date() });
  }
}
export async function notify(message: string) {
  if (process.env.TELEGRAM_ENABLED !== 'true') { console.warn('Telegram notifications are disabled. Set TELEGRAM_ENABLED=true to enable them.'); return; }
  if (!process.env.TELEGRAM_BOT_TOKEN || !process.env.TELEGRAM_CHAT_ID) { console.error('Telegram notifications are enabled but bot credentials are missing.'); return; }
  try {
    const response = await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/sendMessage`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ chat_id: process.env.TELEGRAM_CHAT_ID, text: message }), signal: AbortSignal.timeout(8000) });
    const result = await response.json() as { ok?: boolean; description?: string };
    if (!response.ok || result.ok !== true) console.error(`Telegram notification was rejected (HTTP ${response.status}): ${result.description ?? 'Telegram returned an unsuccessful response.'}`);
  } catch (error) { console.error('Telegram notification request failed:', error instanceof Error ? error.message : 'Unknown network error'); }
}

async function enforcePositionCap() {
  const account = await ensureAccount();
  const cap = Math.min(100, Math.max(0, Number(account.settings.maxPositionNotional ?? 100)));
  if (!cap) return;
  const trades = await Trade.find({ status: { $in: ['OPEN', 'PARTIALLY_CLOSED'] } });
  for (const trade of trades) {
    const entry = Number(trade.entry), remaining = Number(trade.remaining);
    if (!entry || entry * remaining <= cap + 1e-8) continue;
    const market = tickerBySymbol.get(trade.symbol);
    if (!market) continue;
    const allowedQuantity = cap / entry;
    const excessQuantity = remaining - allowedQuantity;
    const price = Number(market.lastPrice) * (1 + (trade.direction === 'LONG' ? -1 : 1) * Number(account.settings.slippagePercent) / 100);
    const gross = (price - entry) * excessQuantity * (trade.direction === 'LONG' ? 1 : -1);
    const fee = price * excessQuantity * Number(account.settings.feePercent) / 100;
    trade.remaining = allowedQuantity;
    trade.quantity = Math.min(Number(trade.quantity), allowedQuantity);
    trade.currentPrice = Number(market.lastPrice);
    trade.realizedPnl = Number(trade.realizedPnl) + gross - fee;
    trade.fees = Number(trade.fees) + fee;
    trade.events.push({ at: new Date(), type: 'POSITION_SIZE_REDUCED', price, quantity: excessQuantity, grossPnl: gross, fee, reason: `Open notional reduced to ${cap} USDT maximum` });
    account.cash = Number(account.cash) + (trade.direction === 'LONG' ? price * excessQuantity : entry * excessQuantity + gross) - fee;
    account.realizedPnl = Number(account.realizedPnl) + gross - fee;
    account.dailyPnl = Number(account.dailyPnl) + gross - fee;
    account.fees = Number(account.fees) + fee;
    await trade.save(); emit('trade:updated', trade);
  }
  await account.save();
}

export async function refreshMarket() {
  state.status = 'connected'; state.error = null;
  try { await refreshMarketInputs(); }
  catch (error) { state.status = 'stale'; state.error = error instanceof Error ? error.message : 'Market data refresh failed'; emit('market:connection:status', state); return; }
  await enforcePositionCap();
  const results: (Snapshot | null)[] = [];
  const { settings } = await ensureAccount();
  const rules = { feePercent: Number(settings.feePercent), slippagePercent: Number(settings.slippagePercent) };
  for (let index = 0; index < symbols.length; index += 16) results.push(...await Promise.all(symbols.slice(index, index + 16).map(symbol => scanOne(symbol, rules))));
  state.lastUpdate = new Date().toISOString();
  if (!results.some(Boolean)) state.status = 'stale';
  emit('market:connection:status', state);
}
export async function getPortfolio() {
  const account = await ensureAccount(); const trades = await Trade.find({ status: { $in: ['OPEN', 'PARTIALLY_CLOSED', 'TARGET_1_HIT', 'TARGET_2_HIT'] } }).sort({ openedAt: -1 });
  const [storedCounts] = await Trade.aggregate(outcomeStages);
  const outcomeCounts = outcomeCountsFrom(storedCounts);
  if (JSON.stringify(account.outcomeCounts) !== JSON.stringify(outcomeCounts)) { account.outcomeCounts = outcomeCounts; await account.save(); }
  const unrealized = trades.reduce((sum: number, t: any) => sum + (Number(t.currentPrice) - Number(t.entry)) * Number(t.remaining) * (t.direction === 'LONG' ? 1 : -1), 0);
  return { initialCapital: account.initialCapital, cash: account.cash, realizedPnl: account.realizedPnl, fees: account.fees, unrealizedPnl: unrealized, equity: Number(account.initialCapital) + Number(account.realizedPnl) + unrealized, settings: account.settings, outcomeCounts, paused: account.paused, activeTrades: trades };
}
