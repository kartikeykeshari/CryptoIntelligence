# Crypto Intelligence

Crypto Intelligence is a local-first market scanner and simulated paper trading terminal. It reads public Binance Spot market data and stores scanner snapshots, account settings, and simulated trades in MongoDB. It has no real exchange order integration. Automated paper entry is disabled by default.

## Current release

The runnable first release includes a React + TypeScript dashboard, scanner for the top 200 liquid USDT Spot pairs by 24-hour quote volume, candlestick chart, EMA20/50 + RSI + ATR analysis, rule-based LONG/SHORT setup scoring, risk-sized virtual positions capped at 100 USDT notional each, partial target exits, server-side position monitoring, manual close, settings toggles, Socket.IO updates, and optional Telegram sends. Market ticker data refreshes once per minute; candle requests are batched to keep API load controlled.

See [docs/IMPLEMENTATION_STATUS.md](docs/IMPLEMENTATION_STATUS.md) for the complete implementation boundary and outstanding parts of the larger product brief. Signal scores are confluence scores, not probabilities or performance claims.

## Architecture

```text
React + Vite (5173) ── REST / Socket.IO ── Express + TypeScript (5000)
                                                   │
                                      Binance public REST API
                                                   │
                                             MongoDB
                                                   │
                                   Optional Telegram Bot API
```

The backend scanner polls each watchlist symbol once per minute. It only builds analysis from closed 15-minute candles and requires adequate indicator history. If provider data fails, the API reports stale/offline status; it never substitutes generated prices. Open paper positions continue to be monitored by the backend while it runs.

## Requirements

- Node.js 22 or newer and npm.
- MongoDB Community 7 or newer, running locally, or Docker with Compose.
- Internet access to Binance public market-data endpoints for live scans.

## Run locally on Windows or Linux

1. Copy `.env.example` to `.env` and adjust values if needed. The defaults use MongoDB at `mongodb://localhost:27017/crypto_intelligence`.
2. Start MongoDB Community Edition.
3. From the project root run:

```bash
npm install
npm run dev
```

The UI is at <http://localhost:5173> and API health is at <http://localhost:5000/api/v1/system/health>. Both workspaces run together with `npm run dev`; `npm run dev:server` and `npm run dev:client` start them independently.

## Docker Compose

```bash
docker compose up --build
```

This starts MongoDB, API, and Vite dev server. The Compose file is for local development, not a hardened production deployment. Persisted database data is held in the `mongo_data` volume.

## Indian stock scanner

Yahoo Finance is the default NSE quote provider and works without an API key. The server requests public quote snapshots in batches of 20. Yahoo lists NSE equities as real-time. The app polls these snapshots and uses the provider's market timestamp to check freshness. The public endpoint can rate-limit requests. [Yahoo Finance exchange coverage](https://help.yahoo.com/kb/finance/article-exchanges-data-delays-sln2310.html)

To use Groww, set `STOCK_QUOTE_PROVIDER=groww` and `GROWW_ACCESS_TOKEN` in the project-root `.env`, then restart the server. Groww requires a plan with live-data access. Its access tokens expire daily at 6 AM. [Groww authentication](https://groww.in/trade-api/docs/curl)

Select **Stocks** in the top bar or open `/#/stocks`. The selected quote provider supplies the latest price, daily percentage change, volume and market timestamp for NSE equities. TradingView supplies the top 150 ranking by market capitalisation, company details and technical indicators. The chart shows the selected stock's latest quote above historical Yahoo Finance candles. Search, sector filters and sorting apply within the ranked universe. Session dates and fetch times are shown in India time.

The stock feed refreshes once a minute while the page is visible. On provider failure it labels the last available snapshot or reports an unavailable feed. The read-only endpoint is `GET /api/v1/stocks/scanner` and works independently of the crypto paper account.

### NSE paper trades

The backend checks for stock paper trades every 30 seconds during regular weekday hours, independently of the browser. Open **Stocks → Settings** to edit auto entries, planned risk per trade, maximum position size and maximum open positions. Select **Save settings** to persist changes across restarts. The limits apply to new entries. Open positions continue to receive exit quotes when entries are paused or the new position limit is lower than the current count. Only members of a current top-150 snapshot can enter.

A completed 15-minute candle must pull back to EMA20, close strongly in the direction of the trade, and agree with hourly and daily EMA20/50 trends. RSI must support the direction, ADX must exceed 22, and a subsequent intraday quote must hold the close. The simulator rejects missing indicators, unknown feed delays, and outdated quotes. The weekday entry window is 09:15–15:30 IST. Both long and short trades are virtual and can carry across sessions.

Auto entries default to enabled. The default limits allow five whole-share positions, each capped at ₹50,000 notional and ₹500 estimated loss at its initial stop. Fees are modeled at 0.1% per fill and slippage at 0.05% per side. The single stop sits 0.2 ATR beyond the signal candle. T1 at 1R closes 30% rounded down (minimum one share) and moves the stop to entry. T2 at 2R closes the rest. Paper fills use observed stock quotes up to two minutes old, so gaps and missed observations can change fills. The interface shows the trade time in IST.

**Open positions** and **Trade history** show quantities, prices, P&L and expandable fills. Stock trades are stored in a dedicated MongoDB collection. Read them via `GET /api/v1/stocks/trades`; pass its `next` cursor as `before` for older closed trades.

The **notification bell** in Stocks shows recent paper-trade fills, including earlier trades, with timestamps in IST. New entries, T1 and T2 fills, and stop-loss fills trigger in-app alerts. When Telegram is enabled, the server sends the same fill details to the configured crypto notification chat, even when the dashboard is closed.

## Paper trading controls

The initial account has 10,000 USDT of virtual capital. Auto-entry defaults off. Enable it in the dashboard only after reviewing the experimental settings. New signals use a basic 15-minute trend/momentum filter; risk sizing is capped by available virtual cash, the configured risk budget, and a hard 100 USDT position notional limit. T1 at 1R closes 30% and moves the stop to entry. T2 at 2R closes the balance. Telegram credentials, when configured, remain server-side.

No simulated result implies future performance. The scanner does not force a minimum number of trades. SHORT trades are simulations against Spot prices only.

The scanner allows one entry per symbol per closed 15-minute signal candle. It skips entry quotes older than one minute and processes observed exit prices in exchange timestamp order.

New entries require the 15-minute pullback candle to close strongly in the trade direction on at least 1.5 times recent average volume. The quote must hold that close, with aligned 1-hour, 4-hour and BTC trends. The stop is 0.2 ATR beyond the 20-bar swing. On upgrade, open trades keep their existing executable stop and first two target prices. An older position already past T2 closes its remaining balance at the next observed quote.

To replay the strategy, build the server and run `node server/scripts/replay.mjs <csv-directory> <start-date> <end-exclusive-date>`. The replay uses Binance Spot 15-minute monthly CSVs, including BTCUSDT, with preceding history for the 4-hour indicators. The simulator assumes 100 USDT per entry, a 0.1% fee per fill and 0.05% slippage. It evaluates each pair independently without live funding, portfolio correlation, account limits or intrabar quotes.

## Telegram setup

Create a bot with Telegram's `@BotFather`, send the bot a message from your Telegram account, then obtain the chat ID using a trusted Telegram bot update/API workflow. Set `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, and `TELEGRAM_ENABLED=true` in the server environment. Keep the token private and never put it in a `VITE_` variable. Notifications are best-effort in this release; a persistent retry outbox is not implemented.

## API

Base path: `/api/v1`. The implemented routes are scanner, watchlist, candles, portfolio, trades, manual paper close, settings, trading pause/start, and system health/status. A basic OpenAPI document is available at `/api/v1/openapi.json`.

## Development commands

```bash
npm run build
npm run lint
npm test
```

The test suite currently covers core EMA/RSI/ATR calculations and a small frontend formatting check. It is not a complete verification of the trading lifecycle or full product requirements. Please review [implementation status](docs/IMPLEMENTATION_STATUS.md) before enabling paper automation.
