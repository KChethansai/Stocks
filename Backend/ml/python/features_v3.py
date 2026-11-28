"""V3 point-in-time-correct feature engineering (parity-safe Python <-> JS).

Every value at floor date t uses ONLY trailing 65 sessions (<= t) of:
  - symbol OHLCV
  - SPY closes (past-only ffill-aligned)
  - leave-one-out sector peer closes (or sector ETF proxy when peerless, e.g. XLE for XOM)

Matches Backend/ml/featuresV3.js identically; verified against
ml/python/fixtures/v3_parity.json.
"""
from __future__ import annotations

import math
import numpy as np
import pandas as pd

from .data import APP_TICKERS
from .features import DEADBAND, compute_features

V3_MIN_CANDLES = 65

# GICS-aligned sector peer groups matching Frontend/src/utils/sectorTaxonomy.js
# and Backend/config/universe.js. Peer lookup excludes self; ENERGY falls back
# to XLE ETF so XOM never compares against TSLA or itself.
V3_SECTORS: dict[str, list[str]] = {
    "TECH": ["AAPL", "MSFT", "GOOGL", "NVDA", "CSCO", "ADBE", "CRM", "INTC"],
    "HEALTH": ["JNJ", "UNH", "PFE", "ABT", "MRK"],
    "FIN": ["JPM", "V", "MA", "BAC"],
    "CONSUMER_CYC": ["AMZN", "HD", "TSLA"],
    "CONSUMER_DEF": ["WMT", "PG", "PEP", "KO"],
    "COMM": ["META", "NFLX", "DIS", "T", "VZ"],
    "ENERGY": ["XOM", "XLE"],
}

V3_SECTOR_OF: dict[str, str] = {}
for _sec, _members in V3_SECTORS.items():
    for _m in _members:
        if _m in APP_TICKERS:
            V3_SECTOR_OF[_m] = _sec

V3_CORE_COLUMNS = [
    "sma5_rel",
    "sma20_rel",
    "slope_norm",
    "slope_r2",
    "roc10",
    "volatility",
    "rsi14",
    "ret_1",
    "ret_5",
    "ret_20",
    "gap",
    "range",
    "close_pos",
    "rel_volume",
    "vol_5",
    "vol_ratio",
    "dist_high",
    "dist_low",
    "reversal_5_10",
    "z_ret_1",
    "z_ret_5",
    "z_sma20",
    "atr14_rel",
    "mkt_rel_5",
    "mkt_rel_10",
    "beta_20",
    "idio_ret_5",
    "sec_rel_10_loo",
    "spy_trend_60",
    "spy_vol_20",
    "amihud_20",
]

V3_CALENDAR_COLUMNS = ["dow_sin", "dow_cos", "month_sin", "month_cos"]
V3_COLUMNS = V3_CORE_COLUMNS + V3_CALENDAR_COLUMNS

V3_GROUPS = {
    "G1_trend_v1": ["sma5_rel", "sma20_rel", "slope_norm", "slope_r2", "roc10", "volatility", "rsi14"],
    "G2_price_vol": ["ret_1", "ret_5", "ret_20", "gap", "range", "close_pos", "rel_volume", "vol_5", "vol_ratio", "dist_high", "dist_low", "reversal_5_10"],
    "G3_vol_scaled": ["z_ret_1", "z_ret_5", "z_sma20", "atr14_rel"],
    "G4_market_beta": ["mkt_rel_5", "mkt_rel_10", "beta_20", "idio_ret_5"],
    "G5_sector_loo": ["sec_rel_10_loo"],
    "G6_regime_liq": ["spy_trend_60", "spy_vol_20", "amihud_20"],
    "G7_calendar": list(V3_CALENDAR_COLUMNS),
}


def _rel(a: float, b: float) -> float:
    return a / b - 1.0 if b else float("nan")


def compute_v3_row(
    o: np.ndarray,
    h: np.ndarray,
    l: np.ndarray,
    c: np.ndarray,
    v: np.ndarray,
    spy_c: np.ndarray,
    peer_c: np.ndarray,
    ts_utc_ms: float | int,
) -> dict[str, float]:
    """Compute all V3 features from trailing-65 arrays (oldest-first) + floor UTC ms."""
    if min(len(o), len(h), len(l), len(c), len(v), len(spy_c)) < V3_MIN_CANDLES:
        raise ValueError(f"Need at least {V3_MIN_CANDLES} sessions")
    if peer_c.ndim != 2 or peer_c.shape[0] < 1 or peer_c.shape[1] < V3_MIN_CANDLES:
        raise ValueError(f"Need at least 1 non-self peer with {V3_MIN_CANDLES} sessions")

    o, h, l, c, v = (np.asarray(x, dtype=float)[-V3_MIN_CANDLES:] for x in (o, h, l, c, v))
    spy_c = np.asarray(spy_c, dtype=float)[-V3_MIN_CANDLES:]
    peer_c = np.asarray(peer_c, dtype=float)[:, -V3_MIN_CANDLES:]

    last = float(c[-1])
    if not np.isfinite(last) or last <= 0:
        raise ValueError("Last close must be finite and > 0")

    v1 = compute_features(c[-30:])

    ret_1 = _rel(c[-1], c[-2])
    ret_5 = _rel(c[-1], c[-6])
    ret_20 = _rel(c[-1], c[-21])
    gap = _rel(o[-1], c[-2])
    rng = (h[-1] - l[-1]) / last
    close_pos = (last - l[-1]) / (h[-1] - l[-1]) if h[-1] > l[-1] else 0.5
    vmean = float(np.mean(v[-21:-1]))
    rel_volume = min(8.0, max(0.0, float(v[-1]) / vmean)) if vmean > 0 else 1.0

    r1 = np.where(c[:-1] > 0, (c[1:] - c[:-1]) / c[:-1], np.nan)
    r1_fin = r1[np.isfinite(r1)]
    vol_5 = float(r1_fin[-5:].std(ddof=1)) if len(r1_fin[-5:]) >= 2 else 0.0
    vol_20 = float(r1_fin[-20:].std(ddof=1)) if len(r1_fin[-20:]) >= 2 else 0.0
    vol_ratio = vol_5 / vol_20 if vol_20 > 0 else 1.0

    dist_high = _rel(last, float(np.max(h[-21:-1])))
    dist_low = _rel(last, float(np.min(l[-21:-1])))
    reversal_5_10 = _rel(c[-6], c[-11])

    # Volatility-normalized momentum & Bollinger z-score
    vol_floor = max(vol_20, 1e-4)
    z_ret_1 = float(np.clip(ret_1 / vol_floor, -8.0, 8.0))
    z_ret_5 = float(np.clip(ret_5 / (vol_floor * math.sqrt(5.0)), -8.0, 8.0))
    c20 = c[-20:]
    sma20 = float(np.mean(c20))
    std20 = float(c20.std(ddof=1)) if len(c20) >= 2 else 0.0
    z_sma20 = float(np.clip((last - sma20) / max(std20, 1e-4 * last), -6.0, 6.0))

    # 14-session True Range relative to close
    tr_vals = []
    for i in range(len(c) - 14, len(c)):
        prev_c = c[i - 1]
        tr = max(h[i] - l[i], abs(h[i] - prev_c), abs(l[i] - prev_c))
        tr_vals.append(tr)
    atr14_rel = float(np.mean(tr_vals) / last)

    # Market relative, rolling 20d beta vs SPY, idiosyncratic 5d return
    s_r1 = np.where(spy_c[:-1] > 0, (spy_c[1:] - spy_c[:-1]) / spy_c[:-1], np.nan)
    sym_20 = r1[-20:]
    spy_20 = s_r1[-20:]
    valid_b = np.isfinite(sym_20) & np.isfinite(spy_20)
    if valid_b.sum() >= 10:
        sx = sym_20[valid_b]
        mx = spy_20[valid_b]
        mx_mean = float(mx.mean())
        sx_mean = float(sx.mean())
        var_m = float(np.sum((mx - mx_mean) ** 2))
        beta_20 = float(np.clip(np.sum((mx - mx_mean) * (sx - sx_mean)) / var_m, -3.0, 4.0)) if var_m > 1e-12 else 1.0
    else:
        beta_20 = 1.0

    spy_ret_5 = _rel(spy_c[-1], spy_c[-6])
    spy_ret_10 = _rel(spy_c[-1], spy_c[-11])
    c_ret_10 = _rel(c[-1], c[-11])
    mkt_rel_5 = ret_5 - spy_ret_5
    mkt_rel_10 = c_ret_10 - spy_ret_10
    idio_ret_5 = ret_5 - beta_20 * spy_ret_5

    # Leave-one-out sector relative 10d return
    with np.errstate(divide="ignore", invalid="ignore"):
        peer_ret10 = (peer_c[:, -1] / peer_c[:, -11]) - 1.0
    peer_ret10 = peer_ret10[np.isfinite(peer_ret10)]
    sec_med = float(np.median(peer_ret10)) if len(peer_ret10) else spy_ret_10
    sec_rel_10_loo = c_ret_10 - sec_med

    # Market regime & liquidity
    spy_trend_60 = float(spy_c[-1] / float(np.mean(spy_c[-60:])) - 1.0)
    spy_20_fin = s_r1[-20:]
    spy_20_fin = spy_20_fin[np.isfinite(spy_20_fin)]
    spy_vol_20 = float(spy_20_fin.std(ddof=1)) if len(spy_20_fin) >= 2 else 0.0

    amihud_terms = []
    for i in range(len(c) - 20, len(c)):
        dv = c[i] * v[i]
        if dv > 0 and c[i - 1] > 0:
            amihud_terms.append(abs(c[i] / c[i - 1] - 1.0) / dv * 1e9)
    amihud_20 = float(math.log1p(float(np.mean(amihud_terms)))) if amihud_terms else 0.0

    # Deterministic UTC date calendar encoding (matches JS Date.getUTCDay / getUTCMonth)
    dt = pd.Timestamp(int(ts_utc_ms), unit="ms", tz="UTC")
    # Convert Python weekday (Mon=0..Sun=6) to JS getUTCDay (Sun=0..Sat=6)
    js_dow = (dt.weekday() + 1) % 7
    js_month = dt.month - 1  # 0..11
    dow_sin = math.sin(2.0 * math.pi * js_dow / 7.0)
    dow_cos = math.cos(2.0 * math.pi * js_dow / 7.0)
    month_sin = math.sin(2.0 * math.pi * js_month / 12.0)
    month_cos = math.cos(2.0 * math.pi * js_month / 12.0)

    return {
        "sma5_rel": float(v1["sma5_rel"]),
        "sma20_rel": float(v1["sma20_rel"]),
        "slope_norm": float(v1["slope_norm"]),
        "slope_r2": float(v1["slope_r2"]),
        "roc10": float(v1["roc10"]),
        "volatility": float(v1["volatility"]),
        "rsi14": float(v1["rsi14"]),
        "ret_1": float(ret_1),
        "ret_5": float(ret_5),
        "ret_20": float(ret_20),
        "gap": float(gap),
        "range": float(rng),
        "close_pos": float(close_pos),
        "rel_volume": float(rel_volume),
        "vol_5": float(vol_5),
        "vol_ratio": float(vol_ratio),
        "dist_high": float(dist_high),
        "dist_low": float(dist_low),
        "reversal_5_10": float(reversal_5_10),
        "z_ret_1": float(z_ret_1),
        "z_ret_5": float(z_ret_5),
        "z_sma20": float(z_sma20),
        "atr14_rel": float(atr14_rel),
        "mkt_rel_5": float(mkt_rel_5),
        "mkt_rel_10": float(mkt_rel_10),
        "beta_20": float(beta_20),
        "idio_ret_5": float(idio_ret_5),
        "sec_rel_10_loo": float(sec_rel_10_loo),
        "spy_trend_60": float(spy_trend_60),
        "spy_vol_20": float(spy_vol_20),
        "amihud_20": float(amihud_20),
        "dow_sin": float(dow_sin),
        "dow_cos": float(dow_cos),
        "month_sin": float(month_sin),
        "month_cos": float(month_cos),
    }


def _aligned(series: pd.Series, index: pd.DatetimeIndex) -> np.ndarray:
    return series.reindex(index, method="ffill").to_numpy(dtype=float)


def build_dataset_v3(
    raw: dict[str, pd.DataFrame],
    horizon: int,
    deadband: float = DEADBAND,
    feature_columns: list[str] | None = None,
) -> pd.DataFrame:
    """Build PIT-safe V3 dataset with 3-class labels AND vol-scaled forward log-return."""
    if "SPY" not in raw:
        raise SystemExit("build_dataset_v3 needs SPY in raw")
    cols = feature_columns or V3_COLUMNS
    label_col = f"label_{horizon}d"
    frames: list[pd.DataFrame] = []
    dropped = 0
    for sym in APP_TICKERS:
        if sym not in raw:
            continue
        df = raw[sym].sort_index()
        closes = df["close"].to_numpy(dtype=float)
        opens = df["open"].to_numpy(dtype=float)
        highs = df["high"].to_numpy(dtype=float)
        lows = df["low"].to_numpy(dtype=float)
        vols = df["volume"].to_numpy(dtype=float)
        spy_c = _aligned(raw["SPY"]["close"], df.index)

        sec = V3_SECTOR_OF[sym]
        peers = [p for p in V3_SECTORS[sec] if p != sym and p in raw]
        if not peers:
            peers = ["SPY"]
        peer_c = np.stack([_aligned(raw[p]["close"], df.index) for p in peers])
        n = len(closes)
        rows: list[dict] = []
        for t in range(V3_MIN_CANDLES, n - horizon):
            try:
                ts_ms = int(pd.Timestamp(df.index[t]).tz_localize("UTC").timestamp() * 1000) if pd.Timestamp(df.index[t]).tzinfo is None else int(pd.Timestamp(df.index[t]).timestamp() * 1000)
                feat = compute_v3_row(
                    opens[: t + 1], highs[: t + 1], lows[: t + 1],
                    closes[: t + 1], vols[: t + 1],
                    spy_c[: t + 1], peer_c[:, : t + 1], ts_ms,
                )
            except ValueError:
                dropped += 1
                continue
            if not all(np.isfinite(feat[k]) for k in cols):
                dropped += 1
                continue

            # Trailing 20d vol for target scaling (identical to feat['vol_20'] floor)
            c_win = closes[t - 20 : t + 1]
            r20 = (c_win[1:] - c_win[:-1]) / c_win[:-1]
            vol_20 = float(r20.std(ddof=1)) if len(r20) >= 2 else 0.0
            vol_scale = max(vol_20, 1e-4) * math.sqrt(horizon)
            fwd_simple = closes[t + horizon] / closes[t] - 1.0
            fwd_log = math.log(closes[t + horizon] / closes[t])
            y_zlog = fwd_log / vol_scale

            row = {
                "date": df.index[t],
                "close": float(closes[t]),
                "vol_20": float(vol_20),
                "fwd_ret": float(fwd_simple),
                "fwd_log": float(fwd_log),
                "y_zlog": float(y_zlog),
            }
            for k in cols:
                row[k] = feat[k]
            row[label_col] = "UP" if fwd_simple > deadband else ("DOWN" if fwd_simple < -deadband else "NEUTRAL")
            rows.append(row)
        if rows:
            frames.append(pd.DataFrame(rows).assign(symbol=sym))
    data = pd.concat(frames, ignore_index=True) if frames else pd.DataFrame()
    if not data.empty:
        data["date"] = pd.to_datetime(data["date"])
        data = data.sort_values(["date", "symbol"]).reset_index(drop=True)
    print(f"[v3 h={horizon}] {len(data):,} rows, dropped_nonfinite={dropped:,}")
    return data
