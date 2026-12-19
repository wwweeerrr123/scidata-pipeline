"""兼容入口（v0.1–v0.3）：实现在 `scidata_pipeline.cleaning`。

保留这个文件是为了让"老命令、老 import 路径"继续可用：
    from clean import clean_dataframe      # 旧写法，仍然有效
    from scidata_pipeline import ...       # v1.0 写法（推荐）

v1.0.0 起清洗逻辑集中在包里维护，这里不再复制实现，避免两份代码漂移。
"""

from __future__ import annotations

from scidata_pipeline.cleaning import (
    BUILTIN_OUTLIERS,
    MAD_TO_SIGMA,
    POSITIONAL_FILLS,
    SCALAR_FILLS,
    clean_dataframe,
    clip_outliers,
    fill_missing,
    iqr_bounds,
    mad_bounds,
    percentile_bounds,
    to_numeric,
    zscore_bounds,
)

__all__ = [
    "BUILTIN_OUTLIERS",
    "MAD_TO_SIGMA",
    "POSITIONAL_FILLS",
    "SCALAR_FILLS",
    "clean_dataframe",
    "clip_outliers",
    "fill_missing",
    "iqr_bounds",
    "mad_bounds",
    "percentile_bounds",
    "to_numeric",
    "zscore_bounds",
]