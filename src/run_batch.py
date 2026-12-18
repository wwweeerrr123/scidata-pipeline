"""批量执行入口（v0.1 起就存在的命令，v1.0.0 继续保留）。

用法（在项目根目录）：
    python src/run_batch.py --config configs/demo.yaml

v1.0.0 起实现搬到 `scidata_pipeline` 包里，这个文件只做两件事：
1. 保证 `python src/run_batch.py ...` 这条老命令原样可用；
2. 保证 `from run_batch import main, parse_args, run` 这类老引用不失效。
"""

from __future__ import annotations

import sys
from pathlib import Path

# 直接 `python src/run_batch.py` 时 sys.path[0] 是 src/，包目录就在下面，
# 显式加一次可以避免"在别的目录执行时找不到包"。
SRC_DIR = Path(__file__).resolve().parent
if str(SRC_DIR) not in sys.path:
    sys.path.insert(0, str(SRC_DIR))

from scidata_pipeline.compat import (  # noqa: E402
    PROJECT_ROOT,
    load_config,
    main,
    parse_args,
    resolve_path,
    run,
)

__all__ = ["PROJECT_ROOT", "load_config", "main", "parse_args", "resolve_path", "run"]

if __name__ == "__main__":
    raise SystemExit(main())