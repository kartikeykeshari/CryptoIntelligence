import type { ReactNode } from 'react';
import { Clock3 } from 'lucide-react';
import { formatDateTime } from './TradeNotifications';

type Position = { direction: string; entry: number; stop: number; targets: number[]; remaining: number;
  realizedPnl: number; hitTargets: number[]; openedAt: string };

export function LivePositionsPanel({ count, total, money, description, children }: {
  count?: number; total?: number; money: (value: number) => string; description: string; children: ReactNode;
}) {
  return <section className="panel page-panel">
    <div className="panel-header live-positions-header">
      <div><h2>Live paper positions <span className="count-chip">{count ?? '—'} ACTIVE</span></h2><p>{description}</p></div>
      <div className="trade-pnl"><small>Total unrealized P&amp;L</small><b className={total === undefined ? '' : total >= 0 ? 'gain' : 'loss'}>{total === undefined ? '--' : money(total)}</b></div>
    </div>
    {children}
  </section>;
}
const quoteClock = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', second: '2-digit' });
export function unrealizedAt(trade: Pick<Position, 'entry' | 'remaining' | 'direction'>, price: number) {
  return (price - trade.entry) * trade.remaining * (trade.direction === 'LONG' ? 1 : -1);
}

function alignOutcomeZoom(card: HTMLDivElement) {
  const gridWidth = card.parentElement!.clientWidth;
  const atStart = card.offsetLeft <= 1;
  const atEnd = card.offsetLeft + card.offsetWidth >= gridWidth - 1;
  card.style.transformOrigin = atStart ? 'left center' : atEnd ? 'right center' : 'center';
}

export function PositionCard({ trade, name, icon, price, priceLabel, formatPrice, unit, money, quoteStatus, quoteTime,
  positionValue, onClose, children, live = false }: {
  trade: Position; name: string; icon: ReactNode; price: number; priceLabel: string;
  formatPrice: (value: number) => string; unit?: string; money: (value: number) => string;
  quoteStatus?: string; quoteTime?: string; positionValue: ReactNode; onClose?: () => void; children?: ReactNode; live?: boolean;
}) {
  const fullPrice = (value: number) => unit ? formatPrice(value) + ' ' + unit : formatPrice(value);
  const long = trade.direction === 'LONG';
  const orient = (price: number) => long ? price : -price;
  const stop = trade.stop;
  const levels = [stop, trade.entry, ...trade.targets].map(orient);
  const low = Math.min(...levels), high = Math.max(...levels);
  const span = high > low ? high - low : Math.max(Math.abs(Number(trade.entry)) * 0.01, 1e-8);
  const positionPercent = (value: number) => Math.max(8, Math.min(92, 8 + ((orient(value) - low) / span) * 84));
  const position = (value: number) => `${positionPercent(value)}%`;
  const currentPosition = positionPercent(price);
  const unrealized = unrealizedAt(trade, price);
  const pnl = live ? unrealized : unrealized + trade.realizedPnl;
  const pnlAt = (price: number) => Number(trade.realizedPnl) + unrealizedAt(trade, price);
  const changeAt = (price: number) => ((price - Number(trade.entry)) / Number(trade.entry)) * (long ? 1 : -1) * 100;
  const showEstimate = (price: number) => { const estimate = pnlAt(price); return <strong className={estimate >= 0 ? 'gain' : 'loss'}>{estimate >= 0 ? '+' : ''}{money(estimate)}</strong>; };
  const showChange = (price: number) => { const change = changeAt(price); return <small className={change >= 0 ? 'gain' : 'loss'}>{change >= 0 ? '+' : ''}{change.toFixed(2)}% from entry</small>; };
  const nextTarget = trade.targets.find((_, i) => !trade.hitTargets.includes(i + 1)) ?? trade.targets[1] ?? trade.entry;
  return <div className="trade-card">
    <div className="trade-top"><div className="trade-name">{icon}<div className="trade-identity"><div><b>{name}</b><span className={`direction ${long ? 'long' : 'short'}`}>{trade.direction}</span></div><small className="trade-executed-at"><Clock3 size={11}/> Executed {formatDateTime(trade.openedAt)}</small></div></div><div className="trade-pnl">
      <b className={pnl >= 0 ? 'gain' : 'loss'}>{!live && pnl >= 0 ? '+' : ''}{money(pnl)}</b>
      <small>{live ? 'Unrealized P&L' : 'Estimated total P&L'}</small>
      {quoteStatus && <small className="trade-quote-status">{quoteStatus}{quoteTime && <> · <time dateTime={quoteTime}>{quoteClock.format(new Date(quoteTime))} IST</time></>}</small>}</div></div>
    <div className="trade-track">
      <div className="track-line"/><i className={`track-fill ${long ? 'long' : 'short'}`} style={{ left: '8%', width: `${Math.max(0, currentPosition - 8)}%` }}/>
      <div className="track-point stop-point" style={{ left: position(stop) }} title={`Stop-loss at ${formatPrice(stop)}`}><i/><small>SL<br/><strong className="track-level-price">{formatPrice(stop)}</strong></small></div>
      <div className="track-point entry-point" style={{ left: position(Number(trade.entry)) }} title={`Entry ${formatPrice(Number(trade.entry))}`}><i/><small>ENTRY<br/><strong className="track-level-price">{formatPrice(Number(trade.entry))}</strong></small></div>
      {trade.targets.map((target, i) => <div key={target} className={`track-point target-point ${trade.hitTargets.includes(i + 1) ? 'hit' : ''}`} style={{ left: position(Number(target)) }} title={`Target ${i + 1} ${formatPrice(Number(target))}`}><i/>{trade.hitTargets.includes(i + 1) && <span>OK</span>}<small>T{i + 1}<br/><strong className="track-level-price">{formatPrice(Number(target))}</strong></small></div>)}
      <div className="turtle-marker" style={{ left: `calc(${currentPosition}% - 14px)` }} title={unit ? priceLabel + ' ' + unit : priceLabel}>{String.fromCodePoint(0x1f422)}<span>{priceLabel}</span></div>
    </div>
    <div className="trade-level-heading">Projected stop and target outcomes <span>price move from entry · estimated total P&amp;L</span></div>
    <div className="trade-level-details">
      <div onPointerEnter={e => alignOutcomeZoom(e.currentTarget)}><b className="loss">Stop-loss</b><small className="level-price">{fullPrice(stop)}</small>{showChange(stop)}{showEstimate(stop)}</div>
      {trade.targets.map((target, i) => <div key={`detail-${i}`} onPointerEnter={e => alignOutcomeZoom(e.currentTarget)}><b className="gain">T{i + 1}{trade.hitTargets.includes(i + 1) ? ' · HIT' : ''}</b><small className="level-price">{fullPrice(target)}</small>{showChange(Number(target))}{showEstimate(Number(target))}</div>)}
    </div>
    <div className="trade-bottom"><span>Entry <b>{formatPrice(Number(trade.entry))}</b></span><span title="Position value is the entry price multiplied by the original opened quantity">Position value <b>{positionValue}</b></span><span>Next target <b>{formatPrice(Number(nextTarget))}</b></span>{onClose && <button onClick={onClose}>Close position</button>}</div>
    {children}
  </div>;
}
