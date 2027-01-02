"""配置加载与规范化。

配置就是一份 YAML，字段全部有默认值，老版本（v0.2/v0.3）的配置文件不改也能跑。
这里额外做两件事：把未知字段收集起来（不报错，但会在 CLI 里提示），
以及把路径解析规则固定为"项目根目录优先，其次配置文件所在目录"。
"""

from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Dict, List, Mapping, Optional, Sequence, Tuple, Union

import yaml

# 项目根目录：src/scidata_pipeline/config.py -> 上两级
PACKAGE_ROOT = Path(__file__).resolve().parent
PROJECT_ROOT = PACKAGE_ROOT.parents[1]

KNOWN_KEYS = {
    "input",
    "output_cleaned",
    "output_summary",
    "output_report",
    "output_html",
    "output_manifest",
    "value_columns",
    "cost_column",
    "id_columns",
    "fill_strategy",
    "fill_value",
    "outlier_method",
    "outlier_chain",
    "iqr_k",
    "mad_k",
    "zscore_k",
    "percentile",
    "chunksize",
    "format",
    "schema",
    "quality",
    "plugins",
}


@dataclass
class PipelineConfig:
    """规范化后的配置。所有字段都有默认值，构造后即可直接跑。"""

    input: str
    output_cleaned: str = "examples/cleaned.csv"
    output_summary: str = "examples/summary.json"
    output_report: Optional[str] = None
    output_html: Optional[str] = None
    output_manifest: Optional[str] = None
    value_columns: List[str] = field(default_factory=lambda: ["value"])
    cost_column: Optional[str] = "cost_ms"
    id_columns: List[str] = field(default_factory=list)
    fill_strategy: Union[str, Dict[str, str]] = "median"
    fill_value: float = 0.0
    outlier_method: str = "iqr"
    outlier_chain: List[str] = field(default_factory=list)
    iqr_k: float = 1.5
    mad_k: float = 3.0
    zscore_k: float = 3.0
    percentile: Tuple[float, float] = (1.0, 99.0)
    chunksize: Optional[int] = None
    schema: Dict[str, Any] = field(default_factory=dict)
    quality: Dict[str, Any] = field(default_factory=dict)
    plugins: List[str] = field(default_factory=list)
    unknown_keys: List[str] = field(default_factory=list)
    source_path: Optional[Path] = None
    raw: Dict[str, Any] = field(default_factory=dict)

    def resolve(self, path_like: str, config_path: Optional[Path] = None) -> Path:
        """相对路径优先按项目根目录解析，其次按配置文件所在目录。"""
        path = Path(str(path_like)).expanduser()
        if path.is_absolute():
            return path
        from_root = (PROJECT_ROOT / path).resolve()
        base = config_path or self.source_path
        if from_root.exists() or base is None or not (base.parent / path).exists():
            return from_root
        return (base.parent / path).resolve()


def _as_list(value: Any, default: Sequence[str]) -> List[str]:
    if value is None:
        return list(default)
    if isinstance(value, str):
        return [value]
    return [str(v) for v in value]


def _jsonable(value: Any) -> Any:
    """把配置对象里的 Path / tuple / 嵌套容器转成可 JSON 序列化的基本类型。"""
    if isinstance(value, Path):
        return str(value)
    if isinstance(value, Mapping):
        return {str(key): _jsonable(item) for key, item in value.items()}
    if isinstance(value, (list, tuple, set)):
        return [_jsonable(item) for item in value]
    if isinstance(value, (str, int, float, bool)) or value is None:
        return value
    return str(value)


def config_from_mapping(
    payload: Mapping[str, Any], source_path: Optional[Path] = None
) -> PipelineConfig:
    """从已解析的映射构造 PipelineConfig（YAML 与 Python API 共用同一条规范化路径）。"""
    if not isinstance(payload, Mapping):
        raise ValueError(f"配置内容必须是映射（key: value），实际是 {type(payload).__name__}")
    if "input" not in payload:
        raise KeyError("配置缺少必填字段 input")

    raw_payload = _jsonable(dict(payload))
    cfg = PipelineConfig(
        input=str(payload["input"]),
        value_columns=_as_list(payload.get("value_columns"), ["value"]),
        id_columns=_as_list(payload.get("id_columns"), []),
        fill_strategy=payload.get("fill_strategy", "median"),
        fill_value=float(payload.get("fill_value", 0.0)),
        outlier_method=str(payload.get("outlier_method", "iqr")),
        outlier_chain=_as_list(payload.get("outlier_chain"), []),
        iqr_k=float(payload.get("iqr_k", 1.5)),
        mad_k=float(payload.get("mad_k", 3.0)),
        zscore_k=float(payload.get("zscore_k", 3.0)),
        chunksize=int(payload["chunksize"]) if payload.get("chunksize") else None,
        schema=dict(payload.get("schema") or {}),
        quality=dict(payload.get("quality") or {}),
        plugins=_as_list(payload.get("plugins"), []),
        source_path=source_path,
        raw=dict(raw_payload),
    )

    cost_column = payload.get("cost_column", "cost_ms")
    cfg.cost_column = str(cost_column) if cost_column else None

    for key, attr in (
        ("output_cleaned", "output_cleaned"),
        ("output_summary", "output_summary"),
        ("output_report", "output_report"),
        ("output_html", "output_html"),
        ("output_manifest", "output_manifest"),
    ):
        if key in payload and payload[key] is not None:
            setattr(cfg, attr, str(payload[key]))

    bounds = payload.get("percentile")
    if bounds:
        cfg.percentile = (float(bounds[0]), float(bounds[1]))

    cfg.unknown_keys = sorted(set(payload) - KNOWN_KEYS)
    return cfg


def load_config(config_path: Union[str, Path]) -> PipelineConfig:
    """读取 YAML 配置并规范化；缺 `input` 直接报错并说明原因。"""
    path = Path(config_path).expanduser()
    if not path.is_file():
        raise FileNotFoundError(f"配置文件不存在: {path}")
    payload = yaml.safe_load(path.read_text(encoding="utf-8")) or {}
    if not isinstance(payload, dict):
        raise ValueError(f"配置文件内容必须是映射（key: value），实际是 {type(payload).__name__}")
    if "input" not in payload:
        raise KeyError("配置文件缺少必填字段 input")
    return config_from_mapping(payload, source_path=path)
