"""清洗引擎：数值化 -> 缺失填充 -> 异常值截断（可组合、可注册）。

v1.0.0 在 v0.3 的基础上做了三件事，接口保持向后兼容：

1. 填充策略从 2 种扩展到 5 种：median / mean / ffill / bfill / constant；
2. 异常值策略从 2 种扩展到 4 种：iqr / mad / zscore / percentile，
   并支持"多策略链"（按顺序依次收紧区间）；
3. 所有策略都从 `registry` 按名字解析，内置方法与自定义插件走同一条路径。

兼容约定：`clean_dataframe(df, ..., outlier_method="iqr", iqr_k=1.5)` 这类老调用
仍然有效，报告字段只增不改。
"""

from __future__ import annotations

from typing import Any, Dict, Iterable, List, Mapping, Optional, Sequence, Tuple, Union

import pandas as pd

from .constants import BUILTIN_FILLS, MAD_TO_SIGMA, POSITIONAL_FILLS, SCALAR_FILLS
from .registry import get_fill, get_outlier, register_fill, register_outlier

# MAD_TO_SIGMA / SCALAR_FILLS / POSITIONAL_FILLS 定义在 constants.py（避免与 registry 形成循环导入），
# 这里用 __all__ 显式再导出，保证 `from scidata_pipeline.cleaning import SCALAR_FILLS` 与
# `src/clean.py` 的旧写法继续有效。
__all__ = [
    "BUILTIN_FILLS",
    "BUILTIN_OUTLIERS",
    "MAD_TO_SIGMA",
    "POSITIONAL_FILLS",
    "SCALAR_FILLS",
    "clean_dataframe",
    "clip_outliers",
    "fill_missing",
    "get_fill",
    "get_outlier",
    "iqr_bounds",
    "mad_bounds",
    "percentile_bounds",
    "register_fill",
    "register_outlier",
    "resolve_bounds",
    "to_numeric",
    "zscore_bounds",
]

FillStrategy = Union[str, Mapping[str, str]]


def to_numeric(df: pd.DataFrame, columns: Sequence[str]) -> pd.DataFrame:
    """把指定列转为数值类型，无法转换的值（空串、'N/A'、'--' 等）变成 NaN。"""
    out = df.copy()
    for col in columns:
        if col in out.columns:
            out[col] = pd.to_numeric(out[col], errors="coerce")
    return out


# --- 填充方法（注册表里的是"给整列算一个填充标量"的纯函数） -----------------


@register_fill("median")
def _fill_median(series: pd.Series) -> float:
    value = series.median()
    return 0.0 if pd.isna(value) else float(value)


@register_fill("mean")
def _fill_mean(series: pd.Series) -> float:
    value = series.mean()
    return 0.0 if pd.isna(value) else float(value)


def fill_missing(
    df: pd.DataFrame,
    columns: Sequence[str],
    strategy: FillStrategy = "median",
    fill_value: float = 0.0,
) -> Tuple[pd.DataFrame, Dict[str, int]]:
    """按策略填充缺失值，返回 (填充后数据, 每列被填充的个数)。

    - `median` / `mean`：用该列统计量填充，小样本下 median 更稳健；
    - `ffill` / `bfill`：沿时间/顺序方向前向或后向搬运，适合时间序列日志，
      搬完仍有空值（例如开头就缺）时回退中位数，保证不留 NaN；
    - `constant`：用配置里的 `fill_value` 填充，适合"0 表示未采集"的口径。

    `strategy` 也可以传 dict，实现按列指定不同策略。
    """
    out = df.copy()
    filled: Dict[str, int] = {}
    for col in columns:
        if col not in out.columns:
            continue
        per_col = strategy.get(col, "median") if isinstance(strategy, Mapping) else strategy
        series = pd.to_numeric(out[col], errors="coerce")
        missing = int(series.isna().sum())
        if missing == 0:
            out[col] = series
            filled[col] = 0
            continue

        if per_col in POSITIONAL_FILLS:
            moved = series.ffill() if per_col == "ffill" else series.bfill()
            # 边界仍可能为空（首个/末个观测缺失），用中位数兜底
            remainder = moved.median()
            if pd.isna(remainder):
                remainder = fill_value
            out[col] = moved.fillna(float(remainder))
        elif per_col == "constant":
            out[col] = series.fillna(float(fill_value))
        else:
            func = get_fill(per_col)
            if func is None:
                raise ValueError(
                    f"不支持的填充策略: {per_col}，可选 {'/'.join(BUILTIN_FILLS)}"
                )
            out[col] = series.fillna(float(func(series)))
        filled[col] = missing
    return out, filled


# --- 异常值区间 -------------------------------------------------------------


def iqr_bounds(series: pd.Series, k: float = 1.5) -> Tuple[float, float]:
    """IQR 规则：[Q1 - k*IQR, Q3 + k*IQR]。"""
    numeric = pd.to_numeric(series, errors="coerce").dropna()
    if numeric.empty:
        return 0.0, 0.0
    q1 = float(numeric.quantile(0.25))
    q3 = float(numeric.quantile(0.75))
    iqr = q3 - q1
    return q1 - k * iqr, q3 + k * iqr


def mad_bounds(series: pd.Series, k: float = 3.0) -> Tuple[float, float]:
    """MAD 规则：[M - k*1.4826*MAD, M + k*1.4826*MAD]。

    `MAD = 0`（超过半数样本相同）时区间会退化成一条线，把正常样本一起截断，
    因此回退到 IQR 区间，保证结果仍可用。
    """
    numeric = pd.to_numeric(series, errors="coerce").dropna()
    if numeric.empty:
        return 0.0, 0.0
    median = float(numeric.median())
    mad = float((numeric - median).abs().median())
    if mad == 0.0:
        return iqr_bounds(numeric, k=1.5)
    spread = k * MAD_TO_SIGMA * mad
    return median - spread, median + spread


def zscore_bounds(series: pd.Series, k: float = 3.0) -> Tuple[float, float]:
    """Z-score 规则：[mean - k*std, mean + k*std]（总体标准差 ddof=0）。

    适合近似正态、且异常值比例很低的指标；std 为 0 时退化为常数区间。
    """
    numeric = pd.to_numeric(series, errors="coerce").dropna()
    if numeric.empty:
        return 0.0, 0.0
    mean = float(numeric.mean())
    std = float(numeric.std(ddof=0))
    if std == 0.0:
        return mean, mean
    return mean - k * std, mean + k * std


def percentile_bounds(series: pd.Series, low: float = 1.0, high: float = 99.0) -> Tuple[float, float]:
    """分位数规则：[P_low, P_high]，默认 1% / 99%。对分布形状完全不假设。"""
    numeric = pd.to_numeric(series, errors="coerce").dropna()
    if numeric.empty:
        return 0.0, 0.0
    return float(numeric.quantile(low / 100.0)), float(numeric.quantile(high / 100.0))


@register_outlier("iqr")
def _registered_iqr(series: pd.Series) -> Tuple[float, float]:
    return iqr_bounds(series, 1.5)


@register_outlier("mad")
def _registered_mad(series: pd.Series) -> Tuple[float, float]:
    return mad_bounds(series, 3.0)


@register_outlier("zscore")
def _registered_zscore(series: pd.Series) -> Tuple[float, float]:
    return zscore_bounds(series, 3.0)


@register_outlier("percentile")
def _registered_percentile(series: pd.Series) -> Tuple[float, float]:
    return percentile_bounds(series, 1.0, 99.0)


BUILTIN_OUTLIERS = ("iqr", "mad", "zscore", "percentile")


def _bounds_for(
    series: pd.Series,
    method: str,
    iqr_k: float,
    mad_k: float,
    zscore_k: float,
    percentile_low: float,
    percentile_high: float,
) -> Tuple[float, float]:
    if method == "iqr":
        return iqr_bounds(series, k=iqr_k)
    if method == "mad":
        return mad_bounds(series, k=mad_k)
    if method == "zscore":
        return zscore_bounds(series, k=zscore_k)
    if method == "percentile":
        return percentile_bounds(series, low=percentile_low, high=percentile_high)
    func = get_outlier(method)
    if func is None:
        raise ValueError(
            f"不支持的异常值策略: {method}，可选 {'/'.join(BUILTIN_OUTLIERS)} 或已注册的插件方法"
        )
    return func(series)


def resolve_bounds(
    series: pd.Series,
    method: Optional[str] = "iqr",
    chain: Optional[Sequence[str]] = None,
    iqr_k: float = 1.5,
    mad_k: float = 3.0,
    zscore_k: float = 3.0,
    percentile: Tuple[float, float] = (1.0, 99.0),
) -> Tuple[float, float, List[str]]:
    """把"策略名（或策略链）"解析成一个最终区间，返回 (low, high, methods)。

    链式策略取各策略区间的**交集**：`low = max(lows)`、`high = min(highs)`。
    每个策略都在同一份（填充后的）序列上计算，因此结果与列出顺序无关，
    不会出现"先截断把分位数改掉、导致第二种策略边界漂移"的不确定行为。
    """
    methods: List[str] = [m for m in (chain or []) if m] or [method or "iqr"]
    lows: List[float] = []
    highs: List[float] = []
    for name in methods:
        low, high = _bounds_for(series, name, iqr_k, mad_k, zscore_k, percentile[0], percentile[1])
        lows.append(float(low))
        highs.append(float(high))
    return max(lows), min(highs), methods


def clip_outliers(
    df: pd.DataFrame,
    columns: Sequence[str],
    k: float = 1.5,
    method: Optional[str] = "iqr",
    mad_k: float = 3.0,
    chain: Optional[Sequence[str]] = None,
    zscore_k: float = 3.0,
    percentile: Tuple[float, float] = (1.0, 99.0),
    bounds: Optional[Mapping[str, Tuple[float, float]]] = None,
) -> Tuple[pd.DataFrame, Dict[str, Dict[str, Any]]]:
    """把异常值截断到区间边界（不删除行），支持多策略链与外部给定边界。

    `chain` 非空时取各策略区间的交集；`bounds` 给定某列的 (low, high) 时直接用它
    （分块模式就是靠这个参数复用第一遍算出的全局边界，保证与单遍结果一致）。
    """
    methods: List[str] = [m for m in (chain or []) if m] or [method or "iqr"]

    out = df.copy()
    report: Dict[str, Dict[str, Any]] = {}
    for col in columns:
        if col not in out.columns:
            continue
        series = pd.to_numeric(out[col], errors="coerce")
        if bounds and col in bounds:
            low, high = float(bounds[col][0]), float(bounds[col][1])
            scope = "provided"
        else:
            low, high, methods = resolve_bounds(
                series,
                method=method,
                chain=chain,
                iqr_k=k,
                mad_k=mad_k,
                zscore_k=zscore_k,
                percentile=percentile,
            )
            scope = "column"
        mask = series.notna() & ((series < low) | (series > high))
        # round(6) 只为去掉截断后 104.47500000000001 这类浮点尾差，不影响精度
        out[col] = series.clip(lower=low, upper=high).round(6)
        report[col] = {
            "method": methods[0] if len(methods) == 1 else "chain",
            "methods": methods,
            "low": round(low, 4),
            "high": round(high, 4),
            "clipped": int(mask.sum()),
            "bounds_scope": scope,
        }
    return out, report


def clean_dataframe(
    df: pd.DataFrame,
    value_columns: Iterable[str] = ("value",),
    cost_column: Optional[str] = "cost_ms",
    iqr_k: float = 1.5,
    fill_strategy: FillStrategy = "median",
    outlier_method: Optional[str] = "iqr",
    mad_k: float = 3.0,
    fill_value: float = 0.0,
    zscore_k: float = 3.0,
    percentile: Tuple[float, float] = (1.0, 99.0),
    outlier_chain: Optional[Sequence[str]] = None,
    bounds: Optional[Mapping[str, Tuple[float, float]]] = None,
) -> Tuple[pd.DataFrame, Dict[str, Any]]:
    """完整清洗流程，返回 (cleaned_df, 清洗报告)。

    步骤：数值化 -> 缺失填充 -> 异常值截断。耗时列参与数值化与填充，
    但只对 `value_columns` 做截断（耗时抖动本身就大，截断会掩盖真实性能问题）。
    """
    value_columns = [c for c in value_columns if c in df.columns]
    numeric_columns: List[str] = list(value_columns)
    if cost_column and cost_column in df.columns and cost_column not in numeric_columns:
        numeric_columns.append(cost_column)

    if not value_columns:
        raise ValueError("配置中的 value_columns 在输入数据里不存在，请检查 configs 与 CSV 列名是否一致")

    rows_in = int(len(df))

    numeric_df = to_numeric(df, numeric_columns)
    filled_df, filled = fill_missing(
        numeric_df, numeric_columns, strategy=fill_strategy, fill_value=fill_value
    )
    cleaned_df, clip_report = clip_outliers(
        filled_df,
        value_columns,
        k=iqr_k,
        method=outlier_method,
        mad_k=mad_k,
        chain=outlier_chain,
        zscore_k=zscore_k,
        percentile=percentile,
        bounds=bounds,
    )

    report: Dict[str, Any] = {
        "rows_in": rows_in,
        "rows_out": int(len(cleaned_df)),
        "rows_dropped": rows_in - int(len(cleaned_df)),
        "fill_strategy": fill_strategy,
        "fill_value": float(fill_value),
        "filled": filled,
        "outlier_method": "chain" if outlier_chain else outlier_method,
        "outlier_chain": list(outlier_chain or []),
        "iqr_k": float(iqr_k),
        "mad_k": float(mad_k),
        "zscore_k": float(zscore_k),
        "percentile": [float(percentile[0]), float(percentile[1])],
        "clip": clip_report,
    }
    return cleaned_df, report

