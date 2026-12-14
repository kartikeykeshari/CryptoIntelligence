import { useEffect, useState } from 'react';

export type PositionQuote = { price: number; text: string; time: number; id: number };
type QuoteBook = Record<string, PositionQuote>;

export function usePositionQuotes(symbols: string[]) {
  const key = [...new Set(symbols)].sort().join(',');
  const [quotes, setQuotes] = useState<QuoteBook>({});
  const [now, setNow] = useState(Date.now);
  const [connected, setConnected] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    const pairs = key ? key.split(',') : [];
    const latest: QuoteBook = {};
    const openPairs = new Set<string>();
    const cleanups: (() => void)[] = [];
    let frame = 0, disposed = false;
    setQuotes({});
    setConnected(new Set());
    if (!pairs.length) return;

    function subscribe(group: string[]) {
      const streams = group.map(pair => pair.toLowerCase() + '@aggTrade').join('/');
      const allowed = new Set(group);
      let socket: WebSocket, retry: number, delay = 500, lastReceived = Date.now();
      function connect() {
        lastReceived = Date.now();
        socket = new WebSocket('wss://stream.binance.com:443/stream?streams=' + streams);
        socket.onmessage = event => {
          if (disposed) return;
          try {
            const data = JSON.parse(event.data)?.data;
            if (data?.e !== 'aggTrade' || !allowed.has(data.s)) return;
            const price = Number(data.p), time = Number(data.T), id = Number(data.a);
            if (!(price > 0) || !Number.isFinite(price) || !Number.isSafeInteger(time) || time <= 0 || !Number.isSafeInteger(id)) return;
            lastReceived = Date.now();
            delay = 500;
            const prev = latest[data.s];
            if (prev && (id <= prev.id || time < prev.time)) return;
            if (!openPairs.has(data.s)) {
              openPairs.add(data.s);
              setConnected(new Set(openPairs));
            }
            latest[data.s] = { price, time, id, text: String(data.p) };
            if (!frame) frame = requestAnimationFrame(() => {
              frame = 0;
              setQuotes({ ...latest });
            });
          } catch { /* Ignore malformed market data. */ }
        };
        socket.onerror = () => socket.close();
        socket.onclose = () => {
          if (disposed) return;
          group.forEach(pair => openPairs.delete(pair));
          setConnected(new Set(openPairs));
          retry = window.setTimeout(connect, delay);
          delay = Math.min(15000, delay * 2);
        };
      }
      connect();
      const watchdog = window.setInterval(() => {
        if (Date.now() - lastReceived > 30000 && socket.readyState < WebSocket.CLOSING) socket.close();
      }, 5000);
      cleanups.push(() => { clearInterval(watchdog); clearTimeout(retry); socket.close(); });
    }
    for (let i = 0; i < pairs.length; i += 64) subscribe(pairs.slice(i, i + 64));
    const clock = window.setInterval(() => setNow(Date.now()), 1000);
    return () => {
      disposed = true;
      cleanups.forEach(cleanup => cleanup());
      clearInterval(clock);
      cancelAnimationFrame(frame);
    };
  }, [key]);

  return { quotes, connected, now };
}
