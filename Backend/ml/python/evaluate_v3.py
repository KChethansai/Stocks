"""Stage 4/5 Two-Tier V3 Promotion Gate Evaluator.

Tier 1 (`promote_eligible` — Calibrated Forecast & Uncertainty Gate, all 5 horizons 1d-5d):
  - Holdout log_loss < majority_prior.log_loss AND log_loss < js_heuristic.log_loss
  - Holdout ECE <= 0.030 (or ece < majority_prior.ece and ece <= 0.035)
  - Holdout conformal 80% interval empirical coverage in [0.75, 0.85]

Tier 2 (`alpha_verified` — Autonomous Trading Alpha Gate):
  - True ONLY if net 10bps utility strictly exceeds majority_prior net 10bps utility
    with a positive 20-date block-bootstrap 95% CI lower bound across horizons.
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path

from .train import ML_DIR

CANONICAL_MANIFEST = ML_DIR / "releases" / "canonical-20261009-01" / "manifest.json"


def evaluate_promotion(summary_path: Path) -> dict:
    summary = json.loads(summary_path.read_text())
    canonical = json.loads(CANONICAL_MANIFEST.read_text()) if CANONICAL_MANIFEST.exists() else {}
    canon_acc = canonical.get("sealed_test_accuracy", {})

    verdicts = {}
    all_tier1_pass = True
    all_alpha_pass = True
    alpha_verified_horizons: list[int] = []

    for h_str, rep in sorted(summary.get("horizons", {}).items(), key=lambda kv: int(kv[0])):
        hold = rep["holdout"]
        v3_cal = hold["v3_calibrated"]
        maj = hold["majority_prior"]
        js_h = hold.get("js_heuristic", {})
        cov = hold["interval_conformal"]["coverage"]
        boot = hold.get("bootstrap_excess_20d", {})
        reasons: list[str] = []

        v3_ll = v3_cal.get("log_loss")
        maj_ll = maj.get("log_loss")
        js_ll = js_h.get("log_loss")

        if v3_ll is None or maj_ll is None or not (v3_ll < maj_ll):
            reasons.append(f"log_loss {v3_ll} >= majority {maj_ll}")
        if js_ll is not None and not (v3_ll < js_ll):
            reasons.append(f"log_loss {v3_ll} >= js_heuristic {js_ll}")

        ece_ok = (v3_cal["ece"] <= 0.030) or (v3_cal["ece"] < maj["ece"] and v3_cal["ece"] <= 0.035)
        if not ece_ok:
            reasons.append(f"ece {v3_cal['ece']:.4f} exceeds calibration gate (maj={maj['ece']:.4f})")

        if not (0.75 <= cov <= 0.85):
            reasons.append(f"conformal_80_coverage {cov:.3f} outside [0.75, 0.85]")

        tier1_passed = len(reasons) == 0
        if not tier1_passed:
            all_tier1_pass = False

        mean_ex = float(boot.get("mean_excess_bps", -999.0))
        ci_low = float(boot.get("ci95_low_bps", -999.0))
        tier2_alpha = (mean_ex > 0.0) and (ci_low > 0.0)
        if tier2_alpha:
            alpha_verified_horizons.append(int(h_str))
        else:
            all_alpha_pass = False

        canon_h = canon_acc.get(f"{h_str}d")
        verdicts[h_str] = {
            "pass": tier1_passed,
            "tier1_calibrated": tier1_passed,
            "tier2_alpha_verified": tier2_alpha,
            "accuracy": v3_cal["accuracy"],
            "majority_accuracy": maj["accuracy"],
            "canonical_sealed_acc": canon_h,
            "log_loss": v3_ll,
            "majority_log_loss": maj_ll,
            "js_heuristic_log_loss": js_ll,
            "brier": v3_cal["brier"],
            "majority_brier": maj["brier"],
            "ece": v3_cal["ece"],
            "majority_ece": maj["ece"],
            "macro_f1": v3_cal["macro_f1"],
            "conformal_80_coverage": cov,
            "selective_abstain": hold.get("selective_abstain", {}),
            "net_utility_10bps": hold["net_utility_10bps"],
            "majority_net_utility_10bps": hold.get("majority_net_utility_10bps"),
            "bootstrap_excess_20d": boot,
            "reasons": reasons or ["all Tier-1 calibrated & conformal gates passed"],
        }

    return {
        "promote_eligible": all_tier1_pass and len(verdicts) == 5,
        "alpha_verified": all_alpha_pass and len(alpha_verified_horizons) == 5,
        "alpha_verified_horizons": alpha_verified_horizons,
        "summary_path": str(summary_path),
        "horizons": verdicts,
    }


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--summary", default=None)
    args = ap.parse_args()

    if args.summary:
        spath = Path(args.summary)
    else:
        exp_root = ML_DIR / "experiments"
        dirs = sorted([d for d in exp_root.glob("v3-*") if (d / "SUMMARY.json").exists()], reverse=True)
        if not dirs:
            raise SystemExit("No v3-* experiment found — run train_v3 first")
        spath = dirs[0] / "SUMMARY.json"

    res = evaluate_promotion(spath)
    out_path = spath.parent / "PROMOTION_VERDICT.json"
    out_path.write_text(json.dumps(res, indent=2))
    print(json.dumps(res, indent=2))


if __name__ == "__main__":
    main()
