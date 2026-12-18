"""方法注册表：填充策略与异常值策略都以名字注册，便于扩展和按配置调用。

设计目标只有两条：
1. 内置方法自己也是"插件"，走同一套注册机制，没有特权和分支；
2. 第三方方法可以不改本包源码，用 `register_fill` / `register_outlier` 装饰器
   或 `load_plugins([...])` 动态挂进来。

注册的是"纯函数"：输入一列 Series（或它的统计量），输出填充值或区间边界。
"""

from __future__ import annotations

import importlib.util
from pathlib import Path
from typing import Callable, Dict, List, Optional, Sequence, Tuple

import pandas as pd

BoundsFn = Callable[[pd.Series], Tuple[float, float]]
FillFn = Callable[[pd.Series], float]

_FILL_REGISTRY: Dict[str, FillFn] = {}
_OUTLIER_REGISTRY: Dict[str, BoundsFn] = {}
_PLUGIN_FILES: List[Path] = []


def register_fill(name: str) -> Callable[[FillFn], FillFn]:
    """注册一个缺失值填充方法：输入整列（含 NaN），返回用于填充的标量。"""

    def decorator(func: FillFn) -> FillFn:
        _FILL_REGISTRY[name] = func
        return func

    return decorator


def register_outlier(name: str) -> Callable[[BoundsFn], BoundsFn]:
    """注册一个异常值判定方法：输入整列，返回 (lower, upper) 截断区间。"""

    def decorator(func: BoundsFn) -> BoundsFn:
        _OUTLIER_REGISTRY[name] = func
        return func

    return decorator


def get_fill(name: str) -> Optional[FillFn]:
    return _FILL_REGISTRY.get(name)


def get_outlier(name: str) -> Optional[BoundsFn]:
    return _OUTLIER_REGISTRY.get(name)


def fill_methods() -> List[str]:
    return sorted(_FILL_REGISTRY)


def outlier_methods() -> List[str]:
    return sorted(_OUTLIER_REGISTRY)


def all_fill_methods() -> List[str]:
    """对外展示用：注册表里的标量方法 + 位置类方法 + constant。"""
    from .cleaning import POSITIONAL_FILLS

    return sorted(set(fill_methods()) | set(POSITIONAL_FILLS) | {"constant"})


def load_plugins(paths: Sequence[str]) -> List[str]:
    """按文件路径加载插件脚本，返回成功加载的文件名。

    插件脚本在导入时调用 `register_fill` / `register_outlier` 即可生效，
    不需要打包成可安装模块——这也是"脚本级项目"该有的轻量做法。
    """
    loaded: List[str] = []
    for raw in paths:
        path = Path(raw).expanduser()
        if not path.is_file():
            raise FileNotFoundError(f"插件文件不存在: {path}")
        module_name = f"scidata_plugin_{path.stem}"
        spec = importlib.util.spec_from_file_location(module_name, path)
        if spec is None or spec.loader is None:
            raise ImportError(f"无法加载插件: {path}")
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        _PLUGIN_FILES.append(path)
        loaded.append(path.name)
    return loaded


def loaded_plugins() -> List[str]:
    return [p.name for p in _PLUGIN_FILES]
