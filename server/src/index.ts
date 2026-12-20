import dotenv from 'dotenv';
import { fileURLToPath } from 'node:url';
const projectEnv = dotenv.config({ path: fileURLToPath(new URL('../../.env', import.meta.url)) });
for (const name of ['TELEGRAM_ENABLED', 'TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHAT_ID'] as const) {
  if (projectEnv.parsed?.[name] !== undefined) process.env[name] = projectEnv.parsed[name];
}
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import mongoose from 'mongoose';
import { createServer } from 'node:http';
import { z } from 'zod';
import { getClientOrigins } from './config.js';
import { readStockNotification, runStockPaperTrading, saveStockSettings, stockBook, stockHistory, stockNotifications } from './stockTrading.js';
import { stockCandles } from './stockCandles.js';
import { stockScanner } from './stockScanner.js';
import { outcomeCountsFrom, outcomeStages } from './tradeOutcomes.js';
import { Account, MarketSnapshot, Notification, Trade } from './models.js';
import { attachSocket, ensureAccount, getPortfolio, refreshMarket, startLiveTradePriceStream, migrateOpenTradeLevels, state, symbols } from './engine.js';

let initialized = false;
const databaseReady = () => initialized && mongoose.connection.readyState === 1;
const app = express();
const server = createServer(app);
const port = Number(process.env.PORT ?? 5000);
app.use(helmet()); app.use(cors({ origin: getClientOrigins() })); app.use(express.json({ limit: '32kb' }));
attachSocket(server);
const asyncRoute = (fn: express.RequestHandler): express.RequestHandler => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
app.get('/api/v1/system/health', asyncRoute(async (_req, res) => res.status(databaseReady() ? 200 : 503).json({ ok: databaseReady(), database: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected', market: state })));
app.get('/api/v1/system/status', (_req, res) => res.json({ market: state, provider: 'binance public market data', tradingMode: 'paper only', watchedSymbols: symbols.length }));
app.get('/api/v1/stocks/scanner', asyncRoute(async (_req, res) => {
  res.set('Cache-Control', 'no-store');
  const snapshot = await stockScanner();
  if (!snapshot) return res.status(503).json({ error: 'Indian stock data is temporarily unavailable.' });
  res.json(snapshot);
}));
app.get('/api/v1/stocks/candles/:symbol', asyncRoute(async (req,res) => {
  const interval=z.enum(['5m','15m','1h','1d']).safeParse(req.query.interval ?? '15m');
  if (!interval.success) return res.status(400).json({error:'Unsupported stock interval'});
  const symbol=String(req.params.symbol).toUpperCase();
  const universe=await stockScanner();
  if (!universe) return res.status(503).json({error:'Stock universe unavailable'});
  if (!universe.data.some(s=>s.symbol===symbol)) return res.status(404).json({error:'Outside the NSE scanner universe'});
  try { res.json({ data:await stockCandles(symbol,interval.data) }); }
  catch { res.status(502).json({error:'NSE price history unavailable'}); }
}));
app.use('/api/v1', (_req, res, next) => {
  if (databaseReady()) return next();
  res.status(503).json({ error: 'Backend is waiting for its database. Retry shortly.' });
});
const cursorSchema = z.string().regex(/^[a-f0-9]{24}$/i).optional();
const historyDates = z.object({ from: z.string().date().optional(), to: z.string().date().optional() });
function executionDateFilter({ from, to }: z.infer<typeof historyDates>) {
  if (!from && !to) return {};
  const midnightIST = (day: string) => Date.parse(day + 'T00:00:00+05:30');
  return { openedAt: {
    ...(from && { $gte: new Date(midnightIST(from)) }),
    ...(to && { $lt: new Date(midnightIST(to) + 86_400_000) }),
  } };
}
app.get('/api/v1/stocks/trades', asyncRoute(async (req, res) => {
  const before = cursorSchema.safeParse(req.query.before);
  if (!before.success) return res.status(400).json({error:'Invalid history cursor'});
  res.set('Cache-Control','no-store').json(await stockBook(before.data, req.query.includeHistory !== 'false'));
}));
app.get('/api/v1/stocks/trades/history', asyncRoute(async (req, res) => {
  const dates = historyDates.safeParse(req.query);
  const before = cursorSchema.safeParse(req.query.before);
  if (!before.success) return res.status(400).json({error:'Invalid history cursor'});
  if (!dates.success) return res.status(400).json({error:'Use YYYY-MM-DD for execution dates.'});
  const { from, to } = dates.data;
  if (from && to && from > to) return res.status(400).json({error:'From must be on or before To.'});
  res.set('Cache-Control','no-store').json(await stockHistory(executionDateFilter(dates.data), before.data));
}));
app.get('/api/v1/stocks/notifications', asyncRoute(async (_req, res) => {
  res.set('Cache-Control', 'no-store').json({data: await stockNotifications(true, 50)});
}));
app.get('/api/v1/stocks/notifications/history', asyncRoute(async (req, res) => {
  const limit = z.coerce.number().int().min(1).max(200).safeParse(req.query.limit ?? 100);
  if (!limit.success) return res.status(400).json({error:'Invalid notification limit'});
  res.set('Cache-Control', 'no-store').json({data: await stockNotifications(false, limit.data)});
}));
app.post('/api/v1/stocks/notifications/:id/read', asyncRoute(async (req, res) => {
  const id = /^([a-f\d]{24}):(ENTRY|T1|T2|STOP_LOSS)$/i.exec(String(req.params.id));
  if (!id) return res.status(400).json({error:'Invalid stock notification ID'});
  if (!await readStockNotification(id[1], id[2])) return res.status(404).json({error:'Stock notification not found'});
  res.sendStatus(204);
}));
const stockSettingsSchema = z.object({
  paused: z.boolean(),
  risk: z.number().min(0.01).max(Number.MAX_SAFE_INTEGER),
  maxNotional: z.number().min(0.01).max(Number.MAX_SAFE_INTEGER),
  maxOpen: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
}).strict().partial().refine(values => Object.keys(values).length > 0);
app.patch('/api/v1/stocks/settings', asyncRoute(async (req, res) => {
  const parsed = stockSettingsSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({error:'Enter amounts of at least ₹0.01 and a positive whole number of positions.'});
  res.set('Cache-Control', 'no-store').json(await saveStockSettings(parsed.data));
}));
app.put('/api/v1/stocks/entries', asyncRoute(async (req,res) => {
  const parsed = z.object({paused:z.boolean()}).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({error:'paused must be a boolean'});
  await saveStockSettings(parsed.data);
  res.json(parsed.data);
}));
app.get('/api/v1/market/scanner', asyncRoute(async (_req, res) => { const rows = await MarketSnapshot.find({ symbol: { $in: symbols } }).sort({ 'data.score': -1 }).lean(); res.json({ data: rows.map(r => r.data), status: state, universe: { mode: process.env.WATCHLIST_MODE === 'custom' ? 'custom' : 'top_volume', count: symbols.length, minimum: 200 } }); }));
app.get('/api/v1/market/coins', (_req, res) => res.json({ data: symbols, mode: process.env.WATCHLIST_MODE === 'custom' ? 'custom' : 'top_volume', count: symbols.length }));
const currencyCodes = ['USD', 'INR', 'EUR', 'GBP', 'CAD', 'AUD', 'JPY'] as const;
const currencySchema = z.enum(currencyCodes);
const fxCache = new Map<string, { rate: number; date: string; expiresAt: number }>();
app.get('/api/v1/market/fx/:currency', asyncRoute(async (req, res) => {
  const parsed = currencySchema.safeParse(String(req.params.currency).toUpperCase());
  if (!parsed.success) return res.status(400).json({ error: `Currency must be one of ${currencyCodes.join(', ')}.` });
  const currency = parsed.data;
  if (currency === 'USD') return res.json({ base: 'USD', quote: 'USD', rate: 1, date: new Date().toISOString().slice(0, 10), source: 'USDT treated as USD-equivalent for display' });
  const cached = fxCache.get(currency);
  if (cached && cached.expiresAt > Date.now()) return res.json({ base: 'USD', quote: currency, rate: cached.rate, date: cached.date, source: 'Frankfurter reference rate' });
  const response = await fetch(`https://api.frankfurter.dev/v2/rate/usd/${currency.toLowerCase()}`, { signal: AbortSignal.timeout(8000) });
  if (!response.ok) return res.status(502).json({ error: `Reference currency rate unavailable (${response.status}).` });
  const body = await response.json() as { date?: string; rate?: number; base?: string; quote?: string };
  if (!Number.isFinite(body.rate) || Number(body.rate) <= 0 || !body.date) return res.status(502).json({ error: 'Reference currency rate response was invalid.' });
  const result = { rate: Number(body.rate), date: body.date, expiresAt: Date.now() + 6 * 60 * 60_000 };
  fxCache.set(currency, result);
  res.json({ base: 'USD', quote: currency, rate: result.rate, date: result.date, source: 'Frankfurter reference rate' });
}));
app.get('/api/v1/market/candles/:symbol', asyncRoute(async (req, res) => {
  const symbol = String(req.params.symbol).toUpperCase(); if (!symbols.includes(symbol)) return res.status(404).json({ error: 'Symbol is not in the configured watchlist.' });
  const interval = z.enum(['1m', '5m', '15m', '30m', '1h', '4h', '1d']).safeParse(req.query.interval ?? '15m'); if (!interval.success) return res.status(400).json({ error: 'Unsupported candle interval.' });
  const response = await fetch(`${process.env.BINANCE_REST_URL ?? 'https://data-api.binance.vision'}/api/v3/klines?symbol=${symbol}&interval=${interval.data}&limit=200`); if (!response.ok) return res.status(502).json({ error: `Market data provider returned ${response.status}.` });
  const raw = await response.json() as any[]; res.json({ data: raw.map(k => ({ time: Number(k[0]) / 1000, open: Number(k[1]), high: Number(k[2]), low: Number(k[3]), close: Number(k[4]), volume: Number(k[5]) })) });
}));
app.get('/api/v1/portfolio', asyncRoute(async (_req, res) => res.json(await getPortfolio())));
app.get('/api/v1/trades', asyncRoute(async (req, res) => { const status = req.query.status; const query = status ? { status: String(status) } : {}; const rows = await Trade.find(query).sort({ createdAt: -1 }).limit(200); res.json({ data: rows }); }));
app.get('/api/v1/trades/history', asyncRoute(async (req, res) => {
  const dates = historyDates.safeParse(req.query);
  if (!dates.success) return res.status(400).json({ error: 'Use YYYY-MM-DD for execution dates.' });
  const { from, to } = dates.data;
  if (from && to && from > to) return res.status(400).json({ error: 'From must be on or before To.' });
  const [history] = await Trade.aggregate([
    { $match: { status: 'CLOSED', ...executionDateFilter(dates.data) } },
    { $facet: { counts: outcomeStages, data: [{ $sort: { openedAt: -1, _id: -1 } }, { $limit: 200 }] } },
  ]);
  res.json({ data: history.data, outcomeCounts: outcomeCountsFrom(history.counts[0]) });
}));
app.get('/api/v1/notifications', asyncRoute(async (_req, res) => { const data = await Notification.find({ readAt: null }).sort({ createdAt: -1 }).limit(50).lean(); res.json({ data }); }));
app.get('/api/v1/notifications/history', asyncRoute(async (req, res) => { const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 100)); const data = await Notification.find().sort({ createdAt: -1 }).limit(limit).lean(); res.json({ data }); }));
app.post('/api/v1/notifications/:id/read', asyncRoute(async (req, res) => { const notification = await Notification.findByIdAndUpdate(String(req.params.id), { $set: { readAt: new Date() } }, { new: true }); if (!notification) return res.status(404).json({ error: 'Notification not found.' }); res.json({ data: notification }); }));
app.post('/api/v1/trades/:id/close', asyncRoute(async (req, res) => {
  const trade = await Trade.findById(String(req.params.id)); if (!trade || !['OPEN', 'PARTIALLY_CLOSED'].includes(String(trade.status))) return res.status(404).json({ error: 'Active paper trade not found.' });
  const account = await ensureAccount(); const rawPrice = Number(trade.currentPrice); const qty = Number(trade.remaining); const price = rawPrice * (1 + (trade.direction === 'LONG' ? -1 : 1) * Number(account.settings.slippagePercent) / 100); const gross = (price - Number(trade.entry)) * qty * (trade.direction === 'LONG' ? 1 : -1); const fee = price * qty * Number(account.settings.feePercent) / 100;
  trade.realizedPnl = Number(trade.realizedPnl) + gross - fee; trade.fees = Number(trade.fees) + fee; trade.remaining = 0; trade.status = 'CLOSED'; trade.closedAt = new Date(); trade.events.push({ at: new Date(), type: 'MANUALLY_CLOSED', price, quantity: qty, grossPnl: gross, fee });
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: process.env.APP_TIMEZONE ?? 'Asia/Kolkata' }).format(new Date()); if (account.dayKey !== today) { account.dayKey = today; account.dailyPnl = 0; account.dayStartEquity = Number(account.initialCapital) + Number(account.realizedPnl); }
  account.cash = Number(account.cash) + (trade.direction === 'LONG' ? price * qty : gross + Number(trade.entry) * qty) - fee; account.realizedPnl = Number(account.realizedPnl) + gross - fee; account.dailyPnl = Number(account.dailyPnl) + gross - fee; account.fees = Number(account.fees) + fee; await Promise.all([trade.save(), account.save()]); res.json({ data: trade });
}));
app.get('/api/v1/settings', asyncRoute(async (_req, res) => { const a = await ensureAccount(); res.json({ settings: a.settings, paused: a.paused, provider: 'binance' }); }));
app.put('/api/v1/settings', asyncRoute(async (req, res) => {
  const parsed = z.object({ autoTrading: z.boolean().optional(), riskPerTrade: z.number().min(0.1).max(5).optional(), maxOpenTrades: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER).optional(), minSignalScore: z.number().int().min(50).max(100).optional(), maxPositionNotional: z.number().min(0.01).max(100).optional(), feePercent: z.number().min(0).max(2).optional(), slippagePercent: z.number().min(0).max(1).optional(), displayCurrency: currencySchema.optional() }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() }); const a = await ensureAccount(); a.settings = { ...a.settings, ...parsed.data }; await a.save(); res.json({ settings: a.settings, paused: a.paused });
}));
app.post('/api/v1/settings/trading/:action', asyncRoute(async (req, res) => { const action = String(req.params.action); if (!['start', 'pause'].includes(action)) return res.status(400).json({ error: 'Action must be start or pause.' }); const a = await ensureAccount(); a.paused = action === 'pause'; await a.save(); res.json({ paused: a.paused, settings: a.settings }); }));
app.get('/api/v1/openapi.json', (_req, res) => res.json({ openapi: '3.0.3', info: { title: 'Crypto Intelligence API', version: '1.0.0', description: 'Local single-user paper trading API. All trading is simulated.' }, servers: [{ url: `http://localhost:${port}/api/v1` }], paths: Object.fromEntries(['/stocks/scanner', '/system/health', '/system/status', '/market/scanner', '/market/coins', '/market/candles/{symbol}', '/portfolio', '/trades', '/trades/{id}/close', '/settings', '/settings/trading/{action}'].map(p => [`/api/v1${p}`, { get: { responses: { 200: { description: 'Success' } } } }])) }));
app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => { console.error(err); res.status(500).json({ error: process.env.NODE_ENV === 'production' ? 'Internal server error' : err instanceof Error ? err.message : 'Unknown error' }); });

async function runScanner() {
  try {
    if (!databaseReady()) throw new Error('Database unavailable');
    await refreshMarket();
  } catch (error) {
    state.status = 'stale';
    state.error = error instanceof Error ? error.name + ': scan failed' : 'Scan failed';
    console.error('Market scan failed, retrying in one minute:', state.error);
  } finally {
    setTimeout(() => void runScanner(), 60_000);
  }
}

async function initialize() {
  try {
    if (mongoose.connection.readyState !== 1) {
      const uri = process.env.MONGODB_URI ?? 'mongodb://localhost:27017/crypto_intelligence';
      await mongoose.connect(uri, { serverSelectionTimeoutMS: 10_000 });
    }
    await ensureAccount();
    await migrateOpenTradeLevels();
  } catch (error) {
    state.status = 'starting';
    state.error = 'Database initialization failed. Retrying in 10 seconds.';
    console.error(state.error, error instanceof Error ? error.name : 'Unknown error');
    setTimeout(() => void initialize(), 10_000);
    return;
  }
  initialized = true;
  void runStockPaperTrading();
  startLiveTradePriceStream();
  void runScanner();
}

server.listen(port, '0.0.0.0', () => {
  console.log(`Backend listening on port ${port}`);
  void initialize();
});
