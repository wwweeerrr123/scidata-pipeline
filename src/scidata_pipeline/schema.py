"""Schema 校验与数据质量规则。

两类检查分开，因为失败语义不同：
- schema：列是否存在、是否可解析为数值、必需列有没有缺——缺了就是数据不可用；
- quality：缺失率、取值区间、最小样本量——不满足属于"数据可疑"，由调用方决定是否阻断。
"""

from __future__ import annotations

from typing import Any, Dict, List, Mapping, Sequence

import pandas as pd


def validate_schema(
    df: pd.DataFrame,
    required_columns: Sequence[str] = (),
    numeric_columns: Sequence[str] = (),
) -> Dict[str, Any]:
    """校验列存在性与数值可解析性，返回结构化结果（不抛异常）。"""
    errors: List[str] = []
    warnings: List[str] = []

    missing = [c for c in required_columns if c not in df.columns]
    if missing:
        errors.append(f"缺少必需列: {', '.join(missing)}")

    unparsable: Dict[str, int] = {}
    for col in numeric_columns:
        if col not in df.columns:
            continue
        series = df[col]
        coerced = pd.to_numeric(series, errors="coerce")
        bad = int(series.notna().sum() - coerced.notna().sum())
        if bad > 0:
            unparsable[col] = bad
            warnings.append(f"列 {col} 有 {bad} 个值无法解析为数值，将被置为 NaN")

    return {
        "ok": not errors,
        "rows": int(len(df)),
        "columns": list(df.columns),
        "missing_columns": missing,
        "unparsable": unparsable,
        "errors": errors,
        "warnings": warnings,
    }


def validate_quality(
    df: pd.DataFrame,
    rules: Mapping[str, Any],
) -> Dict[str, Any]:
    """按配置的质量规则检查数据，返回结构化结果。

    支持的规则（都可缺省）：
    - `min_rows`：最少行数
    - `max_missing_ratio`：单列最大缺失比例（0~1）
    - `value_range`：`{列名: [low, high]}`，越界计数
    - `unique`：需要唯一的列名
    """
    failures: List[str] = []
    details: Dict[str, Any] = {}

    min_rows = rules.get("min_rows")
    if min_rows is not None and len(df) < int(min_rows):
        failures.append(f"行数 {len(df)} 少于要求的最小行数 {min_rows}")
    details["rows"] = int(len(df))

    max_ratio = rules.get("max_missing_ratio")
    if max_ratio is not None:
        ratios = {}
        for col in df.columns:
            ratio = float(df[col].isna().mean()) if len(df) else 1.0
            ratios[col] = round(ratio, 4)
            if ratio > float(max_ratio):
                failures.append(f"列 {col} 缺失比例 {ratio:.2%} 超过阈值 {float(max_ratio):.2%}")
        details["missing_ratio"] = ratios

    value_range = rules.get("value_range") or {}
    out_of_range: Dict[str, int] = {}
    for col, bounds in value_range.items():
        if col not in df.columns:
            continue
        low, high = float(bounds[0]), float(bounds[1])
        series = pd.to_numeric(df[col], errors="coerce")
        count = int(((series < low) | (series > high)).fillna(False).sum())
        out_of_range[col] = count
        if count:
            failures.append(f"列 {col} 有 {count} 个值超出 [{low}, {high}]")
    if out_of_range:
        details["out_of_range"] = out_of_range

    for col in rules.get("unique") or []:
        if col not in df.columns:
            continue
        dup = int(df[col].duplicated().sum())
        if dup:
            failures.append(f"列 {col} 存在 {dup} 个重复值")

    return {"ok": not failures, "failures": failures, "details": details}