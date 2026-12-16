import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Maximize2, Minimize2 } from 'lucide-react';
import { ColorType, createChart, type CandlestickData, type UTCTimestamp } from 'lightweight-charts';

type Bar = CandlestickData<UTCTimestamp>;
type LiveBar = Bar & { lastId: number };
type FeedStatus = 'Connecting' | 'Live' | 'Delayed' | 'Reconnecting' | 'Unavailable' | 'Historical';
const durations: Record<string, number> = { '1m': 60, '5m': 300, '15m': 900, '30m': 1800, '1h': 3600, '4h': 14400, '1d': 86400 };
const priceFormatters = new Map<number, Intl.NumberFormat>();
function formatPrice(price: number) {
  const digits = price >= 1 ? Math.max(2, 6 - Math.floor(Math.log10(price))) : Math.min(12, Math.max(6, Math.ceil(-Math.log10(Math.abs(price) || 1)) + 5));
  if (!priceFormatters.has(digits)) priceFormatters.set(digits, new Intl.NumberFormat('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits }));
  return priceFormatters.get(digits)!.format(price);
}

export function ChartPanel({ children }: { children: ReactNode }) {
  const panel = useRef<HTMLElement>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    const sync = () => setFullscreen(document.fullscreenElement === panel.current);
    document.addEventListener('fullscreenchange', sync);
    return () => document.removeEventListener('fullscreenchange', sync);
  }, []);

  useEffect(() => {
    if (!expanded) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setExpanded(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [expanded]);

  async function toggleSize() {
    if (expanded) { setExpanded(false); return; }
    if (document.fullscreenElement === panel.current) {
      await document.exitFullscreen();
      return;
    }
    try {
      if (document.fullscreenEnabled && panel.current) {
        await panel.current.requestFullscreen();
        return;
      }
    } catch { /* Embedded views can restrict native fullscreen. */ }
    setExpanded(true);
  }

  const enlarged = fullscreen || expanded;
  const label = enlarged ? 'Exit fullscreen' : 'Enlarge chart';
  return <section ref={panel} className={'panel chart-panel' + (expanded ? ' chart-expanded' : '')}>
    {children}
    <button type="button" className="icon-btn chart-expand-button" aria-label={label} title={label}
      aria-expanded={enlarged} onClick={toggleSize}>
      {enlarged ? <Minimize2 size={16}/> : <Maximize2 size={16}/>}
    </button>
  </section>;
}

export function MarketChart({ symbol, interval, api, stocks = false, stockPrice, quoteProvider }: { symbol: string; interval: string; api: string; stocks?: boolean; stockPrice?: number | null; quoteProvider?: string }) {
  const element = useRef<HTMLDivElement>(null);
  const [price, setPrice] = useState<number>();
  const [change, setChange] = useState<number>();
  const [status, setStatus] = useState<FeedStatus>('Connecting');

  useEffect(() => {
    if (!element.current) return;
    const chart = createChart(element.current, {
      autoSize: true, layout: { background: { type: ColorType.Solid, color: '#0d141d' }, textColor: '#8d9bab', fontFamily: 'Inter, sans-serif' },
      grid: { vertLines: { color: '#17212c' }, horzLines: { color: '#17212c' } },
      rightPriceScale: { borderColor: '#202b38' }, timeScale: { borderColor: '#202b38', timeVisible: true },
    });
    const series = chart.addCandlestickSeries({
      upColor: '#25c991', downColor: '#f05b70', borderUpColor: '#25c991', borderDownColor: '#f05b70',
      wickUpColor: '#25c991', wickDownColor: '#f05b70', priceFormat: { type: 'custom', minMove: 1e-12, formatter: formatPrice },
    });
    const bars = new Map<number, LiveBar>();
    const dirty = new Set<number>();
    let disposed = false, fitted = false, frame = 0, lastDrawn = 0, latestEvent = 0;
    let historyRequest: AbortController | undefined;
    let lastHistoryAt = 0;
    const streamedDuringHistory = new Set<number>();
    let socket: WebSocket, retry = 0, backoff = 1000, connectedAt = 0;

    function drawAll() {
      const ordered = [...bars.values()].sort((a, b) => a.time - b.time);
      if (!ordered.length) return;
      series.setData(ordered);
      const latest = ordered[ordered.length - 1];
      lastDrawn = latest.time;
      setPrice(latest.close);
    }
    function draw() {
      frame = 0;
      const times = [...dirty].sort((a, b) => a - b);
      dirty.clear();
      // A final exchange candle can arrive just after the next interval starts.
      if (times.some(time => time < lastDrawn)) { drawAll(); return; }
      for (const time of times) {
        const bar = bars.get(time)!;
        series.update(bar);
        lastDrawn = time;
      }
      if (times.length) setPrice(bars.get(lastDrawn)!.close);
    }

    async function loadHistory() {
      historyRequest?.abort();
      const request = new AbortController();
      historyRequest = request;
      streamedDuringHistory.clear();
      lastHistoryAt = Date.now();
      try {
        const response = await fetch(`${api}/${stocks ? 'stocks' : 'market'}/candles/${encodeURIComponent(symbol)}?interval=${interval}`, { cache: 'no-store', signal: request.signal });
        if (!response.ok) throw Error('Chart feed unavailable');
        const { data } = await response.json() as { data: Bar[] };
        if (disposed || request.signal.aborted || !Array.isArray(data)) return;
        if (stocks) { bars.clear(); setStatus(data.length ? 'Historical' : 'Unavailable'); }
        for (const bar of data) {
          const live = bars.get(bar.time);
          if (live && streamedDuringHistory.has(bar.time)) {
            Object.assign(live, { open: bar.open, high: Math.max(bar.high, live.high), low: Math.min(bar.low, live.low) });
          } else {
            bars.set(bar.time, { ...bar, lastId: -1 });
          }
        }
        drawAll();
        if (!fitted) { chart.timeScale().fitContent(); fitted = true; }
      } catch { if (stocks && !disposed && !request.signal.aborted) setStatus('Unavailable'); }
      finally { if (historyRequest === request) historyRequest = undefined; }
    }

    function connect() {
      const pair = symbol.toLowerCase();
      connectedAt = Date.now();
      latestEvent = 0;
      const ws = new WebSocket(`wss://stream.binance.com:443/stream?streams=${pair}@aggTrade/${pair}@kline_${interval}/${pair}@ticker`);
      socket = ws;
      ws.onopen = () => {
        if (retry && !disposed) void loadHistory();
      };
      ws.onmessage = event => {
        if (disposed || socket !== ws) return;
        try {
          const { data } = JSON.parse(event.data);
          if (data?.s !== symbol) return;
          if (data.e === '24hrTicker') {
            if (Number.isFinite(Number(data.P))) setChange(Number(data.P));
            return;
          }
          const candle = data.e === 'kline' ? data.k : undefined;
          if (!candle && data.e !== 'aggTrade') return;
          const seconds = durations[interval];
          const time = (candle ? Number(candle.t) / 1000 : Math.floor(Number(data.T) / 1000 / seconds) * seconds) as UTCTimestamp;
          const close = Number(candle ? candle.c : data.p);
          const id = Number(candle ? candle.L : data.l);
          const eventTime = Number(data.E);
          if (!Number.isFinite(time) || !(close > 0) || !Number.isFinite(id) || !Number.isFinite(eventTime)) return;
          const prior = bars.get(time);
          if (!candle && prior && id <= prior.lastId) return;
          const high = candle ? Number(candle.h) : close;
          const low = candle ? Number(candle.l) : close;
          const open = candle ? Number(candle.o) : prior?.open ?? close;
          if (![open, high, low, close].every(n => Number.isFinite(n) && n > 0)) return;
          bars.set(time, { time, open, high: Math.max(prior?.high ?? high, high), low: Math.min(prior?.low ?? low, low),
            close: prior && prior.lastId > id ? prior.close : close, lastId: Math.max(prior?.lastId ?? -1, id) });
          dirty.add(time);
          if (historyRequest) streamedDuringHistory.add(time);
          latestEvent = Math.max(latestEvent, eventTime);
          setStatus(Date.now() - latestEvent > 5000 ? 'Delayed' : 'Live');
          backoff = 1000;
          if (!frame) frame = requestAnimationFrame(draw);
        } catch { /* Ignore unrecognized stream messages. */ }
      };
      ws.onerror = () => ws.close();
      ws.onclose = () => {
        if (disposed) return;
        setStatus('Reconnecting');
        retry = window.setTimeout(connect, backoff);
        backoff = Math.min(backoff * 2, 15000);
      };
    }
    if (!stocks) connect();
    void loadHistory();
    const watchdog = window.setInterval(() => {
      if (stocks) { if (!document.hidden) void loadHistory(); return; }
      if ((!latestEvent || Date.now() - latestEvent > 5000) && !historyRequest && Date.now() - lastHistoryAt >= 5000) {
        void loadHistory();
      }
      if (socket.readyState === WebSocket.CLOSED) return;
      const age = Date.now() - (latestEvent || connectedAt);
      if (age > 5000) setStatus('Delayed');
      if (age > 20000) socket.close();
    }, stocks ? 60_000 : 1000);
    return () => {
      disposed = true;
      historyRequest?.abort();
      clearInterval(watchdog);
      clearTimeout(retry);
      cancelAnimationFrame(frame);
      socket?.close();
      chart.remove();
    };
  }, [api, symbol, interval, stocks]);

  const displayPrice = stocks ? stockPrice : price;
  return <>
    <div className="chart-symbol-row"><div><span className="chart-symbol-name">{stocks ? symbol : symbol.replace(/USDT$/, '')}</span><b>{displayPrice == null ? '--' : (stocks ? '₹' + formatPrice(displayPrice) : `${formatPrice(displayPrice)} USDT`)}</b>
      {change !== undefined && <span className={change >= 0 ? 'gain' : 'loss'}>{change >= 0 ? '+' : ''}{change.toFixed(2)}%</span>}</div>
      <div className="chart-price-note">{stocks ? (quoteProvider === 'Yahoo Finance' ? 'Yahoo Finance quotes and candles (UTC)' : `${quoteProvider ?? 'NSE'} last trade · Yahoo Finance candles (UTC)`) : '24h change'}</div></div>
    <div className="chart-stage"><div className={`chart-live-state ${status.toLowerCase()}`}><i/>{status.toUpperCase()}</div><div className="chart" ref={element}/></div>
  </>;
}
