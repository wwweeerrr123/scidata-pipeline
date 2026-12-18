"""清洗模块：数值化 -> 中位数填充 -> 异常值截断（IQR / MAD）。

设计原则：
1. 每个函数只做一件事，便于单独测试和替换；
2. 不修改入参 DataFrame，全部返回副本，避免调用方数据被意外篡改；
3. 所有统计量以 float 形式返回，可直接写入 JSON。

v0.3.0 起异常值判定支持两种口径，默认仍是 IQR，旧配置不改也能跑：
- iqr：Q1/Q3 分位距，对样本量要求低，是最常用的箱子法；
- mad：中位数绝对偏差，用中位数代替均值做中心，抗极端值能力更强，
  适合日志里混入少数明显错误读数（9999、溢出值）的场景。
"""

from __future__ import annotations

from typing import Dict, Iterable, List, Sequence, Tuple

import pandas as pd


def to_numeric(df: pd.DataFrame, columns: Sequence[str]) -> pd.DataFrame:
    """把指定列转为数值类型，无法转换的值（空串、'N/A'、'--' 等）变成 NaN。"""
    out = df.copy()
    for col in columns:
        if col in out.columns:
            out[col] = pd.to_numeric(out[col], errors="coerce")
    return out


def fill_missing(
    df: pd.DataFrame,
    columns: Sequence[str],
    strategy: str = "median",
) -> Tuple[pd.DataFrame, Dict[str, int]]:
    """用中位数（或均值）填充缺失值，同时返回每列被填充的个数。

    样本量很小时中位数比均值更稳健，因此默认使用 median。
    """
    if strategy not in ("median", "mean"):
        raise ValueError(f"不支持的填充策略: {strategy}，可选 median / mean")

    out = df.copy()
    filled: Dict[str, int] = {}
    for col in columns:
        if col not in out.columns:
            continue
        series = pd.to_numeric(out[col], errors="coerce")
        missing = int(series.isna().sum())
        if missing == 0:
            out[col] = series
            filled[col] = 0
            continue
        fill_value = series.median() if strategy == "median" else series.mean()
        # 整列都是缺失值时无法求统计量，退化为 0.0，保证流程不中断
        if pd.isna(fill_value):
            fill_value = 0.0
        out[col] = series.fillna(float(fill_value))
        filled[col] = missing
    return out, filled


def iqr_bounds(series: pd.Series, k: float = 1.5) -> Tuple[float, float]:
    """按 IQR 规则计算截断区间 [Q1 - k*IQR, Q3 + k*IQR]。"""
    numeric = pd.to_numeric(series, errors="coerce").dropna()
    if numeric.empty:
        return 0.0, 0.0
    q1 = float(numeric.quantile(0.25))
    q3 = float(numeric.quantile(0.75))
    iqr = q3 - q1
    return q1 - k * iqr, q3 + k * iqr


# 正态分布下 MAD 到标准差的换算系数，让 k 的含义与"几倍标准差"接近
MAD_TO_SIGMA = 1.4826


def mad_bounds(series: pd.Series, k: float = 3.0) -> Tuple[float, float]:
    """按 MAD 规则计算截断区间 [median - k*1.4826*MAD, median + k*1.4826*MAD]。

    与 IQR 相比，中心值用中位数、离散度用绝对偏差的中位数，单个极端值
    几乎不会把区间拉偏，所以对"日志里偶尔蹦出一个 9999"这种情况更稳。

    边界情况：MAD 为 0（例如超过半数样本完全相同）时区间会退化成一条线，
    把其余正常样本全部截断。此时回退到 IQR 区间，保证结果仍可用。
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


def _bounds_for(series: pd.Series, method: str, k: float, mad_k: float) -> Tuple[float, float]:
    if method == "iqr":
        return iqr_bounds(series, k=k)
    if method == "mad":
        return mad_bounds(series, k=mad_k)
    raise ValueError(f"不支持的异常值策略: {method}，可选 iqr / mad")


def clip_outliers(
    df: pd.DataFrame,
    columns: Sequence[str],
    k: float = 1.5,
    method: str = "iqr",
    mad_k: float = 3.0,
) -> Tuple[pd.DataFrame, Dict[str, Dict[str, object]]]:
    """把异常值截断到区间边界（不是删除行，保留样本完整性）。

    区间口径由 `method` 决定：`iqr` 用 `k`，`mad` 用 `mad_k`。
    返回 (清洗后数据, 每列的口径、区间与截断个数)。
    """
    if method not in ("iqr", "mad"):
        raise ValueError(f"不支持的异常值策略: {method}，可选 iqr / mad")

    out = df.copy()
    report: Dict[str, Dict[str, object]] = {}
    for col in columns:
        if col not in out.columns:
            continue
        series = pd.to_numeric(out[col], errors="coerce")
        low, high = _bounds_for(series, method, k, mad_k)
        mask = series.notna() & ((series < low) | (series > high))
        # round(6) 只为去掉截断后 104.47500000000001 这类浮点尾差，不影响精度
        out[col] = series.clip(lower=low, upper=high).round(6)
        report[col] = {
            "method": method,
            "low": round(low, 4),
            "high": round(high, 4),
            "clipped": int(mask.sum()),
        }
    return out, report


def clean_dataframe(
    df: pd.DataFrame,
    value_columns: Iterable[str] = ("value",),
    cost_column: str | None = "cost_ms",
    iqr_k: float = 1.5,
    fill_strategy: str = "median",
    outlier_method: str = "iqr",
    mad_k: float = 3.0,
) -> Tuple[pd.DataFrame, Dict[str, object]]:
    """完整清洗流程，返回 (cleaned_df, 清洗报告)。

    步骤：数值化 -> 缺失填充 -> 异常值截断（iqr / mad）。耗时列也做数值化与填充，
    但只对 value_columns 做截断（耗时本来就抖动大，直接截断会掩盖真实性能问题）。
    """
    value_columns: List[str] = [c for c in value_columns if c in df.columns]
    numeric_columns: List[str] = list(value_columns)
    if cost_column and cost_column in df.columns and cost_column not in numeric_columns:
        numeric_columns.append(cost_column)

    if not value_columns:
        raise ValueError("配置中的 value_columns 在输入数据里不存在，请检查 configs 与 CSV 列名是否一致")

    rows_in = int(len(df))

    numeric_df = to_numeric(df, numeric_columns)
    filled_df, filled = fill_missing(numeric_df, numeric_columns, strategy=fill_strategy)
    cleaned_df, clip_report = clip_outliers(
        filled_df, value_columns, k=iqr_k, method=outlier_method, mad_k=mad_k
    )

    report: Dict[str, object] = {
        "rows_in": rows_in,
        "rows_out": int(len(cleaned_df)),
        "rows_dropped": rows_in - int(len(cleaned_df)),
        "fill_strategy": fill_strategy,
        "filled": filled,
        "outlier_method": outlier_method,
        "iqr_k": float(iqr_k),
        "mad_k": float(mad_k),
        "clip": clip_report,
    }
    return cleaned_df, report