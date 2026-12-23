"""真实清洗效果评测（P0 `bench/quality`）。

用确定性合成数据注入已知缺陷，量化清洗/门禁效果：
- 缺失场景：注入缺失后衡量修复 MAE/RMSE、准确率（1σ 容差）与补全率；
- 异常场景：注入离群值后衡量检测 Precision/Recall/F1、修复 MAE/RMSE 与干净值保真；
- 漂移场景：10 列中 5 列真实漂移，衡量列级漂移检测准确率/F1/误报率；
- 一致性：同一批场景分别走 Python 核心 API、Python CLI、DSH 插件，比较结果与产物哈希。

所有数字均来自本次真实执行；固定 seed 可复现。
"""

from __future__ import annotations

import hashlib
import json
import os
import shutil
import subprocess
import sys
import tempfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Mapping, Optional, Sequence, Tuple, Union

import numpy as np
import pandas as pd

from .cleaning import clean_dataframe
from .drift import validate_baseline
from .manifest import runtime_info
from .pipeline import run as run_pipeline
from .profile import build_contract, write_contract

REPO_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_PLUGIN_ENTRY = REPO_ROOT / "dsh-plugin" / "lib" / "index.js"
DEFAULT_PLUGIN_SCRIPT = REPO_ROOT / "dsh-plugin" / "bench" / "quality-plugin.mjs"


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for block in iter(lambda: handle.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def _round(value: Any, digits: int = 6) -> float:
    number = float(value)
    if not np.isfinite(number):
        return 0.0
    return round(number, digits)


def _write_csv(df: pd.DataFrame, path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    df.to_csv(path, index=False, encoding="utf-8")


def _write_text(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")


def _generate_missing(rows: int, seed: int) -> Tuple[pd.DataFrame, pd.DataFrame, np.ndarray, np.ndarray]:
    rng = np.random.default_rng(seed)
    idx = np.arange(rows)
    value_true = 100.0 + 8.0 * np.sin(idx / 17.0) + rng.normal(0.0, 2.0, rows)
    cost_true = 120.0 + rng.normal(0.0, 5.0, rows)
    truth = pd.DataFrame(
        {
            "sim_id": [f"S{i // 4 + 1:04d}" for i in idx],
            "step": (idx % 4 + 1).astype(int),
            "value": value_true,
            "cost_ms": cost_true,
        }
    )
    mask_value = rng.random(rows) < 0.12
    mask_cost = rng.random(rows) < 0.08
    if not mask_value.any():
        mask_value[int(rng.integers(0, rows))] = True
    if not mask_cost.any():
        mask_cost[int(rng.integers(0, rows))] = True
    raw = truth.copy()
    raw.loc[mask_value, "value"] = np.nan
    raw.loc[mask_cost, "cost_ms"] = np.nan
    return raw, truth, mask_value, mask_cost


def _evaluate_missing(
    raw: pd.DataFrame,
    truth: pd.DataFrame,
    mask_value: np.ndarray,
    mask_cost: np.ndarray,
) -> Dict[str, Any]:
    cleaned_df, report = clean_dataframe(
        raw,
        value_columns=["value"],
        cost_column="cost_ms",
        fill_strategy="median",
        outlier_method="iqr",
        iqr_k=3.0,
    )
    errors: List[float] = []
    within = 0
    total = 0
    completeness = 0
    for col, mask in (("value", mask_value), ("cost_ms", mask_cost)):
        true_values = truth.loc[mask, col].to_numpy(dtype=float)
        repaired = cleaned_df.loc[mask, col].to_numpy(dtype=float)
        finite = np.isfinite(repaired)
        completeness += int(finite.sum())
        total += int(mask.sum())
        diff = repaired[finite] - true_values[finite]
        errors.extend(float(v) for v in np.abs(diff))
        sigma = float(truth[col].std(ddof=1)) or 1.0
        within += int((np.abs(diff) <= sigma).sum())
    mae = float(np.mean(errors)) if errors else 0.0
    rmse = float(np.sqrt(np.mean(np.square(errors)))) if errors else 0.0
    injected_mask = mask_value | mask_cost
    untouched = ~injected_mask
    preserved = 0
    for col in ("value", "cost_ms"):
        original = truth.loc[untouched, col].to_numpy(dtype=float)
        actual = cleaned_df.loc[untouched, col].to_numpy(dtype=float)
        preserved += int(np.isclose(original, actual, rtol=1e-6, atol=1e-4).sum())
    clean_preservation = preserved / float(max(1, int(untouched.sum()) * 2))
    return {
        "rows": len(raw),
        "injected_missing": int(injected_mask.sum()),
        "filled_report": dict(report.get("filled", {})),
        "cleaning": {
            "rows_in": report.get("rows_in"),
            "rows_out": report.get("rows_out"),
            "rows_dropped": report.get("rows_dropped"),
            "fill_strategy": report.get("fill_strategy"),
            "outlier_method": report.get("outlier_method"),
            "filled": dict(report.get("filled", {})),
            "clip": {
                str(name): {
                    "clipped": int(item.get("clipped", 0)),
                    "low": item.get("low"),
                    "high": item.get("high"),
                    "method": item.get("method"),
                }
                for name, item in dict(report.get("clip", {})).items()
            },
        },
        "metrics": {
            "accuracy": _round(within / float(max(1, total))),
            "imputation_mae": _round(mae),
            "imputation_rmse": _round(rmse),
            "completeness": _round(completeness / float(max(1, total))),
            "clean_preservation": _round(clean_preservation),
        },
    }


def _generate_outlier(rows: int, seed: int) -> Tuple[pd.DataFrame, pd.DataFrame, np.ndarray]:
    rng = np.random.default_rng(seed + 11)
    idx = np.arange(rows)
    true_value = 100.0 + 10.0 * np.sin(idx / 29.0) + rng.normal(0.0, 2.5, rows)
    std = float(np.std(true_value, ddof=1)) or 1.0
    truth = pd.DataFrame(
        {
            "sim_id": [f"S{i // 4 + 1:04d}" for i in idx],
            "step": (idx % 4 + 1).astype(int),
            "value": true_value,
            "cost_ms": 120.0 + rng.normal(0.0, 6.0, rows),
        }
    )
    count = max(1, round(rows * 0.05))
    outlier_idx = np.sort(rng.choice(rows, size=count, replace=False))
    signs = rng.choice(np.array([-1.0, 1.0]), size=count)
    spikes = signs * (3.5 + rng.random(count) * 3.0) * std
    raw = truth.copy()
    raw.loc[outlier_idx, "value"] = truth.loc[outlier_idx, "value"].to_numpy() + spikes
    mask = np.zeros(rows, dtype=bool)
    mask[outlier_idx] = True
    return raw, truth, mask


def _evaluate_outlier(raw: pd.DataFrame, truth: pd.DataFrame, mask: np.ndarray) -> Dict[str, Any]:
    cleaned_df, report = clean_dataframe(
        raw,
        value_columns=["value"],
        cost_column="cost_ms",
        fill_strategy="median",
        outlier_method="iqr",
        iqr_k=1.5,
    )
    before = raw["value"].to_numpy(dtype=float)
    after = cleaned_df["value"].to_numpy(dtype=float)
    detected = ~np.isclose(before, after, rtol=1e-6, atol=1e-4) & np.isfinite(before)
    true_mask = mask
    tp = int((detected & true_mask).sum())
    fp = int((detected & ~true_mask).sum())
    fn = int((~detected & true_mask).sum())
    tn = int((~detected & ~true_mask).sum())
    classification_accuracy = (tp + tn) / float(max(1, len(raw)))
    precision = tp / float(tp + fp) if (tp + fp) else 0.0
    recall = tp / float(tp + fn) if (tp + fn) else 0.0
    f1 = 2 * precision * recall / (precision + recall) if (precision + recall) else 0.0
    err = np.abs(after[true_mask] - truth["value"].to_numpy(dtype=float)[true_mask])
    sigma = float(truth["value"].std(ddof=1)) or 1.0
    repair_mae = float(err.mean()) if err.size else 0.0
    repair_rmse = float(np.sqrt(np.mean(np.square(err)))) if err.size else 0.0
    repair_accuracy = float((err <= 4.0 * sigma).mean()) if err.size else 0.0
    clean_mask = ~true_mask
    preservation = float(
        np.isclose(
            after[clean_mask],
            truth["value"].to_numpy(dtype=float)[clean_mask],
            rtol=1e-6,
            atol=1e-4,
        ).mean()
    ) if clean_mask.any() else 1.0
    clip = (report.get("clip") or {}).get("value", {})
    return {
        "rows": len(raw),
        "injected_outliers": int(true_mask.sum()),
        "clip_report": clip,
        "metrics": {
            "accuracy": _round(classification_accuracy),
            "repair_accuracy": _round(repair_accuracy),
            "detection_precision": _round(precision),
            "detection_recall": _round(recall),
            "detection_f1": _round(f1),
            "repair_mae": _round(repair_mae),
            "repair_rmse": _round(repair_rmse),
            "clean_preservation": _round(preservation),
        },
    }


def _generate_drift(rows: int, seed: int) -> Tuple[pd.DataFrame, pd.DataFrame, pd.DataFrame, str]:
    rng = np.random.default_rng(seed + 101)
    idx = np.arange(rows)

    def make_frame(local_rng: np.random.Generator) -> pd.DataFrame:
        frame = pd.DataFrame({f"x{i}": local_rng.normal(100.0, 10.0, rows) for i in range(8)})
        frame["cat0"] = local_rng.choice(["A", "B", "C"], size=rows, p=[0.5, 0.3, 0.2])
        frame["cat1"] = local_rng.choice(["D", "E"], size=rows, p=[0.6, 0.4])
        frame["row_id"] = [f"R{i:05d}" for i in idx]
        return frame

    baseline = make_frame(rng)
    holdout = make_frame(rng)
    current = make_frame(rng)
    drift_rng = np.random.default_rng(seed + 202)
    # A/A control: stable columns keep the exact baseline marginal (random order only),
    # so false positives measure detector noise, not sampling noise.
    perm_rng = np.random.default_rng(seed + 303)
    for col in ["x4", "x5", "x6", "x7", "cat1"]:
        permutation = perm_rng.permutation(rows)
        holdout[col] = baseline[col].to_numpy()[permutation]
        current[col] = baseline[col].to_numpy()[perm_rng.permutation(rows)]
    for col in ["x0", "x1", "x2", "x3", "cat0"]:
        holdout[col] = baseline[col].to_numpy()[perm_rng.permutation(rows)]
    # 5 intentionally drifted columns: x0 mean shift, x1 variance, x2 mixture shift,
    # x3 missingness spike, cat0 unseen categories.
    current["x0"] = current["x0"] + 16.0
    current["x1"] = 100.0 + (current["x1"] - 100.0) * 1.9
    shifted = current["x2"] + 9.0
    current["x2"] = np.where(drift_rng.random(rows) < 0.5, current["x2"], shifted)
    missing_positions = drift_rng.choice(rows, size=max(1, int(rows * 0.22)), replace=False)
    current.loc[missing_positions, "x3"] = np.nan
    cat_idx = drift_rng.choice(rows, size=max(1, int(rows * 0.4)), replace=False)
    current.loc[cat_idx, "cat0"] = "Z"
    return baseline, holdout, current, "x0,x1,x2,x3,cat0"


def _evaluate_drift(
    baseline: pd.DataFrame,
    holdout: pd.DataFrame,
    current: pd.DataFrame,
    drifted_columns: Sequence[str],
) -> Dict[str, Any]:
    contract = build_contract(baseline, source="synthetic_baseline.csv")
    report_current = validate_baseline(current, contract)
    report_holdout = validate_baseline(holdout, contract)
    drifted = set(drifted_columns)
    feature_columns = [f"x{i}" for i in range(8)] + ["cat0", "cat1"]
    all_columns = [c for c in feature_columns if c in report_current["drift"]["columns"]]
    tp = fp = fn = tn = 0
    for col in all_columns:
        detected = report_current["drift"]["columns"][col].get("status") != "ok"
        actual = col in drifted
        if detected and actual:
            tp += 1
        elif detected and not actual:
            fp += 1
        elif not detected and actual:
            fn += 1
        else:
            tn += 1
    precision = tp / float(tp + fp) if (tp + fp) else 0.0
    recall = tp / float(tp + fn) if (tp + fn) else 0.0
    f1 = 2 * precision * recall / (precision + recall) if (precision + recall) else 0.0
    accuracy = (tp + tn) / float(max(1, tp + tn + fp + fn))
    holdout_detected = [
        col for col in all_columns
        if report_holdout["drift"]["columns"].get(col, {}).get("status") != "ok"
    ]
    fpr = len(holdout_detected) / float(max(1, len(all_columns)))
    psi_drifted = [
        float(report_current["drift"]["columns"][c]["psi"])
        for c in ("x0", "x1", "x2", "x3")
        if c in report_current["drift"]["columns"]
    ]
    stable_cols = [c for c in all_columns if c not in drifted]
    psi_stable = [float(report_current["drift"]["columns"][c]["psi"]) for c in stable_cols]
    column_metrics: List[Dict[str, Any]] = []
    for col in all_columns:
        item = report_current["drift"]["columns"][col]
        column_metrics.append({
            "name": col,
            "type": contract.get("columns", {}).get(col, {}).get("type"),
            "status": item.get("status"),
            "drifted": col in drifted,
            "psi": _round(item.get("psi", 0.0)),
            "ks": _round(item.get("ks", 0.0)),
            "js": _round(item.get("js", 0.0)),
            "missing_delta": _round(item.get("missing_delta", 0.0)),
            "unseen_ratio": _round(item.get("unseen_ratio", 0.0)),
            "reasons": list(item.get("reasons", []))[:4],
        })

    required_drop = validate_baseline(current.drop(columns=["x0"]), contract)
    new_col_frame = current.copy()
    new_col_frame["brand_new"] = 1.0
    new_col_report = validate_baseline(new_col_frame, contract)

    return {
        "rows": len(current),
        "columns": all_columns,
        "drifted_columns": list(drifted_columns),
        "column_metrics": column_metrics,
        "contract": contract,
        "current_report": report_current,
        "holdout_report": report_holdout,
        "metrics": {
            "accuracy": _round(accuracy),
            "precision": _round(precision),
            "recall": _round(recall),
            "f1": _round(f1),
            "false_positive_rate": _round(fpr),
            "mean_psi_drifted": _round(np.mean(psi_drifted) if psi_drifted else 0.0),
            "mean_psi_stable": _round(np.mean(psi_stable) if psi_stable else 0.0),
            "schema_gate_ok": bool(report_holdout["schema"]["ok"]),
            "missing_required_fails": bool(not required_drop["ok"]),
            "new_column_warned": bool(new_col_report["schema"]["new_columns"]),
            "extra_new_column_ok": bool(new_col_report["schema"]["ok"]),
        },
        "holdout_detected": holdout_detected,
        "missing_column_gate": {
            "ok": bool(report_current["schema"]["ok"]),
            "missing_required": bool(required_drop["schema"]["missing_columns"]),
        },
    }


def _config_missing() -> str:
    return (
        "input: {{ROOT}}/inputs/missing_raw.csv\n"
        "output_cleaned: {{ROOT}}/out/missing_cleaned.csv\n"
        "output_summary: {{ROOT}}/out/missing_summary.json\n"
        "value_columns: [value]\n"
        "cost_column: cost_ms\n"
        "id_columns: [sim_id, step]\n"
        "fill_strategy: median\n"
        "outlier_method: iqr\n"
        "iqr_k: 3.0\n"
    )


def _config_outlier() -> str:
    return (
        "input: {{ROOT}}/inputs/outlier_raw.csv\n"
        "output_cleaned: {{ROOT}}/out/outlier_cleaned.csv\n"
        "output_summary: {{ROOT}}/out/outlier_summary.json\n"
        "value_columns: [value]\n"
        "cost_column: cost_ms\n"
        "id_columns: [sim_id, step]\n"
        "fill_strategy: median\n"
        "outlier_method: iqr\n"
        "iqr_k: 1.5\n"
    )


def _config_drift_run() -> str:
    return (
        "input: {{ROOT}}/inputs/drift_current.csv\n"
        "output_cleaned: {{ROOT}}/out/drift_cleaned.csv\n"
        "output_summary: {{ROOT}}/out/drift_summary.json\n"
        "value_columns: [x0, x1, x2, x3, x4, x5, x6, x7]\n"
        "cost_column: ''\n"
        "id_columns: [row_id]\n"
        "fill_strategy: median\n"
        "outlier_method: iqr\n"
        "iqr_k: 3.0\n"
    )


def _config_validate(file_name: str) -> str:
    return (
        f"input: {{{{ROOT}}}}/inputs/{file_name}\n"
        "value_columns: [x0]\n"
        "cost_column: ''\n"
        "id_columns: []\n"
    )


def _render_config(template: str, root: Path) -> str:
    return template.replace("{{ROOT}}", root.resolve().as_posix())


def _bundle_scenarios() -> List[Dict[str, Any]]:
    return [
        {
            "id": "Q1-run-missing",
            "kind": "run",
            "title": "missing injection clean: plugin scidata_run vs CLI clean",
            "config": "missing.yaml",
            "input": "inputs/missing_raw.csv",
            "expectFail": False,
        },
        {
            "id": "Q2-run-outlier",
            "kind": "run",
            "title": "outlier injection clean: plugin scidata_run vs CLI clean",
            "config": "outlier.yaml",
            "input": "inputs/outlier_raw.csv",
            "expectFail": False,
        },
        {
            "id": "Q3-run-drift",
            "kind": "run",
            "title": "drifted data clean: plugin scidata_run vs CLI clean",
            "config": "drift_current.yaml",
            "input": "inputs/drift_current.csv",
            "expectFail": False,
        },
        {
            "id": "Q4-validate-holdout",
            "kind": "validate",
            "title": "baseline validate holdout: plugin scidata_validate --baseline vs CLI validate",
            "config": "validate_holdout.yaml",
            "baseline": "contracts/drift_baseline.contract.yaml",
            "input": "inputs/drift_holdout.csv",
            "expectFail": False,
        },
        {
            "id": "Q5-validate-drift",
            "kind": "validate",
            "title": "baseline validate drifted: plugin scidata_validate --baseline vs CLI validate",
            "config": "validate_drift.yaml",
            "baseline": "contracts/drift_baseline.contract.yaml",
            "input": "inputs/drift_current.csv",
            "expectFail": True,
        },
    ]


def _config_templates() -> Dict[str, str]:
    return {
        "missing.yaml": _config_missing(),
        "outlier.yaml": _config_outlier(),
        "drift_current.yaml": _config_drift_run(),
        "validate_holdout.yaml": _config_validate("drift_holdout.csv"),
        "validate_drift.yaml": _config_validate("drift_current.csv"),
    }


def _write_workspace(root: Path, files: Mapping[str, Path], configs: Mapping[str, str], contract_text: str) -> None:
    (root / "out").mkdir(parents=True, exist_ok=True)
    for rel, source in files.items():
        target = root / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(source, target)
    for name, template in configs.items():
        _write_text(root / name, _render_config(template, root))
    _write_text(root / "contracts" / "drift_baseline.contract.yaml", contract_text)


def _cli_env(python_paths: Sequence[str]) -> Dict[str, str]:
    env = dict(os.environ)
    env["PYTHONPATH"] = os.pathsep.join(python_paths)
    env["PYTHONIOENCODING"] = "utf-8"
    return env


def _strip_manifest(summary: Mapping[str, Any]) -> Dict[str, Any]:
    return {k: v for k, v in summary.items() if k != "manifest"}


def _run_python_consistency(
    work_root: Path,
    files: Mapping[str, Path],
    configs: Mapping[str, str],
    contract_text: str,
    contract_obj: Mapping[str, Any],
    holdout_df: pd.DataFrame,
    current_df: pd.DataFrame,
) -> Dict[str, Any]:
    api_root = work_root / "api"
    cli_root = work_root / "cli"
    _write_workspace(api_root, files, configs, contract_text)
    _write_workspace(cli_root, files, configs, contract_text)
    python_paths = [str(REPO_ROOT / "src")] + [
        p for p in sys.path if p and Path(p).resolve() != (REPO_ROOT / "src").resolve()
    ]
    env = _cli_env(python_paths)
    samples: List[Dict[str, Any]] = []
    for scenario in _bundle_scenarios():
        sid = str(scenario["id"])
        kind = str(scenario["kind"])
        config_name = str(scenario["config"])
        if kind == "run":
            result = run_pipeline(api_root / config_name, quiet=True)
            api_summary = _strip_manifest(result["summary"])
            api_cleaned = Path(result["paths"]["cleaned"])
            api_ok = True
            rendered = _render_config(configs[config_name], cli_root)
            out_summary = ""
            out_cleaned = ""
            for line in rendered.splitlines():
                if line.startswith("output_summary:"):
                    out_summary = line.split(":", 1)[1].strip()
                if line.startswith("output_cleaned:"):
                    out_cleaned = line.split(":", 1)[1].strip()
            proc = subprocess.run(
                [sys.executable, "-m", "scidata_pipeline", "clean", "--config", str(cli_root / config_name)],
                cwd=str(cli_root),
                env=env,
                capture_output=True,
                text=True,
                encoding="utf-8",
                check=False,
            )
            cli_ok = proc.returncode == 0
            cli_summary_path = cli_root / out_summary
            cli_cleaned_path = cli_root / out_cleaned
            summary_match = False
            cleaned_match = False
            if cli_ok and cli_summary_path.is_file() and cli_cleaned_path.is_file():
                cli_summary = _strip_manifest(json.loads(cli_summary_path.read_text(encoding="utf-8")))
                summary_match = api_summary == cli_summary
                cleaned_match = _sha256(api_cleaned) == _sha256(cli_cleaned_path)
            samples.append(
                {
                    "id": sid,
                    "kind": kind,
                    "okMatch": api_ok == cli_ok,
                    "exitCodeMatch": (0 if api_ok else 1) == proc.returncode,
                    "summaryMatch": summary_match,
                    "cleanedMatch": cleaned_match,
                    "match": api_ok == cli_ok and summary_match and cleaned_match,
                }
            )
        else:
            baseline_report = validate_baseline(
                holdout_df if sid == "Q4-validate-holdout" else current_df, contract_obj
            )
            api_ok = bool(baseline_report["ok"])
            proc = subprocess.run(
                [
                    sys.executable,
                    "-m",
                    "scidata_pipeline",
                    "validate",
                    "--config",
                    str(cli_root / config_name),
                    "--baseline",
                    str(cli_root / "contracts" / "drift_baseline.contract.yaml"),
                    "--json",
                ],
                cwd=str(cli_root),
                env=env,
                capture_output=True,
                text=True,
                encoding="utf-8",
                check=False,
            )
            cli_ok = proc.returncode == 0
            cli_ok_flag: Optional[bool] = None
            try:
                payload = json.loads(proc.stdout)
                cli_ok_flag = bool(payload.get("ok"))
            except (ValueError, TypeError):
                cli_ok_flag = None
            samples.append(
                {
                    "id": sid,
                    "kind": kind,
                    "okMatch": api_ok == cli_ok and cli_ok_flag == api_ok,
                    "exitCodeMatch": (0 if api_ok else 1) == proc.returncode,
                    "verdictMatch": cli_ok_flag == api_ok,
                    "match": api_ok == (proc.returncode == 0) and cli_ok_flag == api_ok,
                }
            )
    matched = sum(1 for item in samples if item["match"])
    return {
        "matched": matched,
        "total": len(samples),
        "ratio": round(matched / float(max(1, len(samples))), 4),
        "samples": samples,
    }


def _run_plugin_consistency(
    work_root: Path,
    files: Mapping[str, Path],
    configs: Mapping[str, str],
    contract_text: str,
    run_plugin: bool,
    plugin_script: Optional[Path],
    plugin_entry: Optional[Path],
) -> Dict[str, Any]:
    bundle_root = work_root / "plugin_bundle"
    _write_workspace(bundle_root, files, configs, contract_text)
    scenario_file = bundle_root / "scenarios.json"
    scenario_file.write_text(
        json.dumps(
            {"scenarios": _bundle_scenarios(), "configs": _config_templates(), "contract": contract_text},
            ensure_ascii=False,
            indent=2,
        ), encoding="utf-8"
    )
    if not run_plugin:
        return {"matched": None, "total": None, "ratio": None, "status": "skipped", "reason": "disabled by caller", "samples": []}
    script = plugin_script or DEFAULT_PLUGIN_SCRIPT
    entry = plugin_entry or DEFAULT_PLUGIN_ENTRY
    node = shutil.which("node")
    if node is None:
        return {"matched": None, "total": None, "ratio": None, "status": "skipped", "reason": "node not found on PATH", "samples": []}
    if not script.is_file():
        return {"matched": None, "total": None, "ratio": None, "status": "skipped", "reason": f"missing plugin bench script: {script}", "samples": []}
    if not entry.is_file():
        return {"matched": None, "total": None, "ratio": None, "status": "skipped", "reason": f"missing built plugin entry: {entry} (run pnpm run build)", "samples": []}
    python_paths = [str(REPO_ROOT / "src")] + [
        p for p in sys.path if p and Path(p).resolve() != (REPO_ROOT / "src").resolve()
    ]
    result_file = work_root / "plugin-consistency.json"
    cmd = [
        node,
        str(script),
        "--bundle",
        str(scenario_file),
        "--python",
        sys.executable,
        "--pydeps",
        os.pathsep.join(python_paths),
        "--plugin",
        str(entry),
        "--json",
        str(result_file),
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", check=False)
    if proc.returncode != 0 or not result_file.is_file():
        return {
            "matched": None,
            "total": None,
            "ratio": None,
            "status": "error",
            "reason": f"plugin bench failed (exit {proc.returncode}): {(proc.stderr or proc.stdout).strip()[:1000]}",
            "samples": [],
        }
    payload = json.loads(result_file.read_text(encoding="utf-8"))
    return payload


def run_quality_bench(
    rows: int = 1200,
    seed: int = 20261222,
    output_path: Optional[Union[str, Path]] = None,
    workdir: Optional[Union[str, Path]] = None,
    run_plugin: bool = True,
    keep_workdir: bool = False,
    plugin_entry: Optional[Union[str, Path]] = None,
    plugin_script: Optional[Union[str, Path]] = None,
) -> Dict[str, Any]:
    """执行完整清洗质量评测并返回报告；可选写出 JSON。"""
    if rows < 40:
        raise ValueError("quality benchmark rows must be >= 40")
    owned_tmp = workdir is None
    work_root = Path(tempfile.mkdtemp(prefix="scidata-quality-")) if workdir is None else Path(workdir).expanduser().resolve()
    if not owned_tmp:
        shutil.rmtree(work_root, ignore_errors=True)
        work_root.mkdir(parents=True, exist_ok=True)
    try:
        missing_raw, missing_truth, mask_value, mask_cost = _generate_missing(rows, seed)
        outlier_raw, outlier_truth, outlier_mask = _generate_outlier(rows, seed)
        baseline_df, holdout_df, current_df, drifted = _generate_drift(rows, seed)
        drift_contract = build_contract(baseline_df, source="drift_baseline.csv")
        contract_path = work_root / "drift_baseline.contract.yaml"
        write_contract(drift_contract, contract_path)

        missing_eval = _evaluate_missing(missing_raw, missing_truth, mask_value, mask_cost)
        outlier_eval = _evaluate_outlier(outlier_raw, outlier_truth, outlier_mask)
        drift_eval = _evaluate_drift(baseline_df, holdout_df, current_df, drifted.split(","))

        data_dir = work_root / "fixtures"
        data_dir.mkdir(parents=True, exist_ok=True)
        files: Dict[str, Path] = {
            "inputs/missing_raw.csv": data_dir / "missing_raw.csv",
            "inputs/outlier_raw.csv": data_dir / "outlier_raw.csv",
            "inputs/drift_baseline.csv": data_dir / "drift_baseline.csv",
            "inputs/drift_holdout.csv": data_dir / "drift_holdout.csv",
            "inputs/drift_current.csv": data_dir / "drift_current.csv",
        }
        _write_csv(missing_raw, files["inputs/missing_raw.csv"])
        _write_csv(outlier_raw, files["inputs/outlier_raw.csv"])
        _write_csv(baseline_df, files["inputs/drift_baseline.csv"])
        _write_csv(holdout_df, files["inputs/drift_holdout.csv"])
        _write_csv(current_df, files["inputs/drift_current.csv"])

        configs: Dict[str, str] = _config_templates()
        contract_text = contract_path.read_text(encoding="utf-8")
        core_cli = _run_python_consistency(
            work_root, files, configs, contract_text, drift_contract, holdout_df, current_df
        )
        plugin_script_path = Path(plugin_script).expanduser() if plugin_script is not None else None
        plugin_entry_path = Path(plugin_entry).expanduser() if plugin_entry is not None else None
        plugin_cli = _run_plugin_consistency(
            work_root,
            files,
            configs,
            contract_text,
            run_plugin,
            plugin_script_path,
            plugin_entry_path,
        )

        missing_metrics = missing_eval["metrics"]
        outlier_metrics = outlier_eval["metrics"]
        drift_metrics = drift_eval["metrics"]
        missing_acc = float(missing_metrics["accuracy"])
        outlier_acc = float(outlier_metrics["accuracy"])
        drift_acc = float(drift_metrics["accuracy"])
        report: Dict[str, Any] = {
            "meta": {
                "tool": "scidata-pipeline",
                "quality_bench_version": "1",
                "plugin_version": "0.3.0",
                "seed": seed,
                "rows": rows,
                "generated_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
                "runtime": runtime_info(),
                "notes": [
                    "All datasets and defects are deterministic synthetic injections; no external data is used.",
                    "missing accuracy = fraction of imputed cells within 1 true std; outlier accuracy = classification accuracy over all rows; outlier repair_accuracy = repaired cells within 4 true std.",
                    "drift metrics are column-level over 10 columns (4 numeric drift + 1 categorical drift, 5 stable).",
                    "core_vs_cli and plugin_vs_cli compare ok/exitCode/summary/cleaned SHA-256 on identical fixtures.",
                ],
            },
            "dataset": {
                "missing_rows": rows,
                "outlier_rows": rows,
                "drift_rows": rows,
                "drift_columns": 10,
                "drifted_columns": 5,
                "missing_injected": int(missing_eval["injected_missing"]),
                "outliers_injected": int(outlier_eval["injected_outliers"]),
            },
            "scenarios": {
                "missing": missing_eval,
                "outlier": outlier_eval,
                "drift": {
                    key: value
                    for key, value in drift_eval.items()
                    if key not in ("contract", "current_report", "holdout_report")
                },
                "schema": {
                    "metrics": {
                        "missing_required_fails": drift_metrics["missing_required_fails"],
                        "new_column_warned": drift_metrics["new_column_warned"],
                        "extra_new_column_ok": drift_metrics["extra_new_column_ok"],
                    }
                },
            },
            "consistency": {
                "core_vs_cli": core_cli,
                "plugin_vs_cli": plugin_cli,
            },
            "summary": {
                "missing_accuracy": _round(missing_acc),
                "imputation_mae": missing_metrics["imputation_mae"],
                "imputation_rmse": missing_metrics["imputation_rmse"],
                "outlier_accuracy": _round(outlier_acc),
                "outlier_repair_accuracy": outlier_metrics["repair_accuracy"],
                "outlier_f1": outlier_metrics["detection_f1"],
                "outlier_precision": outlier_metrics["detection_precision"],
                "outlier_recall": outlier_metrics["detection_recall"],
                "repair_mae": outlier_metrics["repair_mae"],
                "repair_rmse": outlier_metrics["repair_rmse"],
                "drift_accuracy": _round(drift_acc),
                "drift_f1": drift_metrics["f1"],
                "drift_precision": drift_metrics["precision"],
                "drift_recall": drift_metrics["recall"],
                "drift_false_positive_rate": drift_metrics["false_positive_rate"],
                "overall_accuracy": _round((missing_acc + outlier_acc + drift_acc) / 3.0),
                "core_cli_consistency": core_cli["ratio"],
                "plugin_cli_consistency": plugin_cli.get("ratio"),
            },
        }
        if output_path is not None:
            out = Path(output_path).expanduser()
            out.parent.mkdir(parents=True, exist_ok=True)
            out.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        return report
    finally:
        if owned_tmp and not keep_workdir:
            shutil.rmtree(work_root, ignore_errors=True)


def format_quality_report(report: Mapping[str, Any]) -> str:
    summary = report.get("summary", {})
    scenarios = report.get("scenarios", {})
    lines = [
        "[quality-bench] rows={} seed={}".format(
            report.get("meta", {}).get("rows"), report.get("meta", {}).get("seed")
        ),
        "missing: accuracy={:.4f} mae={:.4f} rmse={:.4f} completeness={:.4f}".format(
            float(summary.get("missing_accuracy", 0.0)),
            float(summary.get("imputation_mae", 0.0)),
            float(summary.get("imputation_rmse", 0.0)),
            float(scenarios.get("missing", {}).get("metrics", {}).get("completeness", 0.0)),
        ),
        "outlier: accuracy={:.4f} f1={:.4f} precision={:.4f} recall={:.4f} repair_mae={:.4f} repair_rmse={:.4f}".format(
            float(summary.get("outlier_accuracy", 0.0)),
            float(summary.get("outlier_f1", 0.0)),
            float(summary.get("outlier_precision", 0.0)),
            float(summary.get("outlier_recall", 0.0)),
            float(summary.get("repair_mae", 0.0)),
            float(summary.get("repair_rmse", 0.0)),
        ),
        "drift: accuracy={:.4f} f1={:.4f} precision={:.4f} recall={:.4f} fpr={:.4f}".format(
            float(summary.get("drift_accuracy", 0.0)),
            float(summary.get("drift_f1", 0.0)),
            float(summary.get("drift_precision", 0.0)),
            float(summary.get("drift_recall", 0.0)),
            float(summary.get("drift_false_positive_rate", 0.0)),
        ),
        "consistency: core_vs_cli={}/{} plugin_vs_cli={}/{}".format(
            report.get("consistency", {}).get("core_vs_cli", {}).get("matched"),
            report.get("consistency", {}).get("core_vs_cli", {}).get("total"),
            report.get("consistency", {}).get("plugin_vs_cli", {}).get("matched"),
            report.get("consistency", {}).get("plugin_vs_cli", {}).get("total"),
        ),
    ]
    return "\n".join(lines)


def consistency_ok(report: Mapping[str, Any]) -> bool:
    core = report.get("consistency", {}).get("core_vs_cli", {})
    plugin = report.get("consistency", {}).get("plugin_vs_cli", {})
    if core.get("matched") != core.get("total") or not core.get("total"):
        return False
    if plugin.get("status") in ("skipped", "error"):
        return False
    return plugin.get("matched") == plugin.get("total") and bool(plugin.get("total"))