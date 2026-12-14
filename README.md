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

## Paper trading controls

The initial account has 10,000 USDT of virtual capital. Auto-entry defaults off. Enable it in the dashboard only after reviewing the experimental settings. New signals use a basic 15-minute trend/momentum filter; risk sizing is capped by available virtual cash, the configured risk budget, and a hard 100 USDT position notional limit. Default target levels are 1R, 2R, and 3R, with partial exits at the first two targets. Telegram credentials, when configured, remain server-side.

No simulated result implies future performance. The scanner does not force a minimum number of trades. SHORT trades are simulations against Spot prices only.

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
