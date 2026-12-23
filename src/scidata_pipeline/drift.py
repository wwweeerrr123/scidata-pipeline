"""基线漂移与门禁（P0）。

把当前数据与 `profile` 生成的 `contract.yaml` 比较：
- schema：必需列缺失、数值类型退化、新增列（默认告警，可严格失败）；
- 分布：数值列 PSI / JS 散度 / 分位数网格 KS 近似 / 缺失率变化 / 越界比例；
- 类别：类别占比 PSI / JS、未见类别比例、缺失率变化；
- 质量门禁：schema + drift 的合并判定，供 `validate --baseline` 使用。

所有统计仅依赖 numpy / pandas，不引入 scipy。
"""

from __future__ import annotations

import math
from typing import Any, Dict, List, Mapping, Optional, Sequence

import numpy as np
import pandas as pd

from .profile import resolve_thresholds


def _normalise_probs(values: Sequence[float]) -> List[float]:
    total = float(sum(values))
    if total <= 0.0:
        return [0.0 for _ in values]
    return [float(v) / total for v in values]


def _smoothed(values: Sequence[float], eps: float = 1e-6) -> List[float]:
    probs = _normalise_probs(values)
    if not probs:
        return []
    safe = [max(p, eps) for p in probs]
    return _normalise_probs(safe)


def compute_psi(expected: Sequence[float], actual: Sequence[float]) -> float:
    """Population Stability Index；对零占比做 1e-6 平滑，返回非负有限值。"""
    if len(expected) != len(actual) or not expected:
        return 0.0
    base = _smoothed(expected)
    current = _smoothed(actual)
    total = 0.0
    for p, q in zip(base, current):
        if p > 0.0 and q > 0.0:
            total += (q - p) * math.log(q / p)
    return float(max(0.0, round(total, 6)))


def js_divergence(expected: Sequence[float], actual: Sequence[float]) -> float:
    """Jensen-Shannon 散度（以 2 为底，范围 0–1）。"""
    if len(expected) != len(actual) or not expected:
        return 0.0
    p = _normalise_probs(expected)
    q = _normalise_probs(actual)
    m = [(a + b) / 2.0 for a, b in zip(p, q)]
    eps = 1e-12

    def _kl(left: Sequence[float], right: Sequence[float]) -> float:
        total = 0.0
        for a, b in zip(left, right):
            if a > 0.0 and b > 0.0:
                total += a * math.log(a / max(b, eps), 2)
        return total

    value = 0.5 * _kl(p, m) + 0.5 * _kl(q, m)
    return float(max(0.0, round(value, 6)))


def _bin_indices(values: np.ndarray, edges: Sequence[float]) -> np.ndarray:
    arr = np.asarray(edges, dtype=float)
    bins = max(1, arr.size - 1)
    indices = np.searchsorted(arr, values, side="right") - 1
    return np.clip(indices, 0, bins - 1)


def _bin_proportions(values: np.ndarray, histogram: Mapping[str, Any]) -> List[float]:
    edges = histogram.get("edges")
    if not isinstance(edges, Sequence) or len(edges) < 2:
        return []
    bins = len(edges) - 1
    if values.size == 0:
        return [0.0] * bins
    indices = _bin_indices(values, [float(edge) for edge in edges])
    counts = np.bincount(indices, minlength=bins).astype(float)
    return [float(c / values.size) for c in counts]


def _status_from_reasons(reasons: Sequence[str], thresholds: Mapping[str, float], metrics: Mapping[str, Any]) -> str:
    if reasons:
        return "fail"
    checks = (
        (float(metrics.get("psi", 0.0)) >= thresholds["psi_warn"]),
        (float(metrics.get("ks", 0.0)) >= thresholds["ks_warn"]),
        (float(metrics.get("js", 0.0)) >= thresholds["js_warn"]),
        (float(metrics.get("missing_delta", 0.0)) >= thresholds["missing_warn_abs"]),
        (float(metrics.get("unseen_ratio", 0.0)) >= thresholds["unseen_category_warn"]),
        (float(metrics.get("out_of_range_ratio", 0.0)) >= thresholds["range_warn"]),
    )
    return "warn" if any(checks) else "ok"


def _numeric_drift(series: pd.Series, spec: Mapping[str, Any], thresholds: Mapping[str, float]) -> Dict[str, Any]:
    numeric = pd.to_numeric(series, errors="coerce").replace([np.inf, -np.inf], np.nan)
    values = numeric.dropna().to_numpy(dtype=float)
    current_missing = float(series.isna().mean()) if len(series) else 1.0
    base_missing = float(spec.get("missing_ratio", 0.0))
    missing_delta = round(max(0.0, current_missing - base_missing), 6)
    metrics: Dict[str, Any] = {
        "type": "numeric",
        "missing_ratio": round(current_missing, 6),
        "baseline_missing_ratio": round(base_missing, 6),
        "missing_delta": missing_delta,
        "count": int(values.size),
        "psi": 0.0,
        "ks": 0.0,
        "js": 0.0,
        "out_of_range_ratio": 0.0,
        "mean_shift_sigma": None,
    }
    reasons: List[str] = []
    if values.size == 0:
        reasons.append("无有效数值")
        metrics["status"] = "fail"
        metrics["reasons"] = reasons
        return metrics

    histogram = spec.get("histogram")
    if isinstance(histogram, Mapping):
        base_props = [float(p) for p in histogram.get("proportions", [])]
        cur_props = _bin_proportions(values, histogram)
        if base_props and len(base_props) == len(cur_props):
            metrics["psi"] = compute_psi(base_props, cur_props)
            metrics["js"] = js_divergence(base_props, cur_props)

    grid = spec.get("quantile_grid")
    base_cdf = spec.get("cdf_at_grid")
    if isinstance(grid, Sequence) and isinstance(base_cdf, Sequence) and len(grid) == len(base_cdf) and grid:
        diffs = []
        for threshold, base_value in zip(grid, base_cdf):
            cur_cdf = float((values <= float(threshold)).mean())
            diffs.append(abs(cur_cdf - float(base_value)))
        metrics["ks"] = round(float(max(diffs)), 6)

    raw_stats = spec.get("stats")
    stats: Mapping[str, Any] = raw_stats if isinstance(raw_stats, Mapping) else {}
    base_min = stats.get("min")
    base_max = stats.get("max")
    if isinstance(base_min, (int, float)) and isinstance(base_max, (int, float)):
        outside = int(((values < float(base_min)) | (values > float(base_max))).sum())
        metrics["out_of_range_ratio"] = round(float(outside) / float(values.size), 6)
    base_std = stats.get("std")
    base_mean = stats.get("mean")
    if isinstance(base_std, (int, float)) and float(base_std) > 0.0 and isinstance(base_mean, (int, float)):
        metrics["mean_shift_sigma"] = round(
            abs(float(values.mean()) - float(base_mean)) / float(base_std), 6
        )

    if float(metrics["psi"]) >= thresholds["psi_fail"]:
        reasons.append(f"PSI {metrics['psi']:.4f} >= {thresholds['psi_fail']}")
    if float(metrics["ks"]) >= thresholds["ks_fail"]:
        reasons.append(f"KS {metrics['ks']:.4f} >= {thresholds['ks_fail']}")
    if float(metrics["js"]) >= thresholds["js_fail"]:
        reasons.append(f"JS {metrics['js']:.4f} >= {thresholds['js_fail']}")
    if missing_delta >= thresholds["missing_fail_abs"]:
        reasons.append(
            f"缺失率上升 {missing_delta:.4f} >= {thresholds['missing_fail_abs']}"
        )
    if float(metrics["out_of_range_ratio"]) >= thresholds["range_fail"]:
        reasons.append(
            f"越界比例 {metrics['out_of_range_ratio']:.4f} >= {thresholds['range_fail']}"
        )
    metrics["status"] = _status_from_reasons(reasons, thresholds, metrics)
    metrics["reasons"] = reasons
    return metrics


def _categorical_drift(series: pd.Series, spec: Mapping[str, Any], thresholds: Mapping[str, float]) -> Dict[str, Any]:
    text = series.dropna().astype(str)
    total = int(text.size)
    counts = text.value_counts()
    current_missing = float(series.isna().mean()) if len(series) else 1.0
    base_missing = float(spec.get("missing_ratio", 0.0))
    missing_delta = round(max(0.0, current_missing - base_missing), 6)
    base_categories = spec.get("categories")
    base_map: Dict[str, float] = {}
    if isinstance(base_categories, Mapping):
        base_map = {str(k): float(v) for k, v in base_categories.items()}
    named = {k: v for k, v in base_map.items() if k != "__other__"}
    has_other = "__other__" in base_map

    metrics: Dict[str, Any] = {
        "type": "categorical",
        "missing_ratio": round(current_missing, 6),
        "baseline_missing_ratio": round(base_missing, 6),
        "missing_delta": missing_delta,
        "count": total,
        "psi": 0.0,
        "js": 0.0,
        "unseen_ratio": 0.0,
        "top_unseen": [],
    }
    reasons: List[str] = []
    if total == 0:
        reasons.append("无有效类别值")
        metrics["status"] = "fail"
        metrics["reasons"] = reasons
        return metrics

    current_map = {str(k): float(v) / total for k, v in counts.items()}
    unseen_mass = sum(v for k, v in current_map.items() if k not in named)
    if has_other:
        metrics["unseen_ratio"] = round(float(unseen_mass), 6)
    else:
        metrics["unseen_ratio"] = round(float(sum(v for k, v in current_map.items() if k not in base_map)), 6)
    top_unseen = sorted(
        ((k, v) for k, v in current_map.items() if k not in named), key=lambda item: -item[1]
    )[:5]
    metrics["top_unseen"] = [{"value": k, "ratio": round(v, 6)} for k, v in top_unseen]

    if base_map:
        keys = sorted(set(base_map) | set(current_map))
        base_props = [base_map.get(k, 0.0) for k in keys]
        cur_props = [current_map.get(k, 0.0) for k in keys]
        metrics["psi"] = compute_psi(base_props, cur_props)
        metrics["js"] = js_divergence(base_props, cur_props)

    if float(metrics["psi"]) >= thresholds["psi_fail"]:
        reasons.append(f"PSI {metrics['psi']:.4f} >= {thresholds['psi_fail']}")
    if float(metrics["js"]) >= thresholds["js_fail"]:
        reasons.append(f"JS {metrics['js']:.4f} >= {thresholds['js_fail']}")
    if missing_delta >= thresholds["missing_fail_abs"]:
        reasons.append(
            f"缺失率上升 {missing_delta:.4f} >= {thresholds['missing_fail_abs']}"
        )
    if float(metrics["unseen_ratio"]) >= thresholds["unseen_category_fail"]:
        reasons.append(
            f"未见类别比例 {metrics['unseen_ratio']:.4f} >= {thresholds['unseen_category_fail']}"
        )
    metrics["status"] = _status_from_reasons(reasons, thresholds, metrics)
    metrics["reasons"] = reasons
    return metrics


def _string_drift(series: pd.Series, spec: Mapping[str, Any], thresholds: Mapping[str, float]) -> Dict[str, Any]:
    current_missing = float(series.isna().mean()) if len(series) else 1.0
    base_missing = float(spec.get("missing_ratio", 0.0))
    missing_delta = round(max(0.0, current_missing - base_missing), 6)
    metrics: Dict[str, Any] = {
        "type": "string",
        "missing_ratio": round(current_missing, 6),
        "baseline_missing_ratio": round(base_missing, 6),
        "missing_delta": missing_delta,
        "psi": 0.0,
        "ks": 0.0,
        "js": 0.0,
        "unseen_ratio": 0.0,
        "out_of_range_ratio": 0.0,
    }
    reasons: List[str] = []
    if missing_delta >= thresholds["missing_fail_abs"]:
        reasons.append(
            f"缺失率上升 {missing_delta:.4f} >= {thresholds['missing_fail_abs']}"
        )
    metrics["status"] = _status_from_reasons(reasons, thresholds, metrics)
    metrics["reasons"] = reasons
    return metrics


def validate_baseline(
    df: pd.DataFrame,
    contract: Mapping[str, Any],
    thresholds: Optional[Mapping[str, Any]] = None,
    strict_new_columns: bool = False,
) -> Dict[str, Any]:
    """按契约检查 schema 与分布漂移，返回结构化门禁报告（不抛异常）。"""
    resolved = resolve_thresholds(contract, thresholds)
    columns = contract.get("columns")
    specs: Mapping[str, Any] = columns if isinstance(columns, Mapping) else {}
    schema_errors: List[str] = []
    schema_warnings: List[str] = []
    missing_columns: List[str] = []
    new_columns: List[str] = []

    for name, spec in specs.items():
        if not isinstance(spec, Mapping):
            continue
        required = bool(spec.get("required", True))
        if name not in df.columns:
            if required:
                missing_columns.append(str(name))
            continue
        if str(spec.get("type", "")) == "numeric":
            series = df[name]
            non_null = int(series.notna().sum())
            if non_null > 0:
                coerced = pd.to_numeric(series, errors="coerce")
                bad = int(series.notna().sum() - coerced.notna().sum())
                if bad / float(non_null) > 0.01:
                    schema_errors.append(f"列 {name} 类型漂移：期望 numeric，有 {bad} 个值无法解析")

    if missing_columns:
        schema_errors.insert(0, f"缺少必需列: {', '.join(missing_columns)}")
    extras = [str(col) for col in df.columns if str(col) not in specs]
    if extras:
        new_columns = extras
        message = f"新增列（契约未包含）: {', '.join(extras)}"
        if strict_new_columns:
            schema_errors.append(message)
        else:
            schema_warnings.append(message)

    columns_report: Dict[str, Any] = {}
    failed = 0
    warned = 0
    passed = 0
    max_psi = 0.0
    for name, spec in specs.items():
        if not isinstance(spec, Mapping) or name not in df.columns:
            continue
        kind = str(spec.get("type", "string"))
        if kind == "numeric":
            item = _numeric_drift(df[name], spec, resolved)
        elif kind == "categorical":
            item = _categorical_drift(df[name], spec, resolved)
        else:
            item = _string_drift(df[name], spec, resolved)
        columns_report[str(name)] = item
        status = item.get("status")
        if status == "fail":
            failed += 1
        elif status == "warn":
            warned += 1
        else:
            passed += 1
        max_psi = max(max_psi, float(item.get("psi", 0.0)))

    if failed > 0:
        drift_status = "FAIL"
    elif warned > 0:
        drift_status = "WARN"
    else:
        drift_status = "OK"
    schema_ok = not schema_errors
    drift_ok = failed == 0
    all_errors = list(schema_errors)
    all_warnings = list(schema_warnings)
    for name, item in columns_report.items():
        for reason in item.get("reasons", []):
            all_errors.append(f"{name}: {reason}")
        if item.get("status") == "warn":
            reasons = item.get("reasons") or []
            if reasons:
                all_warnings.extend(f"{name}: {reason}" for reason in reasons)
            else:
                all_warnings.append(f"{name}: 分布漂移告警 (PSI={item.get('psi', 0.0)})")
    return {
        "ok": schema_ok and drift_ok,
        "baseline_version": contract.get("contract_version"),
        "rows": len(df),
        "schema": {
            "ok": schema_ok,
            "errors": schema_errors,
            "warnings": schema_warnings,
            "missing_columns": missing_columns,
            "new_columns": new_columns,
        },
        "drift": {
            "ok": drift_ok,
            "status": drift_status,
            "columns": columns_report,
            "summary": {
                "checked": len(columns_report),
                "failed": failed,
                "warned": warned,
                "passed": passed,
                "max_psi": round(max_psi, 6),
            },
        },
        "thresholds": resolved,
        "errors": all_errors,
        "warnings": all_warnings,
    }