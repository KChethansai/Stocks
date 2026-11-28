"""Import wider historical OHLCV from Stooq free CSVs into data/raw/ as parquet.

Hardened transport: HTTPS-only, explicit 12s timeout, 16 MB response byte cap,
and host allowlist (`stooq.com`).
"""
from __future__ import annotations

import argparse
import io
import time
import urllib.request
from pathlib import Path
from urllib.parse import urlsplit

import pandas as pd

from .data import CURRENT_TICKERS

RAW_DIR = Path(__file__).resolve().parents[2] / "data" / "raw"
BASE = "https://stooq.com/q/d/l/?s={ticker}.us&i=d"
MAX_STOOQ_BYTES = 16_000_000
STOOQ_TIMEOUT_S = 12


class _StooqRedirectHandler(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        url = urlsplit(newurl)
        if url.scheme != "https" or url.hostname not in {"stooq.com", "www.stooq.com"}:
            raise ValueError(f"Blocked Stooq redirect outside allowlist: {newurl}")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def fetch_stooq_csv(symbol: str) -> pd.DataFrame:
    """Bounded HTTPS GET for one Stooq daily CSV."""
    url = BASE.format(ticker=symbol.lower())
    parsed = urlsplit(url)
    if parsed.scheme != "https" or parsed.hostname != "stooq.com":
        raise ValueError(f"Invalid Stooq URL: {url}")
    opener = urllib.request.build_opener(_StooqRedirectHandler())
    req = urllib.request.Request(url, headers={"User-Agent": "MarketForge/1.0"})
    with opener.open(req, timeout=STOOQ_TIMEOUT_S) as resp:
        payload = resp.read(MAX_STOOQ_BYTES + 1)
    if len(payload) > MAX_STOOQ_BYTES:
        raise ValueError(f"Stooq response for {symbol} exceeds {MAX_STOOQ_BYTES} bytes")
    return pd.read_csv(io.BytesIO(payload), index_col=0)


def save_one(symbol: str, df: pd.DataFrame) -> None:
    df = df.rename(columns={"Open": "open", "High": "high", "Low": "low",
                            "Close": "close", "Volume": "volume"})
    df.index = pd.to_datetime(df.index)
    df = df[df["close"] > 0].sort_index()
    RAW_DIR.mkdir(parents=True, exist_ok=True)
    df.to_parquet(RAW_DIR / f"{symbol}.parquet")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("symbols", nargs="*")
    ap.add_argument("--list", type=Path)
    ap.add_argument("--all", action="store_true")
    args = ap.parse_args()

    if args.all:
        symbols = CURRENT_TICKERS
    elif args.list:
        symbols = [l.strip().upper() for l in args.list.read_text().splitlines() if l.strip()]
    else:
        symbols = [s.upper() for s in args.symbols]
    if not symbols:
        raise SystemExit("Give symbols, --list file, or --all")

    for sym in symbols:
        try:
            df = fetch_stooq_csv(sym)
            if df.empty:
                print(f"[stooq] {sym}: empty (ticker not found?)"); continue
            save_one(sym, df)
            print(f"[stooq] {sym}: {len(df)} rows -> {RAW_DIR / sym}.parquet")
        except Exception as exc:  # noqa: BLE001 — one bad ticker must not kill the run
            print(f"[stooq] {sym}: FAILED {exc}")
        time.sleep(0.15)  # be polite to stooq


if __name__ == "__main__":
    main()