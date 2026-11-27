"""Generate deterministic V3 parity fixture (ml/python/fixtures/v3_parity.json)."""
from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import pandas as pd

from .features_v3 import V3_COLUMNS, _aligned, compute_v3_row
from .calibrate import apply_logit_calibration


def _mk_series(n: int = 65, seed: int = 7):
    rng = np.random.default_rng(seed)
    c = 100.0 * np.exp(np.cumsum(rng.normal(0.0006, 0.015, n)))
    o = np.hstack([c[0], c[:-1]]) * (1 + rng.normal(0, 0.003, n))
    h = np.maximum(o, c) * (1 + np.abs(rng.normal(0, 0.006, n)))
    l = np.minimum(o, c) * (1 - np.abs(rng.normal(0, 0.006, n)))
    v = rng.integers(500_000, 3_000_000, n).astype(float)
    spy = 400.0 * np.exp(np.cumsum(rng.normal(0.0004, 0.009, n)))
    peers = np.stack([
        90.0 * np.exp(np.cumsum(rng.normal(0.0005, 0.012, n))),
        110.0 * np.exp(np.cumsum(rng.normal(0.0002, 0.014, n))),
    ])
    ts_ms = int(pd.Timestamp("2026-10-15T20:00:00Z").timestamp() * 1000)
    return o, h, l, c, v, spy, peers, ts_ms


def main() -> None:
    o, h, l, c, v, spy, peers, ts_ms = _mk_series()
    fx = {
        "trend_noise": {
            "inputs": {
                "o": o.tolist(), "h": h.tolist(), "l": l.tolist(),
                "c": c.tolist(), "v": v.tolist(), "spy": spy.tolist(),
                "peers": peers.tolist(), "ts_utc_ms": ts_ms,
            },
            "expected": compute_v3_row(o, h, l, c, v, spy, peers, ts_ms),
        },
        "flat_zero_vol": {
            "inputs": {
                "o": [100.0] * 65, "h": [100.0] * 65, "l": [100.0] * 65,
                "c": [100.0] * 65, "v": [0.0] * 65, "spy": [400.0] * 65,
                "peers": [[50.0] * 65], "ts_utc_ms": ts_ms,
            },
            "expected": compute_v3_row(
                np.full(65, 100.0), np.full(65, 100.0), np.full(65, 100.0),
                np.full(65, 100.0), np.zeros(65), np.full(65, 400.0),
                np.full((1, 65), 50.0), ts_ms,
            ),
        },
    }

    # Gappy SPY / peer alignment case
    dates = pd.bdate_range("2026-07-01", periods=65, tz="UTC")
    idx = pd.DatetimeIndex(dates)
    spy_keep = [i for i in range(65) if i % 4 != 2]
    p0_keep = [i for i in range(65) if i % 5 != 3]
    spy_s = pd.Series(spy[spy_keep], index=idx[spy_keep])
    p0_s = pd.Series(peers[0, p0_keep], index=idx[p0_keep])
    last_ms = int(dates[-1].timestamp() * 1000)
    fx["gap_ffill"] = {
        "candles": {
            "t": [d.isoformat() for d in dates],
            "o": o.tolist(), "h": h.tolist(), "l": l.tolist(), "c": c.tolist(), "v": v.tolist(),
        },
        "spy_gappy": {"t": [d.isoformat() for d in idx[spy_keep]], "c": spy[spy_keep].tolist()},
        "peers_gappy": [{"t": [d.isoformat() for d in idx[p0_keep]], "c": peers[0, p0_keep].tolist()}],
        "expected": compute_v3_row(
            o, h, l, c, v, _aligned(spy_s, idx), np.stack([_aligned(p0_s, idx)]), last_ms
        ),
    }

    probe_probs = [0.22, 0.04, 0.74]
    probe_T = 1.27
    probe_bias = [-0.08, -0.05, 0.13]
    probe_expected = [float(x) for x in apply_logit_calibration(np.array([probe_probs]), probe_T, probe_bias)[0]]

    out = Path(__file__).with_name("fixtures") / "v3_parity.json"
    out.write_text(json.dumps({
        "columns": V3_COLUMNS,
        "cases": fx,
        "logit_calibration_probe": {
            "probs": probe_probs,
            "temperature": probe_T,
            "logit_bias": probe_bias,
            "expected": probe_expected,
        },
    }, indent=2))
    print(f"wrote {out} ({len(V3_COLUMNS)} columns)")


if __name__ == "__main__":
    main()
