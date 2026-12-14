import mongoose, { Schema } from 'mongoose';

const SnapshotSchema = new Schema({ symbol: { type: String, unique: true }, data: Schema.Types.Mixed, updatedAt: Date });
const TradeSchema = new Schema({
  symbol: { type: String, index: true }, direction: { type: String, enum: ['LONG', 'SHORT'] }, status: { type: String, index: true },
  entry: Number, stop: Number, stop2: Number, targets: [Number], quantity: Number, remaining: Number, currentPrice: Number,
  realizedPnl: { type: Number, default: 0 }, fees: { type: Number, default: 0 }, score: Number, reasons: [String], strategyVersion: String,
  hitTargets: { type: [Number], default: [] }, provider: { type: String, default: 'binance' }, openedAt: Date, closedAt: Date, events: [Schema.Types.Mixed]
}, { timestamps: true });
const AccountSchema = new Schema({ key: { type: String, unique: true }, initialCapital: Number, cash: Number, realizedPnl: Number, dailyPnl: { type: Number, default: 0 }, fees: Number, settings: Schema.Types.Mixed, outcomeCounts: { type: Schema.Types.Mixed, default: () => ({ totalOrders: 0, t1Hits: 0, t2Hits: 0, t3Hits: 0, stopLossHits: 0 }) }, dayStartEquity: Number, dayKey: String, paused: Boolean }, { timestamps: true });
const NotificationSchema = new Schema({ key: { type: String, unique: true, required: true }, type: { type: String, required: true }, message: { type: String, required: true }, tradeId: { type: Schema.Types.ObjectId, ref: 'Trade' }, readAt: { type: Date, default: null } }, { timestamps: true });
export const MarketSnapshot = mongoose.models.MarketSnapshot || mongoose.model('MarketSnapshot', SnapshotSchema);
export const Trade = mongoose.models.Trade || mongoose.model('Trade', TradeSchema);
export const Account = mongoose.models.Account || mongoose.model('Account', AccountSchema);
export const Notification = mongoose.models.Notification || mongoose.model('Notification', NotificationSchema);
