import { useEffect, useId, useRef, useState } from 'react';
import { Search } from 'lucide-react';

type Props = { selected: string; symbols: string[]; api: string; onSelect: (symbol: string) => void };
const formatPair = (symbol: string) => symbol.replace(/USDT$/, '/USDT');

export function ChartCoinSearch({ selected, symbols, api, onSelect }: Props) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [universe, setUniverse] = useState<string[]>([]);
  const container = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const popupId = useId();

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    fetch(api + '/market/coins', { signal: controller.signal }).then(async response => {
      if (!response.ok) return;
      const { data } = await response.json();
      if (!controller.signal.aborted && Array.isArray(data)) setUniverse(data.filter(s => typeof s === 'string'));
    }).catch(() => { /* Existing scanner symbols are available offline. */ });
    const dismiss = (event: PointerEvent) => {
      if (!container.current?.contains(event.target as Node)) setOpen(false);
    };
    const close = () => setOpen(false);
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('fullscreenchange', close);
    return () => {
      controller.abort();
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('fullscreenchange', close);
    };
  }, [open, api]);

  const search = query.trim().toUpperCase().replace(/[\s/-]/g, '');
  const rank = (s: string) => s === search || s === search + 'USDT' ? 0 : s.startsWith(search) ? 1 : 2;
  const matches = open ? [...new Set([selected, ...symbols, ...universe])]
    .filter(s => s.includes(search)).sort((a, b) => rank(a) - rank(b) || a.localeCompare(b)) : [];
  function choose(symbol: string) {
    onSelect(symbol);
    setOpen(false);
    trigger.current?.focus();
  }
  return <div className="chart-coin-search" ref={container}
    onBlur={e => { if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setOpen(false); }}
    onKeyDown={e => {
      if (open && e.key === 'Escape') {
        e.preventDefault(); e.stopPropagation(); setOpen(false); trigger.current?.focus();
      }
    }}>
    <button className="select-chip" type="button" ref={trigger}
      aria-label={'Search coins, current pair ' + formatPair(selected)} title="Search coins"
      aria-expanded={open} aria-controls={open ? popupId : undefined}
      onClick={() => { setQuery(''); setOpen(!open); }}>
      <Search size={14}/><span>{formatPair(selected)}</span>
    </button>
    {open && <div className="chart-coin-popup" id={popupId}>
      <input type="search" autoFocus aria-label="Search coins by symbol" placeholder="Search coins" value={query}
        onChange={e => setQuery(e.target.value)} onKeyDown={e => {
          if (e.key === 'Enter' && matches.length) { e.preventDefault(); choose(matches[0]); }
          if (e.key === 'ArrowDown') { e.preventDefault(); container.current?.querySelector<HTMLButtonElement>('.chart-coin-results button')?.focus(); }
        }}/>
      <div className="chart-coin-results">
        {matches.map(symbol => <button type="button" key={symbol} aria-current={symbol === selected}
          onClick={() => choose(symbol)}>{formatPair(symbol)}</button>)}
        {!matches.length && <p role="status">No matching coins</p>}
      </div>
    </div>}
  </div>;
}
