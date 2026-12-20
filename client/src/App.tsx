import { createContext, memo, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { usePositionQuotes, type PositionQuote } from './usePositionQuotes';
import { Metric, OutcomePanel, WorkspaceSidebar, type OutcomeCounts } from './Workspace';
import { Activity, ArrowDownRight, ArrowUpRight, BarChart3, CandlestickChart, CircleHelp, Search, Settings, ShieldCheck, SlidersHorizontal, Sparkles, Wallet, X } from 'lucide-react';
import { formatDateTime, useTradeNotifications } from './TradeNotifications';
import type { UiNotification } from './NotificationPopups';
import { PositionCard, LivePositionsPanel, unrealizedAt } from './PositionCard';
import { TradeHistoryPage } from './TradeHistoryPage';
import { StockScanner } from './StockScanner';
import { ChartCoinSearch } from './ChartCoinSearch';
import { ChartPanel, MarketChart } from './MarketChart';
import { io } from 'socket.io-client';

// const API = import.meta.env.VITE_API_URL ?? 'http://localhost:5000/api/v1';
// const API = `http://${window.location.hostname}:5000/api/v1`;
const API = '/api/v1';
type Row = { symbol: string; price: number; change24h: number; quoteVolume: number; rsi: number; ema20: number; ema50: number; atr: number; trend: string; score: number; recommendation: string; reasons: string[]; updatedAt: string };
type Trade = { _id: string; symbol: string; direction: string; status: string; entry: number; stop: number; targets: number[]; quantity: number; remaining: number; currentPrice: number; realizedPnl: number; score: number; events?: { type: string; price: number }[]; hitTargets: number[]; openedAt: string; closedAt?: string };
type DisplayCurrency = 'USD' | 'INR' | 'EUR' | 'GBP' | 'CAD' | 'AUD' | 'JPY';
type TradingSettingsDraft = { minSignalScore: number; riskPerTrade: number; maxPositionNotional: number; maxOpenTrades: number };

type Portfolio = { initialCapital: number; cash: number; realizedPnl: number; unrealizedPnl: number; equity: number; fees: number; paused: boolean; settings: { autoTrading: boolean; riskPerTrade: number; minSignalScore: number; maxPositionNotional?: number; maxOpenTrades?: number; displayCurrency?: DisplayCurrency }; outcomeCounts?: OutcomeCounts; activeTrades: Trade[] };
const sortScannerRows = (items: Row[]) => [...items].sort((a, b) => b.score - a.score || b.quoteVolume - a.quoteVolume || a.symbol.localeCompare(b.symbol));
const currencies: DisplayCurrency[] = ['USD', 'INR', 'EUR', 'GBP', 'CAD', 'AUD', 'JPY'];
const CurrencyContext = createContext<{ currency: DisplayCurrency; rate: number | null }>({ currency: 'USD', rate: 1 });
function useMoney() { const { currency, rate } = useContext(CurrencyContext); return (value = 0) => rate === null ? '--' : new Intl.NumberFormat('en-US', { style: 'currency', currency, minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value * rate); }
const fmtPrice = (n = 0) => n >= 1000 ? n.toLocaleString('en-US', { maximumFractionDigits: 2 }) : n >= 1 ? n.toFixed(3) : n.toPrecision(4);

const pageRoutes = {
  'Overview': '#/overview',
  'Stocks': '#/stocks',
  'Market scanner': '#/market-scanner',
  'Live trades': '#/live-trades',
  'Trade history': '#/trade-history',
  'Settings': '#/settings',
} as const;
type Page = keyof typeof pageRoutes;

function readPage(): Page {
  if (window.location.hash.startsWith('#/stocks/')) return 'Stocks';
  const pages = Object.keys(pageRoutes) as Page[];
  return pages.find(page => pageRoutes[page] === window.location.hash) ?? 'Overview';
}

function subscribeToNavigation(update: () => void) {
  window.addEventListener('hashchange', update);
  return () => window.removeEventListener('hashchange', update);
}

function setPage(page: Page) {
  if (readPage() !== page) window.location.hash = pageRoutes[page];
}

function App() {
  const page = useSyncExternalStore(subscribeToNavigation, readPage);
  return page === 'Stocks' ? <StockScanner/> : <CryptoWorkspace page={page}/>;
}

function CryptoWorkspace({ page }: { page: Exclude<Page, 'Stocks'> }) {
  const [rows, setRows] = useState<Row[]>([]); const [portfolio, setPortfolio] = useState<Portfolio | null>(null); const [trades, setTrades] = useState<Trade[]>([]); const [selected, setSelected] = useState('BTCUSDT'); const [interval, setChartInterval] = useState('15m'); const [status, setStatus] = useState<any>({ status: 'connecting' }); const [settingsOpen, setSettingsOpen] = useState(false); const [scannerSearchOpen, setScannerSearchOpen] = useState(false); const [scannerSearch, setScannerSearch] = useState(''); const [loading, setLoading] = useState(true);
  useEffect(() => {
    if (page !== 'Settings') setSettingsOpen(false);
  }, [page]);
  const [settingsDraft, setSettingsDraft] = useState<TradingSettingsDraft>({ minSignalScore: 85, riskPerTrade: 1, maxPositionNotional: 100, maxOpenTrades: 20 });
  const scannerSearchRef = useRef<HTMLDivElement>(null);
  const [displayCurrency, setDisplayCurrency] = useState<DisplayCurrency>('USD'); const [fxRate, setFxRate] = useState<number | null>(1); const [fxDate, setFxDate] = useState(''); const [fxError, setFxError] = useState(false); const formatMoney = (value = 0) => fxRate === null ? '--' : new Intl.NumberFormat('en-US', { style: 'currency', currency: displayCurrency, minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value * fxRate);
  const knownTradeIds = useRef<Set<string> | null>(null);
  const { bell, popups, announceNotification, announceOpenedTrade, pushToast } = useTradeNotifications(API + '/notifications');
  const announceTrade = (trade: Partial<Trade>) => {
    const id = 'opened:' + (trade._id ?? trade.symbol + '-' + trade.openedAt);
    announceOpenedTrade(id, 'Paper trade executed: ' +
      (trade.symbol?.replace('USDT', '/USDT') ?? 'position') + ' ' + (trade.direction ?? '') + ' | ' + formatDateTime(trade.openedAt));
  };
  const refresh = async () => { try { const [s, p, t] = await Promise.all([fetch(`${API}/market/scanner`).then(r => r.json()), fetch(`${API}/portfolio`).then(r => r.json()), fetch(`${API}/trades`).then(r => r.json())]); const active: Trade[] = p.activeTrades ?? []; if (knownTradeIds.current === null) knownTradeIds.current = new Set(active.map(trade => trade._id)); else { for (const trade of active) if (!knownTradeIds.current.has(trade._id)) announceTrade(trade); for (const trade of active) knownTradeIds.current.add(trade._id); } setRows(sortScannerRows(s.data ?? [])); setStatus(s.status ?? { status: 'unknown' }); setPortfolio(p); setTrades(t.data ?? []); if (currencies.includes(p.settings?.displayCurrency)) setDisplayCurrency(p.settings.displayCurrency); } catch { setStatus({ status: 'offline' }); } finally { setLoading(false); } };
  useEffect(() => {
    void refresh(); const timer = setInterval(() => void refresh(), 20_000); const socket = io({ closeOnBeforeunload: true }); socket.on('connect', () => { void refresh(); }); socket.on('scanner:analysis:update', (item: Row) => setRows(old => sortScannerRows([...old.filter(x => x.symbol !== item.symbol), item]))); socket.on('market:connection:status', setStatus); socket.on('trade:updated', updateTradeFromStream); socket.on('trade:target:hit', updateTradeFromStream); socket.on('trade:opened', (trade: Trade) => { announceTrade(trade); if (trade._id) knownTradeIds.current?.add(trade._id); void refresh(); }); socket.on('notification:new', (notification: UiNotification) => announceNotification(notification)); return () => { clearInterval(timer); socket.disconnect(); }; }, []);
  useEffect(() => { if (!settingsOpen || !portfolio) return; setSettingsDraft({ minSignalScore: Number(portfolio.settings.minSignalScore ?? 85), riskPerTrade: Number(portfolio.settings.riskPerTrade ?? 1), maxPositionNotional: Number(portfolio.settings.maxPositionNotional ?? 100), maxOpenTrades: Number(portfolio.settings.maxOpenTrades ?? 20) }); }, [settingsOpen, portfolio?.settings.minSignalScore, portfolio?.settings.riskPerTrade, portfolio?.settings.maxPositionNotional, portfolio?.settings.maxOpenTrades]);
  useEffect(() => { if (!scannerSearchOpen) return; const closeOnOutsideClick = (event: MouseEvent) => { if (!scannerSearchRef.current?.contains(event.target as Node)) { setScannerSearchOpen(false); setScannerSearch(''); } }; document.addEventListener('click', closeOnOutsideClick); return () => document.removeEventListener('click', closeOnOutsideClick); }, [scannerSearchOpen]);
  useEffect(() => { let cancelled = false; if (displayCurrency === 'USD') { setFxRate(1); setFxDate(new Date().toISOString().slice(0, 10)); setFxError(false); return; } setFxRate(null); fetch(`${API}/market/fx/${displayCurrency}`).then(async response => { if (!response.ok) throw new Error('FX rate unavailable'); return response.json(); }).then(data => { if (cancelled) return; setFxRate(Number(data.rate)); setFxDate(String(data.date ?? '')); setFxError(false); }).catch(() => { if (cancelled) return; setFxRate(null); setFxError(true); }); return () => { cancelled = true; }; }, [displayCurrency]);
  const activeTrades = portfolio?.activeTrades ?? [];
  const updateTradeFromStream = (trade: Trade) => {
    setPortfolio(current => current ? { ...current, activeTrades: trade.status === 'CLOSED' ? current.activeTrades.filter(item => item._id !== trade._id) : current.activeTrades.some(item => item._id === trade._id) ? current.activeTrades.map(item => item._id === trade._id ? trade : item) : [trade, ...current.activeTrades] } : current);
    setTrades(current => current.some(item => item._id === trade._id) ? current.map(item => item._id === trade._id ? trade : item) : [trade, ...current].slice(0, 200));
  };
  const visibleScannerRows = sortScannerRows(rows.filter(row => row.symbol.toLowerCase().includes(scannerSearch.trim().toLowerCase().replace(/[^a-z0-9]/g, ''))));
  const dashboardScannerRows: (Row | null)[] = rows.length ? (scannerSearch && !visibleScannerRows.length ? [null] : (scannerSearch ? visibleScannerRows : sortScannerRows(rows)).slice(0, 8)) : Array.from({ length: 5 }, () => null);
  const outcomeCounts = portfolio?.outcomeCounts ?? { totalOrders: 0, t1Hits: 0, t2Hits: 0, stopLossHits: 0 };
  const selectedRow = rows.find(r => r.symbol === selected);
  const chartSymbol = selected;
  const stats = useMemo(() => { const closed = trades.filter(t => t.status === 'CLOSED'); const wins = closed.filter(t => t.realizedPnl > 0).length; return { closed: closed.length, wins, winRate: closed.length ? wins / closed.length * 100 : 0 }; }, [trades]);
  const toggleAuto = async () => { if (!portfolio) return; try { const next = !portfolio.settings.autoTrading; await fetch(`${API}/settings`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ autoTrading: next }) }); await refresh(); pushToast(next ? 'Auto paper trading enabled' : 'Auto paper trading disabled'); } catch { pushToast('Could not save settings'); } };
  const saveTradingSettings = async () => { if (settingsDraft.minSignalScore < 50 || settingsDraft.minSignalScore > 100 || !Number.isInteger(settingsDraft.minSignalScore)) { pushToast('Minimum score must be a whole number from 50 to 100'); return; } if (settingsDraft.riskPerTrade < 0.1 || settingsDraft.riskPerTrade > 5) { pushToast('Risk per trade must be between 0.1% and 5%'); return; } if (settingsDraft.maxPositionNotional < 0.01 || settingsDraft.maxPositionNotional > 100) { pushToast('Maximum position size must be from 0.01 to 100 USDT'); return; } if (!Number.isSafeInteger(settingsDraft.maxOpenTrades) || settingsDraft.maxOpenTrades < 1) { pushToast('Maximum open trades must be a positive whole number'); return; } try { const response = await fetch(`${API}/settings`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(settingsDraft) }); if (!response.ok) throw new Error('Could not save trading settings'); const result = await response.json(); setPortfolio(current => current ? { ...current, settings: { ...current.settings, ...result.settings } } : current); setSettingsOpen(false); pushToast('Trading settings saved'); } catch { pushToast('Could not save trading settings'); } };
  const togglePause = async () => { const action = portfolio?.paused ? 'start' : 'pause'; await fetch(`${API}/settings/trading/${action}`, { method: 'POST' }); await refresh(); pushToast(action === 'pause' ? 'New entries paused' : 'New entries resumed'); };
  const closeTrade = async (id: string) => { await fetch(`${API}/trades/${id}/close`, { method: 'POST' }); await refresh(); pushToast('Paper position closed'); };
  const changeCurrency = async (currency: DisplayCurrency) => { try { const response = await fetch(`${API}/settings`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ displayCurrency: currency }) }); if (!response.ok) throw new Error('Could not save currency'); setDisplayCurrency(currency); if (portfolio) setPortfolio({ ...portfolio, settings: { ...portfolio.settings, displayCurrency: currency } }); pushToast(`Display currency changed to ${currency}`); } catch { pushToast('Could not save display currency'); } };
  return <CurrencyContext.Provider value={{ currency: displayCurrency, rate: fxRate }}><div className="app-shell">
    <WorkspaceSidebar market="crypto" page={page} risk={`${portfolio?.settings.riskPerTrade ?? 1}%`} navigate={name=>{setPage(name); if(name==='Settings') setSettingsOpen(true);}}/>
    <main className="main"><header className="topbar"><div className="crumb"><span>Workspace</span><b>/</b><strong>{page}</strong></div><div className="top-actions"><a className="market-switch" href="#/stocks"><BarChart3 size={14}/>Stocks</a><div className={`market-pill ${status.status === 'connected' ? '' : 'warning'}`}><i className="pulse-dot"/>{status.status === 'connected' ? 'Market live' : status.status === 'stale' ? 'Data stale' : status.status === 'offline' ? 'API offline' : 'Connecting'}</div><span className="top-divider"/>{bell}<button className="icon-btn" onClick={() => { setPage('Settings'); setSettingsOpen(true); }} title="Settings"><Settings size={17}/></button></div></header>
      <div className="content"><div className="welcome-row"><div><div className="eyebrow"><span className="eyebrow-line"/> LIVE MARKET INTELLIGENCE</div><h1>{page === 'Overview' ? 'Market overview' : page}</h1><p className="subtitle">Your rules based crypto workspace <span className="bullet"> | </span> <span className="utc">{new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false })} IST</span></p></div><div className="welcome-actions"><button className="button secondary" onClick={togglePause}>{portfolio?.paused ? 'Resume entries' : 'Pause entries'}</button><button className={`button ${portfolio?.settings.autoTrading ? 'auto-on' : 'primary'}`} onClick={toggleAuto}><Sparkles size={15}/>{portfolio?.settings.autoTrading ? 'Auto trading on' : 'Enable auto trading'}</button></div></div>
        {page === 'Overview' && <><div className="metrics-grid">
          <Metric title="Account equity" value={formatMoney(portfolio?.equity)} sub={`${formatMoney(portfolio?.initialCapital)} initial capital`} icon={<Wallet size={16}/>} accent="blue"/>
          <Metric title="Realized P&L" value={formatMoney(portfolio?.realizedPnl)} sub={`${stats.closed} closed trades`} icon={<BarChart3 size={16}/>} positive={(portfolio?.realizedPnl ?? 0) >= 0}/>
          <Metric title="Unrealized P&L" value={formatMoney(portfolio?.unrealizedPnl)} sub={`${activeTrades.length} active positions`} icon={<Activity size={16}/>} positive={(portfolio?.unrealizedPnl ?? 0) >= 0}/>
          <Metric title="Win rate" value={`${stats.winRate.toFixed(1)}%`} sub={`${stats.wins} wins  |  ${stats.closed - stats.wins} losses`} icon={<Sparkles size={16}/>} accent="purple"/>
        </div>
        <div className="dashboard-grid"><ChartPanel><div className="panel-header"><div><h2>Market chart</h2><p>Live exchange candles  |  {selectedRow?.symbol.replace('USDT', '/USDT') ?? selected.replace('USDT','/USDT')}</p></div><div className="chart-tools"><ChartCoinSearch selected={selected} symbols={rows.map(row => row.symbol)} api={API} onSelect={setSelected}/><div className="intervals">{['5m','15m','1h','4h','1d'].map(x => <button key={x} className={interval === x ? 'chosen' : ''} onClick={() => setChartInterval(x)}>{x}</button>)}</div><button className="icon-btn"><SlidersHorizontal size={15}/></button></div></div>
          <MarketChart key={chartSymbol + interval} symbol={chartSymbol} interval={interval} api={API}/></ChartPanel>
          <section className="panel scanner-panel"><div className="panel-header"><div><h2>Market scanner</h2><p>{scannerSearch ? `${visibleScannerRows.length} matching assets` : 'Top 200 USDT spot pairs by 24h volume'}</p></div><div className={`scanner-search-control ${scannerSearchOpen ? 'is-open' : ''}`} ref={scannerSearchRef}>{scannerSearchOpen ? <input className="scanner-search-input" type="search" aria-label="Search assets" placeholder="Search assets" value={scannerSearch} autoFocus onChange={event => setScannerSearch(event.target.value)} onKeyDown={event => { if (event.key === 'Escape') { setScannerSearch(''); setScannerSearchOpen(false); } }}/> : <button className="icon-btn" type="button" title="Search assets" aria-label="Search assets" aria-expanded={scannerSearchOpen} onClick={event => { event.stopPropagation(); setScannerSearchOpen(true); }}><Search size={16}/></button>}</div></div><div className="scanner-table-wrap"><table><thead><tr><th>ASSET</th><th>PRICE</th><th>24H</th><th>TREND</th><th>SCORE</th></tr></thead><tbody>{dashboardScannerRows.map((r, i) => <tr key={r?.symbol ?? i} onClick={() => r && setSelected(r.symbol)} className={selected === r?.symbol ? 'selected-row' : ''}>{r ? <><td><div className="asset-cell"><Coin symbol={r.symbol}/><div><b>{r.symbol.replace('USDT','')}</b><small>/ USDT</small></div></div></td><td className="price-cell">${fmtPrice(r.price)}</td><td className={r.change24h >= 0 ? 'gain' : 'loss'}>{r.change24h >= 0 ? '+' : ''}{r.change24h.toFixed(2)}%</td><td><span className={`trend-tag ${r.trend.toLowerCase()}`}>{r.trend}</span></td><td><Score score={r.score}/></td></> : <td colSpan={5} className="loading-row">{scannerSearch ? 'No matching assets.' : loading ? <span className="skeleton"/> : 'Waiting for market snapshot...'}</td>}</tr>)}</tbody></table></div><button className="text-link" onClick={() => setPage('Market scanner')}>View all markets <span>&gt;</span></button></section></div>
        <div className="bottom-grid"><section className="panel trades-panel"><div className="panel-header"><div><h2>Active paper trades <span className="count-chip">{activeTrades.length}</span></h2><p>Positions monitored by the server</p></div><button className="text-link" onClick={() => setPage('Live trades')}>All trades <span>&gt;</span></button></div>{activeTrades.length ? <div className="active-list">{activeTrades.slice(0,3).map(t => <TradeCard key={t._id} trade={t} onClose={() => closeTrade(t._id)}/>)}</div> : <div className="empty-state"><div className="empty-icon"><CandlestickChart size={19}/></div><b>No active positions</b><span>Qualified setups appear here when paper trading is enabled.</span></div>}</section>
          <section className="panel signal-panel"><div className="panel-header"><div><h2>Latest setups</h2><p>Confluence score is not a win probability</p></div><span className="live-indicator"><i/> SCANNING</span></div><div className="signal-list">{rows.filter(r => r.recommendation !== 'WAIT').slice(0,4).map(r => <div className="signal-row" key={r.symbol}><Coin symbol={r.symbol}/><div className="signal-info"><b>{r.symbol.replace('USDT','')}/USDT <span className={r.recommendation === 'LONG' ? 'gain' : 'loss'}>{r.recommendation}</span></b><small>{r.trend.toLowerCase()} trend  |  RSI {r.rsi.toFixed(0)}</small></div><Score score={r.score}/></div>)}{!rows.some(r => r.recommendation !== 'WAIT') && <div className="empty-state compact"><div className="empty-icon"><Sparkles size={17}/></div><b>No confirmed setup</b><span>The scanner only shows rule qualified conditions.</span></div>}</div><div className="signal-foot"><ShieldCheck size={14}/>Every position is simulated. No profitability guarantee.</div></section></div>
        <OutcomePanel outcomeCounts={outcomeCounts}/>
        </>}
        {page === 'Market scanner' && <ScannerPage rows={rows} selected={selected} onSelect={setSelected} loading={loading}/>}
        {page === 'Live trades' && <LiveTradesPage trades={activeTrades} loaded={portfolio !== null} onClose={closeTrade}/>}
        {page === 'Trade history' && <HistoryPage trades={trades}/>}
        {page === 'Settings' && <section className="panel page-panel"><div className="panel-header"><div><h2>Paper trading settings</h2><p>Current local account configuration</p></div><button className="button secondary" onClick={() => setSettingsOpen(true)}>Edit settings</button></div><div className="settings-overview-grid"><div className="settings-summary-card"><span>Auto entries</span><b className={portfolio?.settings.autoTrading ? 'summary-on' : 'summary-off'}>{portfolio?.settings.autoTrading ? 'Enabled' : 'Disabled'}</b><small>Rule-qualified paper trades</small></div><div className="settings-summary-card"><span>Entry status</span><b>{portfolio?.paused ? 'Paused' : 'Running'}</b><small>{portfolio?.paused ? 'New entries are paused' : 'New entries are allowed'}</small></div><div className="settings-summary-card"><span>Risk per trade</span><b>{portfolio?.settings.riskPerTrade ?? 1}%</b><small>Of current account equity</small></div><div className="settings-summary-card"><span>Minimum confluence score</span><b>{portfolio?.settings.minSignalScore ?? 85}<small className="summary-unit">/100</small></b><small>Required setup score</small></div><div className="settings-summary-card"><span>Maximum open trades</span><b>{portfolio?.settings.maxOpenTrades ?? 20}</b><small>Concurrent positions allowed</small></div><div className="settings-summary-card"><span>Maximum position size</span><b>{formatMoney(Number(portfolio?.settings.maxPositionNotional ?? 100))}</b><small>Per trade Ã‚Â· capped at 100 USDT</small></div><div className="settings-summary-card"><span>Display currency</span><b>{displayCurrency}</b><small>{fxError ? 'FX reference unavailable' : `Rates dated ${fxDate || 'Loading'}`}</small></div>{fxError && <div className="settings-rate-warning">Reference rate unavailable; converted amounts are hidden until rates load.</div>}</div></section>}
        <footer className="footer"><span>Crypto Intelligence <span className="bullet"> | </span> Paper trading only</span><span>Data by Binance public market data <span className="bullet"> | </span> {status.lastUpdate ? `Updated ${new Date(status.lastUpdate).toLocaleTimeString()}` : 'Awaiting data'}</span></footer>
      </div>
    </main>
    {settingsOpen && <div className="modal-backdrop" onMouseDown={e => e.target === e.currentTarget && setSettingsOpen(false)}><div className="settings-modal"><div className="panel-header"><div><h2>Trading controls</h2><p>Local paper account configuration</p></div><button className="icon-btn" onClick={() => setSettingsOpen(false)}><X size={18}/></button></div><div className="settings-warning"><ShieldCheck size={17}/><span>Paper mode only. This app has no exchange order credentials.</span></div><div className="setting-line"><div><b>Automated paper entries</b><small>Open positions when all configured rules pass.</small></div><button className={`toggle ${portfolio?.settings.autoTrading ? 'on' : ''}`} onClick={toggleAuto}><i/></button></div><div className="setting-line"><div><b>Pause new entries</b><small>Existing positions continue to be monitored.</small></div><button className={`toggle ${portfolio?.paused ? 'on' : ''}`} onClick={togglePause}><i/></button></div><label className="setting-edit"><span><b>Minimum confluence score</b><small>Whole number from 50 to 100</small></span><input type="number" min="50" max="100" step="1" value={settingsDraft.minSignalScore} onChange={event => setSettingsDraft(current => ({ ...current, minSignalScore: Number(event.target.value) }))}/></label><label className="setting-edit"><span><b>Risk per trade</b><small>0.1% to 5% of equity</small></span><input type="number" min="0.1" max="5" step="0.1" value={settingsDraft.riskPerTrade} onChange={event => setSettingsDraft(current => ({ ...current, riskPerTrade: Number(event.target.value) }))}/></label><label className="setting-edit"><span><b>Maximum position size ({displayCurrency})</b><small>Up to {formatMoney(100)} per trade</small></span><input type="number" min={0.01 * (fxRate ?? 1)} max={100 * (fxRate ?? 1)} step="0.01" value={(settingsDraft.maxPositionNotional * (fxRate ?? 1)).toFixed(2)} disabled={fxRate === null} onChange={event => setSettingsDraft(current => ({ ...current, maxPositionNotional: Number(event.target.value) / (fxRate ?? 1) }))}/></label><label className="setting-edit"><span><b>Maximum open trades</b><small>Positive whole number; available paper balance also applies</small></span><input type="number" min="1" step="1" value={settingsDraft.maxOpenTrades} onChange={event => setSettingsDraft(current => ({ ...current, maxOpenTrades: Number(event.target.value) }))}/></label><label className="currency-setting"><span><b>Display currency</b><small>Portfolio and P&amp;L amounts</small></span><select value={displayCurrency} onChange={event => void changeCurrency(event.target.value as DisplayCurrency)}>{currencies.map(currency => <option key={currency} value={currency}>{currency}</option>)}</select></label><div className="settings-note">USDT market prices and trade levels remain in USDT. Portfolio amounts use daily reference FX rates{fxDate ? ` (latest: ${fxDate})` : ''}.{fxError ? ' The current reference rate could not be loaded.' : ''} Settings are stored in MongoDB.</div><button className="button primary full" onClick={() => void saveTradingSettings()}>Save changes</button></div></div>}
    {popups}
  </div></CurrencyContext.Provider>;
}

const marketTrends = ['Bullish', 'Bearish', 'Sideways'] as const;

function MarketTrendSummary({ rows, loading }: { rows: Row[]; loading: boolean }) {
  const groups = marketTrends.map(label => ({
    label,
    count: rows.filter(row => row.trend === label.toUpperCase()).length,
  }));
  const total = groups.reduce((sum, group) => sum + group.count, 0);
  const largest = Math.max(...groups.map(group => group.count));
  const leaders = groups.filter(group => group.count === largest);
  const prevailing = leaders.length === 1 ? leaders[0].label : 'Mixed';

  return <section className="market-breadth" aria-label="Market trend summary">
    <div className="market-breadth-heading">
      <h3>Market trend {total > 0 && <span className={'trend-tag ' + prevailing.toLowerCase()}>{prevailing}</span>}</h3>
      <small>{total ? total + ' classified pairs' : loading ? 'Loading scanner data…' : 'No classified pairs'}</small>
    </div>
    <div className="market-breadth-bar" aria-hidden="true">{groups.map(({ label, count }) =>
      <i key={label} className={label.toLowerCase()} style={{ flexGrow: count }}/>
    )}</div>
    <dl>{groups.map(({ label, count }) => <div key={label}>
      <dt>{label}</dt><dd>{total ? (count / total * 100).toFixed(1) + '%' : '—'}</dd>
    </div>)}</dl>
  </section>;
}

function ScannerPage({ rows, selected, onSelect, loading }: { rows: Row[]; selected: string; onSelect: (symbol: string) => void; loading: boolean }) {
  const [searchOpen, setSearchOpen] = useState(false);
  const [search, setSearch] = useState('');
  const searchRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!searchOpen) return;
    const closeOnOutsideClick = (event: MouseEvent) => {
      if (!searchRef.current?.contains(event.target as Node)) { setSearchOpen(false); setSearch(''); }
    };
    document.addEventListener('click', closeOnOutsideClick);
    return () => document.removeEventListener('click', closeOnOutsideClick);
  }, [searchOpen]);
  const query = search.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
  const visibleRows = sortScannerRows(rows.filter(row => row.symbol.toLowerCase().includes(query)));
  return <section className="panel page-panel"><div className="panel-header"><div><h2>Watchlist scanner</h2><p>{query ? `${visibleRows.length} matching assets · sorted by score, highest first` : 'Top 200 liquid USDT spot pairs, sorted by score, highest first'}</p></div><div className={`scanner-search-control ${searchOpen ? 'is-open' : ''}`} ref={searchRef}>{searchOpen ? <input className="scanner-search-input" type="search" aria-label="Search assets" placeholder="Search assets" value={search} autoFocus onChange={event => setSearch(event.target.value)} onKeyDown={event => { if (event.key === 'Escape') { setSearch(''); setSearchOpen(false); } }}/> : <button className="icon-btn" type="button" title="Search assets" aria-label="Search assets" aria-expanded={searchOpen} onClick={event => { event.stopPropagation(); setSearchOpen(true); }}><Search size={16}/></button>}</div><span className="market-pill"><i className="pulse-dot"/>Public data</span></div>
    <MarketTrendSummary rows={rows} loading={loading}/>
    <div className="full-table-wrap"><table><thead><tr><th>PAIR</th><th>PRICE</th><th>24H CHANGE</th><th>QUOTE VOL</th><th>TREND</th><th>RSI 14</th><th>EMA 20 / 50</th><th>SCORE ↓</th><th>RULE</th></tr></thead><tbody>{visibleRows.map(r => <tr key={r.symbol} className={selected === r.symbol ? 'selected-row' : ''} onClick={() => onSelect(r.symbol)}><td><b>{r.symbol.replace('USDT','')}/USDT</b></td><td>{fmtPrice(r.price)} USDT</td><td className={r.change24h >= 0 ? 'gain' : 'loss'}>{r.change24h >= 0 ? '+' : ''}{r.change24h.toFixed(2)}%</td><td>{r.quoteVolume.toLocaleString('en-US', { maximumFractionDigits: 0 })} USDT</td><td><span className={`trend-tag ${r.trend.toLowerCase()}`}>{r.trend}</span></td><td>{r.rsi.toFixed(1)}</td><td>{fmtPrice(r.ema20)} / {fmtPrice(r.ema50)}</td><td><Score score={r.score}/></td><td><span className={r.recommendation === 'LONG' ? 'gain' : r.recommendation === 'SHORT' ? 'loss' : 'muted'}>{r.recommendation}</span></td></tr>)}{!visibleRows.length && <tr><td colSpan={9} className="loading-row">{loading ? 'Loading live market snapshots...' : query ? 'No matching assets.' : 'No market data. Check system status.'}</td></tr>}</tbody></table></div><div className="table-note">Confluence score is rule-based and is not a probability of profit. Unfinished candles are excluded from indicators.</div></section>;
}
const LivePosition = memo(function LivePosition({ trade, quote, status, onClose }: {
  trade: Trade; quote?: PositionQuote; status: string; onClose: (id: string) => void;
}) {
  return <TradeCard trade={trade} quote={quote} quoteStatus={status} onClose={() => onClose(trade._id)}/>;
});

function LiveTradesPage({ trades, loaded, onClose }: { trades: Trade[]; loaded: boolean; onClose: (id: string) => void }) {
  const money = useMoney();
  const { quotes, connected, now } = usePositionQuotes(trades.map(trade => trade.symbol));
  const positions = trades.map(trade => {
      const last = quotes[trade.symbol];
      const quote = last && last.time >= Date.parse(trade.openedAt) &&
        (connected.has(trade.symbol) || now - last.time <= 5000) ? last : undefined;
      let status = 'Server snapshot';
      if (quote) {
        status = connected.has(trade.symbol) ? 'Live' : 'Reconnecting';
        if (status === 'Live' && now - quote.time > 5000) status = 'Last trade';
      }
      return { trade, quote, status };
  });
  const total = positions.reduce((sum, { trade, quote }) => sum + unrealizedAt(trade, quote?.price ?? trade.currentPrice), 0);
  return <LivePositionsPanel count={trades.length} total={loaded ? total : undefined} money={money} description="Prices from Binance spot trades.">
    {trades.length ? <div className="active-list">{positions.map(({ trade, quote, status }) =>
      <LivePosition key={trade._id} trade={trade} quote={quote} status={status} onClose={onClose}/>
    )}</div> : <div className="empty-state"><div className="empty-icon"><CandlestickChart size={19}/></div><b>No active positions</b><span>Eligible rule-based setups appear when auto entry is enabled.</span></div>}
  </LivePositionsPanel>;
}


function HistoryPage({ trades }: { trades: Trade[] }) {
  const money = useMoney();
  const latestClose = trades.reduce((latest, t) => t.closedAt && t.closedAt > latest ? t.closedAt : latest, '');
  return <TradeHistoryPage<Trade> endpoint={API + '/trades/history'} revision={latestClose} assetHeading="Pair" detailHeading="Score" row={t => {
    const events = t.events ?? [];
    return {
      asset: <b>{t.symbol.replace('USDT','')}/USDT</b>, detail: t.score + '/100',
      t1: t.hitTargets?.includes(1) || events.some(e => e.type === 'TARGET_1_HIT'),
      t2: t.hitTargets?.includes(2) || events.some(e => e.type === 'TARGET_2_HIT'),
      stop: events.some(e => e.type === 'STOP_LOSS_HIT' || e.type === 'STOP_LOSS_2_HIT'),
      entry: fmtPrice(t.entry) + ' USDT', exit: events.length ? fmtPrice(events[events.length - 1].price) + ' USDT' : '--',
      pnl: money(t.realizedPnl),
    };
  }}/>;
}
function Coin({ symbol }: { symbol: string }) { const s = symbol.replace('USDT',''); return <div className={`coin coin-${s.toLowerCase()}`}>{s.slice(0,1)}</div>; }
function Score({ score }: { score: number }) { return <div className="score-cell"><div className="score-track"><i style={{ width: `${score}%` }}/></div><b>{score}</b></div>; }
function TradeCard({ trade, onClose, quote, quoteStatus }: { trade: Trade; onClose: () => void; quote?: PositionQuote; quoteStatus?: string }) {
  const money = useMoney();
  const value = trade.entry * trade.quantity;
  const price = quote?.price ?? trade.currentPrice;
  return <PositionCard trade={trade} name={trade.symbol.replace('USDT','') + '/USDT'} icon={<Coin symbol={trade.symbol}/>}
    price={price} priceLabel={quote?.text ?? fmtPrice(price)} formatPrice={fmtPrice} unit="USDT" money={money}
    live={Boolean(quoteStatus)} quoteStatus={quoteStatus} quoteTime={quote && new Date(quote.time).toISOString()} onClose={onClose}
    positionValue={<>{value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USDT <small className="position-value-converted">({money(value)})</small></>}/>;
}
export default App;
