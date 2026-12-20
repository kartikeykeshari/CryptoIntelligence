import { useEffect, useState, type ReactNode } from 'react';
import { BarChart3 } from 'lucide-react';
import { OutcomePanel, type OutcomeCounts } from './Workspace';
import { formatDateTime } from './TradeNotifications';

type ClosedTrade = { _id: string; direction: string; realizedPnl: number; openedAt: string; closedAt?: string };
type HistoryRow = { asset: ReactNode; detail: ReactNode; t1: boolean; t2: boolean; stop: boolean; entry: string; exit: string; pnl: string };
type History<T> = { data: T[]; outcomeCounts: OutcomeCounts; next?: string | null };

export function TradeHistoryPage<T extends ClosedTrade>({ endpoint, revision, assetHeading, detailHeading, row }: {
  endpoint: string; revision?: string; assetHeading: string; detailHeading: string; row: (trade: T) => HistoryRow;
}) {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [cursors, setCursors] = useState<string[]>([]);
  const [result, setResult] = useState<{ url: string; history: History<T> }>();
  const [failedUrl, setFailedUrl] = useState<string>();
  const invalid = Boolean(from && to && from > to);
  const params = new URLSearchParams();
  if (from) params.set('from', from);
  if (to) params.set('to', to);
  const cursor = cursors[cursors.length - 1];
  if (cursor) params.set('before', cursor);
  const url = endpoint + '?' + params;

  useEffect(() => {
    if (invalid) return;
    const controller = new AbortController();
    let pending = false;
    async function refresh() {
      if (pending) return;
      pending = true;
      try {
        const response = await fetch(url, { signal: controller.signal, cache: 'no-store' });
        if (!response.ok) throw Error('History unavailable');
        const history: History<T> = await response.json();
        if (!controller.signal.aborted) {
          setResult({ url, history });
          setFailedUrl(undefined);
        }
      } catch {
        if (!controller.signal.aborted) setFailedUrl(url);
      } finally { pending = false; }
    }
    void refresh();
    const timer = window.setInterval(refresh, 20_000);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [url, invalid, revision]);

  const history = !invalid && result?.url === url ? result.history : undefined;
  const failed = !invalid && failedUrl === url;
  const updateDates = (start: string, end: string) => { setFrom(start); setTo(end); setCursors([]); };
  const emptyTitle = invalid ? 'Invalid date range' : !history ? (failed ? 'History unavailable' : 'Loading trade history...') :
    cursor ? 'No more closed trades' : from || to ? 'No closed trades in this date range' : 'No closed trades yet';
  const emptyHelp = invalid ? 'Choose a From date on or before the To date.' : !history ? '' :
    cursor ? 'Use Newer to return to the previous page.' : from || to ? 'Try widening the selected dates.' : 'Closed paper positions will appear here.';

  return <section className="panel page-panel">
    <div className="panel-header"><div><h2>Paper trade history</h2><p>Filter by execution date (Asia/Kolkata).</p></div>
      <span className="count-chip">{history ? history.outcomeCounts.totalOrders + ' CLOSED' : 'Closed trades'}</span></div>
    <div className="history-filters">
      <label>From<input type="date" value={from} max={to || undefined} onChange={e => updateDates(e.target.value, to)}/></label>
      <label>To<input type="date" value={to} min={from || undefined} onChange={e => updateDates(from, e.target.value)}/></label>
      {(from || to) && <button className="text-link" onClick={() => updateDates('', '')}>Clear dates</button>}
    </div>
    {history && <OutcomePanel outcomeCounts={history.outcomeCounts} description="Closed trades in the selected execution dates. Each trade counts once per level."/>}
    {failed && <p className="table-note" role="status">Could not refresh trade history.</p>}
    {history && history.next === undefined && history.outcomeCounts.totalOrders > history.data.length &&
      <p className="table-note">Showing the latest {history.data.length} matching trades.</p>}
    {history?.data.length ? <div className="full-table-wrap"><table>
      <thead><tr>{[assetHeading, 'Direction', 'Levels hit', 'Entry', 'Exit', 'Net P&L', detailHeading, 'Executed', 'Closed'].map(heading =>
        <th key={heading} scope="col">{heading.toUpperCase()}</th>)}</tr></thead>
      <tbody>{history.data.map(trade => {
        const r = row(trade);
        return <tr key={trade._id}>
          <td>{r.asset}</td><td className={trade.direction === 'LONG' ? 'gain' : 'loss'}>{trade.direction}</td>
          <td><div className="history-levels">{[['T1', r.t1], ['T2', r.t2], ['SL', r.stop]].map(([level, hit]) =>
            <span key={String(level)} className={'history-level ' + (hit ? level === 'SL' ? 'stop-hit' : 'hit' : 'miss')}
              title={level + (hit ? ' hit' : ' not hit')}>{level} {hit ? 'HIT' : 'NO'}</span>)}</div></td>
          <td>{r.entry}</td><td>{r.exit}</td><td className={trade.realizedPnl >= 0 ? 'gain' : 'loss'}>{r.pnl}</td>
          <td>{r.detail}</td><td>{formatDateTime(trade.openedAt)}</td><td>{formatDateTime(trade.closedAt)}</td>
        </tr>;
      })}</tbody></table></div> : <div className="empty-state"><div className="empty-icon"><BarChart3 size={18}/></div><b>{emptyTitle}</b><span>{emptyHelp}</span></div>}
    {(cursor || history?.next) && <div className="history-pagination">
      <button className="button secondary" disabled={!cursor} onClick={() => setCursors(cursors.slice(0, -1))}>Newer</button>
      <button className="button secondary" disabled={!history?.next} onClick={() => history?.next && setCursors([...cursors, history.next])}>Older</button>
    </div>}
  </section>;
}
