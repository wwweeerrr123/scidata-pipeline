"""兼容入口（v0.1–v0.3）：实现在 `scidata_pipeline.metrics`。

    from metrics import summarize           # 旧写法，仍然有效
    from scidata_pipeline import summarize  # v1.0 写法（推荐）
"""

from __future__ import annotations

from scidata_pipeline.metrics import StreamingAggregator, column_stats, summarize

__all__ = ["summarize", "column_stats", "StreamingAggregator"]