"""生成一份可控的合成仿真日志，用来复现文档里的数字。

用法：
    python examples/synthetic_data.py --rows 500 --out /tmp/syn.csv --seed 7

构造是确定的（给同一个 seed 就得到同一份文件）：
- 均值 100、标准差 1.5 的正常观测
- 每 37 行注入一个缺失值
- 每 211 行注入一个 9999 溢出值
- 耗时列 120ms 附近抖动，每 53 行缺一个
"""

from __future__ import annotations

import argparse
import csv
import random
from pathlib import Path


def generate(rows: int, seed: int) -> list[dict[str, object]]:
    rng = random.Random(seed)
    data: list[dict[str, object]] = []
    step = 0
    sim = 1
    for i in range(rows):
        if step == 10:
            step = 0
            sim += 1
        step += 1

        value: float | None = rng.gauss(100.0, 1.5)
        if i % 37 == 0:
            value = None
        elif i % 211 == 0:
            value = 9999.0

        cost: float | None = max(0.0, rng.gauss(120.0, 8.0))
        if i % 53 == 0:
            cost = None

        data.append(
            {
                "sim_id": f"S{sim:03d}",
                "step": step,
                "value": "" if value is None else round(value, 4),
                "cost_ms": "" if cost is None else round(cost, 3),
            }
        )
    return data


def main() -> int:
    parser = argparse.ArgumentParser(description="生成合成仿真日志 CSV")
    parser.add_argument("--rows", type=int, default=500)
    parser.add_argument("--out", default="syn_raw.csv")
    parser.add_argument("--seed", type=int, default=7)
    args = parser.parse_args()

    rows = generate(args.rows, args.seed)
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    with out.open("w", encoding="utf-8", newline="") as fh:
        writer = csv.DictWriter(fh, fieldnames=["sim_id", "step", "value", "cost_ms"])
        writer.writeheader()
        writer.writerows(rows)

    missing = sum(1 for r in rows if r["value"] == "")
    spikes = sum(1 for r in rows if r["value"] == 9999.0)
    print(f"[synthetic] 写出 {out} ({len(rows)} 行, 缺失 {missing} 个, 注入异常 {spikes} 个)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())