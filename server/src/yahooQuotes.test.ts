import { afterEach, expect, it, vi } from 'vitest';
import { stockQuoteFeed } from './liveStockFeed.js';
import { yahooQuotes } from './yahooQuotes.js';

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

function result(symbol: string, overrides: Record<string, unknown> = {}) {
  return {symbol, response: [{meta: {symbol, currency: 'INR', exchangeName: 'NSI', instrumentType: 'EQUITY',
    regularMarketTime: 1797398747, regularMarketPrice: 95, regularMarketVolume: 0, chartPreviousClose: 100, ...overrides}}]};
}

it('uses keyless batches of 20 and maps NSE names, prices and timestamps', async () => {
  vi.stubEnv('STOCK_QUOTE_PROVIDER', '');
  vi.stubEnv('GROWW_ACCESS_TOKEN', 'other-provider-token');
  const fetch = vi.fn(async (url: URL) => {
    const rows = url.searchParams.get('symbols')!.split(',').map(symbol => result(symbol));
    return Response.json({spark:{result:rows}});
  });
  vi.stubGlobal('fetch', fetch);
  const symbols = ['BAJAJ_AUTO', 'M&M', ...Array.from({length:19}, (_,i) => 'TEST'+i), 'M&M'];
  const feed = stockQuoteFeed();
  const quotes = await feed.quotes(symbols);
  expect(feed.name).toBe('Yahoo Finance');
  expect(fetch.mock.calls.map(([url]) => url.searchParams.get('symbols')!.split(',').length)).toEqual([20,1]);
  expect(fetch.mock.calls[0][0].searchParams.get('symbols')).toContain('BAJAJ-AUTO.NS,M&M.NS');
  expect(quotes.get('BAJAJ_AUTO')).toEqual({symbol:'BAJAJ_AUTO', price:95, at:1797398747000, change:-5, volume:0});
  expect(quotes.size).toBe(21);
});

it('omits quotes with missing timestamps or the wrong exchange and propagates throttling', async () => {
  const rows = [result('A.NS', {regularMarketTime: null}), result('B.NS', {exchangeName: 'BSE'}),
    result('C.NS', {regularMarketChangePercent: 0, regularMarketVolume: null})];
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(Response.json({spark:{result:rows}}))
    .mockResolvedValueOnce(new Response(null, {status:429})));
  const quotes = await yahooQuotes(['A','B','C','D']);
  expect([...quotes.keys()]).toEqual(['C']);
  expect(quotes.get('C')).toMatchObject({change:0, volume:null});
  await expect(yahooQuotes(['C'])).rejects.toThrow('429');
});
