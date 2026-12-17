"""指标模块：在清洗后的数据上做批量汇总，输出可直接 json.dump 的 dict。

约定：所有数值统一转成 float 并保留 4 位小数；样本量为 0 或只有 1 个样本时
标准差按 0.0 处理，避免 NaN 混进 JSON（NaN 不是合法 JSON 值）。
"""

from __future__ import annotations

from typing import Dict, Iterable, List, Optional

import pandas as pd


def _safe_float(value: object, digits: int = 4) -> float:
    try:
        number = float(value)  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return 0.0
    if pd.isna(number):
        return 0.0
    return round(number, digits)


def column_stats(series: pd.Series) -> Dict[str, float]:
    """单列的基础统计量。ddof=1 为样本标准差，符合实验重复测量的口径。"""
    numeric = pd.to_numeric(series, errors="coerce").dropna()
    count = int(numeric.size)
    if count == 0:
        return {"count": 0, "mean": 0.0, "std": 0.0, "min": 0.0, "max": 0.0}
    std = float(numeric.std(ddof=1)) if count > 1 else 0.0
    return {
        "count": count,
        "mean": _safe_float(numeric.mean()),
        "std": _safe_float(std),
        "min": _safe_float(numeric.min()),
        "max": _safe_float(numeric.max()),
    }


def summarize(
    df: pd.DataFrame,
    value_columns: Iterable[str] = ("value",),
    cost_column: Optional[str] = "cost_ms",
    id_columns: Optional[Iterable[str]] = None,
) -> Dict[str, object]:
    """汇总样本数、指标均值/标准差、平均耗时，返回可 JSON 序列化的 dict。"""
    value_columns: List[str] = [c for c in value_columns if c in df.columns]
    id_columns = list(id_columns or [])

    summary: Dict[str, object] = {
        "samples": int(len(df)),
        "value_columns": value_columns,
        "metrics": {col: column_stats(df[col]) for col in value_columns},
    }

    if id_columns:
        present_ids = [c for c in id_columns if c in df.columns]
        if present_ids:
            summary["groups"] = {
                "id_columns": present_ids,
                "unique_sim_id": int(df[present_ids[0]].nunique()),
            }

    if cost_column and cost_column in df.columns:
        cost = column_stats(df[cost_column])
        summary["cost_ms"] = {
            "count": cost["count"],
            "mean": cost["mean"],
            "p50": _safe_float(pd.to_numeric(df[cost_column], errors="coerce").median()),
            "max": cost["max"],
            "total": _safe_float(pd.to_numeric(df[cost_column], errors="coerce").sum()),
        }

    # 顶层再放一份最常用的均值，方便报告里直接引用
    if value_columns:
        main = value_columns[0]
        summary["primary_metric"] = main
        summary["mean"] = summary["metrics"][main]["mean"]  # type: ignore[index]
        summary["std"] = summary["metrics"][main]["std"]  # type: ignore[index]

    return summary