"""指标模块：批量汇总为可直接 json.dump 的 dict。

两种入口：
- `summarize(df)`：一次性对整表做统计，语义与 v0.3 完全一致；
- `StreamingAggregator`：分块喂数据，在线累加 count/sum/sumsq/min/max，
  用于 `chunksize` 模式下不把整表读进内存。

约定：所有数值统一 float 并保留 4 位小数；样本量为 0 或 1 时标准差按 0.0 处理，
避免 NaN 混进 JSON（NaN 不是合法 JSON 值）。
"""

from __future__ import annotations

import math
from typing import Dict, Iterable, List, Optional

import pandas as pd


def _safe_float(value: object, digits: int = 4) -> float:
    try:
        number = float(value)  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return 0.0
    if math.isnan(number) or math.isinf(number):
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


def _assemble(
    value_columns: List[str],
    metrics: Dict[str, Dict[str, float]],
    samples: int,
    groups: Optional[Dict[str, object]],
    cost: Optional[Dict[str, float]],
) -> Dict[str, object]:
    summary: Dict[str, object] = {
        "samples": int(samples),
        "value_columns": value_columns,
        "metrics": metrics,
    }
    if groups is not None:
        summary["groups"] = groups
    if cost is not None:
        summary["cost_ms"] = cost
    if value_columns:
        main = value_columns[0]
        summary["primary_metric"] = main
        summary["mean"] = metrics[main]["mean"]
        summary["std"] = metrics[main]["std"]
    return summary


def summarize(
    df: pd.DataFrame,
    value_columns: Iterable[str] = ("value",),
    cost_column: Optional[str] = "cost_ms",
    id_columns: Optional[Iterable[str]] = None,
) -> Dict[str, object]:
    """汇总样本数、指标均值/标准差、平均耗时，返回可 JSON 序列化的 dict。"""
    value_columns = [c for c in value_columns if c in df.columns]
    id_columns = list(id_columns or [])

    metrics = {col: column_stats(df[col]) for col in value_columns}

    groups: Optional[Dict[str, object]] = None
    present_ids = [c for c in id_columns if c in df.columns]
    if present_ids:
        groups = {
            "id_columns": present_ids,
            "unique_sim_id": int(df[present_ids[0]].nunique()),
        }

    cost: Optional[Dict[str, float]] = None
    if cost_column and cost_column in df.columns:
        cost_stats = column_stats(df[cost_column])
        numeric_cost = pd.to_numeric(df[cost_column], errors="coerce")
        cost = {
            "count": cost_stats["count"],
            "mean": cost_stats["mean"],
            "p50": _safe_float(numeric_cost.median()),
            "max": cost_stats["max"],
            "total": _safe_float(numeric_cost.sum()),
        }

    return _assemble(value_columns, metrics, len(df), groups, cost)


class StreamingAggregator:
    """分块累加统计量，最后一次性合成与 `summarize()` 同构的 dict。

    均值/标准差用 count/sum/sumsq 在线累加，数学上等价于一次性计算
    （标准差按 `sqrt((sumsq - sum^2/n) / (n-1))` 还原，即 ddof=1）。
    唯一的 O(n) 内存项是中位数：p50 需要完整分布，这里只缓存耗时列
    这一列 float，不缓存整表；文档里明确写了这个取舍。
    """

    def __init__(
        self,
        value_columns: Iterable[str] = ("value",),
        cost_column: Optional[str] = "cost_ms",
        id_columns: Optional[Iterable[str]] = None,
    ) -> None:
        self.value_columns = list(value_columns)
        self.cost_column = cost_column
        self.id_columns = list(id_columns or [])
        self._stats: Dict[str, Dict[str, float]] = {}
        self._cost_values: List[float] = []
        self._ids: set = set()
        self._samples = 0

    def _acc(self, col: str, values: pd.Series) -> None:
        numeric = pd.to_numeric(values, errors="coerce").dropna()
        if numeric.empty:
            return
        st = self._stats.setdefault(
            col, {"count": 0.0, "sum": 0.0, "sumsq": 0.0, "min": math.inf, "max": -math.inf}
        )
        st["count"] += float(numeric.size)
        st["sum"] += float(numeric.sum())
        st["sumsq"] += float((numeric.astype(float) ** 2).sum())
        st["min"] = min(st["min"], float(numeric.min()))
        st["max"] = max(st["max"], float(numeric.max()))

    def update(self, df: pd.DataFrame) -> "StreamingAggregator":
        self._samples += int(len(df))
        for col in self.value_columns:
            if col in df.columns:
                self._acc(col, df[col])
        if self.cost_column and self.cost_column in df.columns:
            self._acc(self.cost_column, df[self.cost_column])
            self._cost_values.extend(
                float(v)
                for v in pd.to_numeric(df[self.cost_column], errors="coerce").dropna().tolist()
            )
        if self.id_columns:
            first = self.id_columns[0]
            if first in df.columns:
                self._ids.update(df[first].dropna().unique().tolist())
        return self

    def _column_stats(self, col: str) -> Dict[str, float]:
        st = self._stats.get(col)
        if st is None or st["count"] == 0:
            return {"count": 0, "mean": 0.0, "std": 0.0, "min": 0.0, "max": 0.0}
        n = st["count"]
        mean = st["sum"] / n
        if n > 1:
            variance = (st["sumsq"] - st["sum"] * st["sum"] / n) / (n - 1)
            std = math.sqrt(variance) if variance > 0 else 0.0
        else:
            std = 0.0
        return {
            "count": int(n),
            "mean": _safe_float(mean),
            "std": _safe_float(std),
            "min": _safe_float(st["min"]),
            "max": _safe_float(st["max"]),
        }

    def result(self, source: Optional[str] = None) -> Dict[str, object]:
        present_values = [c for c in self.value_columns if c in self._stats]
        metrics = {col: self._column_stats(col) for col in present_values}

        groups: Optional[Dict[str, object]] = None
        if self.id_columns and self._ids:
            groups = {"id_columns": self.id_columns, "unique_sim_id": int(len(self._ids))}

        cost: Optional[Dict[str, float]] = None
        if self.cost_column and self.cost_column in self._stats:
            st = self._stats[self.cost_column]
            p50 = 0.0
            if self._cost_values:
                p50 = _safe_float(pd.Series(self._cost_values).median())
            cost = {
                "count": int(st["count"]),
                "mean": _safe_float(st["sum"] / st["count"]) if st["count"] else 0.0,
                "p50": p50,
                "max": _safe_float(st["max"]),
                "total": _safe_float(st["sum"]),
            }

        summary = _assemble(present_values, metrics, self._samples, groups, cost)
        if source:
            summary["source"] = source
        return summary