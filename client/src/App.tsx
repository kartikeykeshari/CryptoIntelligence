import { createContext, memo, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { usePositionQuotes, type PositionQuote } from './usePositionQuotes';
import type { ReactNode } from 'react';
import { Activity, ArrowDownRight, ArrowUpRight, BarChart3, Bell, CandlestickChart, ChevronDown, CircleHelp, Clock3, LayoutDashboard, Menu, Search, Settings, ShieldCheck, SlidersHorizontal, Sparkles, Wallet, X } from 'lucide-react';
import { useNotificationPopups, type UiNotification, type Popup } from './NotificationPopups';
import { ChartCoinSearch } from './ChartCoinSearch';
import { ChartPanel, MarketChart } from './MarketChart';
import { io } from 'socket.io-client';

// const API = import.meta.env.VITE_API_URL ?? 'http://localhost:5000/api/v1';
// const API = `http://${window.location.hostname}:5000/api/v1`;
const API = '/api/v1';
type Row = { symbol: string; price: number; change24h: number; quoteVolume: number; rsi: number; ema20: number; ema50: number; atr: number; trend: string; score: number; recommendation: string; reasons: string[]; updatedAt: string };
type Trade = { _id: string; symbol: string; direction: string; status: string; entry: number; stop: number; stop2?: number; targets: number[]; quantity: number; remaining: number; currentPrice: number; realizedPnl: number; score: number; hitTargets: number[]; openedAt: string; closedAt?: string };
type DisplayCurrency = 'USD' | 'INR' | 'EUR' | 'GBP' | 'CAD' | 'AUD' | 'JPY';
type TradingSettingsDraft = { minSignalScore: number; riskPerTrade: number; maxPositionNotional: number; maxOpenTrades: number };
type OutcomeCounts = { totalOrders: number; t1Hits: number; t2Hits: number; t3Hits: number; sl1Hits?: number; sl2Hits?: number; stopLossHits: number };
type Portfolio = { initialCapital: number; cash: number; realizedPnl: number; unrealizedPnl: number; equity: number; fees: number; paused: boolean; settings: { autoTrading: boolean; riskPerTrade: number; minSignalScore: number; maxPositionNotional?: number; maxOpenTrades?: number; displayCurrency?: DisplayCurrency }; outcomeCounts?: OutcomeCounts; activeTrades: Trade[] };
const sortScannerRows = (items: Row[]) => [...items].sort((a, b) => b.score - a.score || b.quoteVolume - a.quoteVolume || a.symbol.localeCompare(b.symbol));
const currencies: DisplayCurrency[] = ['USD', 'INR', 'EUR', 'GBP', 'CAD', 'AUD', 'JPY'];
const CurrencyContext = createContext<{ currency: DisplayCurrency; rate: number | null }>({ currency: 'USD', rate: 1 });
function useMoney() { const { currency, rate } = useContext(CurrencyContext); return (value = 0) => rate === null ? '--' : new Intl.NumberFormat('en-US', { style: 'currency', currency, minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value * rate); }
const fmtPrice = (n = 0) => n >= 1000 ? n.toLocaleString('en-US', { maximumFractionDigits: 2 }) : n >= 1 ? n.toFixed(3) : n.toPrecision(4);
const formatDateTime = (value?: string) => { if (!value || !Number.isFinite(new Date(value).getTime())) return '--'; return new Date(value).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }); };

const pageRoutes = {
  'Overview': '#/overview',
  'Market scanner': '#/market-scanner',
  'Live trades': '#/live-trades',
  'Trade history': '#/trade-history',
  'Settings': '#/settings',
} as const;
type Page = keyof typeof pageRoutes;

function readPage(): Page {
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
  const [rows, setRows] = useState<Row[]>([]); const [portfolio, setPortfolio] = useState<Portfolio | null>(null); const [trades, setTrades] = useState<Trade[]>([]); const [selected, setSelected] = useState('BTCUSDT'); const [interval, setChartInterval] = useState('15m'); const [status, setStatus] = useState<any>({ status: 'connecting' }); const [settingsOpen, setSettingsOpen] = useState(false); const [scannerSearchOpen, setScannerSearchOpen] = useState(false); const [scannerSearch, setScannerSearch] = useState(''); const [notificationOpen, setNotificationOpen] = useState(false); const [notifications, setNotifications] = useState<UiNotification[]>([]); const [notificationsLoading, setNotificationsLoading] = useState(false); const [loading, setLoading] = useState(true);
  useEffect(() => {
    if (page !== 'Settings') setSettingsOpen(false);
  }, [page]);
  const [settingsDraft, setSettingsDraft] = useState<TradingSettingsDraft>({ minSignalScore: 85, riskPerTrade: 1, maxPositionNotional: 100, maxOpenTrades: 20 });
  const scannerSearchRef = useRef<HTMLDivElement>(null);
  const [displayCurrency, setDisplayCurrency] = useState<DisplayCurrency>('USD'); const [fxRate, setFxRate] = useState<number | null>(1); const [fxDate, setFxDate] = useState(''); const [fxError, setFxError] = useState(false); const formatMoney = (value = 0) => fxRate === null ? '--' : new Intl.NumberFormat('en-US', { style: 'currency', currency: displayCurrency, minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value * fxRate);
  const knownTradeIds = useRef<Set<string> | null>(null);
  const shownIds = useRef(new Set<string>());
  const readRequests = useRef(new Set<string>());
  const messageNumber = useRef(0);
  const markRead = useCallback(async (notification: UiNotification) => {
    const id = notification._id;
    if (!id || notification.readAt || readRequests.current.has(id)) return;
    readRequests.current.add(id);
    try {
      const response = await fetch(API + '/notifications/' + id + '/read', { method: 'POST' });
      if (!response.ok) throw Error('Could not mark notification read');
      const readAt = new Date().toISOString();
      setNotifications(current => current.map(item => item._id === id ? { ...item, readAt } : item));
    } catch { readRequests.current.delete(id); }
  }, []);
  const onShown = useCallback((popup: Popup) => {
    if (popup.id.startsWith('ui:')) return;
    shownIds.current.add(popup.id);
    if (popup.notification) void markRead(popup.notification);
  }, [markRead]);
  const { enqueue, popups } = useNotificationPopups(onShown);
  const pushToast = (message: string) => enqueue({ id: 'ui:' + ++messageNumber.current, message });
  const rememberNotification = (notification: UiNotification) => { setNotifications(current => { const id = String(notification._id ?? notification.key ?? ''); if (!id || current.some(item => String(item._id ?? item.key ?? '') === id)) return current; return [notification, ...current].sort((a, b) => new Date(b.createdAt ?? 0).getTime() - new Date(a.createdAt ?? 0).getTime()).slice(0, 200); }); };
  const announceTrade = (trade: Partial<Trade>) => {
    const id = 'opened:' + (trade._id ?? trade.symbol + '-' + trade.openedAt);
    if (!shownIds.current.has(id)) enqueue({ id, message: 'Paper trade executed: ' +
      (trade.symbol?.replace('USDT', '/USDT') ?? 'position') + ' ' + (trade.direction ?? '') + ' | ' + formatDateTime(trade.openedAt) });
  };
  const announceNotification = (notification: UiNotification) => {
    if (!notification.message) return;
    rememberNotification(notification);
    const id = notification.type === 'TRADE_OPENED' && notification.tradeId
      ? 'opened:' + notification.tradeId : 'event:' + (notification.key ?? notification._id);
    if (shownIds.current.has(id)) { void markRead(notification); return; }
    const time = notification.type === 'TRADE_OPENED' ? ' | ' + formatDateTime(notification.createdAt) : '';
    enqueue({ id, message: notification.message + time, notification });
  };
  const refresh = async () => { try { const [s, p, t] = await Promise.all([fetch(`${API}/market/scanner`).then(r => r.json()), fetch(`${API}/portfolio`).then(r => r.json()), fetch(`${API}/trades`).then(r => r.json())]); const active: Trade[] = p.activeTrades ?? []; if (knownTradeIds.current === null) knownTradeIds.current = new Set(active.map(trade => trade._id)); else { for (const trade of active) if (!knownTradeIds.current.has(trade._id)) announceTrade(trade); for (const trade of active) knownTradeIds.current.add(trade._id); } setRows(sortScannerRows(s.data ?? [])); setStatus(s.status ?? { status: 'unknown' }); setPortfolio(p); setTrades(t.data ?? []); if (currencies.includes(p.settings?.displayCurrency)) setDisplayCurrency(p.settings.displayCurrency); } catch { setStatus({ status: 'offline' }); } finally { setLoading(false); } };
  useEffect(() => {
    const controller = new AbortController();
    let polling = false;
    async function pollNotifications() {
      if (polling || document.hidden) return;
      polling = true;
      try {
        const response = await fetch(API + '/notifications', { signal: controller.signal, cache: 'no-store' });
        if (!response.ok) return;
        const { data } = await response.json() as { data: UiNotification[] };
        if (!controller.signal.aborted) data.reverse().forEach(announceNotification);
      } catch { /* Retry on the next poll or reconnect. */ }
      finally { polling = false; }
    }
    void pollNotifications();
    const notificationTimer = window.setInterval(pollNotifications, 5000);
    document.addEventListener('visibilitychange', pollNotifications);
    void refresh(); const timer = setInterval(() => void refresh(), 20_000); const socket = io({ closeOnBeforeunload: true }); socket.on('connect', () => { void pollNotifications(); void refresh(); }); socket.on('scanner:analysis:update', (item: Row) => setRows(old => sortScannerRows([...old.filter(x => x.symbol !== item.symbol), item]))); socket.on('market:connection:status', setStatus); socket.on('trade:updated', updateTradeFromStream); socket.on('trade:target:hit', updateTradeFromStream); socket.on('trade:opened', (trade: Trade) => { announceTrade(trade); if (trade._id) knownTradeIds.current?.add(trade._id); void refresh(); }); socket.on('notification:new', (notification: UiNotification) => announceNotification(notification)); return () => { controller.abort(); clearInterval(notificationTimer); document.removeEventListener('visibilitychange', pollNotifications); clearInterval(timer); socket.disconnect(); }; }, []);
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
  const outcomeCounts = portfolio?.outcomeCounts ?? { totalOrders: 0, t1Hits: 0, t2Hits: 0, t3Hits: 0, stopLossHits: 0 };
  const selectedRow = rows.find(r => r.symbol === selected);
  const chartSymbol = selected;
  const stats = useMemo(() => { const closed = trades.filter(t => t.status === 'CLOSED'); const wins = closed.filter(t => t.realizedPnl > 0).length; return { closed: closed.length, wins, winRate: closed.length ? wins / closed.length * 100 : 0 }; }, [trades]);
  const toggleAuto = async () => { if (!portfolio) return; try { const next = !portfolio.settings.autoTrading; await fetch(`${API}/settings`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ autoTrading: next }) }); await refresh(); pushToast(next ? 'Auto paper trading enabled' : 'Auto paper trading disabled'); } catch { pushToast('Could not save settings'); } };
  const saveTradingSettings = async () => { if (settingsDraft.minSignalScore < 50 || settingsDraft.minSignalScore > 100 || !Number.isInteger(settingsDraft.minSignalScore)) { pushToast('Minimum score must be a whole number from 50 to 100'); return; } if (settingsDraft.riskPerTrade < 0.1 || settingsDraft.riskPerTrade > 5) { pushToast('Risk per trade must be between 0.1% and 5%'); return; } if (settingsDraft.maxPositionNotional < 0.01 || settingsDraft.maxPositionNotional > 100) { pushToast('Maximum position size must be from 0.01 to 100 USDT'); return; } if (!Number.isSafeInteger(settingsDraft.maxOpenTrades) || settingsDraft.maxOpenTrades < 1) { pushToast('Maximum open trades must be a positive whole number'); return; } try { const response = await fetch(`${API}/settings`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(settingsDraft) }); if (!response.ok) throw new Error('Could not save trading settings'); const result = await response.json(); setPortfolio(current => current ? { ...current, settings: { ...current.settings, ...result.settings } } : current); setSettingsOpen(false); pushToast('Trading settings saved'); } catch { pushToast('Could not save trading settings'); } };
  const togglePause = async () => { const action = portfolio?.paused ? 'start' : 'pause'; await fetch(`${API}/settings/trading/${action}`, { method: 'POST' }); await refresh(); pushToast(action === 'pause' ? 'New entries paused' : 'New entries resumed'); };
  const closeTrade = async (id: string) => { await fetch(`${API}/trades/${id}/close`, { method: 'POST' }); await refresh(); pushToast('Paper position closed'); };
  const toggleNotificationHistory = async () => { const opening = !notificationOpen; setNotificationOpen(opening); if (!opening) return; setNotificationsLoading(true); try { const response = await fetch(`${API}/notifications/history?limit=100`); if (!response.ok) throw new Error('Could not load notification history'); const body = await response.json(); setNotifications(current => { const merged = new Map([...current, ...(body.data ?? [])].map((item: UiNotification) => [String(item._id ?? item.key ?? ''), item])); return [...merged.values()].sort((a, b) => new Date(b.createdAt ?? 0).getTime() - new Date(a.createdAt ?? 0).getTime()).slice(0, 200); }); } catch { pushToast('Could not load notification history'); } finally { setNotificationsLoading(false); } };
  const nav = [{ name: 'Overview', icon: LayoutDashboard }, { name: 'Market scanner', icon: Activity }, { name: 'Live trades', icon: CandlestickChart }, { name: 'Trade history', icon: BarChart3 }] as const;
  const changeCurrency = async (currency: DisplayCurrency) => { try { const response = await fetch(`${API}/settings`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ displayCurrency: currency }) }); if (!response.ok) throw new Error('Could not save currency'); setDisplayCurrency(currency); if (portfolio) setPortfolio({ ...portfolio, settings: { ...portfolio.settings, displayCurrency: currency } }); pushToast(`Display currency changed to ${currency}`); } catch { pushToast('Could not save display currency'); } };
  return <CurrencyContext.Provider value={{ currency: displayCurrency, rate: fxRate }}><div className="app-shell">
    <aside className="sidebar"><div className="brand"><div className="brand-mark"><Activity size={19}/></div><div><b>crypto<span>intelligence</span></b><small>PAPER TERMINAL</small></div><button className="icon-btn mobile-menu"><Menu size={18}/></button></div>
      <div className="side-label">WORKSPACE</div><nav>{nav.map(({ name, icon: Icon }) => <button key={name} className={`nav-item ${page === name ? 'active' : ''}`} onClick={() => setPage(name)}><Icon size={17}/>{name}<span className="nav-chevron">&gt;</span></button>)}</nav>
      <div className="side-label tools-label">TOOLS</div><button className={`nav-item ${page === 'Settings' ? 'active' : ''}`} onClick={() => { setPage('Settings'); setSettingsOpen(true); }}><Settings size={17}/>Settings</button>
      <div className="sidebar-bottom"><div className="risk-card"><div className="risk-head"><ShieldCheck size={15}/> PAPER ENVIRONMENT</div><p>Simulation only. No real orders are sent.</p><div className="risk-line"><span>Risk per trade</span><b>{portfolio?.settings.riskPerTrade ?? 1}%</b></div></div><div className="user-row"><div className="avatar">CI</div><div><b>Local workspace</b><small>Single user</small></div><ChevronDown size={15} className="muted"/></div></div>
    </aside>
    <main className="main"><header className="topbar"><div className="crumb"><span>Workspace</span><b>/</b><strong>{page}</strong></div><div className="top-actions"><div className={`market-pill ${status.status === 'connected' ? '' : 'warning'}`}><i className="pulse-dot"/>{status.status === 'connected' ? 'Market live' : status.status === 'stale' ? 'Data stale' : status.status === 'offline' ? 'API offline' : 'Connecting'}</div><span className="top-divider"/><button className="icon-btn" title="Notifications" aria-label="Open notification history" aria-expanded={notificationOpen} onClick={() => void toggleNotificationHistory()}><Bell size={17}/>{notifications.some(item => !item.readAt) && <i className="notification-dot"/>}</button><button className="icon-btn" onClick={() => { setPage('Settings'); setSettingsOpen(true); }} title="Settings"><Settings size={17}/></button>{notificationOpen && <section className="notification-history" aria-label="Notification history"><div className="notification-history-head"><div><b>Notifications</b><small>Saved history with local time</small></div><button className="icon-btn" onClick={() => setNotificationOpen(false)} aria-label="Close notification history"><X size={16}/></button></div><div className="notification-history-list">{notificationsLoading ? <div className="notification-empty">Loading historyÃ¢â‚¬Â¦</div> : notifications.length ? notifications.map((item, index) => <article className="notification-entry" key={item._id ?? item.key ?? `${item.createdAt}-${index}`}><span className="notification-entry-icon"><Bell size={13}/></span><div><p>{item.message}</p><time>{formatDateTime(item.createdAt)} IST</time></div></article>) : <div className="notification-empty">No notifications saved yet.</div>}</div></section>}</div></header>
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

function Metric({ title, value, sub, icon, positive, accent }: { title: string; value?: string; sub: string; icon: ReactNode; positive?: boolean; accent?: string }) { return <div className="metric-card"><div className="metric-top"><span>{title}</span><i className={`metric-icon ${accent ?? (positive ? 'green-bg' : 'red-bg')}`}>{icon}</i></div><strong className={positive === undefined ? '' : positive ? 'gain' : 'loss'}>{value ?? '--'}</strong><small>{sub}</small><div className={`metric-spark ${accent ?? (positive ? 'spark-green' : 'spark-red')}`}><svg viewBox="0 0 140 30" preserveAspectRatio="none"><path d={positive === false ? 'M0 8 C20 3 27 14 45 12 S65 20 82 14 108 25 140 23' : 'M0 24 C18 22 22 8 39 13 S60 7 76 12 102 3 117 9 130 4 140 3'} fill="none" stroke="currentColor" strokeWidth="1.5"/></svg></div></div>; }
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
const quoteClock = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', second: '2-digit' });
const LivePosition = memo(function LivePosition({ trade, quote, status, onClose }: {
  trade: Trade; quote?: PositionQuote; status: string; onClose: (id: string) => void;
}) {
  return <TradeCard trade={trade} quote={quote} quoteStatus={status} onClose={() => onClose(trade._id)}/>;
});

function unrealizedAt(trade: Trade, price: number) {
  return (price - trade.entry) * trade.remaining * (trade.direction === 'LONG' ? 1 : -1);
}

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
  return <section className="panel page-panel">
    <div className="panel-header live-positions-header">
      <div><h2>Live paper positions <span className="count-chip">{trades.length} ACTIVE</span></h2><p>Prices from Binance spot trades.</p></div>
      <div className="trade-pnl"><small>Total unrealized P&amp;L</small><b className={loaded ? (total >= 0 ? 'gain' : 'loss') : ''}>{loaded ? money(total) : '--'}</b></div>
    </div>
    {trades.length ? <div className="active-list">{positions.map(({ trade, quote, status }) =>
      <LivePosition key={trade._id} trade={trade} quote={quote} status={status} onClose={onClose}/>
    )}</div> : <div className="empty-state"><div className="empty-icon"><CandlestickChart size={19}/></div><b>No active positions</b><span>Eligible rule-based setups appear when auto entry is enabled.</span></div>}
  </section>;
}
function OutcomePanel({ outcomeCounts, description = "Unique executed paper orders that reached each level" }: { outcomeCounts: OutcomeCounts; description?: string }) {
  return <section className="panel outcome-panel"><div className="panel-header"><div><h2>Trade outcome counts</h2><p>{description}</p></div><span className="count-chip">{outcomeCounts.totalOrders} TOTAL</span></div><div className="outcome-grid">{[['Executed', outcomeCounts.totalOrders], ['T1 hit', outcomeCounts.t1Hits], ['T2 hit', outcomeCounts.t2Hits], ['T3 hit', outcomeCounts.t3Hits], ['SL1 warning', outcomeCounts.sl1Hits ?? 0], ['SL2 exit', outcomeCounts.sl2Hits ?? 0], ...(outcomeCounts.stopLossHits > (outcomeCounts.sl2Hits ?? 0) ? [['Legacy SL', outcomeCounts.stopLossHits - (outcomeCounts.sl2Hits ?? 0)]] : [])].map(([label, count]) => { const n = Number(count); const rate = outcomeCounts.totalOrders ? n / outcomeCounts.totalOrders * 100 : 0; return <div className="outcome-item" key={String(label)}><span>{label}</span><b>{n} <small>/ {outcomeCounts.totalOrders}</small></b><i><em style={{ width: `${rate}%` }}/></i><small>{label === 'Executed' ? 'executed orders' : `${rate.toFixed(1)}% of orders`}</small></div>; })}</div></section>;
}

function HistoryPage({ trades }: { trades: Trade[] }) {
  const money = useMoney();
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const rangeError = Boolean(fromDate && toDate && fromDate > toDate);
  const key = fromDate + '/' + toDate;
  const [result, setResult] = useState<{ key: string; counts: OutcomeCounts; rows: Trade[] }>();
  const [failedKey, setFailedKey] = useState<string>();
  const latestClose = trades.reduce((latest, t) => t.closedAt && t.closedAt > latest ? t.closedAt : latest, '');
  useEffect(() => {
    if (rangeError) return;
    const controller = new AbortController();
    const params = new URLSearchParams();
    if (fromDate) params.set('from', fromDate);
    if (toDate) params.set('to', toDate);
    let pending = false;
    async function refreshHistory() {
      if (pending) return;
      pending = true;
      try {
        const response = await fetch(API + '/trades/history?' + params, { signal: controller.signal });
        if (!response.ok) throw Error('History unavailable');
        const body = await response.json();
        if (!controller.signal.aborted) {
          setResult({ key, counts: body.outcomeCounts, rows: body.data });
          setFailedKey(undefined);
        }
      } catch { if (!controller.signal.aborted) setFailedKey(key); }
      finally { pending = false; }
    }
    void refreshHistory();
    const timer = window.setInterval(refreshHistory, 20_000);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [fromDate, toDate, key, rangeError, latestClose]);
  const history = result?.key === key ? result : undefined;
  const filtered = history?.rows ?? [];
  const clearDates = () => { setFromDate(''); setToDate(''); };
  return <section className="panel page-panel"><div className="panel-header"><div><h2>Paper trade history</h2><p>Filter by execution date (Asia/Kolkata).</p></div><span className="count-chip">{history ? history.counts.totalOrders + ' CLOSED' : 'Closed trades'}</span></div>
    <div className="history-filters"><label>From<input type="date" value={fromDate} max={toDate || undefined} onChange={event => setFromDate(event.target.value)}/></label><label>To<input type="date" value={toDate} min={fromDate || undefined} onChange={event => setToDate(event.target.value)}/></label>{(fromDate || toDate) && <button className="text-link" onClick={clearDates}>Clear dates</button>}</div>
    {history && <OutcomePanel outcomeCounts={history.counts} description="Closed trades in the selected execution dates. Each trade counts once per level."/>}
    {failedKey === key && !rangeError && <p className="table-note" role="status">Could not refresh trade history.</p>}
    {history && history.counts.totalOrders > filtered.length && <p className="table-note">Showing the latest {filtered.length} matching trades.</p>}
    {filtered.length ? <div className="full-table-wrap"><table><thead><tr><th>PAIR</th><th>DIRECTION</th><th>LEVELS HIT</th><th>ENTRY</th><th>EXIT</th><th>NET P&L</th><th>SCORE</th><th>EXECUTED</th><th>CLOSED</th></tr></thead><tbody>{filtered.map(t => { const events = (t as any).events ?? []; const last = events[events.length - 1]; const hitTarget = (level: number) => (t.hitTargets ?? []).includes(level) || events.some((event: any) => event.type === `TARGET_${level}_HIT`); const stopLevels = t.stop2 == null ? [['SL', 'STOP_LOSS_HIT']] : [['SL1', 'STOP_LOSS_1_HIT'], ['SL2', 'STOP_LOSS_2_HIT']]; return <tr key={t._id}><td><b>{t.symbol.replace('USDT','')}/USDT</b></td><td className={t.direction === 'LONG' ? 'gain' : 'loss'}>{t.direction}</td><td><div className="history-levels">{[1,2,3].map(level => { const hit = hitTarget(level); return <span key={level} className={`history-level ${hit ? 'hit' : 'miss'}`} title={`T${level} ${hit ? 'hit' : 'not hit'}`}>T{level} {hit ? 'HIT' : 'NO'}</span>})}{stopLevels.map(([label, type]) => {
        const hit = events.some((event: { type: string }) => event.type === type);
        return <span key={type} className={`history-level ${hit ? 'stop-hit' : 'miss'}`}>{label} {hit ? 'HIT' : 'NO'}</span>;
      })}</div></td><td>{fmtPrice(t.entry)} USDT</td><td>{last ? `${fmtPrice(Number(last.price))} USDT` : '--'}</td><td className={t.realizedPnl >= 0 ? 'gain' : 'loss'}>{money(t.realizedPnl)}</td><td>{t.score}/100</td><td>{formatDateTime(t.openedAt)}</td><td>{formatDateTime(t.closedAt)}</td></tr>; })}</tbody></table></div> : <div className="empty-state"><div className="empty-icon"><BarChart3 size={18}/></div><b>{rangeError ? 'Invalid date range' : history ? (fromDate || toDate ? 'No closed trades in this date range' : 'No closed trades yet') : failedKey === key ? 'History unavailable' : 'Loading trade history...'}</b><span>{rangeError ? 'Choose a From date on or before the To date.' : history ? (fromDate || toDate ? 'Try widening the selected dates.' : 'Closed paper positions will appear here.') : ''}</span></div>}
  </section>;
}function Coin({ symbol }: { symbol: string }) { const s = symbol.replace('USDT',''); return <div className={`coin coin-${s.toLowerCase()}`}>{s.slice(0,1)}</div>; }
function Score({ score }: { score: number }) { return <div className="score-cell"><div className="score-track"><i style={{ width: `${score}%` }}/></div><b>{score}</b></div>; }
function alignOutcomeZoom(card: HTMLDivElement) {
  const gridWidth = card.parentElement!.clientWidth;
  const atStart = card.offsetLeft <= 1;
  const atEnd = card.offsetLeft + card.offsetWidth >= gridWidth - 1;
  card.style.transformOrigin = atStart ? 'left center' : atEnd ? 'right center' : 'center';
}

function TradeCard({ trade, onClose, quote, quoteStatus }: { trade: Trade; onClose: () => void; quote?: PositionQuote; quoteStatus?: string }) {
  const money = useMoney();
  const long = trade.direction === 'LONG';
  const orient = (price: number) => long ? price : -price;
  const stops = trade.stop2 == null
    ? [{ label: 'SL', action: 'Exit', price: trade.stop }]
    : [{ label: 'SL2', action: 'Exit', price: trade.stop2 }, { label: 'SL1', action: 'Warning', price: trade.stop }];
  const levels = [...stops.map(level => level.price), Number(trade.entry), ...trade.targets.map(Number)].map(orient);
  const low = Math.min(...levels), high = Math.max(...levels);
  const span = high > low ? high - low : Math.max(Math.abs(Number(trade.entry)) * 0.01, 1e-8);
  const positionPercent = (value: number) => Math.max(8, Math.min(92, 8 + ((orient(value) - low) / span) * 84));
  const position = (value: number) => `${positionPercent(value)}%`;
  const price = quote?.price ?? Number(trade.currentPrice);
  const priceLabel = quote?.text ?? fmtPrice(price);
  const currentPosition = positionPercent(price);
  const unrealized = unrealizedAt(trade, price);
  const pnl = quoteStatus ? unrealized : unrealized + trade.realizedPnl;
  const positionValue = Number(trade.entry) * Number(trade.quantity);
  const pnlAt = (price: number) => Number(trade.realizedPnl) + unrealizedAt(trade, price);
  const changeAt = (price: number) => ((price - Number(trade.entry)) / Number(trade.entry)) * (long ? 1 : -1) * 100;
  const showEstimate = (price: number) => { const estimate = pnlAt(price); return <strong className={estimate >= 0 ? 'gain' : 'loss'}>{estimate >= 0 ? '+' : ''}{money(estimate)}</strong>; };
  const showChange = (price: number) => { const change = changeAt(price); return <small className={change >= 0 ? 'gain' : 'loss'}>{change >= 0 ? '+' : ''}{change.toFixed(2)}% from entry</small>; };
  const nextTarget = trade.targets.find((_, i) => !trade.hitTargets.includes(i + 1)) ?? trade.targets[2] ?? trade.entry;
  return <div className="trade-card">
    <div className="trade-top"><div className="trade-name"><Coin symbol={trade.symbol}/><div className="trade-identity"><div><b>{trade.symbol.replace('USDT','')}/USDT</b><span className={`direction ${long ? 'long' : 'short'}`}>{trade.direction}</span></div><small className="trade-executed-at"><Clock3 size={11}/> Executed {formatDateTime(trade.openedAt)}</small></div></div><div className="trade-pnl">
      <b className={pnl >= 0 ? 'gain' : 'loss'}>{!quoteStatus && pnl >= 0 ? '+' : ''}{money(pnl)}</b>
      <small>{quoteStatus ? 'Live P&L' : 'Estimated total P&L'}</small>
      {quoteStatus && <small className="trade-quote-status">{quoteStatus}{quote && <> · <time dateTime={new Date(quote.time).toISOString()}>{quoteClock.format(quote.time)} IST</time></>}</small>}</div></div>
    <div className="trade-track">
      <div className="track-line"/><i className={`track-fill ${long ? 'long' : 'short'}`} style={{ left: '8%', width: `${Math.max(0, currentPosition - 8)}%` }}/>
      {stops.map(level => <div key={level.label} className="track-point stop-point" style={{ left: position(level.price) }} title={`${level.label} ${level.action} at ${fmtPrice(level.price)}`}><i/><small>{level.label}<br/><strong className="track-level-price">{fmtPrice(level.price)}</strong></small></div>)}
      <div className="track-point entry-point" style={{ left: position(Number(trade.entry)) }} title={`Entry ${fmtPrice(Number(trade.entry))}`}><i/><small>ENTRY<br/><strong className="track-level-price">{fmtPrice(Number(trade.entry))}</strong></small></div>
      {trade.targets.map((target, i) => <div key={target} className={`track-point target-point ${trade.hitTargets.includes(i + 1) ? 'hit' : ''}`} style={{ left: position(Number(target)) }} title={`Target ${i + 1} ${fmtPrice(Number(target))}`}><i/>{trade.hitTargets.includes(i + 1) && <span>OK</span>}<small>T{i + 1}<br/><strong className="track-level-price">{fmtPrice(Number(target))}</strong></small></div>)}
      <div className="turtle-marker" style={{ left: `calc(${currentPosition}% - 14px)` }} title={`${priceLabel} USDT`}>{String.fromCodePoint(0x1f422)}<span>{priceLabel}</span></div>
    </div>
    <div className="trade-level-heading">Projected stop and target outcomes <span>price move from entry · estimated total P&amp;L</span></div>
    <div className="trade-level-details">
      {stops.map(level => <div key={level.label} onPointerEnter={e => alignOutcomeZoom(e.currentTarget)}><b className="loss">{level.label} {level.action}</b><small className="level-price">{fmtPrice(level.price)} USDT</small>{showChange(level.price)}{showEstimate(level.price)}</div>)}
      {trade.targets.map((target, i) => <div key={`detail-${i}`} onPointerEnter={e => alignOutcomeZoom(e.currentTarget)}><b className="gain">T{i + 1}{trade.hitTargets.includes(i + 1) ? ' · HIT' : ''}</b><small className="level-price">{fmtPrice(Number(target))} USDT</small>{showChange(Number(target))}{showEstimate(Number(target))}</div>)}
    </div>
    <div className="trade-bottom"><span>Entry <b>{fmtPrice(Number(trade.entry))}</b></span><span title="Position value is the entry price multiplied by the original opened quantity">Position value <b>{positionValue.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USDT <small className="position-value-converted">({money(positionValue)})</small></b></span><span>Next target <b>{fmtPrice(Number(nextTarget))}</b></span><button onClick={onClose}>Close position</button></div>
  </div>;
}
export default App;









