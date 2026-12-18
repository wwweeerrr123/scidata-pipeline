"""读写层：统一 CSV / JSONL / 可选 Parquet，并支持分块迭代。

设计原则：
- 格式由文件后缀决定，不额外发明配置项；
- `chunksize=None` 时返回单个完整 DataFrame，语义与直接读一致；
- Parquet 是可选依赖，没装 pyarrow 时给出明确提示，而不是抛一个难懂的 ImportError。
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Iterator, Optional

import pandas as pd

SUPPORTED_SUFFIXES = (".csv", ".jsonl", ".ndjson", ".json", ".parquet")


def detect_format(path: Path) -> str:
    suffix = path.suffix.lower()
    if suffix == ".csv":
        return "csv"
    if suffix in (".jsonl", ".ndjson"):
        return "jsonl"
    if suffix == ".json":
        return "json"
    if suffix == ".parquet":
        return "parquet"
    raise ValueError(f"不支持的文件格式: {path.suffix}，可选 {', '.join(SUPPORTED_SUFFIXES)}")


def read_table(path: Path, chunksize: Optional[int] = None) -> "pd.DataFrame | Iterator[pd.DataFrame]":
    """按后缀读取数据；`chunksize` 给定时返回 DataFrame 迭代器。"""
    if not path.is_file():
        raise FileNotFoundError(f"输入数据不存在: {path}")
    fmt = detect_format(path)

    if fmt == "csv":
        if chunksize:
            return pd.read_csv(path, chunksize=int(chunksize))
        return pd.read_csv(path)

    if fmt == "jsonl":
        if chunksize:
            return pd.read_json(path, lines=True, chunksize=int(chunksize))
        return pd.read_json(path, lines=True)

    if fmt == "json":
        # 兼容两种写法：记录数组，或 {"records": [...]} 包装
        payload = json.loads(Path(path).read_text(encoding="utf-8"))
        if isinstance(payload, dict):
            records = payload.get("records", [])
        else:
            records = payload
        return pd.DataFrame(records)

    if fmt == "parquet":
        try:
            import pyarrow  # noqa: F401
        except ImportError as exc:  # pragma: no cover - 依赖缺失分支
            raise ImportError(
                "读取 Parquet 需要额外依赖，请执行: pip install 'scidata-pipeline[parquet]'"
            ) from exc
        frame = pd.read_parquet(path)
        if chunksize:
            # Parquet 本身按 row-group 存储，这里退化为按行切片，语义与 CSV 分块一致
            step = int(chunksize)
            return (frame.iloc[i : i + step] for i in range(0, len(frame), step))
        return frame

    raise ValueError(f"不支持的格式: {fmt}")  # pragma: no cover


def write_table(df: pd.DataFrame, path: Path) -> None:
    """写出明细数据，格式同样由后缀决定（默认示例用 CSV）。"""
    path.parent.mkdir(parents=True, exist_ok=True)
    fmt = detect_format(path)
    if fmt == "csv":
        df.to_csv(path, index=False, encoding="utf-8")
    elif fmt in ("jsonl", "json"):
        df.to_json(path, orient="records", lines=fmt == "jsonl", force_ascii=False)
    elif fmt == "parquet":
        try:
            df.to_parquet(path, index=False)
        except ImportError as exc:  # pragma: no cover
            raise ImportError(
                "写出 Parquet 需要额外依赖，请执行: pip install 'scidata-pipeline[parquet]'"
            ) from exc


def write_json(payload: object, path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")