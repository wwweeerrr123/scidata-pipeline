"""数据画像与基线契约（P0）。

`profile` 把一份数据集的结构与分布摘要固化成 `contract.yaml`：
- schema 层：列名、推断类型、是否必需、缺失率；
- 分布层：数值列的分位数网格、直方图分箱与 CDF 网格，类别列的类别比例；
- 门禁阈值：缺失漂移、PSI、KS（分位数网格近似）、JS 散度与未见类别比例。

契约里只保存聚合统计，不保存原始行，便于随仓库/PR 审阅与复用。
"""

from __future__ import annotations

import math
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Mapping, Optional, Tuple, Union

import numpy as np
import pandas as pd
import yaml

CONTRACT_VERSION = 1

DEFAULT_THRESHOLDS: Dict[str, float] = {
    "missing_warn_abs": 0.03,
    "missing_fail_abs": 0.10,
    "psi_warn": 0.10,
    "psi_fail": 0.25,
    "ks_warn": 0.12,
    "ks_fail": 0.25,
    "js_warn": 0.08,
    "js_fail": 0.15,
    "unseen_category_warn": 0.05,
    "unseen_category_fail": 0.20,
    "range_warn": 0.05,
    "range_fail": 0.25,
}

QUANTILE_LEVELS: Tuple[Tuple[str, float], ...] = (
    ("p01", 0.01),
    ("p05", 0.05),
    ("p25", 0.25),
    ("p50", 0.50),
    ("p75", 0.75),
    ("p95", 0.95),
    ("p99", 0.99),
)

GRID_SIZE = 21


def _clean_float(value: Any, digits: int = 6) -> Optional[float]:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    if math.isnan(number) or math.isinf(number):
        return None
    return round(number, digits)


def _finite_values(series: pd.Series) -> np.ndarray:
    numeric = pd.to_numeric(series, errors="coerce")
    numeric = numeric.replace([np.inf, -np.inf], np.nan).dropna()
    return numeric.to_numpy(dtype=float)


def _histogram(values: np.ndarray) -> Optional[Dict[str, Any]]:
    """等频分箱（最多 10 箱），保存边界与基线占比，供 PSI / JS 计算。"""
    if values.size == 0:
        return None
    unique = np.unique(values)
    if unique.size == 1:
        center = float(unique[0])
        eps = max(abs(center) * 1e-6, 1e-9)
        edges = np.array([center - eps, center, center + eps], dtype=float)
    else:
        edges = np.unique(np.quantile(values, np.linspace(0.0, 1.0, 11)))
        if edges.size == 1:
            center = float(edges[0])
            eps = max(abs(center) * 1e-6, 1e-9)
            edges = np.array([center - eps, center + eps], dtype=float)
        elif edges.size == 2:
            edges = np.array([float(edges[0]), float((edges[0] + edges[1]) / 2.0), float(edges[1])])

    bins = max(1, edges.size - 1)
    indices = np.searchsorted(edges, values, side="right") - 1
    indices = np.clip(indices, 0, bins - 1)
    counts = np.bincount(indices, minlength=bins).astype(float)
    proportions = counts / float(values.size)
    return {
        "edges": [round(float(edge), 9) for edge in edges],
        "proportions": [round(float(p), 9) for p in proportions],
    }


def _infer_type(series: pd.Series) -> str:
    if pd.api.types.is_bool_dtype(series):
        return "boolean"
    if pd.api.types.is_numeric_dtype(series):
        return "numeric"
    non_null = series.dropna()
    if non_null.empty:
        return "string"
    coerced = pd.to_numeric(non_null, errors="coerce")
    if float(coerced.notna().mean()) >= 0.95:
        return "numeric"
    unique = int(non_null.astype(str).nunique())
    if unique <= 50 and (unique <= 20 or unique / max(len(non_null), 1) <= 0.5):
        return "categorical"
    return "string"


def _numeric_profile(series: pd.Series, base: Dict[str, Any]) -> Dict[str, Any]:
    values = _finite_values(series)
    base["count"] = int(values.size)
    base["nullable"] = base["missing_ratio"] > 0
    if values.size == 0:
        base["stats"] = None
        base["quantiles"] = None
        base["quantile_grid"] = None
        base["cdf_at_grid"] = None
        base["histogram"] = None
        return base

    std = float(values.std(ddof=1)) if values.size > 1 else 0.0
    base["stats"] = {
        "count": int(values.size),
        "min": _clean_float(values.min()),
        "max": _clean_float(values.max()),
        "mean": _clean_float(values.mean()),
        "std": _clean_float(std),
    }
    base["quantiles"] = {
        name: _clean_float(np.quantile(values, level)) for name, level in QUANTILE_LEVELS
    }
    grid_probs = np.linspace(0.0, 1.0, GRID_SIZE)
    grid = np.quantile(values, grid_probs)
    base["quantile_grid"] = [round(float(v), 9) for v in grid]
    base["cdf_at_grid"] = [round(float((values <= threshold).mean()), 9) for threshold in grid]
    base["histogram"] = _histogram(values)
    return base


def _categorical_profile(series: pd.Series, base: Dict[str, Any]) -> Dict[str, Any]:
    text = series.dropna().astype(str)
    total = int(text.size)
    base["nullable"] = base["missing_ratio"] > 0
    if total == 0:
        base["categories"] = {}
        return base
    counts = text.value_counts()
    base["categories"] = {
        str(key): round(float(value) / total, 6) for key, value in counts.head(50).items()
    }
    return base


def _string_profile(series: pd.Series, base: Dict[str, Any]) -> Dict[str, Any]:
    text = series.dropna().astype(str)
    base["nullable"] = base["missing_ratio"] > 0
    if text.empty:
        base["length_stats"] = {"min": 0, "max": 0, "mean": 0.0}
        return base
    lengths = text.str.len()
    base["length_stats"] = {
        "min": int(lengths.min()),
        "max": int(lengths.max()),
        "mean": round(float(lengths.mean()), 4),
    }
    return base


def build_contract(
    df: pd.DataFrame,
    source: Optional[str] = None,
    thresholds: Optional[Mapping[str, float]] = None,
) -> Dict[str, Any]:
    """把 DataFrame 画像成可写入 `contract.yaml` 的契约字典。"""
    rows = len(df)
    columns: Dict[str, Any] = {}
    for name in df.columns:
        series = df[name]
        non_null = int(series.notna().sum())
        missing_ratio = 1.0 if rows == 0 else float(series.isna().sum()) / float(rows)
        base: Dict[str, Any] = {
            "type": _infer_type(series),
            "required": True,
            "nullable": missing_ratio > 0,
            "missing_ratio": round(missing_ratio, 6),
            "unique_count": int(series.nunique(dropna=True)),
        }
        if base["type"] == "numeric":
            columns[str(name)] = _numeric_profile(series, base)
        elif base["type"] == "categorical":
            columns[str(name)] = _categorical_profile(series, base)
        elif base["type"] == "boolean":
            base["nullable"] = missing_ratio > 0
            columns[str(name)] = base
        else:
            columns[str(name)] = _string_profile(series, base)
        columns[str(name)]["non_null_count"] = non_null

    resolved_thresholds = dict(DEFAULT_THRESHOLDS)
    if thresholds:
        resolved_thresholds.update({str(k): float(v) for k, v in thresholds.items()})
    return {
        "contract_version": CONTRACT_VERSION,
        "tool": "scidata-pipeline",
        "generated_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "source": source,
        "rows": rows,
        "columns": columns,
        "thresholds": resolved_thresholds,
    }


def dump_contract(contract: Mapping[str, Any]) -> str:
    return yaml.safe_dump(dict(contract), allow_unicode=True, sort_keys=False)


def write_contract(contract: Mapping[str, Any], path: Union[str, Path]) -> Path:
    target = Path(path).expanduser()
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(dump_contract(contract), encoding="utf-8")
    return target


def load_contract(path: Union[str, Path]) -> Dict[str, Any]:
    source = Path(path).expanduser()
    if not source.is_file():
        raise FileNotFoundError(f"契约文件不存在: {source}")
    try:
        payload = yaml.safe_load(source.read_text(encoding="utf-8"))
    except yaml.YAMLError as exc:  # pragma: no cover - PyYAML 错误格式随版本变化
        raise ValueError(f"契约文件不是合法 YAML: {source} ({exc})") from exc
    if not isinstance(payload, dict):
        raise ValueError(f"契约文件内容必须是映射: {source}")
    columns = payload.get("columns")
    if not isinstance(columns, dict) or not columns:
        raise ValueError(f"契约文件缺少 columns 映射: {source}")
    return payload


def resolve_thresholds(
    contract: Mapping[str, Any],
    overrides: Optional[Mapping[str, Any]] = None,
) -> Dict[str, float]:
    resolved = dict(DEFAULT_THRESHOLDS)
    stored = contract.get("thresholds")
    if isinstance(stored, Mapping):
        for key, value in stored.items():
            if key in resolved:
                try:
                    resolved[str(key)] = float(value)
                except (TypeError, ValueError):
                    continue
    if overrides:
        for key, value in overrides.items():
            if key in resolved and value is not None:
                resolved[str(key)] = float(value)
    return resolved


def profile_columns(contract: Mapping[str, Any]) -> List[str]:
    columns = contract.get("columns")
    return [str(name) for name in columns] if isinstance(columns, Mapping) else []


def contract_required_columns(contract: Mapping[str, Any]) -> List[str]:
    columns = contract.get("columns")
    if not isinstance(columns, Mapping):
        return []
    required: List[str] = []
    for name, spec in columns.items():
        if not isinstance(spec, Mapping) or spec.get("required", True):
            required.append(str(name))
    return required


def numeric_spec(spec: Mapping[str, Any]) -> bool:
    return str(spec.get("type", "")) == "numeric"