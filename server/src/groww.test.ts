import { afterEach, expect, it, vi } from 'vitest';
import { growwQuotes } from './groww.js';

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

it('requests an NSE cash quote once per symbol and preserves the Groww trade time', async () => {
  vi.stubEnv('GROWW_ACCESS_TOKEN', 'test-token');
  const payload = { last_price: 152.5, last_trade_time: 1765780200000, day_change_perc: -1.2, volume: 0 };
  const fetch = vi.fn().mockResolvedValue(Response.json({status: 'SUCCESS', payload}));
  vi.stubGlobal('fetch', fetch);
  const quotes = await growwQuotes(['M&M', 'M&M']);
  expect(fetch).toHaveBeenCalledTimes(1);
  const [url, options] = fetch.mock.calls[0];
  expect(url.origin + url.pathname).toBe('https://api.groww.in/v1/live-data/quote');
  expect(Object.fromEntries(url.searchParams)).toEqual({exchange:'NSE', segment:'CASH', trading_symbol:'M&M'});
  expect(options.headers).toMatchObject({Authorization:'Bearer test-token', 'X-API-VERSION':'1.0'});
  expect(quotes.get('M&M')).toEqual({symbol:'M&M', price:152.5, at:payload.last_trade_time, change:-1.2, volume:0});
});

it('omits unpriced symbols and propagates authentication failures', async () => {
  vi.stubEnv('GROWW_ACCESS_TOKEN', 'test-token');
  vi.stubGlobal('fetch', vi.fn()
    .mockResolvedValueOnce(Response.json({status:'SUCCESS', payload:{last_price:150}}))
    .mockResolvedValueOnce(Response.json({status:'FAILURE', error:{code:'GA004'}}, {status:400}))
    .mockResolvedValueOnce(new Response(null, {status:401})));
  expect((await growwQuotes(['A', 'B'])).size).toBe(0);
  await expect(growwQuotes(['A'])).rejects.toThrow('401');
});

it('requires a server access token before contacting Groww', async () => {
  vi.stubEnv('GROWW_ACCESS_TOKEN', '');
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  await expect(growwQuotes(['RELIANCE'])).rejects.toThrow('GROWW_ACCESS_TOKEN');
  expect(fetch).not.toHaveBeenCalled();
});
