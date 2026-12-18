"""基准脚本：对若干规模跑单遍 vs 分块，输出可粘进文档的 Markdown 表。

用法：
    python examples/benchmark.py                # 默认 50k / 200k / 500k
    python examples/benchmark.py --rows 1000000

数字是本机实测，不做任何估算；换机器会有差异，写进论文请重跑。
"""

from __future__ import annotations

import argparse
import json
import sys
import tempfile
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

import pandas as pd  # noqa: E402

from scidata_pipeline import run  # noqa: E402
from scidata_pipeline.io import write_table  # noqa: E402

from synthetic_data import generate  # noqa: E402


def _config(tmp_dir: Path, raw: Path, tag: str, chunksize: int | None) -> Path:
    lines = [
        f"input: {raw}",
        "value_columns: [value]",
        "cost_column: cost_ms",
        "id_columns: [sim_id]",
        f"output_cleaned: {tmp_dir / f'{tag}.csv'}",
        f"output_summary: {tmp_dir / f'{tag}.json'}",
        "fill_strategy: median",
        "outlier_method: iqr",
    ]
    if chunksize:
        lines.append(f"chunksize: {chunksize}")
    cfg = tmp_dir / f"{tag}.yaml"
    cfg.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return cfg


def main() -> int:
    parser = argparse.ArgumentParser(description="单遍 vs 分块基准")
    parser.add_argument("--rows", type=int, nargs="*", default=[50_000, 200_000, 500_000])
    parser.add_argument("--chunksize", type=int, default=50_000)
    args = parser.parse_args()

    print("| 行数 | 模式 | 耗时 (s) | 样本数 | 均值 | 标准差 |")
    print("| --- | --- | --- | --- | --- | --- |")

    rows_out: list[dict[str, object]] = []
    with tempfile.TemporaryDirectory() as tmp:
        tmp_dir = Path(tmp)
        for rows in args.rows:
            raw = tmp_dir / f"raw_{rows}.csv"
            write_table(pd.DataFrame(generate(rows, seed=7)), raw)

            for tag, chunk in (("single-pass", None), ("chunked", args.chunksize)):
                cfg = _config(tmp_dir, raw, f"{rows}_{tag}", chunk)
                start = time.perf_counter()
                result = run(cfg, quiet=True)
                elapsed = time.perf_counter() - start
                summary = result["summary"]
                print(
                    f"| {rows:,} | {tag} | {elapsed:.3f} | {summary['samples']} | "
                    f"{summary['mean']} | {summary['std']} |"
                )
                rows_out.append(
                    {
                        "rows": rows,
                        "mode": tag,
                        "seconds": round(elapsed, 3),
                        "samples": summary["samples"],
                        "mean": summary["mean"],
                        "std": summary["std"],
                    }
                )

    out = Path(__file__).with_name("benchmark_results.json")
    out.write_text(json.dumps(rows_out, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"\n[benchmark] 明细已写入 {out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())