"""Stage 4 V3 training, feature ablation, temperature calibration, and conformal quantiles.

Usage (Backend cwd):
  .venv/bin/python -m ml.python.train_v3 --data-dir data/raw/latest --horizons 1 2 3 4 5
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from datetime import datetime, timezone
from pathlib import Path

for _k in ("OMP_NUM_THREADS", "OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS", "NUMEXPR_NUM_THREADS"):
    os.environ.setdefault(_k, "1")

import numpy as np
import pandas as pd

from .baseline_audit import _js_heuristic_batch
from .calibrate import (
    apply_logit_calibration,
    apply_temperature_probs,
    date_block_bootstrap_excess_utility,
    enforce_quantile_monotonicity,
    fit_conformal_margin,
    fit_logit_calibration,
    fit_temperature,
    interval_metrics,
    selective_abstain_table,
)
from .experiment import ece_score, load_raw, selection_holdout_split, walk_forward_folds
from .features import HORIZONS
from .features_v3 import V3_COLUMNS, V3_GROUPS, build_dataset_v3
from .train import CLASSES, CLASS_TO_IDX, ML_DIR, compute_metrics

SEED = 7


def _make_classifiers(kind: str):
    from lightgbm import LGBMClassifier
    from sklearn.impute import SimpleImputer
    from sklearn.linear_model import LogisticRegression
    from sklearn.pipeline import make_pipeline
    from sklearn.preprocessing import StandardScaler
    from xgboost import XGBClassifier

    if kind == "ridge_logreg":
        return make_pipeline(
            SimpleImputer(strategy="median"),
            StandardScaler(),
            LogisticRegression(C=0.05, max_iter=500, random_state=SEED),
        )
    if kind == "lgbm_reg":
        return LGBMClassifier(
            n_estimators=120,
            max_depth=3,
            num_leaves=7,
            min_child_samples=200,
            learning_rate=0.03,
            reg_lambda=10.0,
            reg_alpha=1.0,
            subsample=0.8,
            subsample_freq=1,
            colsample_bytree=0.7,
            n_jobs=1,
            verbosity=-1,
            random_state=SEED,
            deterministic=True,
            force_col_wise=True,
        )
    if kind == "xgb_reg":
        return XGBClassifier(
            n_estimators=120,
            max_depth=3,
            learning_rate=0.03,
            min_child_weight=100,
            reg_lambda=10.0,
            reg_alpha=1.0,
            subsample=0.8,
            colsample_bytree=0.7,
            objective="multi:softprob",
            num_class=3,
            eval_metric="mlogloss",
            tree_method="hist",
            n_jobs=1,
            random_state=SEED,
        )
    raise ValueError(f"Unknown classifier kind: {kind}")


def _make_quantile_lgbm(alpha: float):
    from lightgbm import LGBMRegressor

    return LGBMRegressor(
        objective="quantile",
        alpha=alpha,
        n_estimators=120,
        max_depth=3,
        num_leaves=7,
        min_child_samples=200,
        learning_rate=0.03,
        reg_lambda=10.0,
        subsample=0.8,
        subsample_freq=1,
        colsample_bytree=0.7,
        n_jobs=1,
        verbosity=-1,
        random_state=SEED,
        deterministic=True,
        force_col_wise=True,
    )


def _brier(y: np.ndarray, probs: np.ndarray) -> float:
    return float(np.mean(np.sum((probs - np.eye(3)[y]) ** 2, axis=1)))


def _eval_cls(y: np.ndarray, probs: np.ndarray) -> dict:
    m = compute_metrics(y, probs, CLASSES)
    m["brier"] = _brier(y, probs)
    m["ece"] = ece_score(y, probs)
    return m


def run_feature_ablation(df: pd.DataFrame, sel_dates: list, horizon: int) -> tuple[list[str], dict]:
    """Leave-one-group-out purged OOF ablation on Brier score; drop harmful groups."""
    folds = walk_forward_folds(sel_dates, horizon, k=3)
    label_col = f"label_{horizon}d"

    def oof_brier(cols: list[str]) -> tuple[float, float]:
        ps, ys = [], []
        for tr_d, te_d in folds:
            tr = df[df["date"].isin(tr_d)]
            te = df[df["date"].isin(te_d)]
            Xtr, ytr = tr[cols].to_numpy(dtype=float), np.array([CLASS_TO_IDX[v] for v in tr[label_col]])
            Xte, yte = te[cols].to_numpy(dtype=float), np.array([CLASS_TO_IDX[v] for v in te[label_col]])
            est = _make_classifiers("lgbm_reg").fit(Xtr, ytr)
            ps.append(est.predict_proba(Xte))
            ys.append(yte)
        p_all = np.vstack(ps)
        y_all = np.concatenate(ys)
        return _brier(y_all, p_all), compute_metrics(y_all, p_all, CLASSES)["macro_f1"]

    base_brier, base_f1 = oof_brier(V3_COLUMNS)
    ablation = {"full_v3": {"brier": base_brier, "macro_f1": base_f1, "delta_brier": 0.0}}
    dropped_groups = []
    for gname, gcols in V3_GROUPS.items():
        if gname == "G1_trend_v1":
            continue
        sub_cols = [c for c in V3_COLUMNS if c not in gcols]
        b, f1 = oof_brier(sub_cols)
        delta = b - base_brier
        ablation[f"drop_{gname}"] = {"brier": b, "macro_f1": f1, "delta_brier": round(delta, 6)}
        if delta < -1e-4:  # dropping this group strictly reduced OOF Brier
            dropped_groups.append(gname)

    kept_cols = [
        c for c in V3_COLUMNS
        if not any(c in V3_GROUPS[g] for g in dropped_groups)
    ]
    ablation["dropped_groups"] = dropped_groups
    ablation["kept_columns"] = kept_cols
    print(f"[ablation h={horizon}] full_brier={base_brier:.5f} dropped_groups={dropped_groups} kept={len(kept_cols)} cols")
    return kept_cols, ablation


def train_horizon(
    raw: dict[str, pd.DataFrame],
    horizon: int,
    out_dir: Path,
    feature_cols: list[str] | None = None,
    do_ablation: bool = False,
) -> dict:
    df = build_dataset_v3(raw, horizon, feature_columns=V3_COLUMNS)
    label_col = f"label_{horizon}d"
    dates = sorted(pd.to_datetime(df["date"]).unique())
    sel_dates, hold_dates = selection_holdout_split(dates, horizon)

    ablation_rep = None
    if do_ablation and feature_cols is None:
        feature_cols, ablation_rep = run_feature_ablation(df, sel_dates, horizon)
    cols = feature_cols or V3_COLUMNS

    sel_df = df[df["date"].isin(sel_dates)].reset_index(drop=True)
    hold_df = df[df["date"].isin(hold_dates)].reset_index(drop=True)

    folds = walk_forward_folds(sel_dates, horizon, k=3)
    oof_probs: dict[str, list[np.ndarray]] = {k: [] for k in ("ridge_logreg", "lgbm_reg", "xgb_reg")}
    oof_y: list[np.ndarray] = []
    oof_dates_parts: list[np.ndarray] = []
    oof_z_true: list[np.ndarray] = []
    oof_q10, oof_q50, oof_q90 = [], [], []

    for tr_d, te_d in folds:
        tr = sel_df[sel_df["date"].isin(tr_d)]
        te = sel_df[sel_df["date"].isin(te_d)]
        Xtr, ytr = tr[cols].to_numpy(dtype=float), np.array([CLASS_TO_IDX[v] for v in tr[label_col]])
        Xte, yte = te[cols].to_numpy(dtype=float), np.array([CLASS_TO_IDX[v] for v in te[label_col]])
        oof_y.append(yte)
        oof_dates_parts.append(te["date"].to_numpy())
        oof_z_true.append(te["y_zlog"].to_numpy(dtype=float))

        for k in oof_probs:
            est = _make_classifiers(k).fit(Xtr, ytr)
            oof_probs[k].append(est.predict_proba(Xte))

        z_tr = tr["y_zlog"].to_numpy(dtype=float)
        q10_m = _make_quantile_lgbm(0.10).fit(Xtr, z_tr)
        q50_m = _make_quantile_lgbm(0.50).fit(Xtr, z_tr)
        q90_m = _make_quantile_lgbm(0.90).fit(Xtr, z_tr)
        oof_q10.append(q10_m.predict(Xte))
        oof_q50.append(q50_m.predict(Xte))
        oof_q90.append(q90_m.predict(Xte))

    y_oof_all = np.concatenate(oof_y)
    dates_oof_all = np.concatenate(oof_dates_parts)
    z_oof_all = np.concatenate(oof_z_true)
    q10_oof, q50_oof, q90_oof = enforce_quantile_monotonicity(
        np.concatenate(oof_q10), np.concatenate(oof_q50), np.concatenate(oof_q90)
    )
    conformal_q = fit_conformal_margin(z_oof_all, q10_oof, q90_oof, alpha=0.20)
    oof_int_metrics = interval_metrics(z_oof_all, q10_oof, q90_oof, conformal_q)

    # Evaluate each model on pooled purged OOF + fit regularized (T, logit_bias) strictly on recent 35% OOF dates
    oof_summary = {}
    cals = {}
    for k, parts in oof_probs.items():
        p_raw = np.vstack(parts)
        T, logit_bias = fit_logit_calibration(p_raw, y_oof_all, dates_oof_all, recent_fraction=0.35, reg_lambda=1e-3)
        cals[k] = (T, logit_bias)
        p_cal = apply_logit_calibration(p_raw, T, logit_bias)
        oof_summary[k] = {
            "raw": _eval_cls(y_oof_all, p_raw),
            "calibrated": _eval_cls(y_oof_all, p_cal),
            "temperature": T,
            "logit_bias": logit_bias,
        }

    # Winner selected strictly on OOF calibrated Brier (never touched holdout)
    winner = min(oof_summary, key=lambda k: oof_summary[k]["calibrated"]["brier"])
    winner_T, winner_bias = cals[winner]

    # Refit winner classifier + quantile regressors on full selection zone
    X_sel = sel_df[cols].to_numpy(dtype=float)
    y_sel = np.array([CLASS_TO_IDX[v] for v in sel_df[label_col]])
    z_sel = sel_df["y_zlog"].to_numpy(dtype=float)

    X_hold = hold_df[cols].to_numpy(dtype=float)
    y_hold = np.array([CLASS_TO_IDX[v] for v in hold_df[label_col]])
    z_hold = hold_df["y_zlog"].to_numpy(dtype=float)

    cls_est = _make_classifiers(winner).fit(X_sel, y_sel)
    q10_est = _make_quantile_lgbm(0.10).fit(X_sel, z_sel)
    q50_est = _make_quantile_lgbm(0.50).fit(X_sel, z_sel)
    q90_est = _make_quantile_lgbm(0.90).fit(X_sel, z_sel)

    p_hold_raw = cls_est.predict_proba(X_hold)
    p_hold_cal = apply_logit_calibration(p_hold_raw, winner_T, winner_bias)

    # Empirical majority prior baseline + JS heuristic baseline on identical holdout
    counts = np.bincount(y_sel, minlength=3).astype(float)
    prior = counts / counts.sum()
    p_maj_hold = np.tile(prior, (len(y_hold), 1))

    series_for_js = []
    for sym, dt in zip(hold_df["symbol"], pd.to_datetime(hold_df["date"])):
        closes = raw[sym]["close"].loc[:dt].iloc[-30:].to_numpy(dtype=float)
        series_for_js.append([float(x) for x in closes])
    p_js_hold = _js_heuristic_batch(series_for_js, horizon)

    q10_h, q50_h, q90_h = enforce_quantile_monotonicity(
        q10_est.predict(X_hold), q50_est.predict(X_hold), q90_est.predict(X_hold)
    )
    hold_int_raw = interval_metrics(z_hold, q10_h, q90_h, 0.0)
    hold_int_conf = interval_metrics(z_hold, q10_h, q90_h, conformal_q)

    # Segmented holdout evaluation (bull/bear, high/low vol)
    vol_med = float(hold_df["volatility"].median())
    hold_df_eval = hold_df.copy()
    hold_df_eval["_pred"] = p_hold_cal.argmax(axis=1)
    hold_df_eval["_true"] = y_hold
    segments = {}
    for seg_name, mask in (
        ("bull_regime", hold_df_eval["spy_trend_60"] > 0),
        ("bear_regime", hold_df_eval["spy_trend_60"] <= 0),
        ("high_vol", hold_df_eval["volatility"] > vol_med),
        ("low_vol", hold_df_eval["volatility"] <= vol_med),
    ):
        sub = hold_df_eval[mask]
        if len(sub):
            segments[seg_name] = {
                "n": int(len(sub)),
                "accuracy": float((sub["_pred"] == sub["_true"]).mean()),
                "brier": _brier(sub["_true"].to_numpy(), p_hold_cal[mask.to_numpy()]),
            }

    # Export clean standard ONNX graphs (no onnx.helper surgery!)
    import onnxmltools
    from onnxmltools.convert.common.data_types import FloatTensorType
    from skl2onnx import convert_sklearn
    from skl2onnx.common.data_types import FloatTensorType as SklFloatTensorType

    onnx_dir = out_dir / "onnx"
    onnx_dir.mkdir(parents=True, exist_ok=True)
    initial = [("features", FloatTensorType([None, len(cols)]))]

    if winner == "ridge_logreg":
        skl_initial = [("features", SklFloatTensorType([None, len(cols)]))]
        cls_onnx = convert_sklearn(cls_est, initial_types=skl_initial, options={id(cls_est): {"zipmap": False}}, target_opset=12)
    elif winner == "lgbm_reg":
        cls_onnx = onnxmltools.convert_lightgbm(cls_est, initial_types=initial, target_opset=12, zipmap=False)
    else:
        cls_onnx = onnxmltools.convert_xgboost(cls_est, initial_types=initial, target_opset=12)

    cls_path = onnx_dir / f"predictor-v3-{horizon}d.onnx"
    cls_path.write_bytes(cls_onnx.SerializeToString())

    for qname, qest in (("q10", q10_est), ("q50", q50_est), ("q90", q90_est)):
        qonx = onnxmltools.convert_lightgbm(qest, initial_types=initial, target_opset=12)
        (onnx_dir / f"quantile-v3-{horizon}d-{qname}.onnx").write_bytes(qonx.SerializeToString())

    # Parity fixture row for Node verifyExperimentV3.js
    fx_idx = int(len(X_hold) // 2)
    fx_row = X_hold[fx_idx].astype(np.float32)
    fixture = {
        "horizon": horizon,
        "winner": winner,
        "feature_columns": cols,
        "feature_vector": [float(x) for x in fx_row],
        "temperature": winner_T,
        "logit_bias": winner_bias,
        "conformal_q": conformal_q,
        "raw_probs": [float(x) for x in p_hold_raw[fx_idx]],
        "calibrated_probs": [float(x) for x in p_hold_cal[fx_idx]],
        "expected_direction": CLASSES[int(p_hold_cal[fx_idx].argmax())],
        "quantiles_z": [float(q10_h[fx_idx]), float(q50_h[fx_idx]), float(q90_h[fx_idx])],
        "last_close": float(hold_df.iloc[fx_idx]["close"]),
        "vol_20": float(hold_df.iloc[fx_idx]["vol_20"]),
    }
    (onnx_dir / f"fixture-v3-{horizon}d.json").write_text(json.dumps(fixture, indent=2))

    # Economic utility + selective abstain + moving block bootstrap (net of 10 bps round-trip)
    pred_cls = p_hold_cal.argmax(axis=1)
    pos = np.where(pred_cls == 2, 1.0, np.where(pred_cls == 0, -1.0, 0.0))
    maj_cls = p_maj_hold.argmax(axis=1)
    maj_pos = np.where(maj_cls == 2, 1.0, np.where(maj_cls == 0, -1.0, 0.0))
    fwd = hold_df["fwd_ret"].to_numpy(dtype=float)
    net_bps = float(np.mean(pos * fwd - np.abs(pos) * 0.001) * 10_000.0)
    maj_net_bps = float(np.mean(maj_pos * fwd - np.abs(maj_pos) * 0.001) * 10_000.0)
    excess_boot = date_block_bootstrap_excess_utility(hold_df["date"].to_numpy(), pos, maj_pos, fwd, block_size=20, n_boot=500, seed=SEED)
    abstain_tab = selective_abstain_table(y_hold, p_hold_cal, fwd, taus=(0.05, 0.10, 0.15))

    rep = {
        "horizon": horizon,
        "winner": winner,
        "temperature": winner_T,
        "logit_bias": winner_bias,
        "conformal_q": conformal_q,
        "feature_columns": cols,
        "n_sel": int(len(sel_df)),
        "n_hold": int(len(hold_df)),
        "hold_start": str(hold_df["date"].min().date()),
        "hold_end": str(hold_df["date"].max().date()),
        "ablation": ablation_rep,
        "oof": oof_summary,
        "oof_conformal_80": oof_int_metrics,
        "holdout": {
            "majority_prior": _eval_cls(y_hold, p_maj_hold),
            "js_heuristic": _eval_cls(y_hold, p_js_hold),
            "v3_raw": _eval_cls(y_hold, p_hold_raw),
            "v3_calibrated": _eval_cls(y_hold, p_hold_cal),
            "interval_raw": hold_int_raw,
            "interval_conformal": hold_int_conf,
            "selective_abstain": abstain_tab,
            "net_utility_10bps": net_bps,
            "majority_net_utility_10bps": maj_net_bps,
            "bootstrap_excess_20d": excess_boot,
        },
        "segments": segments,
        "onnx_sha256": hashlib.sha256(cls_path.read_bytes()).hexdigest(),
    }
    print(
        f"[v3 h={horizon}] winner={winner} T={winner_T:.3f} "
        f"hold_brier={rep['holdout']['v3_calibrated']['brier']:.4f} (maj={rep['holdout']['majority_prior']['brier']:.4f}) "
        f"ece={rep['holdout']['v3_calibrated']['ece']:.4f} "
        f"macroF1={rep['holdout']['v3_calibrated']['macro_f1']:.4f} "
        f"cov80={hold_int_conf['coverage']:.3f} (c={conformal_q:.3f})"
    )
    return rep


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--data-dir", default="data/raw/latest")
    ap.add_argument("--horizons", nargs="*", type=int, default=list(HORIZONS))
    ap.add_argument("--out", default=None)
    args = ap.parse_args()

    raw = load_raw(args.data_dir)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S")
    out_dir = Path(args.out) if args.out else (ML_DIR / "experiments" / f"v3-{stamp}")
    out_dir.mkdir(parents=True, exist_ok=True)

    # Run ablation once on primary h=2 to prune harmful feature groups cleanly
    kept_cols = None
    summary = {"stamp": stamp, "data_dir": args.data_dir, "seed": SEED, "horizons": {}}
    # Run h=2 first if present so ablation drives all horizons consistently
    ordered_h = ([2] if 2 in args.horizons else []) + [h for h in args.horizons if h != 2]
    for h in ordered_h:
        rep = train_horizon(raw, h, out_dir, feature_cols=kept_cols, do_ablation=(kept_cols is None))
        if kept_cols is None:
            kept_cols = rep["feature_columns"]
        (out_dir / f"report-v3-{h}d.json").write_text(json.dumps(rep, indent=2, default=str))
        summary["horizons"][str(h)] = rep
    summary["kept_columns"] = kept_cols
    (out_dir / "SUMMARY.json").write_text(json.dumps(summary, indent=2, default=str))
    print(f"[train_v3] complete -> {out_dir}")


if __name__ == "__main__":
    main()
