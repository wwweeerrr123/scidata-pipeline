"""失败案例：故意让 schema 校验失败，演示退出码与报错。

用法：
    python examples/failing_case/run_failing_case.py
"""

from __future__ import annotations

import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CFG = Path(__file__).with_name("bad_config.yaml")


def main() -> int:
    cmd = [sys.executable, str(ROOT / "src" / "run_batch.py"), "--config", str(CFG)]
    proc = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8")
    print(f"exit code: {proc.returncode}")
    print("stdout:", (proc.stdout or "").strip() or "<empty>")
    print("stderr:", (proc.stderr or "").strip() or "<empty>")
    if proc.returncode == 0:
        print("意外：本该失败却成功了")
        return 1
    if "does_not_exist" not in (proc.stderr or ""):
        print("意外：报错里没提到缺失的列名")
        return 1
    print("OK: 失败案例按预期返回非 0 并指出了缺失列")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
