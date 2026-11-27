"""Calibration & conformal uncertainty helpers (parity-matched to JS).

1. Scalar Temperature Scaling over 3-class probabilities/logits (`scipy.optimize`
   minimizing NLL on pooled purged OOF rows — never collapses rare NEUTRAL).
2. Split-conformal margin on quantile intervals [q10, q90] targeting (1 - alpha)
   empirical coverage (default 80%, alpha=0.20).
"""
from __future__ import annotations

import numpy as np
from scipy.optimize import minimize_scalar


def apply_temperature_probs(probs: np.ndarray, temperature: float = 1.0) -> np.ndarray:
    """Apply scalar temperature scaling to (N, C) probabilities."""
    p = np.asarray(probs, dtype=float)
    T = float(temperature) if np.isfinite(temperature) and temperature > 0 else 1.0
    if abs(T - 1.0) < 1e-9:
        return p
    log_p = np.log(np.clip(p, 1e-12, 1.0)) / T
    log_p -= log_p.max(axis=1, keepdims=True)
    exps = np.exp(log_p)
    return exps / exps.sum(axis=1, keepdims=True)


def fit_temperature(oof_probs: np.ndarray, oof_y: np.ndarray) -> float:
    """Fit scalar temperature T in [0.25, 8.0] minimizing OOF NLL."""
    y = np.asarray(oof_y, dtype=int)
    p = np.asarray(oof_probs, dtype=float)

    def nll(T: float) -> float:
        cal = apply_temperature_probs(p, T)
        chosen = np.clip(cal[np.arange(len(y)), y], 1e-12, 1.0)
        return float(-np.mean(np.log(chosen)))

    res = minimize_scalar(nll, bounds=(0.25, 8.0), method="bounded")
    return float(res.x) if res.success and np.isfinite(res.x) else 1.0


def enforce_quantile_monotonicity(q10: np.ndarray, q50: np.ndarray, q90: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Sort [q10, q50, q90] row-wise so crossing never violates q10 <= q50 <= q90."""
    stacked = np.sort(np.column_stack([q10, q50, q90]), axis=1)
    return stacked[:, 0], stacked[:, 1], stacked[:, 2]


def fit_conformal_margin(y_true: np.ndarray, q_lo: np.ndarray, q_hi: np.ndarray, alpha: float = 0.20) -> float:
    """Conformalized Quantile Regression (Romano et al.) finite-sample margin."""
    q_lo, _, q_hi = enforce_quantile_monotonicity(q_lo, 0.5 * (q_lo + q_hi), q_hi)
    scores = np.maximum(q_lo - y_true, y_true - q_hi)
    n = len(scores)
    if n == 0:
        return 0.0
    level = min(1.0, (1.0 - alpha) * (1.0 + 1.0 / n))
    margin = float(np.quantile(scores, level, method="higher" if hasattr(np, "quantile") else "linear"))
    return max(0.0, margin)


def interval_metrics(y_true: np.ndarray, q_lo: np.ndarray, q_hi: np.ndarray, conformal_q: float = 0.0) -> dict:
    """Empirical coverage + mean width of [q_lo - c, q_hi + c]."""
    q_lo_m, _, q_hi_m = enforce_quantile_monotonicity(q_lo, 0.5 * (q_lo + q_hi), q_hi)
    lo = q_lo_m - max(0.0, float(conformal_q))
    hi = q_hi_m + max(0.0, float(conformal_q))
    covered = (y_true >= lo) & (y_true <= hi)
    return {
        "coverage": float(np.mean(covered)),
        "mean_width_z": float(np.mean(hi - lo)),
        "n": int(len(y_true)),
    }
