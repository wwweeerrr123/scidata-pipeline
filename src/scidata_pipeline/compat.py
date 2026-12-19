"""v0.1–v0.3 旧入口的兼容层。

旧脚本 `src/run_batch.py`、`src/clean.py`、`src/metrics.py` 现在都是薄壳，
真正实现放在 `scidata_pipeline` 包里。保留这一层的原因很实际：
职业规划和答辩材料里引用的命令必须还能跑，不能因为重构就让旧命令失效。
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional

from .config import PROJECT_ROOT
from .console import ensure_utf8_streams, safe_print
from .pipeline import run as _run_pipeline

SRC_DIR = PROJECT_ROOT / "src"

__all__ = ["PROJECT_ROOT", "SRC_DIR", "load_config", "main", "parse_args", "resolve_path", "run"]


def parse_args(argv: Optional[List[str]] = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="SciData-Pipeline: 原始日志清洗 + 批量指标汇总")
    parser.add_argument("--config", required=True, help="YAML 配置文件路径，例如 configs/demo.yaml")
    return parser.parse_args(argv)


def load_config(config_path: Path) -> Dict[str, Any]:
    """旧接口返回原始 dict（新代码请用 scidata_pipeline.load_config 拿 PipelineConfig）。"""
    from .config import load_config as _load

    return dict(_load(config_path).raw)


def resolve_path(path_str: str, config_path: Optional[Path] = None) -> Path:
    """旧接口的相对路径解析：以项目根目录为准。"""
    path = Path(str(path_str)).expanduser()
    if path.is_absolute():
        return path
    return (PROJECT_ROOT / path).resolve()


def run(config_path: Path) -> Dict[str, Any]:
    """跑一次完整流程，返回旧版 summary 结构（额外多一个 manifest 字段）。"""
    result = _run_pipeline(Path(config_path))
    return result["summary"]


def main(argv: Optional[List[str]] = None) -> int:
    ensure_utf8_streams()
    args = parse_args(argv)
    config_path = Path(args.config).expanduser()
    if not config_path.is_absolute():
        config_path = (PROJECT_ROOT / config_path).resolve()
    try:
        run(config_path)
    except Exception as exc:  # 旧行为：统一提示，不抛长堆栈
        safe_print(f"[error] 运行失败: {exc}", file=sys.stderr)
        return 1
    return 0
