import { useCallback, useEffect, useRef, useState } from 'react';
import { Bell, X } from 'lucide-react';
import { useNotificationPopups, type Popup, type UiNotification } from './NotificationPopups';

export function formatDateTime(value?: string) {
  if (!value || !Number.isFinite(Date.parse(value))) return '--';
  return new Date(value).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short',
    year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
}

function mergeHistory(recent: UiNotification[], saved: UiNotification[]) {
  const byId = new Map<string, UiNotification>();
  for (const item of [...recent, ...saved]) {
    const key = item.key ?? item._id;
    if (!key) continue;
    const previous = byId.get(key);
    byId.set(key, { ...previous, ...item, readAt: previous?.readAt ?? item.readAt });
  }
  return [...byId.values()].sort((a,b) => Date.parse(b.createdAt ?? '') - Date.parse(a.createdAt ?? '')).slice(0,200);
}

export function useTradeNotifications(base: string) {
  const [items, setItems] = useState<UiNotification[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const shown = useRef(new Set<string>());
  const pendingReads = useRef(new Set<string>());
  const sequence = useRef(0);

  const markRead = useCallback(async (item: UiNotification) => {
    const id = item._id;
    if (!id || item.readAt || pendingReads.current.has(id)) return;
    pendingReads.current.add(id);
    try {
      const r = await fetch(base + '/' + encodeURIComponent(id) + '/read', {method:'POST'});
      if (r.ok) setItems(rows => rows.map(row => row._id === id ? {...row, readAt:new Date().toISOString()} : row));
    } catch { /* The unread poll retries while the alert is outstanding. */ }
    finally { pendingReads.current.delete(id); }
  }, [base]);
  const onShown = useCallback((popup: Popup) => {
    if (popup.id.startsWith('ui:')) return;
    shown.current.add(popup.id);
    if (popup.notification) void markRead(popup.notification);
  }, [markRead]);
  const {enqueue, popups} = useNotificationPopups(onShown);
  const pushToast = (message: string) => enqueue({id:'ui:' + ++sequence.current, message});
  const announceOpenedTrade = (id: string, message: string) => {
    if (!shown.current.has(id)) enqueue({id, message});
  };
  const announceNotification = useCallback((item: UiNotification) => {
    if (!item.message || !(item.key || item._id)) return;
    setItems(rows => mergeHistory([item], rows));
    if (item.readAt) return;
    const opened = item.type === 'TRADE_OPENED' && item.tradeId;
    const id = opened ? 'opened:' + item.tradeId : 'event:' + (item.key ?? item._id);
    if (shown.current.has(id)) { void markRead(item); return; }
    const message = opened ? item.message + ' | ' + formatDateTime(item.createdAt) : item.message;
    enqueue({id, message, notification:item});
  }, [enqueue, markRead]);

  useEffect(() => {
    const controller = new AbortController();
    let busy = false;
    async function poll() {
      if (busy || document.hidden) return;
      busy = true;
      try {
        const r = await fetch(base, {signal:controller.signal, cache:'no-store'});
        if (!r.ok) return;
        const {data} = await r.json() as {data: UiNotification[]};
        if (!controller.signal.aborted) data.reverse().forEach(announceNotification);
      } catch { /* Retry when the page is visible. */ }
      finally { busy = false; }
    }
    void poll();
    const timer = window.setInterval(poll, 5000);
    document.addEventListener('visibilitychange', poll);
    return () => { controller.abort(); clearInterval(timer); document.removeEventListener('visibilitychange', poll); };
  }, [base, announceNotification]);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setFailed(false);
    setLoading(true);
    async function load() {
      try {
        const r = await fetch(base + '/history?limit=100', {signal:controller.signal, cache:'no-store'});
        if (!r.ok) throw Error();
        const {data} = await r.json() as {data: UiNotification[]};
        if (!controller.signal.aborted) setItems(rows => mergeHistory(rows, data));
      } catch { if (!controller.signal.aborted) setFailed(true); }
      finally { if (!controller.signal.aborted) setLoading(false); }
    }
    void load();
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('keydown', escape);
    return () => { controller.abort(); document.removeEventListener('keydown', escape); };
  }, [base, open]);

  const bell = <>
    <button className="icon-btn" title="Notifications" aria-label="Open notification history"
      aria-expanded={open} onClick={() => setOpen(value => !value)}>
      <Bell size={17}/>{items.some(item => !item.readAt) && <i className="notification-dot"/>}
    </button>
    {open && <section className="notification-history" aria-label="Notification history">
      <div className="notification-history-head"><div><b>Notifications</b><small>Trade history alerts · IST</small></div>
        <button className="icon-btn" aria-label="Close notification history" onClick={() => setOpen(false)}><X size={16}/></button></div>
      <div className="notification-history-list">
        {loading && <div className="notification-empty">Loading history…</div>}
        {failed && <div role="alert" className="notification-empty">Could not load notification history.</div>}
        {!loading && !failed && !items.length && <div className="notification-empty">No notifications saved yet.</div>}
        {!loading && items.map(item => <article className="notification-entry" key={item.key ?? item._id}>
          <span className="notification-entry-icon"><Bell size={13}/></span><div><p>{item.message}</p>
            <time dateTime={item.createdAt}>{formatDateTime(item.createdAt)} IST</time></div></article>)}
      </div>
    </section>}
  </>;
  return {bell, popups, announceNotification, announceOpenedTrade, pushToast};
}
