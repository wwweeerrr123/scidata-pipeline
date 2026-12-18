"""SciData-Pipeline v1.0.0 —— 科研仿真/实验日志的清洗与批量指标汇总。

对外公开的 API 只有下面这些，其余模块（io/schema/manifest/report）属于内部实现，
升级时可能调整，不需要在调用方暴露。
"""

from __future__ import annotations

from .cleaning import (
    MAD_TO_SIGMA,
    clean_dataframe,
    clip_outliers,
    fill_missing,
    iqr_bounds,
    mad_bounds,
    percentile_bounds,
    to_numeric,
    zscore_bounds,
)
from .config import PipelineConfig, load_config
from .metrics import StreamingAggregator, column_stats, summarize
from .pipeline import run
from .registry import register_fill, register_outlier

__version__ = "1.0.0"
__author__ = "费清风 (Fei Qingfeng)"

__all__ = [
    "__version__",
    "__author__",
    "clean_dataframe",
    "fill_missing",
    "clip_outliers",
    "to_numeric",
    "iqr_bounds",
    "mad_bounds",
    "zscore_bounds",
    "percentile_bounds",
    "MAD_TO_SIGMA",
    "summarize",
    "column_stats",
    "StreamingAggregator",
    "register_fill",
    "register_outlier",
    "load_config",
    "PipelineConfig",
    "run",
]