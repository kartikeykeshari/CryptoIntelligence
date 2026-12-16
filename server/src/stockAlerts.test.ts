import { afterEach, expect, it, vi } from 'vitest';
import * as engine from './engine.js';
import { publishStockFill, stockFillAlert } from './stockAlerts.js';

const trade = { _id: 'example', symbol:'M&M', direction:'LONG', initialStop:98, targets:[102,104] };
const fill = { type:'ENTRY', at:new Date('2026-12-16T05:00:00Z'), price:100, quantity:10 };

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

it('shows earlier fills in history and preserves the read state of new fills', () => {
  expect(stockFillAlert(trade, fill).readAt).toBe(fill.at);
  const entry = stockFillAlert(trade, {...fill, readAt:null});
  expect(entry).toMatchObject({_id:'example:ENTRY', createdAt:fill.at, readAt:null});
  expect(entry.message).toContain('Stop ₹98.00 · T1 ₹102.00 · T2 ₹104.00');
  expect(stockFillAlert(trade, {...fill, readAt:fill.at}).readAt).toBe(fill.at);
});

it.each([['ENTRY','Entry filled'],['T1','T1 hit'],['T2','T2 hit'],['STOP_LOSS','Stop-loss hit']])(
  'publishes %s to the stock socket and the configured Telegram chat', async (type, label) => {
    const socket = vi.spyOn(engine, 'emit').mockReturnValue(undefined);
    vi.stubEnv('TELEGRAM_ENABLED','true');
    vi.stubEnv('TELEGRAM_BOT_TOKEN','test-token');
    vi.stubEnv('TELEGRAM_CHAT_ID','test-chat');
    const fetch = vi.fn().mockResolvedValue(Response.json({ok:true}));
    vi.stubGlobal('fetch',fetch);
    await publishStockFill(trade, {...fill, type, readAt:null});
    const alert = socket.mock.calls[0][1] as ReturnType<typeof stockFillAlert>;
    expect(socket).toHaveBeenCalledWith('stock:notification:new', expect.objectContaining({_id:'example:'+type}));
    expect(alert.message).toContain(label + ' · 10 shares at ₹100.00');
    expect(fetch.mock.calls[0][0]).toBe('https://api.telegram.org/bottest-token/sendMessage');
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({chat_id:'test-chat',text:expect.stringContaining(alert.message)});
  });
