import mongoose, { Schema } from 'mongoose';
import { stockScanner } from './stockScanner.js';
import { stockQuotes } from './stockQuotes.js';
import { markStock, regularSession, stockEntry, stockLimits, usableQuote } from './stockStrategy.js';

const event = new Schema({ type: String, at: Date, price: Number, quantity: Number, fee: Number }, { _id: false });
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
const StockTrade = mongoose.model('StockPaperTrade',schema);
const Settings = mongoose.model('StockPaperSettings',new Schema({ _id: String, paused: Boolean }));
const state = { message: 'Starting stock paper trading', checkedAt: null as Date | null };
const preference = async () => Boolean((await Settings.findById('entries').lean())?.paused);
export async function setStockPause(paused: boolean) {
  await Settings.updateOne({ _id: 'entries' }, { $set: { paused } }, { upsert: true });
}
export async function stockBook(before?: string) {
  const [open, closed, paused, totals] = await Promise.all([
    StockTrade.find({status:'OPEN'}).sort({openedAt:-1}).lean(),
    StockTrade.find({status:'CLOSED', ...(before && { _id: { $lt: new mongoose.Types.ObjectId(before) } })})
      .sort({_id:-1}).limit(51).lean(), preference(),
    StockTrade.aggregate([{ $group: { _id:null, totalOrders:{$sum:1}, realized:{$sum:'$realizedPnl'},
      closed:{$sum:{$cond:[{$eq:['$status','CLOSED']},1,0]}},
      wins:{$sum:{$cond:[{$and:[{$eq:['$status','CLOSED']},{$gt:['$realizedPnl',0]}]},1,0]}},
      t1Hits:{$sum:{$cond:['$hitT1',1,0]}},
      t2Hits:{$sum:{$cond:[{$eq:['$exitReason','T2']},1,0]}},
      stopLossHits:{$sum:{$cond:[{$eq:['$exitReason','STOP_LOSS']},1,0]}}
    }}]),
  ]);
  return { open, history: closed.slice(0,50), next: closed.length>50 ? String(closed[49]._id) : null,
    paused, state, limits: stockLimits, totals:totals[0] ?? {totalOrders:0,realized:0,closed:0,wins:0,t1Hits:0,t2Hits:0,stopLossHits:0} };
}

async function tick() {
  const now = Date.now();
  if (!regularSession(now) && !regularSession(now-20*60_000)) {
    state.message='Outside the regular NSE paper trading session';
    return;
  }
  await StockTrade.init();
  const active = await StockTrade.find({ status:'OPEN' });
  const snapshot = await stockScanner();
  const ranked = snapshot && !snapshot.stale ? snapshot.data : [];
  const quotes = await stockQuotes([...new Set([...ranked.map(r=>r.symbol), ...active.map(t=>t.symbol)])]);
  const slots = new Set(active.map(t=>t.slot));
  const occupied = new Set(active.map(t=>t.symbol));
  const fresh = new Map([...quotes].filter(([,q])=>usableQuote(q,Date.now())));
  for (const trade of active) {
    const q = fresh.get(trade.symbol);
    if (!q || q.at <= trade.quoteAt!.getTime()) continue;
    const {events, ...update} = markStock({
      direction:trade.direction, entry:trade.entry!, stop:trade.stop!, targets:trade.targets,
      remaining:trade.remaining!, firstQty:trade.firstQty!, hitT1:!!trade.hitT1, fees:trade.fees!, realizedPnl:trade.realizedPnl!,
    },q.price);
    const at = new Date(q.at), closed = update.remaining === 0;
    const saved = await StockTrade.updateOne({ _id:trade._id,status:'OPEN',quoteAt:trade.quoteAt }, {
      $set: { ...update, quoteAt:at, lastPrice:q.price, ...(closed && {status:'CLOSED',closedAt:at,exitReason:events.at(-1)!.type}) },
      ...(events.length && { $push: { events: { $each: events.map(e=>({...e,at})) } } }),
    });
    if (closed && saved.modifiedCount) slots.delete(trade.slot);
  }
  if (await preference()) { state.message='New entries paused; monitoring open positions'; return; }
  for (const row of ranked) {
    if (slots.size >= stockLimits.maxOpen) break;
    if (occupied.has(row.symbol)) continue;
    const q = fresh.get(row.symbol);
    if (!q) continue;
    const plan = stockEntry(q,Date.now());
    if (!plan) continue;
    let slot=0;
    while (slots.has(slot)) slot++;
    const at=new Date(q.at), fee=plan.entry*plan.quantity*stockLimits.feePercent/100;
    try {
      await StockTrade.create({ symbol:row.symbol, entryRank:row.rank, slot, status:'OPEN', direction:plan.direction,
        signalAt:new Date(q.signalAt), openedAt:at, quoteAt:at, entry:plan.entry, lastPrice:q.price,
        initialStop:plan.stop, stop:plan.stop, targets:plan.targets, quantity:plan.quantity,
        remaining:plan.quantity, firstQty:plan.firstQty, fees:fee, realizedPnl:-fee, hitT1:false,
        reason:'15m EMA pullback and directional close, RSI momentum, ADX above 22, aligned hourly and daily trends',
        events:[{type:'ENTRY',at,price:plan.entry,quantity:plan.quantity,fee}] });
      slots.add(slot);
    } catch (e) {
      if ((e as {code?:number}).code !== 11000) throw e;
    }
  }
  state.message = !ranked.length ? 'Stock ranking unavailable; entries suspended' :
    !fresh.size ? 'Waiting for fresh intraday quotes' :
    `Checked ${ranked.filter(r=>fresh.has(r.symbol)).length} of ${ranked.length} stocks with current delayed quotes`;
}

export async function runStockPaperTrading() {
  try { await tick(); }
  catch (e) { state.message='Stock paper scan unavailable; retrying'; console.warn(state.message, e instanceof Error ? e.name : ''); }
  finally { state.checkedAt=new Date(); setTimeout(()=>void runStockPaperTrading(),30_000); }
}
