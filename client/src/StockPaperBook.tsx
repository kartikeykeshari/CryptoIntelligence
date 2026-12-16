import { useEffect, useState } from 'react';
import { CandlestickChart, Clock3 } from 'lucide-react';

type Fill = { type: string; at: string; price: number; quantity: number; fee: number };
type Trade = { _id: string; symbol: string; direction: string; openedAt: string; closedAt?: string; quoteAt: string;
  entry: number; stop: number; targets: number[]; quantity: number; remaining: number; hitT1: boolean;
  lastPrice: number; realizedPnl: number; fees: number; reason: string; exitReason?: string; events: Fill[] };
type Book = { totals:{closed:number;wins:number;realized:number;totalOrders:number;t1Hits:number;t2Hits:number;stopLossHits:number}; open: Trade[]; history: Trade[]; next: string | null; paused: boolean;
  state: {message: string; checkedAt: string | null}; limits: { maxOpen: number; maxNotional: number; risk: number } };
const money = new Intl.NumberFormat('en-IN',{style:'currency', currency:'INR',maximumFractionDigits:2});
const stamp = new Intl.DateTimeFormat('en-IN',{timeZone:'Asia/Kolkata',dateStyle:'medium',timeStyle:'short'});
const time = (s: string) => stamp.format(new Date(s));
export function Positions({trades, history}: {trades:Trade[]; history:boolean}) {
  if (!trades.length) return <div className="empty-state"><div className="empty-icon"><CandlestickChart size={19}/></div>
    <b>{history?'No closed positions yet':'No active positions'}</b>
    <span>{history?'Closed stock paper trades will appear here.':'Eligible NSE setups appear here when auto entries are enabled.'}</span>
  </div>;
  if (!history) return <div className="active-list">{trades.map(t=>{
    const pnl=t.realizedPnl+(t.lastPrice-t.entry)*t.remaining*(t.direction==='LONG'?1:-1);
    const long=t.direction==='LONG';
    const priceLevels=[t.stop,t.entry,...t.targets].filter(Number.isFinite);
    const low=Math.min(...priceLevels), high=Math.max(...priceLevels);
    const span=high>low?high-low:Math.max(Math.abs(t.entry)*0.01,0.01);
    const positionPercent=(price:number)=>Math.max(8,Math.min(92,8+(((long?price:-price)-(long?low:-high))/span)*84));
    const currentPosition=positionPercent(t.lastPrice);
    const nextTarget=t.hitT1?(t.targets[1]??t.targets[0]):(t.targets[0]??t.entry);
    const projected=(price:number)=>t.realizedPnl+(price-t.entry)*t.remaining*(long?1:-1);
    const move=(price:number)=>((price-t.entry)/t.entry)*(long?1:-1)*100;
    return <article className="trade-card" key={t._id}>
      <div className="trade-top"><div className="trade-name"><div className="coin"><span>{t.symbol.slice(0,1)}</span></div><div className="trade-identity"><div><b>{t.symbol}</b><span className={'direction '+t.direction.toLowerCase()}>{t.direction}</span></div>
        <small className="trade-executed-at"><Clock3 size={11}/> Executed {time(t.openedAt)} IST</small></div></div>
        <div className="trade-pnl"><b className={pnl>=0?'gain':'loss'}>{pnl>=0?'+':''}{money.format(pnl)}</b><small>Total P&amp;L</small><small className="trade-quote-status">Server snapshot | {time(t.quoteAt)} IST</small></div></div>
      <div className="trade-track"><div className="track-line"/><i className={'track-fill '+(long?'long':'short')} style={{left:'8%',width:`${Math.max(0,currentPosition-8)}%`}}/>
        <div className="track-point stop-point" style={{left:`${positionPercent(t.stop)}%`}} title={`Stop-loss at ${money.format(t.stop)}`}><i/><small>STOP<br/><strong className="track-level-price">{money.format(t.stop)}</strong></small></div>
        <div className="track-point entry-point" style={{left:`${positionPercent(t.entry)}%`}} title={`Entry at ${money.format(t.entry)}`}><i/><small>ENTRY<br/><strong className="track-level-price">{money.format(t.entry)}</strong></small></div>
        {t.targets.map((target,index)=><div key={index} className={`track-point target-point ${index===0&&t.hitT1?'hit':''}`} style={{left:`${positionPercent(target)}%`}} title={`Target ${index+1} at ${money.format(target)}`}><i/>{index===0&&t.hitT1&&<span>OK</span>}<small>T{index+1}<br/><strong className="track-level-price">{money.format(target)}</strong></small></div>)}
        <div className="turtle-marker" style={{left:`calc(${currentPosition}% - 14px)`}} title={`Last price ${money.format(t.lastPrice)}`}>{String.fromCodePoint(0x1f422)}<span>{money.format(t.lastPrice)}</span></div>
      </div>
      <div className="trade-level-heading">Projected stop and target outcomes <span>price move from entry | estimated total P&amp;L</span></div>
      <div className="trade-level-details">{[['Stop-loss',t.stop,'loss'],...t.targets.map((target,index)=>[`T${index+1}${index===0&&t.hitT1?' | HIT':''}`,target,'gain'])].map(([label,value,tone])=>{
        const level=Number(value), estimate=projected(level), change=move(level);
        return <div key={String(label)}><b className={String(tone)}>{label}</b><small className="level-price">{money.format(level)}</small><small className={change>=0?'gain':'loss'}>{change>=0?'+':''}{change.toFixed(2)}% from entry</small><strong className={estimate>=0?'gain':'loss'}>{estimate>=0?'+':''}{money.format(estimate)}</strong></div>;
      })}</div>
      <div className="trade-bottom"><span>Shares <b>{t.remaining} / {t.quantity}</b></span><span>Last price <b>{money.format(t.lastPrice)}</b></span><span>Next target <b>{money.format(nextTarget)}</b></span></div>
      <details className="stock-fills"><summary>Position and fills</summary><p>{t.reason}</p>
        <small>Opened {time(t.openedAt)} IST · Quote {time(t.quoteAt)} IST</small>
        {t.events.map((e,i)=><small key={i}>{e.type} · {e.quantity} @ {money.format(e.price)} · {time(e.at)} IST</small>)}<small>Fees {money.format(t.fees)}</small></details>
    </article>;
  })}</div>;
  return <div className="stock-scroll"><table><thead><tr>{['Stock / fills','Side','Shares left / opened','Entry','Stop','T1 / T2',history ? 'Exit' : 'Last price',history ? 'Realized P&L' : 'Total P&L','Opened (IST)',history ? 'Closed (IST)' : 'Quote (IST)'].map(t=><th key={t}>{t}</th>)}</tr></thead>
    <tbody>{trades.map(t=>{
      const net=t.realizedPnl + (history ? 0 : (t.lastPrice-t.entry)*t.remaining*(t.direction==='LONG'?1:-1));
      return <tr key={t._id}><td><details className="stock-fills"><summary>{t.symbol}</summary>
        <p>{t.reason}</p>{t.events.map((e,i)=><small key={i}>{e.type} · {e.quantity} @ {money.format(e.price)} · {time(e.at)} IST</small>)}
        <small>Total fees {money.format(t.fees)}</small></details></td><td>{t.direction}</td>
        <td>{t.remaining} / {t.quantity}</td><td>{money.format(t.entry)}</td><td>{money.format(t.stop)}</td>
        <td>{money.format(t.targets[0])}{t.hitT1 ? ' ✓' : ''} / {money.format(t.targets[1])}</td>
        <td>{history ? <>{t.exitReason} <small>{money.format(t.events[t.events.length-1].price)}</small></> : money.format(t.lastPrice)}</td>
        <td className={net>=0?'gain':'loss'}>{money.format(net)}</td><td>{time(t.openedAt)}</td><td>{time(t.closedAt ?? t.quoteAt)}</td></tr>;
    })}</tbody></table></div>;
}

export function useStockBook(history:boolean) {
  const [book,setBook]=useState<Book>();
  const [cursors,setCursors]=useState<string[]>([]);
  const [failed,setFailed]=useState(false);
  const [pending,setPending]=useState(false);
  const [controlError,setControlError]=useState(false);
  const [reload,setReload]=useState(0);
  const cursor=history?cursors.at(-1):undefined;
  useEffect(()=>{
    const controller=new AbortController();
    let busy=false;
    const load=async()=>{
      if(busy) return;
      busy=true;
      try {
        const r=await fetch('/api/v1/stocks/trades'+(cursor?'?before='+encodeURIComponent(cursor):''),{signal:controller.signal,cache:'no-store'});
        if(!r.ok) throw Error();
        const value:Book=await r.json();
        if(!controller.signal.aborted){setBook(value);setFailed(false);}
      } catch {if(!controller.signal.aborted) setFailed(true);}
      finally {busy=false;}
    };
    void load();
    const timer=setInterval(()=>{if(!document.hidden) void load();},15_000);
    return ()=>{controller.abort();clearInterval(timer);};
  },[cursor,reload]);
  async function toggle(){
    if(!book || pending) return;
    setPending(true); setControlError(false);
    try {
      const r=await fetch('/api/v1/stocks/entries',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({paused:!book.paused})});
      if(!r.ok) throw Error();
      setReload(v=>v+1);
      setBook({...book,paused:!book.paused});
    } catch {setControlError(true);}
    finally {setPending(false);}
  }
  const navigate=(next:string[])=>{setBook(undefined);setCursors(next);};
  return { book, failed, pending, controlError, toggle, hasNewer:cursors.length>0,
    newer:()=>navigate(cursors.slice(0,-1)), older:()=>{if(book?.next) navigate([...cursors,book.next]);} };
}
