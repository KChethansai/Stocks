"""Calibration, selective-abstain & conformal uncertainty helpers (parity-matched to JS).

1. Regularized Temperature + Zero-Sum Logit-Bias Calibration:
     z = log(clip(p, 1e-7, 1 - 1e-7))
     p_cal = softmax(z / T + b),  sum(b) = 0, T in [0.5, 3.0], ||b||_inf <= 0.5
   Fit strictly on the trailing 35% of purged OOF dates (zero holdout contact)
   minimizing NLL + 1e-3 * ||b||_2^2 via L-BFGS-B.
2. Split-conformal margin on quantile intervals [q10, q90] targeting (1 - alpha)
   empirical coverage (default 80%, alpha=0.20).
3. Selective-abstain evaluation & 20-date block-bootstrap utility CIs.
"""
from __future__ import annotations

import numpy as np
from scipy.optimize import minimize, minimize_scalar


def _project_bias(raw_b: np.ndarray, max_abs: float = 0.5) -> np.ndarray:
    b = np.asarray(raw_b, dtype=float)
    b = b - np.mean(b)
    m = float(np.max(np.abs(b)))
    if m > max_abs and m > 0:
        b = b * (max_abs / m)
    return b - np.mean(b)


def apply_logit_calibration(
    probs: np.ndarray,
    temperature: float = 1.0,
    logit_bias: list[float] | np.ndarray | None = None,
) -> np.ndarray:
    """Apply temperature scaling and additive zero-sum logit bias to (N, C) probabilities."""
    p = np.asarray(probs, dtype=float)
    T = float(temperature) if np.isfinite(temperature) and temperature > 0 else 1.0
    b = np.zeros(p.shape[1], dtype=float) if logit_bias is None else np.asarray(logit_bias, dtype=float)
    clipped = np.clip(p, 1e-7, 1.0 - 1e-7)
    logits = np.log(clipped) / T + b[None, :]
    logits -= logits.max(axis=1, keepdims=True)
    exps = np.exp(logits)
    return exps / exps.sum(axis=1, keepdims=True)


def apply_temperature_probs(probs: np.ndarray, temperature: float = 1.0) -> np.ndarray:
    """Backward-compatible wrapper around apply_logit_calibration with zero bias."""
    return apply_logit_calibration(probs, temperature=temperature, logit_bias=None)


def fit_temperature(oof_probs: np.ndarray, oof_y: np.ndarray) -> float:
    """Fit scalar temperature T in [0.5, 3.0] minimizing OOF NLL."""
    y = np.asarray(oof_y, dtype=int)
    p = np.asarray(oof_probs, dtype=float)

    def nll(T: float) -> float:
        cal = apply_logit_calibration(p, T, None)
        chosen = np.clip(cal[np.arange(len(y)), y], 1e-12, 1.0)
        return float(-np.mean(np.log(chosen)))

    res = minimize_scalar(nll, bounds=(0.5, 3.0), method="bounded")
    return float(res.x) if res.success and np.isfinite(res.x) else 1.0


def fit_logit_calibration(
    oof_probs: np.ndarray,
    oof_y: np.ndarray,
    oof_dates: np.ndarray | None = None,
    recent_fraction: float = 0.35,
    reg_lambda: float = 1e-3,
) -> tuple[float, list[float]]:
    """Fit (T, logit_bias) strictly on the most recent `recent_fraction` of purged OOF dates."""
    p = np.asarray(oof_probs, dtype=float)
    y = np.asarray(oof_y, dtype=int)
    if oof_dates is not None and len(oof_dates) == len(y):
        dates_arr = np.asarray(oof_dates)
        uniq = np.sort(np.unique(dates_arr))
        k = max(1, int(np.ceil(len(uniq) * recent_fraction)))
        keep_dates = set(uniq[-k:])
        mask = np.array([d in keep_dates for d in dates_arr], dtype=bool)
        p_win, y_win = p[mask], y[mask]
    else:
        n_win = max(1, int(np.ceil(len(y) * recent_fraction)))
        p_win, y_win = p[-n_win:], y[-n_win:]

    idx = np.arange(len(y_win))

    def obj(params: np.ndarray) -> float:
        T = float(params[0])
        b = _project_bias(params[1:4], max_abs=0.5)
        cal = apply_logit_calibration(p_win, T, b)
        chosen = np.clip(cal[idx, y_win], 1e-12, 1.0)
        nll = float(-np.mean(np.log(chosen)))
        return nll + float(reg_lambda) * float(np.sum(b * b))

    res = minimize(
        obj,
        x0=np.array([1.0, 0.0, 0.0, 0.0], dtype=float),
        method="L-BFGS-B",
        bounds=[(0.5, 3.0), (-0.5, 0.5), (-0.5, 0.5), (-0.5, 0.5)],
    )
    if not res.success or not np.all(np.isfinite(res.x)):
        return 1.0, [0.0, 0.0, 0.0]
    T_opt = float(np.clip(res.x[0], 0.5, 3.0))
    b_opt = _project_bias(res.x[1:4], max_abs=0.5)
    return T_opt, [float(x) for x in b_opt]


def enforce_quantile_monotonicity(
    q10: np.ndarray, q50: np.ndarray, q90: np.ndarray
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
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


def selective_abstain_table(
    y_true: np.ndarray,
    probs: np.ndarray,
    fwd_ret: np.ndarray,
    taus: tuple[float, ...] = (0.05, 0.10, 0.15),
    cost_bps_roundtrip: float = 10.0,
) -> dict[str, dict]:
    """Evaluate selective execution where |p_up - p_down| >= tau (otherwise abstain)."""
    y = np.asarray(y_true, dtype=int)
    p = np.asarray(probs, dtype=float)
    fwd = np.asarray(fwd_ret, dtype=float)
    margin = np.abs(p[:, 2] - p[:, 0])
    dir_sign = np.where(p[:, 2] >= p[:, 0], 1.0, -1.0)
    pred_cls = np.where(p[:, 2] >= p[:, 0], 2, 0)
    out: dict[str, dict] = {}
    for tau in taus:
        act = margin >= tau
        cov = float(np.mean(act))
        n_act = int(np.sum(act))
        if n_act == 0:
            out[f"{tau:.2f}"] = {"tau": tau, "coverage": 0.0, "n": 0, "precision": None, "net_utility_10bps": 0.0}
            continue
        # Directional precision on acted predictions vs realized directional outcome
        prec = float(np.mean(pred_cls[act] == y[act]))
        net = (dir_sign[act] * fwd[act] - (cost_bps_roundtrip / 10_000.0)) * 10_000.0
        out[f"{tau:.2f}"] = {
            "tau": tau,
            "coverage": cov,
            "n": n_act,
            "precision": prec,
            "net_utility_10bps": float(np.mean(net)),
        }
    return out


def date_block_bootstrap_excess_utility(
    dates: np.ndarray,
    v3_pos: np.ndarray,
    maj_pos: np.ndarray,
    fwd_ret: np.ndarray,
    block_size: int = 20,
    n_boot: int = 500,
    cost_bps_roundtrip: float = 10.0,
    seed: int = 7,
) -> dict:
    """Moving-block bootstrap on sorted trading dates comparing V3 vs majority net 10bps utility."""
    d_arr = np.asarray(dates)
    uniq = np.sort(np.unique(d_arr))
    cost = cost_bps_roundtrip / 10_000.0
    v3_net = (np.asarray(v3_pos) * np.asarray(fwd_ret) - np.abs(v3_pos) * cost) * 10_000.0
    maj_net = (np.asarray(maj_pos) * np.asarray(fwd_ret) - np.abs(maj_pos) * cost) * 10_000.0
    excess_row = v3_net - maj_net

    daily_excess = np.array([float(np.mean(excess_row[d_arr == d])) for d in uniq], dtype=float)
    n_days = len(daily_excess)
    if n_days < 2:
        return {"mean_excess_bps": float(np.mean(excess_row)), "ci95_low_bps": float(np.mean(excess_row)), "ci95_high_bps": float(np.mean(excess_row)), "n_dates": n_days}

    b = min(max(1, block_size), n_days)
    n_blocks = max(1, int(np.ceil(n_days / b)))
    starts = np.arange(0, max(1, n_days - b + 1))
    rng = np.random.default_rng(seed)
    boot = np.empty(n_boot, dtype=float)
    for i in range(n_boot):
        picked = rng.choice(starts, size=n_blocks, replace=True)
        sample = np.concatenate([daily_excess[s : s + b] for s in picked])[:n_days]
        boot[i] = float(np.mean(sample))
    return {
        "mean_excess_bps": float(np.mean(daily_excess)),
        "ci95_low_bps": float(np.quantile(boot, 0.025)),
        "ci95_high_bps": float(np.quantile(boot, 0.975)),
        "n_dates": int(n_days),
        "block_size": int(b),
    }
