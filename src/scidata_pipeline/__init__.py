"""SciData-Pipeline v1.1.0 —— 科研仿真/实验日志的清洗与批量指标汇总。

对外公开的 API 分为两层：

* 稳定 Python API（v1.1.0 新增，``scidata-api/v1``）：
  ``audit`` / ``profile`` / ``validate`` / ``run`` —— 供 Jupyter Notebook 与独立脚本直接调用，
  默认严格只读；只有显式调用 ``run(config, ...)`` 才执行清洗，且绝不修改原始输入文件。
* 既有底层能力：清洗函数、流式汇总、配置加载、只读审计 ``build_audit`` / ``load_audit_files``
  与扩展注册表；v1.0.4 的 ``scidata-audit/v1`` 输出保持兼容。
"""

from __future__ import annotations

from .api import API_SCHEMA, audit, profile, rules_snapshot, run, validate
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
from .registry import register_fill, register_outlier

__version__ = "1.1.0"
__author__ = "费清风 (Fei Qingfeng)"

__all__ = [
    "API_SCHEMA",
    "MAD_TO_SIGMA",
    "PipelineConfig",
    "StreamingAggregator",
    "__author__",
    "__version__",
    "audit",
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
    "profile",
    "register_fill",
    "register_outlier",
    "rules_snapshot",
    "run",
    "summarize",
    "to_numeric",
    "validate",
    "zscore_bounds",
]
