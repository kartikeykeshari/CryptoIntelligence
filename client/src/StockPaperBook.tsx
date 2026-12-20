import { useEffect, useRef, useState } from 'react';
import { CandlestickChart } from 'lucide-react';
import { PositionCard } from './PositionCard';
import { TradeHistoryPage } from './TradeHistoryPage';
import { formatDateTime } from './TradeNotifications';

type Fill = { type: string; at: string; price: number; quantity: number; fee: number };
type Trade = { _id: string; symbol: string; direction: string; openedAt: string; closedAt?: string; quoteAt: string;
  entry: number; stop: number; targets: number[]; quantity: number; remaining: number; hitT1: boolean;
  lastPrice: number; realizedPnl: number; fees: number; reason: string; exitReason?: string; events: Fill[] };
export type StockSettings = { paused: boolean; limits: { maxOpen: number; maxNotional: number; risk: number } };
export type StockSettingsUpdate = Partial<StockSettings['limits'] & Pick<StockSettings, 'paused'>>;
type Book = StockSettings & {
  totals:{closed:number;wins:number;realized:number;totalOrders:number;t1Hits:number;t2Hits:number;stopLossHits:number};
  open: Trade[]; state: {message: string; checkedAt: string | null};
};
const money = new Intl.NumberFormat('en-IN',{style:'currency', currency:'INR',maximumFractionDigits:2});
function StockFills({ trade, label }: { trade: Trade; label: string }) {
  return <details className="stock-fills"><summary>{label}</summary>
    <p>{trade.reason}</p>
    <small>Shares {trade.remaining} / {trade.quantity} · Fees {money.format(trade.fees)}</small>
    <small>Realized P&amp;L {money.format(trade.realizedPnl)} · Quote {formatDateTime(trade.quoteAt)} IST</small>
    <small>Stop {money.format(trade.stop)} · Targets {trade.targets.map(money.format).join(' / ')}</small>
    {trade.exitReason && <small>Exit reason {trade.exitReason}</small>}
    {(trade.events ?? []).map((fill, index) => <small key={index}>
      {fill.type} · {fill.quantity} @ {money.format(fill.price)} · {formatDateTime(fill.at)} IST
    </small>)}
  </details>;
}

export function Positions({ trades, live = false }: { trades: Trade[]; live?: boolean }) {
  if (!trades.length) return <div className="empty-state"><div className="empty-icon"><CandlestickChart size={19}/></div>
    <b>No active positions</b><span>Eligible NSE setups appear here when auto entries are enabled.</span></div>;
  return <div className="active-list">{trades.map(trade => <PositionCard key={trade._id}
    trade={{ ...trade, hitTargets: trade.hitT1 ? [1] : [] }} name={trade.symbol} icon={<div className="coin">{trade.symbol[0]}</div>}
    price={trade.lastPrice} priceLabel={money.format(trade.lastPrice)} formatPrice={money.format} money={money.format}
    live={live} quoteStatus="NSE snapshot" quoteTime={trade.quoteAt} positionValue={money.format(trade.entry * trade.quantity)}>
    <StockFills trade={trade} label="Position and fills"/>
  </PositionCard>)}</div>;
}

export function StockHistoryPage() {
  return <TradeHistoryPage<Trade> endpoint="/api/v1/stocks/trades/history" assetHeading="Stock / fills" detailHeading="Shares" row={trade => {
    const lastFill = trade.events?.at(-1);
    return {
      asset: <StockFills trade={trade} label={trade.symbol}/>, detail: trade.quantity,
      t1: trade.hitT1, t2: trade.exitReason === 'T2', stop: trade.exitReason === 'STOP_LOSS',
      entry: money.format(trade.entry), exit: lastFill ? money.format(lastFill.price) : '--', pnl: money.format(trade.realizedPnl),
    };
  }}/>;
}

export function useStockBook() {
  const [book,setBook]=useState<Book>();
  const [failed,setFailed]=useState(false);
  const [pending,setPending]=useState(false);
  const [controlError,setControlError]=useState(false);
  const [reload,setReload]=useState(0);
  const bookRequest = useRef<AbortController>();
  useEffect(()=>{
    const controller=new AbortController();
    bookRequest.current = controller;
    let busy=false;
    const load=async()=>{
      if(busy || controller.signal.aborted) return;
      busy=true;
      try {
        const r=await fetch('/api/v1/stocks/trades?includeHistory=false',{signal:controller.signal,cache:'no-store'});
        if(!r.ok) throw Error();
        const value:Book=await r.json();
        if(!controller.signal.aborted){setBook(value);setFailed(false);}
      } catch {if(!controller.signal.aborted) setFailed(true);}
      finally {busy=false;}
    };
    void load();
    const timer=setInterval(()=>{if(!document.hidden) void load();},15_000);
    return ()=>{controller.abort();clearInterval(timer);};
  },[reload]);
  async function saveSettings(update: StockSettingsUpdate) {
    if (!book || pending) return false;
    setPending(true); setControlError(false);
    try {
      const r=await fetch('/api/v1/stocks/settings',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify(update)});
      if(!r.ok) throw Error();
      const { paused, limits }: StockSettings = await r.json();
      bookRequest.current?.abort();
      setBook(current => current && {...current, paused, limits});
      setReload(v=>v+1);
      return true;
    } catch {setControlError(true); return false;}
    finally {setPending(false);}
  }
  return { book, failed, pending, controlError, saveSettings };
}
