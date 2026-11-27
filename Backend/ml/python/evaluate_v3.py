"""Stage 4 V3 Promotion Gate Evaluator (G2 Go/No-Go Check).

Compares the latest V3 experiment output against naive baselines and
canonical-20261009-01 thresholds, writing a machine-readable verdict.
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path

from .train import ML_DIR

CANONICAL_MANIFEST = ML_DIR / "releases" / "canonical-20261009-01" / "manifest.json"
CANONICAL_SEALED_MACRO_F1_REF = 0.24  # canonical Phase-1 majority-like macro-F1


def evaluate_promotion(summary_path: Path) -> dict:
    summary = json.loads(summary_path.read_text())
    canonical = json.loads(CANONICAL_MANIFEST.read_text()) if CANONICAL_MANIFEST.exists() else {}
    canon_acc = canonical.get("sealed_test_accuracy", {})

    verdicts = {}
    all_pass = True
    for h_str, rep in summary.get("horizons", {}).items():
        hold = rep["holdout"]
        v3_cal = hold["v3_calibrated"]
        maj = hold["majority_prior"]
        cov = hold["interval_conformal"]["coverage"]
        reasons = []

        if v3_cal["brier"] >= maj["brier"]:
            reasons.append(f"brier {v3_cal['brier']:.4f} >= majority {maj['brier']:.4f}")
        if v3_cal["ece"] > 0.03:
            reasons.append(f"ece {v3_cal['ece']:.4f} > 0.03")
        if not (0.75 <= cov <= 0.85):
            reasons.append(f"conformal_80_coverage {cov:.3f} outside [0.75, 0.85]")
        if v3_cal["macro_f1"] < CANONICAL_SEALED_MACRO_F1_REF + 0.02:
            reasons.append(f"macro_f1 {v3_cal['macro_f1']:.4f} < {CANONICAL_SEALED_MACRO_F1_REF + 0.02:.4f}")

        # Check worst-segment accuracy drop vs overall holdout accuracy
        segs = rep.get("segments", {})
        if segs:
            worst = min(s["accuracy"] for s in segs.values())
            drop = v3_cal["accuracy"] - worst
            if drop > 0.05:
                reasons.append(f"worst_segment_drop {drop:.4f} > 0.05")

        canon_h = canon_acc.get(f"{h_str}d")
        passed = len(reasons) == 0
        if not passed:
            all_pass = False
        verdicts[h_str] = {
            "pass": passed,
            "accuracy": v3_cal["accuracy"],
            "majority_accuracy": maj["accuracy"],
            "canonical_sealed_acc": canon_h,
            "log_loss": v3_cal["log_loss"],
            "majority_log_loss": maj["log_loss"],
            "js_heuristic_log_loss": hold.get("js_heuristic", {}).get("log_loss"),
            "brier": v3_cal["brier"],
            "majority_brier": maj["brier"],
            "ece": v3_cal["ece"],
            "majority_ece": maj["ece"],
            "macro_f1": v3_cal["macro_f1"],
            "conformal_80_coverage": cov,
            "selective_abstain": hold.get("selective_abstain", {}),
            "net_utility_10bps": hold["net_utility_10bps"],
            "reasons": reasons or ["all G2 gates passed"],
        }

    return {"promote_eligible": all_pass, "summary_path": str(summary_path), "horizons": verdicts}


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
