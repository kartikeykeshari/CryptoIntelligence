# Paper strategy replay, 15 April 2022 through 30 September 2025

The existing 15-minute pullback gained 2.78 USDT on a simulated 10,000 USDT account over the continuous replay. Its profit factor was 1.03. DOGE alone contributed 19.78 USDT. The remaining nine pairs together lost about 17 USDT. The hourly challenger lost money in the reserved period and was not promoted to the running scanner.

## Selection

Development ran through 31 December 2023. The next calendar year served as validation. We tried eleven settings including the baseline, selecting the hourly pullback with the largest combined net gain before opening the January–September 2025 holdout. It lost 7.71 USDT in development, won 34.76 USDT in validation and had only sixteen trades across those periods. The holdout was used once for the baseline and selected challenger, at standard and doubled execution costs.

| Profile | Development trades | Development net USDT | Validation trades | Validation net USDT |
|---|---:|---:|---:|---:|
| 15m-pullback | 40 | 9.16 | 47 | -3.38 |
| 1h-pullback | 6 | -7.71 | 10 | 34.76 |
| 4h-pullback | 1 | -4.80 | 3 | 0.32 |
| 1h-breakout | 60 | -32.40 | 78 | -9.27 |
| 4h-breakout | 19 | -23.75 | 18 | -42.57 |
| 15m-pullback:0.5 | 48 | 0.95 | 52 | -8.64 |
| 15m-pullback:0.7 | 51 | -1.27 | 52 | -12.10 |
| 15m-pullback:0.3:5 | 44 | -20.01 | 46 | -5.39 |
| 15m-pullback:0.3:10 | 42 | -2.92 | 49 | -8.38 |
| 1h-pullback:0.3:5 | 10 | -20.35 | 12 | 10.13 |
| 1h-pullback:0.3:10 | 10 | -8.36 | 11 | 24.32 |

Profile suffixes indicate the fraction closed at T1 and the number of signal candles used for the swing stop. Defaults are 30% and 20 candles for pullbacks, or five candles for breakouts. The 15-minute strategy checks the 1-hour and 4-hour trends and BTC's hourly trend. The slower profiles check the 4-hour and daily trends and BTC's 4-hour trend. Breakouts require a close beyond the preceding 20 candles and directional confirmation.

## Final comparison

| Period and execution costs | Profile | Trades | Wins | Net USDT | Profit factor | Maximum drawdown USDT |
|---|---|---:|---:|---:|---:|---:|
| Holdout, standard | 15m-pullback | 22 | 12 | -3.00 | 0.86 | 14.31 |
| Holdout, standard | 1h-pullback | 8 | 1 | -28.89 | 0.06 | 32.53 |
| Holdout, doubled | 15m-pullback | 20 | 11 | -7.89 | 0.71 | 17.66 |
| Holdout, doubled | 1h-pullback | 7 | 0 | -32.65 | 0.00 | 33.87 |
| Full period, standard | 15m-pullback | 109 | 56 | 2.78 | 1.03 | 20.56 |
| Full period, standard | 1h-pullback | 24 | 11 | -1.83 | 0.96 | 38.27 |

## Data and fills

- The study uses Binance Spot 15-minute OHLCV for ADA, BNB, BTC, DOGE, ETH, LINK, LTC, SOL, TRX and XRP against USDT. The downloader verified 460 monthly ZIP archives against Binance's SHA-256 checksums. Across the evaluation period, each pair lacked five expected 15-minute bars. The replay skips missing bars and requires complete consecutive indicator windows. [Binance public data archive](https://github.com/binance/binance-public-data)
- Indicators use closed candles available at the simulated decision time and 100 days of warm-up. Orders can enter at the next signal candle open. Exits use the 15-minute high and low. Ambiguous bars give the stop priority, including a newly moved stop. Gaps through the stop fill at the worse open.
- Each run starts flat with 10,000 USDT, 1% risk sizing, a 100 USDT position limit, score threshold 85, a 20-position cap and a same-direction correlation filter at 0.8. Positions are marked at 15-minute closes, including entry fees and realized partial exits. The drawdown is the largest peak-to-trough decline in that equity series. The replay closes remaining positions at the period end.
- Standard costs are 0.10% per fill plus 0.05% slippage per side. At doubled costs both assumptions double, including during the pre-entry profitability check, so the set of trades can change.
- These are ten fixed, surviving pairs. The live scanner ranks a broader, changing universe and rechecks live quotes within each signal candle. Historical funding, open interest, order books and tick ordering were unavailable in this study. Spot-based shorts omit borrowing costs. The replay uses a UTC daily loss boundary and deterministic symbol order. No run triggered the daily loss pause.

## Reproduction

Run from the project root. `CANDLE_DIR` means a directory for the public archives' extracted CSVs.

```text
python server/scripts/replay-data.py CANDLE_DIR
npm --workspace server run build
node server/scripts/study.mjs CANDLE_DIR 2022-04-15 2025-10-01 15m-pullback,1h-pullback
node server/scripts/study.mjs CANDLE_DIR 2025-01-01 2025-10-01 15m-pullback,1h-pullback 2
```

Pass the development or validation date range and comma-separated profiles from the selection table to reproduce the comparison. End dates are exclusive.
