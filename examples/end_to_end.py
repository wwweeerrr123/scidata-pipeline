"""端到端示例：合成数据 -> 清洗 -> 汇总 -> 报告，全部在临时目录里完成。

用法：
    python examples/end_to_end.py

它不会碰 examples/ 下的示例产物，所有输出落在 tempfile 目录，跑完自动清理。
"""

from __future__ import annotations

import json
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from scidata_pipeline import run  # noqa: E402
from scidata_pipeline.io import write_table  # noqa: E402

import pandas as pd  # noqa: E402

from synthetic_data import generate  # noqa: E402


def main() -> int:
    with tempfile.TemporaryDirectory() as tmp:
        tmp_dir = Path(tmp)
        raw = tmp_dir / "syn_raw.csv"
        write_table(pd.DataFrame(generate(300, seed=11)), raw)

        cfg = tmp_dir / "syn.yaml"
        cfg.write_text(
            "\n".join(
                [
                    f"input: {raw}",
                    "value_columns: [value]",
                    "cost_column: cost_ms",
                    "id_columns: [sim_id]",
                    f"output_cleaned: {tmp_dir / 'cleaned.csv'}",
                    f"output_summary: {tmp_dir / 'summary.json'}",
                    f"output_report: {tmp_dir / 'report.md'}",
                    "fill_strategy: median",
                    "outlier_method: mad",
                    "mad_k: 3.0",
                    "schema:",
                    "  required: [sim_id, step, value, cost_ms]",
                    "quality:",
                    "  min_rows: 10",
                    "",
                ]
            ),
            encoding="utf-8",
        )

        result = run(cfg)
        summary = result["summary"]
        cleaning = summary["cleaning"]

        print("--- 结果 ---")
        print(f"samples      : {summary['samples']}")
        print(f"mean / std   : {summary['mean']} / {summary['std']}")
        print(f"filled       : {cleaning['filled']}")
        print(f"clip         : {cleaning['clip']['value']}")
        print(f"report       : {(tmp_dir / 'report.md').exists()}")
        print(f"manifest git : {result['manifest']['git']}")

        # 复算一遍，确认 summary 里的数字确实来自数据本身
        cleaned = pd.read_csv(tmp_dir / "cleaned.csv")
        recomputed = round(float(cleaned["value"].mean()), 4)
        print(f"recomputed   : {recomputed} (summary 里是 {summary['mean']})")
        assert recomputed == summary["mean"], "汇总均值与重算不一致"

        raw_summary = json.loads((tmp_dir / "summary.json").read_text(encoding="utf-8"))
        assert raw_summary["samples"] == 300
        print("OK: 端到端一致")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())