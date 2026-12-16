import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { Activity, ArrowLeft, BarChart3, CandlestickChart, RefreshCw, Search, Settings, Wallet } from 'lucide-react';
import './stockScanner.css';
import { Positions, useStockBook } from './StockPaperBook';
import { Metric, OutcomePanel, WorkspaceSidebar, type WorkspacePage } from './Workspace';
import { ChartPanel, MarketChart } from './MarketChart';
import { ChartStockSearch } from './ChartStockSearch';
import { io } from 'socket.io-client';
import { useTradeNotifications } from './TradeNotifications';

type Stock = { rank: number; symbol: string; company: string; sector: string | null; price: number | null;
  change: number | null; volume: number | null; rsi: number | null; trend: string; session: string | null; delaySeconds: number | null };
type Snapshot = { data: Stock[]; provider: string; fetchedAt: string; stale: boolean };
const rupees = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 });
const count = new Intl.NumberFormat('en-IN');
const day = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric' });
const clock = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' });

const routes:Record<WorkspacePage,string> = {
  Overview:'#/stocks', 'Market scanner':'#/stocks/market-scanner', 'Live trades':'#/stocks/live-trades',
  'Trade history':'#/stocks/trade-history', Settings:'#/stocks/settings',
};
function currentPage():WorkspacePage {
  return (Object.keys(routes) as WorkspacePage[]).find(key=>routes[key]===window.location.hash) ?? 'Overview';
}
function subscribe(update:()=>void) {
  window.addEventListener('hashchange',update);
  return ()=>window.removeEventListener('hashchange',update);
}
const navigate = (page:WorkspacePage)=>{ window.location.hash=routes[page]; };
export function StockScanner() {
  const page = useSyncExternalStore(subscribe,currentPage);
  const ledger = useStockBook(page==='Trade history');
  const {book} = ledger;
  const {bell, popups, announceNotification} = useTradeNotifications('/api/v1/stocks/notifications');
  useEffect(() => {
    const socket = io({closeOnBeforeunload: true});
    socket.on('stock:notification:new', announceNotification);
    return () => { socket.disconnect(); };
  }, [announceNotification]);
  const [selected,selectSymbol] = useState('RELIANCE');
  const [interval,setIntervalChoice] = useState('15m');
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(true);
  const [revision, refresh] = useState(0);
  const [search, setSearch] = useState('');
  const [order, setOrder] = useState('rank');
  const [sector, setSector] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    let loading = false;
    async function load() {
      if (loading) return;
      loading = true;
      setBusy(true);
      try {
        const response = await fetch('/api/v1/stocks/scanner', { signal: controller.signal, cache: 'no-store' });
        if (!response.ok) throw Error();
        const result: Snapshot = await response.json();
        if (!controller.signal.aborted) { setSnapshot(result); setError(result.stale); }
      } catch { if (!controller.signal.aborted) setError(true); }
      finally { loading = false; if (!controller.signal.aborted) setBusy(false); }
    }
    void load();
    const timer = window.setInterval(() => { if (!document.hidden) void load(); }, 60_000);
    return () => { controller.abort(); clearInterval(timer); };
  }, [revision]);
  const stocks = snapshot?.data;
  const sectors = useMemo(() => [...new Set((stocks ?? []).flatMap(s => s.sector ? [s.sector] : []))].sort(), [stocks]);
  const rows = useMemo(() => {
    const term = search.trim().toLowerCase();
    const visible = (stocks ?? []).filter(s => (!sector || sector === s.sector) && (s.company + ' ' + s.symbol).toLowerCase().includes(term));
    if (order !== 'rank') visible.sort((a, b) => a.change === null ? (b.change === null ? 0 : 1) : b.change === null ? -1 :
      (order === 'gainers' ? b.change - a.change : a.change - b.change) || a.rank - b.rank);
    return visible;
  }, [stocks, search, sector, order]);
  const advances = stocks?.filter(s => s.change !== null && s.change > 0).length;
  const declines = stocks?.filter(s => s.change !== null && s.change < 0).length;
  const selectedStock = stocks?.find(s=>s.symbol===selected) ?? stocks?.[0];
  const unrealized = book?.open.reduce((sum,t)=>sum+(t.lastPrice-t.entry)*t.remaining*(t.direction==='LONG'?1:-1),0);
  const totals=book?.totals;
  const movers=[...(stocks??[])].filter(s=>s.change!==null).sort((a,b)=>Math.abs(b.change!)-Math.abs(a.change!)).slice(0,4);
  const scanner = (      <section className="panel stocks-panel" aria-label="NSE market scan">
        <div className="panel-header"><div><h2>Market scanner</h2><p>Top 150 NSE stocks by market capitalisation</p></div></div>
        <div className="stocks-summary"><strong>Market breadth</strong><span className="gain">{advances ?? '—'} advancing</span><span className="loss">{declines ?? '—'} declining</span>
          <small>{snapshot ? `Fetched ${day.format(new Date(snapshot.fetchedAt))}, ${clock.format(new Date(snapshot.fetchedAt))} IST` : 'Awaiting feed'}</small></div>
        {error && <p role="status" className="stock-error">{snapshot ? 'Feed unavailable. Showing the last successful scan.' : 'Stock data is unavailable. Retry using Refresh.'}</p>}
        <div className="stocks-controls"><label className="stock-search"><Search size={15}/><input aria-label="Search stocks" placeholder="Search company or symbol" type="search" value={search} onChange={e=>setSearch(e.target.value)}/></label>
          <select aria-label="Filter by sector" value={sector} onChange={e=>setSector(e.target.value)}><option value="">All sectors</option>{sectors.map(s=><option key={s}>{s}</option>)}</select>
          <select aria-label="Sort stocks" value={order} onChange={e=>setOrder(e.target.value)}><option value="rank">Market cap rank</option><option value="gainers">Biggest gain first</option><option value="decliners">Biggest decline first</option></select></div>
        <div className="stock-scroll"><table><thead><tr>{['Rank','Company','Price','Day change','Volume','RSI (14)','Daily trend','Session (IST)'].map(t=><th key={t} scope="col">{t}</th>)}</tr></thead>
          <tbody>{rows.map(s=><tr key={s.symbol}><td>{s.rank}</td><td><button className="stock-symbol-link" onClick={()=>{selectSymbol(s.symbol); navigate('Overview');}}>{s.symbol}</button><small>{s.company}</small></td>
            <td>{s.price === null ? '—' : rupees.format(s.price)}</td><td className={s.change === null || s.change === 0 ? '' : s.change > 0 ? 'gain' : 'loss'}>{s.change === null ? '—' : `${s.change > 0 ? '+' : ''}${s.change.toFixed(2)}%`}</td>
            <td>{s.volume === null ? '—' : count.format(s.volume)}</td><td>{s.rsi?.toFixed(1) ?? '—'}</td><td className={s.trend === 'Uptrend' ? 'gain' : s.trend === 'Downtrend' ? 'loss' : ''}>{s.trend}</td><td>{s.session ? day.format(new Date(s.session)) : '—'}</td></tr>)}
            {!rows.length && <tr><td className="stock-empty" colSpan={8}>{stocks ? 'No stocks match these filters.' : busy ? 'Loading NSE stocks…' : 'No stock data available.'}</td></tr>}
          </tbody></table></div>
        <footer><span>{stocks ? `${rows.length} of ${stocks.length} stocks` : 'NSE equities'}</span><span>{snapshot && `Quotes from ${snapshot.provider} · `}Rankings and indicators from TradingView</span></footer>
      </section>);
  const pauseButton = <button className={'button '+(book?.paused?'secondary':'auto-on')} disabled={!book || ledger.pending}
    onClick={()=>void ledger.toggle()}>{book?.paused?'Resume entries':'Pause entries'}</button>;
  const refreshButton = <button className="button secondary" disabled={busy} onClick={()=>refresh(v=>v+1)}><RefreshCw size={14}/>{busy?'Refreshing':'Refresh'}</button>;
  return <div className="app-shell stock-terminal">
    <WorkspaceSidebar market="stock" page={page} risk={book?rupees.format(book.limits.risk):'—'} navigate={navigate}/>
    <main className="main"><header className="topbar">
      <div className="crumb"><span>Stocks</span><b>/</b><strong>{page}</strong></div>
      <div className="top-actions"><a className="market-switch" href="#/overview"><ArrowLeft size={14}/>Crypto</a>
        <span className={'market-pill '+(error?'warning':'')}><i className="pulse-dot"/>{error?'Feed unavailable':!snapshot?'Connecting':snapshot.provider+' quotes'}</span>
        {bell}<button className="icon-btn" title="Stock settings" aria-label="Stock settings" onClick={()=>navigate('Settings')}><Settings size={17}/></button></div>
    </header><div className="content">
      <div className="welcome-row"><div><div className="eyebrow"><span className="eyebrow-line"/>NSE EQUITIES</div>
        <h1>{page==='Overview'?'Market overview':page}</h1><p className="subtitle">Indian stocks <span className="bullet"> | </span> Prices in INR</p></div>
        <div className="welcome-actions">{refreshButton}{pauseButton}</div></div>
      {ledger.failed && <p role="alert" className="stock-error">Trade records unavailable. Retrying.</p>}
      {ledger.controlError && <p role="alert" className="stock-error">Could not change stock entry settings.</p>}
      {error && page!=='Market scanner' && <p className="stock-error" role="status">{snapshot?'Stock feed unavailable. Showing the last scan.':'Stock market data unavailable.'}</p>}
      {page==='Overview' && <>
        <div className="metrics-grid">
          <Metric title="Open positions" value={book?.open.length.toString()} sub={book?`Limit of ${book.limits.maxOpen} positions`:'Loading stock ledger'} icon={<Wallet size={16}/>} accent="blue"/>
          <Metric title="Realized P&L" value={totals && rupees.format(totals.realized)} sub={totals?`${totals.closed} closed trades`:'Loading'} positive={(totals?.realized??0)>=0} icon={<BarChart3 size={16}/>}/>
          <Metric title="Unrealized P&L" value={unrealized===undefined?undefined:rupees.format(unrealized)} sub="At last observed quote" positive={(unrealized??0)>=0} icon={<Activity size={16}/>}/>
          <Metric title="Win rate" value={totals?.closed?`${(100*totals.wins/totals.closed).toFixed(1)}%`:'—'} sub={totals?`${totals.wins} wins · ${totals.closed-totals.wins} losses`:'Loading'} accent="purple" icon={<CandlestickChart size={16}/>}/>
        </div>
        <div className="dashboard-grid">
          <ChartPanel><div className="panel-header"><div><h2>Market chart</h2><p>{selectedStock?.company ?? 'NSE equity candles'}</p></div>
            <div className="chart-tools"><ChartStockSearch selected={selectedStock?.symbol??''} stocks={stocks??[]} onSelect={selectSymbol}/>
              <div className="intervals">{['5m','15m','1h','1d'].map(i=><button key={i} className={interval===i?'chosen':''} onClick={()=>setIntervalChoice(i)}>{i}</button>)}</div></div></div>
            {selectedStock?<MarketChart key={selectedStock.symbol+interval} stocks quoteProvider={snapshot?.provider} stockPrice={selectedStock.price} symbol={selectedStock.symbol} interval={interval} api="/api/v1"/>:
              <div className="empty-state">{busy?'Loading stock list…':'No stock chart available'}</div>}</ChartPanel>
          <section className="panel scanner-panel"><div className="panel-header"><div><h2>Market scanner</h2><p>Top NSE stocks by market capitalisation</p></div><span className="count-chip">{stocks?.length??'—'}</span></div>
            <div className="scanner-table-wrap"><table><thead><tr>{['Stock','Price','Day','Trend','RSI'].map(c=><th key={c}>{c}</th>)}</tr></thead>
              <tbody>{(stocks??[]).slice(0,8).map(s=><tr key={s.symbol} className={s.symbol===selectedStock?.symbol?'selected-row':''} onClick={()=>selectSymbol(s.symbol)}>
                <td><button className="stock-symbol-link" onClick={()=>selectSymbol(s.symbol)}>{s.symbol}</button></td><td>{s.price===null?'—':rupees.format(s.price)}</td>
                <td className={s.change===null?'':s.change<0?'loss':'gain'}>{s.change===null?'—':s.change.toFixed(2)+'%'}</td><td><span className={'trend-tag '+(s.trend==='Uptrend'?'bullish':s.trend==='Downtrend'?'bearish':'sideways')}>{s.trend}</span></td><td>{s.rsi?.toFixed(0)??'—'}</td></tr>)}</tbody></table></div>
            <button className="text-link" onClick={()=>navigate('Market scanner')}>View all stocks ›</button></section>
        </div>
        <div className="bottom-grid"><section className="panel trades-panel"><div className="panel-header"><div><h2>Active paper trades <span className="count-chip">{book?.open.length??'—'}</span></h2><p>{book?.state.message??'Loading stock engine status'}</p></div>
          <button className="text-link" onClick={()=>navigate('Live trades')}>All trades ›</button></div>
          {book && <Positions trades={book.open.slice(0,3)} history={false}/>}</section>
          <section className="panel signal-panel"><div className="panel-header"><div><h2>Market movers</h2><p>Largest daily moves in the top 150</p></div></div>
            <div className="signal-list">{movers.map(s=><button key={s.symbol} className="signal-row stock-mover" onClick={()=>selectSymbol(s.symbol)}><span className="coin">{s.symbol[0]}</span><span className="signal-info"><b>{s.symbol}</b><small>{s.sector??s.company}</small></span><b className={s.change!>=0?'gain':'loss'}>{s.change!>0?'+':''}{s.change!.toFixed(2)}%</b></button>)}</div></section></div>
        {totals && <OutcomePanel outcomeCounts={totals} description="Stock paper trades that reached each level"/>}
      </>}
      {page==='Market scanner' && scanner}
      {(page==='Live trades'||page==='Trade history') && <section className="panel page-panel stocks-panel">
        <div className={'panel-header'+(page==='Live trades'?' live-positions-header':'')}><div><h2>{page==='Live trades'?'Active paper trades':'Closed paper trades'}</h2>
          <p>{page==='Live trades'?'NSE quote snapshots · Position levels monitored by the paper engine.':'Select a symbol to inspect its fills. Times are in IST.'}</p></div>
          {page==='Live trades' && <div className="trade-pnl stock-live-total"><small>Total unrealized P&amp;L</small><b className={unrealized===undefined?'':unrealized>=0?'gain':'loss'}>{unrealized===undefined?'--':rupees.format(unrealized)}</b></div>}</div>
        {book?<Positions trades={page==='Live trades'?book.open:book.history} history={page==='Trade history'}/>:<p className="stock-trades-empty">Loading stock ledger…</p>}
        {page==='Trade history' && book && (book.next || ledger.hasNewer) && <footer><button className="button secondary" disabled={!ledger.hasNewer} onClick={ledger.newer}>Newer</button>
          <button className="button secondary" disabled={!book.next} onClick={ledger.older}>Older</button></footer>}</section>}
      {page==='Settings' && <section className="panel page-panel"><div className="panel-header"><div><h2>Paper trading settings</h2><p>{book?.state.message??'Loading stock settings'}</p></div></div>
        <div className="settings-overview-grid">{[['Auto entries',book?(book.paused?'Paused':'Enabled'):'—'],['Planned risk per trade',book?rupees.format(book.limits.risk):'—'],['Maximum position size',book?rupees.format(book.limits.maxNotional):'—'],['Maximum open positions',book?.limits.maxOpen??'—']].map(([k,v])=><div className="settings-summary-card" key={k}><span>{k}</span><b>{v}</b></div>)}</div></section>}
      <footer className="footer"><span>Stock Intelligence · Paper trading only</span><span>{snapshot?snapshot.provider+' · Fetched '+day.format(new Date(snapshot.fetchedAt))+' '+clock.format(new Date(snapshot.fetchedAt))+' IST':'Awaiting feed'}</span></footer>
    </div></main>{popups}</div>;
}
