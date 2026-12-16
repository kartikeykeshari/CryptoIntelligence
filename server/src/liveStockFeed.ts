import { growwQuotes } from './groww.js';
import { yahooQuotes } from './yahooQuotes.js';

export type LiveStockQuote = {
  symbol: string;
  price: number;
  at: number;
  change: number | null;
  volume: number | null;
};

export function stockQuoteFeed() {
  const provider = process.env.STOCK_QUOTE_PROVIDER?.trim().toLowerCase() || 'yahoo';
  if (provider === 'yahoo') return { name: 'Yahoo Finance', quotes: yahooQuotes };
  if (provider === 'groww') return { name: 'Groww', quotes: growwQuotes };
  throw Error('STOCK_QUOTE_PROVIDER must be yahoo or groww');
}
