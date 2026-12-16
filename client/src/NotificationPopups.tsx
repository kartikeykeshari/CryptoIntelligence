import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { Bell } from 'lucide-react';

export type UiNotification = { _id?: string; key?: string; type: string; message: string; tradeId?: string; createdAt?: string; readAt?: string | null };
export type Popup = { id: string; message: string; notification?: UiNotification };

function subscribeFullscreen(update: () => void) {
  document.addEventListener('fullscreenchange', update);
  return () => document.removeEventListener('fullscreenchange', update);
}
const popupHost = () => document.fullscreenElement ?? document.body;

function Alert({ popup, onShown, onDone }: {
  popup: Popup; onShown: (popup: Popup) => void; onDone: (id: string) => void;
}) {
  useEffect(() => {
    let shown: number, done: number;
    function sync() {
      clearTimeout(shown);
      clearTimeout(done);
      if (document.hidden) return;
      shown = window.setTimeout(() => onShown(popup), 2000);
      done = window.setTimeout(() => onDone(popup.id), 7000);
    }
    sync();
    document.addEventListener('visibilitychange', sync);
    return () => {
      clearTimeout(shown); clearTimeout(done);
      document.removeEventListener('visibilitychange', sync);
    };
  }, [popup, onShown, onDone]);
  return <div className="toast" role="status"><Bell size={16}/>{popup.message}</div>;
}

export function useNotificationPopups(onShown: (popup: Popup) => void) {
  const [queue, setQueue] = useState<Popup[]>([]);
  const host = useSyncExternalStore(subscribeFullscreen, popupHost);
  const remove = useCallback((id: string) => setQueue(items => items.filter(item => item.id !== id)), []);
  const enqueue = useCallback((popup: Popup) => {
    setQueue(items => {
      const existing = items.find(item => item.id === popup.id);
      if (!existing) return [...items, popup];
      if (existing.notification || !popup.notification) return items;
      return items.map(item => item === existing ? popup : item);
    });
  }, []);
  const popups = queue.length ? createPortal(<div className="notification-popups">
    {queue.slice(0, 3).map(popup => <Alert key={popup.id} popup={popup} onShown={onShown} onDone={remove}/>)}
  </div>, host) : null;
  return { enqueue, popups };
}
