"""Stage 1 Baseline Forensics & Honest Benchmark Audit.

Evaluates naive and baseline predictors across identical common-panel dates
for horizons h = 1..5:
  - zero_return (always NEUTRAL)
  - train_majority (per-fold training majority)
  - momentum_5d (sign of trailing 5-session return vs ±0.1% deadband)
  - js_heuristic (literal Backend/ml/predictor.js scoreFeatures via Node)
  - canonical_onnx (Backend/ml/models/predictor-{h}d.onnx if present)

Usage (Backend cwd):
  .venv/bin/python -m ml.python.baseline_audit --data-dir data/raw/latest \
      --out ml/experiments/baseline_audit.json
"""
from __future__ import annotations

import argparse
import hashlib
import json
import subprocess
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pandas as pd

from .data import APP_TICKERS
from .experiment import ece_score, load_raw
from .features import DEADBAND, FEATURE_COLUMNS, HORIZONS, build_dataset
from .train import CLASSES, CLASS_TO_IDX, ML_DIR, compute_metrics, split_by_date


def _js_heuristic_batch(rows_closes: list[list[float]], horizon: int) -> np.ndarray:
    """Invoke Node predictor.js scoreFeatures batch-wise so JS math is exact."""
    script = (
        "import { computeFeatures } from './ml/features.js';"
        "import { scoreFeatures } from './ml/predictor.js';"
        "let raw = '';"
        "process.stdin.on('data', d => raw += d);"
        "process.stdin.on('end', () => {"
        "  const { series, horizon } = JSON.parse(raw);"
        "  const out = series.map(closes => {"
        "    const candles = closes.map((c, i) => ({ timestamp: new Date(Date.UTC(2020,0,1)+i*86400000), close: c }));"
        "    const f = computeFeatures(candles);"
        "    const p = scoreFeatures(f, { horizon });"
        "    return [p.direction, p.confidence];"
        "  });"
        "  process.stdout.write(JSON.stringify(out));"
        "});"
    )
    payload = json.dumps({"series": rows_closes, "horizon": horizon})
    proc = subprocess.run(
        ["node", "--input-type=module", "-e", script],
        input=payload,
        text=True,
        capture_output=True,
        cwd=ML_DIR.parent,
        check=True,
    )
    preds = json.loads(proc.stdout)
    probs = np.zeros((len(preds), 3), dtype=float)
    for i, (direction, conf) in enumerate(preds):
        idx = CLASS_TO_IDX.get(direction, 1)
        c = float(np.clip(conf, 0.34, 0.95))
        rem = (1.0 - c) / 2.0
        probs[i, :] = rem
        probs[i, idx] = c
    return probs


def _economic_utility(probs: np.ndarray, fwd_rets: np.ndarray, cost_bps_roundtrip: float = 10.0) -> dict:
    """Sign-return utility for long (+1) on UP, short (-1) on DOWN, flat (0) on NEUTRAL."""
    pred = probs.argmax(axis=1)
    pos = np.where(pred == 2, 1.0, np.where(pred == 0, -1.0, 0.0))
    gross = pos * fwd_rets
    cost = np.abs(pos) * (cost_bps_roundtrip / 10_000.0)
    net = gross - cost
    active = int((pos != 0).sum())
    return {
        "n_active": active,
        "gross_mean_bps": float(np.mean(gross) * 10_000.0),
        "net_mean_bps": float(np.mean(net) * 10_000.0),
        "gross_hit_rate": float((gross[pos != 0] > 0).mean()) if active else None,
        "net_hit_rate": float((net[pos != 0] > 0).mean()) if active else None,
    }


def _eval_probs(name: str, y_true: np.ndarray, probs: np.ndarray, fwd_rets: np.ndarray) -> dict:
    m = compute_metrics(y_true, probs, CLASSES)
    m["brier"] = float(np.mean(np.sum((probs - np.eye(3)[y_true]) ** 2, axis=1)))
    m["ece"] = ece_score(y_true, probs)
    m["utility_10bps"] = _economic_utility(probs, fwd_rets, cost_bps_roundtrip=10.0)
    m["name"] = name
    return m


def audit_horizon(raw: dict[str, pd.DataFrame], horizon: int, include_heuristic: bool = True) -> dict:
    frames = []
    for sym in APP_TICKERS:
        if sym not in raw:
            continue
        df = raw[sym].sort_index()
        ds = build_dataset(df, horizons=(horizon,), deadband=DEADBAND)
        if ds.empty:
            continue
        closes = df["close"].to_numpy(dtype=float)
        idx_map = {d: i for i, d in enumerate(df.index)}
        ret5 = []
        fwd_ret = []
        win30 = []
        for dt in ds["date"]:
            t = idx_map[pd.Timestamp(dt)]
            ret5.append(float(closes[t] / closes[t - 5] - 1.0))
            fwd_ret.append(float(closes[t + horizon] / closes[t] - 1.0))
            win30.append([float(x) for x in closes[t - 29 : t + 1]])
        ds = ds.assign(symbol=sym, ret_5=ret5, fwd_ret=fwd_ret, win30=win30)
        frames.append(ds)
    data = pd.concat(frames, ignore_index=True)
    data["date"] = pd.to_datetime(data["date"])
    data = data.sort_values(["date", "symbol"]).reset_index(drop=True)

    label_col = f"label_{horizon}d"
    tr_df, _, te_df = split_by_date(data, label_col, horizon)
    y_tr = np.array([CLASS_TO_IDX[v] for v in tr_df[label_col]])
    y_te = np.array([CLASS_TO_IDX[v] for v in te_df[label_col]])
    fwd_te = te_df["fwd_ret"].to_numpy(dtype=float)

    # Prior probabilities from training fold (empirical base rates)
    counts = np.bincount(y_tr, minlength=3).astype(float)
    prior = counts / counts.sum()
    maj_idx = int(np.argmax(counts))

    results = {}

    # 1. Zero-return / Random walk (always NEUTRAL)
    p_zero = np.tile([0.0, 1.0, 0.0], (len(y_te), 1))
    results["zero_return_neutral"] = _eval_probs("zero_return_neutral", y_te, p_zero, fwd_te)

    # 2. Training majority with empirical base-rate probabilities
    p_maj = np.tile(prior, (len(y_te), 1))
    # Ensure argmax matches maj_idx cleanly
    results["train_majority_prior"] = _eval_probs("train_majority_prior", y_te, p_maj, fwd_te)
    p_maj_hard = np.zeros_like(p_maj)
    p_maj_hard[:, maj_idx] = 1.0
    results["train_majority_hard"] = _eval_probs("train_majority_hard", y_te, p_maj_hard, fwd_te)

    # 3. Trailing 5d momentum baseline
    r5 = te_df["ret_5"].to_numpy(dtype=float)
    mom_cls = np.where(r5 > DEADBAND, 2, np.where(r5 < -DEADBAND, 0, 1))
    p_mom = np.full((len(y_te), 3), 0.1)
    p_mom[np.arange(len(y_te)), mom_cls] = 0.8
    results["momentum_5d"] = _eval_probs("momentum_5d", y_te, p_mom, fwd_te)

    # 4. Literal JS heuristic on sealed test window
    if include_heuristic:
        p_heu = _js_heuristic_batch(te_df["win30"].tolist(), horizon)
        results["js_heuristic"] = _eval_probs("js_heuristic", y_te, p_heu, fwd_te)

    # 5. Canonical ONNX if present
    onnx_path = ML_DIR / "models" / f"predictor-{horizon}d.onnx"
    if onnx_path.exists():
        import onnxruntime as ort
        from .evaluate import onnx_probs

        meta = json.loads((ML_DIR / "models" / f"predictor-{horizon}d.meta.json").read_text())
        sess = ort.InferenceSession(str(onnx_path))
        X_te = te_df[meta["feature_columns"]].to_numpy(dtype=np.float32)
        p_can = onnx_probs(sess, X_te, meta["classes"])
        results["canonical_onnx"] = _eval_probs("canonical_onnx", y_te, p_can, fwd_te)
    else:
        results["canonical_onnx"] = {"present": False, "note": f"Missing {onnx_path}"}

    return {
        "horizon": horizon,
        "n_train": int(len(tr_df)),
        "n_test": int(len(te_df)),
        "test_start": str(te_df["date"].min().date()),
        "test_end": str(te_df["date"].max().date()),
        "baselines": results,
    }


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--data-dir", default="data/raw/latest")
    ap.add_argument("--horizons", nargs="*", type=int, default=list(HORIZONS))
    ap.add_argument("--out", default="ml/experiments/baseline_audit.json")
    ap.add_argument("--skip-heuristic", action="store_true")
    args = ap.parse_args()

    raw = load_raw(args.data_dir)
    manifest_path = Path(ML_DIR.parent / args.data_dir / "MANIFEST.json")
    data_sha = hashlib.sha256(manifest_path.read_bytes()).hexdigest()[:16] if manifest_path.exists() else None

    report = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "data_dir": args.data_dir,
        "manifest_sha256": data_sha,
        "canonical_models_present": (ML_DIR / "models" / "predictor-2d.onnx").exists(),
        "horizons": {},
    }
    for h in args.horizons:
        h_rep = audit_horizon(raw, h, include_heuristic=not args.skip_heuristic)
        report["horizons"][str(h)] = h_rep
        print(f"[baseline h={h}] n_test={h_rep['n_test']} ({h_rep['test_start']}..{h_rep['test_end']})")
        for name, m in h_rep["baselines"].items():
            if "accuracy" not in m:
                print(f"  {name:<22} ABSENT")
                continue
            print(
                f"  {name:<22} acc={m['accuracy']:.4f} bal={m['balanced_accuracy']:.4f} "
                f"macroF1={m['macro_f1']:.4f} brier={m['brier']:.4f} ece={m['ece']:.4f} "
                f"net_bps={m['utility_10bps']['net_mean_bps']:.2f}"
            )

    out_path = ML_DIR.parent / args.out if not Path(args.out).is_absolute() else Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(report, indent=2))
    print(f"[baseline] wrote {out_path}")


if __name__ == "__main__":
    main()
