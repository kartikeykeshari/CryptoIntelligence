import mongoose, { Schema } from 'mongoose';
import { outcomeCountsFrom } from './tradeOutcomes.js';
import { stockScanner } from './stockScanner.js';
import { publishStockFill, stockFillAlert } from './stockAlerts.js';
import { stockQuoteFeed } from './liveStockFeed.js';
import { withStockSignals } from './stockQuotes.js';
import { markStock, regularSession, stockEntry, stockLimits, usableQuote, type StockEntryLimits } from './stockStrategy.js';

const event = new Schema({ type: String, at: Date, price: Number, quantity: Number, fee: Number, readAt: Date }, { _id: false });
const schema = new Schema({
  symbol: { type: String, required: true }, direction: { type: String, required: true }, slot: Number,
  status: { type: String, required: true }, openedAt: Date, closedAt: Date, signalAt: Date,
  quoteAt: Date, lastPrice: Number, entry: Number, initialStop: Number, stop: Number, targets: [Number],
  quantity: Number, firstQty: Number, remaining: Number, hitT1: Boolean, fees: Number, realizedPnl: Number,
  entryRank: Number, reason: String, exitReason: String, events: [event],
}, { timestamps: true });
schema.index({ symbol: 1, signalAt: 1 }, { unique: true });
schema.index({ symbol: 1 }, { unique: true, partialFilterExpression: { status: 'OPEN' } });
schema.index({ slot: 1 }, { unique: true, partialFilterExpression: { status: 'OPEN' } });
schema.index({ status: 1, closedAt: -1, _id: -1 });
schema.index({ 'events.readAt': 1 }, { sparse: true });
const StockTrade = mongoose.model('StockPaperTrade',schema);
const Settings = mongoose.model('StockPaperSettings', new Schema({
  _id: String, paused: Boolean, risk: Number, maxNotional: Number, maxOpen: Number,
}));
const state = { message: 'Starting stock paper trading', checkedAt: null as Date | null };
type EntrySettings = StockEntryLimits & { paused: boolean };

function resolveEntrySettings(saved: mongoose.InferSchemaType<typeof Settings.schema> | null) {
  return {
    paused: saved?.paused ?? false,
    limits: {
      ...stockLimits,
      risk: saved?.risk ?? stockLimits.risk,
      maxNotional: saved?.maxNotional ?? stockLimits.maxNotional,
      maxOpen: saved?.maxOpen ?? stockLimits.maxOpen,
    },
  };
}

async function readEntrySettings() {
  return resolveEntrySettings(await Settings.findById('entries').lean());
}

export async function saveStockSettings(update: Partial<EntrySettings>) {
  const saved = await Settings.findByIdAndUpdate('entries', { $set: update }, { upsert: true, new: true }).lean();
  return resolveEntrySettings(saved);
}
const levelCounts = {
  t1Hits: { $sum: { $cond: ['$hitT1', 1, 0] } },
  t2Hits: { $sum: { $cond: [{ $eq: ['$exitReason', 'T2'] }, 1, 0] } },
  stopLossHits: { $sum: { $cond: [{ $eq: ['$exitReason', 'STOP_LOSS'] }, 1, 0] } },
};

type ExecutionDateFilter = { openedAt?: { $gte?: Date; $lt?: Date } };
function beforeCursor(before?: string) {
  return before ? { _id: { $lt: new mongoose.Types.ObjectId(before) } } : {};
}
function historyPage<T extends { _id: mongoose.Types.ObjectId }>(rows: T[]) {
  return { data: rows.slice(0, 50), next: rows.length > 50 ? String(rows[49]._id) : null };
}

export async function stockHistory(filter: ExecutionDateFilter, before?: string) {
  const [result] = await StockTrade.aggregate([
    { $match: { status: 'CLOSED', ...filter } },
    { $facet: {
      data: [{ $match: beforeCursor(before) }, { $sort: { _id: -1 } }, { $limit: 51 }],
      counts: [{ $group: { _id: null, totalOrders: { $sum: 1 }, ...levelCounts } }],
    } },
  ]);
  return { ...historyPage(result.data), outcomeCounts: outcomeCountsFrom(result.counts[0]) };
}

export async function stockBook(before?: string, includeHistory = true) {
  const [open, closed, settings, totals] = await Promise.all([
    StockTrade.find({status:'OPEN'}).sort({openedAt:-1}).lean(),
    includeHistory ? StockTrade.find({ status: 'CLOSED', ...beforeCursor(before) }).sort({ _id: -1 }).limit(51).lean() : [],
    readEntrySettings(),
    StockTrade.aggregate([{ $group: { _id:null, totalOrders:{$sum:1}, realized:{$sum:'$realizedPnl'},
      closed:{$sum:{$cond:[{$eq:['$status','CLOSED']},1,0]}},
      wins:{$sum:{$cond:[{$and:[{$eq:['$status','CLOSED']},{$gt:['$realizedPnl',0]}]},1,0]}},
      ...levelCounts
    }}]),
  ]);
  const { data: history, next } = historyPage(closed);
  return { open, history, next,
    ...settings, state, totals:totals[0] ?? {totalOrders:0,realized:0,closed:0,wins:0,t1Hits:0,t2Hits:0,stopLossHits:0} };
}

export async function stockNotifications(unread: boolean, limit: number) {
  // Explicit null marks a new unread fill. Older fills have no readAt field.
  const match = { 'events.readAt': { $type: 10 } };
  const rows = await StockTrade.aggregate([
    ...(unread ? [{ $match: match }] : []),
    { $unwind: {path: '$events', includeArrayIndex: 'fillIndex'} },
    ...(unread ? [{ $match: match }] : []),
    { $sort: { 'events.at': -1, _id: -1, fillIndex: -1 } },
    { $limit: limit },
    { $project: { symbol: 1, direction: 1, initialStop: 1, targets: 1, events: 1 } },
  ]);
  return rows.map(row => stockFillAlert(row, row.events));
}

export async function readStockNotification(tradeId: string, type: string) {
  const result = await StockTrade.updateOne({ _id: tradeId, events: { $elemMatch: { type, readAt: { $type: 10 } } } },
    { $set: { 'events.$.readAt': new Date() } });
  return result.matchedCount > 0 || Boolean(await StockTrade.exists({ _id: tradeId, 'events.type': type }));
}

async function tick() {
  const now = Date.now();
  if (!regularSession(now) && !regularSession(now-2*60_000)) {
    state.message='Outside the regular NSE paper trading session';
    return;
  }
  await StockTrade.init();
  const active = await StockTrade.find({ status:'OPEN' });
  const feed = stockQuoteFeed();
  const marks = await feed.quotes(active.map(t => t.symbol));
  const slots = new Set(active.map(t=>t.slot));
  const occupied = new Set(active.map(t=>t.symbol));
  for (const trade of active) {
    const q = marks.get(trade.symbol);
    if (!q || !usableQuote({ ...q, delay: 0 }, Date.now()) || q.at <= trade.quoteAt!.getTime()) continue;
    const {events, ...update} = markStock({
      direction:trade.direction, entry:trade.entry!, stop:trade.stop!, targets:trade.targets,
      remaining:trade.remaining!, firstQty:trade.firstQty!, hitT1:!!trade.hitT1, fees:trade.fees!, realizedPnl:trade.realizedPnl!,
    },q.price);
    const at = new Date(q.at), closed = update.remaining === 0;
    const fills = events.map(e => ({...e, at, readAt: null}));
    const saved = await StockTrade.updateOne({ _id:trade._id,status:'OPEN',quoteAt:trade.quoteAt }, {
      $set: { ...update, quoteAt:at, lastPrice:q.price, ...(closed && {status:'CLOSED',closedAt:at,exitReason:events.at(-1)!.type}) },
      ...(fills.length && { $push: { events: { $each: fills } } }),
    });
    if (saved.modifiedCount) {
      if (closed) slots.delete(trade.slot);
      for (const fill of fills) await publishStockFill(trade, fill);
    }
  }
  let settings = await readEntrySettings();
  if (settings.paused) { state.message='New entries paused; monitoring open positions'; return; }
  if (slots.size >= settings.limits.maxOpen) { state.message='Monitoring open positions at the position limit'; return; }
  const snapshot = await stockScanner();
  const ranked = snapshot && !snapshot.stale ? snapshot.data : [];
  const prices = new Map(ranked.flatMap(({symbol, price, session}) => {
    if (price === null || !session || occupied.has(symbol)) return [];
    const quote = {symbol, price, at: Date.parse(session), delay: 0};
    return usableQuote(quote, Date.now()) ? [[symbol, quote] as const] : [];
  }));
  const fresh = await withStockSignals(prices);
  if (fresh.size) settings = await readEntrySettings();
  for (const row of ranked) {
    if (settings.paused || slots.size >= settings.limits.maxOpen) break;
    if (occupied.has(row.symbol)) continue;
    const q = fresh.get(row.symbol);
    if (!q) continue;
    const plan = stockEntry(q, Date.now(), settings.limits);
    if (!plan) continue;
    let slot=0;
    while (slots.has(slot)) slot++;
    const at=new Date(q.at), fee=plan.entry*plan.quantity*stockLimits.feePercent/100;
    try {
      const fill = {type:'ENTRY', at, price:plan.entry, quantity:plan.quantity, fee, readAt:null};
      const trade = await StockTrade.create({ symbol:row.symbol, entryRank:row.rank, slot, status:'OPEN', direction:plan.direction,
        signalAt:new Date(q.signalAt), openedAt:at, quoteAt:at, entry:plan.entry, lastPrice:q.price,
        initialStop:plan.stop, stop:plan.stop, targets:plan.targets, quantity:plan.quantity,
        remaining:plan.quantity, firstQty:plan.firstQty, fees:fee, realizedPnl:-fee, hitT1:false,
        reason:'15m EMA pullback and directional close, RSI momentum, ADX above 22, aligned hourly and daily trends',
        events:[fill] });
      slots.add(slot);
      await publishStockFill(trade, fill);
      settings = await readEntrySettings();
    } catch (e) {
      if ((e as {code?:number}).code !== 11000) throw e;
    }
  }
  state.message = settings.paused ? 'New entries paused; monitoring open positions' :
    slots.size >= settings.limits.maxOpen ? 'Monitoring open positions at the position limit' :
    !ranked.length ? 'Stock ranking unavailable; entries suspended' :
    !fresh.size ? 'Waiting for fresh intraday quotes' :
    `Checked ${fresh.size} of ${ranked.length} stocks with ${feed.name} quotes`;
}

export async function runStockPaperTrading() {
  try { await tick(); }
  catch (e) { state.message='Stock paper scan unavailable; retrying'; console.warn(state.message, e instanceof Error ? e.name : ''); }
  finally { state.checkedAt=new Date(); setTimeout(()=>void runStockPaperTrading(),30_000); }
}
