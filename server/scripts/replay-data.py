"""Download and verify the monthly Binance Spot candles for the strategy study."""
import concurrent.futures
import hashlib
import io
import pathlib
import sys
import time
import urllib.request
import zipfile

root = pathlib.Path(sys.argv[1])
root.mkdir(parents=True, exist_ok=True)
symbols = "BTC ETH SOL XRP DOGE LINK BNB ADA LTC TRX".split()


def download(item):
    asset, year, month = item
    symbol = asset + "USDT"
    stem = f"{symbol}-15m-{year}-{month:02}"
    url = f"https://data.binance.vision/data/spot/monthly/klines/{symbol}/15m/{stem}.zip"
    for attempt in range(4):
        try:
            with urllib.request.urlopen(url, timeout=35) as response:
                archive = response.read()
            with urllib.request.urlopen(url + ".CHECKSUM", timeout=35) as response:
                expected = response.read().decode().split()[0]
            if hashlib.sha256(archive).hexdigest() != expected:
                raise ValueError("Checksum mismatch: " + stem)
            with zipfile.ZipFile(io.BytesIO(archive)) as zipped:
                (root / (stem + ".csv")).write_bytes(zipped.read(stem + ".csv"))
            return
        except OSError:
            if attempt == 3:
                raise
            time.sleep(2 ** attempt)


months = [(2021 + i // 12, i % 12 + 1) for i in range(11, 57)]
with concurrent.futures.ThreadPoolExecutor(12) as pool:
    for i, _ in enumerate(pool.map(download, [(s, y, m) for y, m in months for s in symbols]), 1):
        if i % 50 == 0:
            print(f"{i} archives verified", flush=True)
