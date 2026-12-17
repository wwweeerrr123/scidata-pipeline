"""最小冒烟测试：覆盖清洗、汇总与批量执行三条主链路。

只用标准库 unittest，不引入 pytest，避免为 300 行的脚本再加开发依赖。
运行方式（项目根目录）：

    python -m unittest discover -s tests -v
"""

import json
import sys
import tempfile
import unittest
from pathlib import Path

import pandas as pd
import yaml

PROJECT_ROOT = Path(__file__).resolve().parents[1]
SRC_DIR = PROJECT_ROOT / "src"
if str(SRC_DIR) not in sys.path:
    sys.path.insert(0, str(SRC_DIR))

from clean import clean_dataframe, iqr_bounds  # noqa: E402
from metrics import summarize  # noqa: E402
from run_batch import run  # noqa: E402


def make_frame() -> pd.DataFrame:
    """构造与示例数据同构的小样本：1 个缺失值、1 个异常大值。"""
    return pd.DataFrame(
        {
            "sim_id": ["S1"] * 6,
            "step": [1, 2, 3, 4, 5, 6],
            "value": [100.0, 101.0, None, 99.0, 100.5, 9999.0],
            "cost_ms": [120, 121, 119, 122, 118, 131],
        }
    )


class CleanTestCase(unittest.TestCase):
    def setUp(self):
        self.df = make_frame()
        self.cleaned, self.report = clean_dataframe(
            self.df, value_columns=["value"], cost_column="cost_ms", iqr_k=1.5
        )

    def test_missing_value_filled(self):
        """缺失值应被中位数填充，且不删行。"""
        self.assertFalse(self.cleaned["value"].isna().any())
        self.assertEqual(self.report["filled"]["value"], 1)
        self.assertEqual(self.report["rows_dropped"], 0)
        self.assertEqual(len(self.cleaned), len(self.df))

    def test_outlier_clipped_to_iqr_bound(self):
        """异常大值应被截断到 IQR 上界，而不是被删除。

        注意：截断区间是在"填充之后"的数据上算的。填充会改变样本分布，
        所以这里用填充后的列复核区间，而不是拿原始带 NaN 的列去算。
        """
        high = self.report["clip"]["value"]["high"]
        self.assertLess(high, 9999.0)
        self.assertAlmostEqual(float(self.cleaned["value"].max()), high, places=4)
        self.assertEqual(self.report["clip"]["value"]["clipped"], 1)

        filled = self.df["value"].fillna(self.df["value"].median())
        _, expected_high = iqr_bounds(filled, k=1.5)
        self.assertAlmostEqual(high, expected_high, places=4)

    def test_input_frame_not_mutated(self):
        """clean_dataframe 不允许修改入参，避免调用方数据被悄悄改掉。"""
        self.assertTrue(pd.isna(self.df.loc[2, "value"]))
        self.assertEqual(float(self.df.loc[5, "value"]), 9999.0)


class MetricsTestCase(unittest.TestCase):
    def test_summary_is_json_serializable(self):
        """summary 必须能直接 json.dump，NaN 会让 JSON 非法，所以这里顺带验证。"""
        cleaned, _ = clean_dataframe(make_frame(), value_columns=["value"], cost_column="cost_ms")
        summary = summarize(
            cleaned, value_columns=["value"], cost_column="cost_ms", id_columns=["sim_id"]
        )

        text = json.dumps(summary)  # 不抛异常即通过
        self.assertNotIn("NaN", text)

        self.assertEqual(summary["samples"], 6)
        self.assertAlmostEqual(summary["mean"], round(float(cleaned["value"].mean()), 4), places=4)
        self.assertEqual(summary["cost_ms"]["count"], 6)
        self.assertGreater(summary["cost_ms"]["mean"], 0)

    def test_single_sample_std_is_zero(self):
        """单样本时 ddof=1 的标准差是 NaN，必须兜底成 0.0。"""
        one = pd.DataFrame({"value": [12.5], "cost_ms": [100]})
        summary = summarize(one, value_columns=["value"], cost_column="cost_ms")
        self.assertEqual(summary["metrics"]["value"]["std"], 0.0)
        json.dumps(summary)


class RunBatchEndToEndTestCase(unittest.TestCase):
    def test_pipeline_on_temp_dir(self):
        """端到端：临时目录里跑一次完整流程，产物与审计字段都要对得上。"""
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            raw = tmp_dir / "raw.csv"
            cleaned = tmp_dir / "cleaned.csv"
            out = tmp_dir / "summary.json"
            make_frame().to_csv(raw, index=False)

            config = {
                "input": str(raw),
                "output_cleaned": str(cleaned),
                "output_summary": str(out),
                "value_columns": ["value"],
                "cost_column": "cost_ms",
                "id_columns": ["sim_id", "step"],
                "iqr_k": 1.5,
                "fill_strategy": "median",
            }
            cfg_path = tmp_dir / "cfg.yaml"
            cfg_path.write_text(yaml.safe_dump(config, allow_unicode=True), encoding="utf-8")

            run(cfg_path)

            self.assertTrue(cleaned.is_file())
            self.assertTrue(out.is_file())

            result = json.loads(out.read_text(encoding="utf-8"))
            self.assertEqual(result["samples"], 6)
            self.assertEqual(result["cleaning"]["filled"]["value"], 1)
            self.assertEqual(result["cleaning"]["clip"]["value"]["clipped"], 1)
            self.assertEqual(result["cleaning"]["rows_dropped"], 0)

            written = pd.read_csv(cleaned)
            self.assertFalse(written["value"].isna().any())
            self.assertLess(float(written["value"].max()), 9999.0)


if __name__ == "__main__":
    unittest.main()