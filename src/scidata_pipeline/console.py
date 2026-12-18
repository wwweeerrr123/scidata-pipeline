"""控制台输出的小工具。

Windows 上 `print("中文")` 到非 UTF-8 代码页的控制台（cp1252 / cp437）会抛
`UnicodeEncodeError: 'charmap' codec can't encode characters`。这不是打印内容的错，
而是流编码的问题，所以统一在这里兜住：

- `ensure_utf8_streams()`：CLI 入口处把 stdout/stderr 切成 UTF-8（能切就切，
  切不了——比如被重定向到测试捕获对象——就保持原样）；
- `safe_print()`：库层打印的兜底，编码失败时降级成 `errors="replace"` 写出去。

CI 在 windows-latest 上是真实触发过的，见 v1.0.0 的修复记录。
"""

from __future__ import annotations

import sys
from typing import Any


def ensure_utf8_streams() -> None:
    """把当前进程的 stdout/stderr 切成 UTF-8，失败时静默跳过。"""
    for stream in (sys.stdout, sys.stderr):
        reconfigure = getattr(stream, "reconfigure", None)
        if reconfigure is None:
            continue
        try:
            reconfigure(encoding="utf-8", errors="replace")
        except (ValueError, OSError, AttributeError):
            # 流已被替换成不支持 reconfigure 的对象（如测试里的 StringIO 包装）
            continue


def safe_print(message: Any = "", **kwargs: Any) -> None:
    """打印，编码不支持当前字符时用替换字符兜底，绝不因为一个汉字让流程崩掉。"""
    try:
        print(message, **kwargs)
    except UnicodeEncodeError:
        stream = kwargs.pop("file", None) or sys.stdout
        encoding = getattr(stream, "encoding", None) or "utf-8"
        text = str(message).encode(encoding, errors="replace").decode(encoding, errors="replace")
        print(text, file=stream, **kwargs)