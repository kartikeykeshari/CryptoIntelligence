# Implementation status

## Delivered in this release

- Vite + React + TypeScript trading terminal with responsive dark dashboard, top 200 USDT spot volume scanner, live candlestick chart, paper position tracker, and settings controls.
- Express + TypeScript API, Socket.IO events, MongoDB-backed snapshots/account/trades, Binance public REST market data, stale/offline status, and configurable watchlist.
- EMA(20/50), RSI(14), ATR(14), basic trend classification, explainable rule score, and conservative closed-candle signal checks.
- Local paper order entry capped at 100 USDT notional per position, risk budget sizing, 1R and 2R targets, fee/slippage assumptions, partial exits, stop management after target fills, manual close, daily loss pause, and Telegram send support via environment variables.
- Docker Compose, environment example, API schema endpoint, indicator tests, and setup documentation.

## Not implemented yet

- JWT authentication, refresh tokens, ownership/RBAC, CSRF protection, API rate limiting, and production secret management. Current deployment is a single-user local development app and the API must not be exposed to the public internet.
- Binance WebSocket price/trade/order-book streams and Kraken adapter. The current scanner polls the all-symbol 24-hour ticker once per minute and fetches top-200 15-minute candle history in bounded batches; trade management uses these snapshots rather than tick-level data.
- Full required indicator/pattern/market-structure library, higher-timeframe confirmation, exchange lot-size rounding, pending limit entries, durable notification outbox, transaction-backed event idempotency, ledger reconciliation, restart reconciliation beyond MongoDB-held state, and risk limits/correlation controls beyond the current per-entry sizing and daily pause.
- Full analytics suite, strategy configuration UI, Telegram test route, backtesting/walk-forward validation, ML microservice, and exhaustive API documentation.
- Application account registration/login, multi-user isolation, and user-configurable watchlist management.

## Known limitations

- Binance public REST availability and local network access are required for current prices. No synthetic fallback prices are created.
- A paper fill uses the latest polled ticker and configured percentage slippage; it is not an exchange fill simulation.
- Signal scoring is a simple confluence score, not calibrated probability. Automated paper trading defaults off.
- MongoDB is configured as a standalone instance; this release does not use multi-document transactions.
- Docker Compose is a development setup that bind-mounts the source and installs workspace dependencies on startup.
- The dependency install reported 10 npm audit advisories (3 moderate, 5 high, 2 critical); they have not been reviewed or remediated in this release.

## Verification performed

- `npm run lint` passed for both workspaces.
- `npm test` passed: 5 backend indicator tests and 1 frontend formatting test.
- `npm run build` passed for the TypeScript server and Vite production client bundle.
- Live MongoDB/Binance runtime integration was not exercised in this workspace session. Docker was unavailable in the environment, so Compose startup was not exercised either.
