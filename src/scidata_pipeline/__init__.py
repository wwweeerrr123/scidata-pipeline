"""SciData-Pipeline v1.0.4 —— 科研仿真/实验日志的清洗与批量指标汇总。

对外公开的 API 只有下面这些，其余模块（io/schema/manifest/report/validation/audit）
属于内部实现与只读审计输出，升级时可能调整，不需要在调用方暴露。

v1.0.4 新增只读审计输出 ``build_audit`` / ``load_audit_files``（schema: scidata-audit/v1）：
只整理既有 summary / manifest / validate 产物，不修改数据、不改变默认清洗语义。
"""

from __future__ import annotations

from .audit import build_audit, load_audit_files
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

__version__ = "1.0.4"
__author__ = "费清风 (Fei Qingfeng)"

__all__ = [
    "MAD_TO_SIGMA",
    "PipelineConfig",
    "StreamingAggregator",
    "__author__",
    "__version__",
    "build_audit",
    "clean_dataframe",
    "clip_outliers",
    "column_stats",
    "fill_missing",
    "iqr_bounds",
    "load_audit_files",
    "load_config",
    "mad_bounds",
    "percentile_bounds",
    "register_fill",
    "register_outlier",
    "run",
    "summarize",
    "to_numeric",
    "zscore_bounds",
]