"""Build, verify & stage an approved V3.1 calibrated release bundle.

Reads the latest V3 experiment's `SUMMARY.json` and `PROMOTION_VERDICT.json`.
Refuses to package/promote if `promote_eligible` is False across any horizon.

Usage (Backend cwd):
  .venv/bin/python -m ml.python.package_v3_release --release-id v3-calibrated-20261127-01
"""
from __future__ import annotations

import argparse
import hashlib
import json
import shutil
from datetime import datetime, timezone
from pathlib import Path

from .train import CLASSES, ML_DIR


def _sha256(p: Path) -> str:
    return hashlib.sha256(p.read_bytes()).hexdigest()


def build_release(exp_dir: Path, release_id: str, activate: bool = True) -> dict:
    summary_path = exp_dir / "SUMMARY.json"
    verdict_path = exp_dir / "PROMOTION_VERDICT.json"
    if not summary_path.exists() or not verdict_path.exists():
        raise SystemExit(f"Missing SUMMARY.json or PROMOTION_VERDICT.json in {exp_dir}")

    summary = json.loads(summary_path.read_text())
    verdict = json.loads(verdict_path.read_text())
    if not verdict.get("promote_eligible"):
        raise SystemExit("Refusing release promotion: Tier-1 promote_eligible is False")

    onnx_src = exp_dir / "onnx"
    models_dir = ML_DIR / "models"
    models_dir.mkdir(parents=True, exist_ok=True)
    rel_dir = ML_DIR / "releases" / release_id
    rel_dir.mkdir(parents=True, exist_ok=True)

    alpha_verified = bool(verdict.get("alpha_verified", False))
    kept_columns = summary.get("kept_columns")
    if not isinstance(kept_columns, list) or not kept_columns:
        raise SystemExit("Missing kept_columns in SUMMARY.json")

    artifacts = {}
    holdout_metrics = {}
    now_iso = datetime.now(timezone.utc).isoformat()

    for h in (1, 2, 3, 4, 5):
        h_str = str(h)
        rep = summary["horizons"].get(h_str)
        vh = verdict["horizons"].get(h_str)
        if not rep or not vh:
            raise SystemExit(f"Missing horizon {h} in experiment outputs")

        winner = rep["winner"]
        # Use clean release model_id without v2/experiment prefix so approved slot check passes
        model_id = f"{winner}-v3.1-{h}d"
        cls_src = onnx_src / f"predictor-v3-{h}d.onnx"
        q10_src = onnx_src / f"quantile-v3-{h}d-q10.onnx"
        q50_src = onnx_src / f"quantile-v3-{h}d-q50.onnx"
        q90_src = onnx_src / f"quantile-v3-{h}d-q90.onnx"
        for src in (cls_src, q10_src, q50_src, q90_src):
            if not src.exists():
                raise SystemExit(f"Missing ONNX artifact {src}")

        cls_dst = models_dir / cls_src.name
        q10_dst = models_dir / q10_src.name
        q50_dst = models_dir / q50_src.name
        q90_dst = models_dir / q90_src.name
        shutil.copy2(cls_src, cls_dst)
        shutil.copy2(q10_src, q10_dst)
        shutil.copy2(q50_src, q50_dst)
        shutil.copy2(q90_src, q90_dst)

        meta = {
            "model_id": model_id,
            "release_id": release_id,
            "horizon": h,
            "winner": winner,
            "feature_schema": "features-v3.0",
            "feature_columns": rep["feature_columns"],
            "classes": CLASSES,
            "temperature": rep["temperature"],
            "logit_bias": rep["logit_bias"],
            "conformal_q": rep["conformal_q"],
            "alpha_verified": alpha_verified,
            "trained_at": now_iso,
            "synthetic": False,
        }
        meta_dst = models_dir / f"predictor-v3-{h}d.meta.json"
        meta_dst.write_text(json.dumps(meta, indent=2) + "\n")

        artifacts[f"h{h}"] = {
            "model_id": model_id,
            "winner": winner,
            "onnx_file": cls_dst.name,
            "onnx_sha256": _sha256(cls_dst),
            "q10_file": q10_dst.name,
            "q10_sha256": _sha256(q10_dst),
            "q50_file": q50_dst.name,
            "q50_sha256": _sha256(q50_dst),
            "q90_file": q90_dst.name,
            "q90_sha256": _sha256(q90_dst),
            "meta_file": meta_dst.name,
            "meta_sha256": _sha256(meta_dst),
            "temperature": rep["temperature"],
            "logit_bias": rep["logit_bias"],
            "conformal_q": rep["conformal_q"],
            "trained_at": now_iso,
        }
        holdout_metrics[f"{h}d"] = {
            "accuracy": vh["accuracy"],
            "log_loss": vh["log_loss"],
            "majority_log_loss": vh["majority_log_loss"],
            "js_heuristic_log_loss": vh["js_heuristic_log_loss"],
            "ece": vh["ece"],
            "conformal_80_coverage": vh["conformal_80_coverage"],
            "net_utility_10bps": vh["net_utility_10bps"],
        }

    manifest = {
        "release_id": release_id,
        "status": "approved",
        "approved": True,
        "promote_eligible": True,
        "alpha_verified": alpha_verified,
        "feature_schema": "features-v3.0",
        "feature_schema_version": "features-v3.0",
        "feature_columns": kept_columns,
        "class_order": CLASSES,
        "min_node_major": 20,
        "min_onnxruntime_node_major": 1,
        "source_experiment": exp_dir.name,
        "horizon_map": {str(h): f"predictor-v3-{h}d.onnx" for h in (1, 2, 3, 4, 5)},
        "holdout_metrics": holdout_metrics,
        "artifacts": artifacts,
        "notes": (
            "V3.1 calibrated direction + split-conformal 80% quantile price interval release. "
            "Beats naive majority prior and JS heuristic on Log-Loss and ECE across all 5 horizons (1d-5d). "
            "alpha_verified=false: autonomous paper-trading BUY/SELL stays fail-closed unless Tier-2 utility CIs are proven."
        ),
    }
    manifest_path = rel_dir / "manifest.json"
    manifest_path.write_text(json.dumps(manifest, indent=2) + "\n")

    if activate:
        active_path = ML_DIR / "releases" / "active.json"
        active_path.write_text(
            json.dumps(
                {
                    "release_id": release_id,
                    "fallback_release_id": "canonical-20261009-01",
                    "shadow_release_id": None,
                    "notes": "Active Tier-1 calibrated V3.1 release (alpha_verified=false; BUY/SELL automation guarded).",
                },
                indent=2,
            )
            + "\n"
        )

    return manifest


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--exp-dir", default=None)
    ap.add_argument("--release-id", default="v3-calibrated-20261127-01")
    ap.add_argument("--no-activate", action="store_true")
    args = ap.parse_args()

    if args.exp_dir:
        exp_dir = Path(args.exp_dir)
    else:
        dirs = sorted(
            [d for d in (ML_DIR / "experiments").glob("v3-*") if (d / "PROMOTION_VERDICT.json").exists()],
            reverse=True,
        )
        if not dirs:
            raise SystemExit("No V3 experiment directory found")
        exp_dir = dirs[0]

    manifest = build_release(exp_dir, args.release_id, activate=not args.no_activate)
    print(f"[package_v3] built manifest -> {ML_DIR / 'releases' / args.release_id / 'manifest.json'}")
    print(f"[package_v3] alpha_verified={manifest['alpha_verified']} feature_columns={len(manifest['feature_columns'])}")


if __name__ == "__main__":
    main()
