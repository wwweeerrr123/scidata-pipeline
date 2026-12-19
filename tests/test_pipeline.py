"""最小冒烟测试：覆盖清洗、汇总、两种异常值口径与 CLI 入口。

只用标准库 unittest，不引入 pytest，避免为几百行的脚本再加开发依赖。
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

from clean import clean_dataframe, iqr_bounds, mad_bounds  # noqa: E402
from metrics import summarize  # noqa: E402
from run_batch import main, parse_args, run  # noqa: E402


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


class OutlierMethodTestCase(unittest.TestCase):
    """v0.3.0 新增的 MAD 口径，以及它与 IQR 的关系。"""

    def setUp(self):
        self.df = make_frame()

    def test_mad_clips_outlier(self):
        """mad 策略同样把 9999 截断到上界，且报告里写明用的是 mad。"""
        cleaned, report = clean_dataframe(
            self.df,
            value_columns=["value"],
            cost_column="cost_ms",
            outlier_method="mad",
            mad_k=3.0,
        )
        self.assertEqual(report["outlier_method"], "mad")
        self.assertEqual(report["clip"]["value"]["method"], "mad")
        self.assertEqual(report["clip"]["value"]["clipped"], 1)
        self.assertFalse(cleaned["value"].isna().any())

        # 区间必须等于"填充后数据"上的 MAD 区间，不能拿原始列去算
        filled = self.df["value"].fillna(self.df["value"].median())
        low, high = mad_bounds(filled, k=3.0)
        self.assertAlmostEqual(report["clip"]["value"]["low"], round(low, 4), places=4)
        self.assertAlmostEqual(report["clip"]["value"]["high"], round(high, 4), places=4)
        self.assertAlmostEqual(float(cleaned["value"].max()), high, places=4)

    def test_mad_interval_is_centered_on_median(self):
        """MAD 区间以中位数为中心、上下对称，这是它和 IQR 的结构差异。"""
        filled = self.df["value"].fillna(self.df["value"].median())
        low, high = mad_bounds(filled, k=3.0)
        self.assertAlmostEqual((low + high) / 2, float(filled.median()), places=6)

    def test_mad_center_is_robust_to_outlier_magnitude(self):
        """极端值从 9999 放大到 1e9，MAD 区间中心（中位数）完全不动。

        注意：这不代表 MAD 区间一定比 IQR 窄，小样本下它甚至可能更宽；
        真正的区别是区间中心由中位数决定，不受极端值幅值影响。
        """
        base = [99.0, 100.0, 100.5, 100.5, 101.0]
        mild = pd.Series([*base, 9999.0])
        wild = pd.Series([*base, 1e9])

        mad_low_a, mad_high_a = mad_bounds(mild, k=3.0)
        mad_low_b, mad_high_b = mad_bounds(wild, k=3.0)
        self.assertAlmostEqual(
            (mad_low_a + mad_high_a) / 2, (mad_low_b + mad_high_b) / 2, places=6
        )
        self.assertLess(mad_high_b, 1e3)  # 区间仍贴着正常样本，没有被极端值拉走

    def test_mad_falls_back_to_iqr_when_mad_is_zero(self):
        """MAD 为 0（半数以上完全相同）时回退 IQR，避免把正常样本全截断。"""
        flat = pd.DataFrame(
            {"value": [5.0, 5.0, 5.0, 5.0, 5.0, 100.0], "cost_ms": [100] * 6}
        )
        low, high = mad_bounds(flat["value"], k=3.0)
        expected_low, expected_high = iqr_bounds(flat["value"], k=1.5)
        self.assertAlmostEqual(low, expected_low, places=6)
        self.assertAlmostEqual(high, expected_high, places=6)

        cleaned, report = clean_dataframe(
            flat, value_columns=["value"], cost_column="cost_ms", outlier_method="mad"
        )
        self.assertEqual(report["clip"]["value"]["clipped"], 1)
        self.assertAlmostEqual(float(cleaned["value"].max()), expected_high, places=6)

    def test_unknown_method_raises(self):
        """策略名写错要直接报错，而不是悄悄退回默认值。

        注意：v1.0 起 zscore / percentile 是内置策略，所以这里必须用一个
        真的不存在的名字，不能拿"历史上不存在"的策略名当反例。
        """
        with self.assertRaises(ValueError):
            clean_dataframe(self.df, value_columns=["value"], outlier_method="not_a_strategy")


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

    def test_summary_field_set(self):
        """summary 的字段名是对外契约，改动要显式，不能悄悄消失。"""
        cleaned, _ = clean_dataframe(make_frame(), value_columns=["value"], cost_column="cost_ms")
        summary = summarize(
            cleaned, value_columns=["value"], cost_column="cost_ms", id_columns=["sim_id"]
        )
        for key in ("samples", "value_columns", "metrics", "groups", "cost_ms", "mean", "std"):
            self.assertIn(key, summary)
        self.assertEqual(summary["value_columns"], ["value"])
        self.assertEqual(summary["groups"]["unique_sim_id"], 1)

    def test_single_sample_std_is_zero(self):
        """单样本时 ddof=1 的标准差是 NaN，必须兜底成 0.0。"""
        one = pd.DataFrame({"value": [12.5], "cost_ms": [100]})
        summary = summarize(one, value_columns=["value"], cost_column="cost_ms")
        self.assertEqual(summary["metrics"]["value"]["std"], 0.0)
        json.dumps(summary)


def write_config(tmp_dir: Path, **overrides) -> Path:
    """在临时目录写一份配置，默认指向 make_frame() 生成的 raw.csv。"""
    raw = tmp_dir / "raw.csv"
    if not raw.is_file():
        make_frame().to_csv(raw, index=False)
    config = {
        "input": str(raw),
        "output_cleaned": str(tmp_dir / "cleaned.csv"),
        "output_summary": str(tmp_dir / "summary.json"),
        "value_columns": ["value"],
        "cost_column": "cost_ms",
        "id_columns": ["sim_id", "step"],
        "iqr_k": 1.5,
        "fill_strategy": "median",
    }
    config.update(overrides)
    cfg_path = tmp_dir / "cfg.yaml"
    cfg_path.write_text(yaml.safe_dump(config, allow_unicode=True), encoding="utf-8")
    return cfg_path


class CliTestCase(unittest.TestCase):
    """CLI 层：参数解析、配置读取、退出码。"""

    def test_parse_args_reads_config_flag(self):
        args = parse_args(["--config", "configs/demo.yaml"])
        self.assertEqual(args.config, "configs/demo.yaml")

    def test_cli_runs_with_config_file(self):
        """v0.3.0 用 mad 口径从配置文件走一遍 CLI，产物与审计字段都要对。"""
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            cfg_path = write_config(tmp_dir, outlier_method="mad", mad_k=3.0)

            code = main(["--config", str(cfg_path)])
            self.assertEqual(code, 0)

            summary_path = tmp_dir / "summary.json"
            self.assertTrue((tmp_dir / "cleaned.csv").is_file())
            self.assertTrue(summary_path.is_file())

            result = json.loads(summary_path.read_text(encoding="utf-8"))
            self.assertEqual(result["samples"], 6)
            self.assertEqual(result["cleaning"]["outlier_method"], "mad")
            self.assertEqual(result["cleaning"]["filled"]["value"], 1)
            self.assertEqual(result["cleaning"]["clip"]["value"]["clipped"], 1)

    def test_cli_returns_1_on_missing_config(self):
        """配置不存在时不能抛堆栈，退出码要可判定。"""
        with tempfile.TemporaryDirectory() as tmp:
            code = main(["--config", str(Path(tmp) / "nope.yaml")])
            self.assertEqual(code, 1)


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