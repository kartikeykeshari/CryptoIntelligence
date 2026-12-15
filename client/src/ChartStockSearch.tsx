import { useEffect, useId, useRef, useState } from 'react';
import { Search } from 'lucide-react';

type StockOption = { symbol: string; company: string };
type Props = { selected: string; stocks: StockOption[]; onSelect: (symbol: string) => void };

export function ChartStockSearch({ selected, stocks, onSelect }: Props) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const container = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const popupId = useId();

  useEffect(() => {
    if (!open) return;
    const dismiss = (event: PointerEvent) => {
      if (!container.current?.contains(event.target as Node)) setOpen(false);
    };
    const close = () => setOpen(false);
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('fullscreenchange', close);
    return () => {
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('fullscreenchange', close);
    };
  }, [open]);

  const term = query.trim().toLowerCase();
  const matches = open ? stocks.filter(stock =>
    `${stock.symbol} ${stock.company}`.toLowerCase().includes(term),
  ).sort((a, b) => {
    const rank = (stock: StockOption) => stock.symbol.toLowerCase() === term ? 0 : stock.symbol.toLowerCase().startsWith(term) ? 1 : 2;
    return rank(a) - rank(b) || a.symbol.localeCompare(b.symbol);
  }) : [];

  function choose(symbol: string) {
    onSelect(symbol);
    setOpen(false);
    trigger.current?.focus();
  }

  return <div className="chart-coin-search" ref={container}
    onBlur={event => { if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}
    onKeyDown={event => {
      if (open && event.key === 'Escape') {
        event.preventDefault(); event.stopPropagation(); setOpen(false); trigger.current?.focus();
      }
    }}>
    <button className="select-chip" type="button" ref={trigger}
      aria-label={'Search stocks, current stock ' + selected} title="Search stocks"
      aria-expanded={open} aria-controls={open ? popupId : undefined}
      onClick={() => { setQuery(''); setOpen(!open); }}>
      <Search size={14}/><span>{selected}</span>
    </button>
    {open && <div className="chart-coin-popup" id={popupId}>
      <input type="search" autoFocus aria-label="Search stocks by symbol or company" placeholder="Search stocks" value={query}
        onChange={event => setQuery(event.target.value)} onKeyDown={event => {
          if (event.key === 'Enter' && matches.length) { event.preventDefault(); choose(matches[0].symbol); }
          if (event.key === 'ArrowDown') { event.preventDefault(); container.current?.querySelector<HTMLButtonElement>('.chart-coin-results button')?.focus(); }
        }}/>
      <div className="chart-coin-results">
        {matches.map(stock => <button type="button" key={stock.symbol} aria-current={stock.symbol === selected}
          onClick={() => choose(stock.symbol)}><b>{stock.symbol}</b><small>{stock.company}</small></button>)}
        {!matches.length && <p role="status">No matching stocks</p>}
      </div>
    </div>}
  </div>;
}
