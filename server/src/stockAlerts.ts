import { emit, notify } from './engine.js';

type StockAlertTrade = { _id: unknown; symbol: string; direction: string; initialStop?: number | null; targets: number[] };
type StockFill = { type: string; at: Date; price: number; quantity: number; readAt?: Date | null };
const rupees = new Intl.NumberFormat('en-IN', {style: 'currency', currency: 'INR'});
const descriptions: Record<string, string> = {
  ENTRY: 'Entry filled', T1: 'T1 hit', T2: 'T2 hit', STOP_LOSS: 'Stop-loss hit',
};

export function stockFillAlert(trade: StockAlertTrade, fill: StockFill) {
  const tradeId = String(trade._id);
  const key = tradeId + ':' + fill.type;
  const parts = [
    'NSE paper trade · ' + trade.symbol + ' ' + trade.direction,
    descriptions[fill.type] ?? fill.type,
    fill.quantity + (fill.quantity === 1 ? ' share at ' : ' shares at ') + rupees.format(fill.price),
  ];
  if (fill.type === 'ENTRY') {
    if (trade.initialStop != null) parts.push('Stop ' + rupees.format(trade.initialStop));
    trade.targets.forEach((price, i) => parts.push('T' + (i + 1) + ' ' + rupees.format(price)));
  }
  return { _id: key, key, tradeId, type: fill.type, message: parts.join(' · '), createdAt: fill.at,
    readAt: fill.readAt === undefined ? fill.at : fill.readAt };
}

export async function publishStockFill(trade: StockAlertTrade, fill: StockFill) {
  const alert = stockFillAlert(trade, fill);
  emit('stock:notification:new', alert);
  const time = fill.at.toLocaleString('en-IN', {timeZone: 'Asia/Kolkata', hour12: false});
  await notify(alert.message + '\n' + time + ' IST');
}
