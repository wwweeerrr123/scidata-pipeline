"""SciData-Pipeline 1.1.0 Python API 快速上手（独立脚本，不依赖 DSH 界面）。

运行方式（在仓库根目录）：
    python examples/api_quickstart.py

默认严格只读：profile / validate / audit 不写任何文件；
只有显式调用 run(config, ...) 才在临时目录写出清洗结果，并校验原始输入 SHA-256 未变化。
"""

from __future__ import annotations

import hashlib
import json
import tempfile
from pathlib import Path

import scidata_pipeline as sp

ROOT = Path(__file__).resolve().parents[1]
RAW = ROOT / "examples" / "sample_raw.csv"
CONFIG = {
    "input": str(RAW),
    "value_columns": ["value"],
    "cost_column": "cost_ms",
    "id_columns": ["sim_id", "step"],
    "fill_strategy": "median",
    "outlier_method": "iqr",
    "iqr_k": 1.5,
}


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def main() -> None:
    raw_before = sha256(RAW)

    # 1) 只读画像：返回结构化契约、审计字段、manifest/SHA-256 指纹与规则快照
    prof = sp.profile(RAW, config=CONFIG)
    print("[profile] readonly =", prof["readonly"], "| rows =", prof["summary"]["rows"])
    print("[profile] fingerprint =", prof["fingerprint"])

    # 2) 只读校验：基线可以直接用 profile 返回的契约对象，无需落盘
    checked = sp.validate(RAW, config=CONFIG, baseline=prof["contract"])
    print("[validate] ok =", checked["ok"], "| gates =", checked["gates"])

    # 3) 只读审计：不传 config 时如实返回 UNKNOWN 门禁；传 config 时做 schema 只读检查
    audited = sp.audit(RAW, config=CONFIG)
    print("[audit] available =", audited["available"], "| schema =", audited["audit"]["schema"])
    print("[audit] missingCells =", audited["summary"]["missingCells"])

    # 4) 显式清洗：必须传入配置；输出写到临时目录，原始文件不动
    with tempfile.TemporaryDirectory() as tmp:
        out_dir = Path(tmp)
        result = sp.run(CONFIG, output_dir=out_dir, quiet=True)
        print("[run] samples =", result["summary"]["samples"], "| rawUnchanged =", result["rawUnchanged"])
        print("[run] outputs =", sorted(Path(p).name for p in result["paths"].values() if p))
        print("[run] audit gates =", result["gates"])
        print("[run] rules =", json.dumps(result["rules"], ensure_ascii=False, sort_keys=True))

    raw_after = sha256(RAW)
    assert raw_before == raw_after, "原始输入 SHA-256 在示例运行期间发生了变化"
    print("[done] raw SHA-256 unchanged =", raw_after)


if __name__ == "__main__":
    main()
