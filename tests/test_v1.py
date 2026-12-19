"""v1.0.0 新增能力的测试：包化入口、策略矩阵、分块、manifest、报告、CLI。

策略是"能用断言说清楚的就都写成断言"，不追求覆盖率数字好看：
每个策略至少验证"边界算得对"和"界外值真的被改到边界上"两件事。
"""

import hashlib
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

from scidata_pipeline import __version__ as pkg_version  # noqa: E402
from scidata_pipeline import cli  # noqa: E402
from scidata_pipeline.cleaning import (  # noqa: E402
    clean_dataframe,
    fill_missing,
    iqr_bounds,
    mad_bounds,
    percentile_bounds,
    zscore_bounds,
)
from scidata_pipeline.config import load_config  # noqa: E402
from scidata_pipeline.io import detect_format, read_table, write_table  # noqa: E402
from scidata_pipeline.manifest import sha256_file  # noqa: E402
from scidata_pipeline.metrics import StreamingAggregator, summarize  # noqa: E402
from scidata_pipeline.pipeline import run as run_pipeline  # noqa: E402
from scidata_pipeline.registry import load_plugins, register_outlier  # noqa: E402
from scidata_pipeline.report import render_html, render_markdown  # noqa: E402
from scidata_pipeline.schema import validate_quality, validate_schema  # noqa: E402


def sample_frame(rows: int = 6) -> pd.DataFrame:
    values = [100.0 + i for i in range(rows)]
    values[2] = None
    values[-1] = 9999.0
    return pd.DataFrame(
        {
            "sim_id": [f"S{i // 3:02d}" for i in range(rows)],
            "step": [i % 3 + 1 for i in range(rows)],
            "value": values,
            "cost_ms": [120 + (i % 5) for i in range(rows)],
        }
    )


def write_config(tmp_dir: Path, frame: pd.DataFrame, **overrides) -> Path:
    raw = tmp_dir / "raw.csv"
    frame.to_csv(raw, index=False)
    config = {
        "input": str(raw),
        "output_cleaned": str(tmp_dir / "cleaned.csv"),
        "output_summary": str(tmp_dir / "summary.json"),
        "value_columns": ["value"],
        "cost_column": "cost_ms",
        "id_columns": ["sim_id", "step"],
    }
    config.update(overrides)
    path = tmp_dir / "cfg.yaml"
    path.write_text(yaml.safe_dump(config, allow_unicode=True), encoding="utf-8")
    return path


class PackageApiTestCase(unittest.TestCase):
    def test_version_is_1_0_1(self):
        self.assertEqual(pkg_version, "1.0.1")

    def test_public_api_surface(self):
        pkg = sys.modules["scidata_pipeline"]
        for name in ("clean_dataframe", "summarize", "run", "register_fill", "register_outlier"):
            self.assertTrue(hasattr(pkg, name), name)

    def test_legacy_imports_still_work(self):
        """v0.1 的 import 路径必须还能用。"""
        from clean import clean_dataframe as legacy_clean
        from metrics import summarize as legacy_summarize
        from run_batch import run as legacy_run

        self.assertIs(legacy_clean, clean_dataframe)
        self.assertIs(legacy_summarize, summarize)
        self.assertTrue(callable(legacy_run))


class FillStrategyTestCase(unittest.TestCase):
    def test_median_fill(self):
        frame = pd.DataFrame({"value": [1.0, None, 3.0]})
        out, filled = fill_missing(frame, ["value"], "median")
        self.assertEqual(filled["value"], 1)
        self.assertEqual(float(out["value"].iloc[1]), 2.0)

    def test_mean_fill(self):
        frame = pd.DataFrame({"value": [1.0, None, 5.0]})
        out, _ = fill_missing(frame, ["value"], "mean")
        self.assertEqual(float(out["value"].iloc[1]), 3.0)

    def test_ffill_fill(self):
        frame = pd.DataFrame({"value": [1.0, 2.0, None, None]})
        out, filled = fill_missing(frame, ["value"], "ffill")
        self.assertEqual(filled["value"], 2)
        self.assertEqual(out["value"].tolist(), [1.0, 2.0, 2.0, 2.0])

    def test_bfill_fill(self):
        frame = pd.DataFrame({"value": [None, 4.0, None, 8.0]})
        out, _ = fill_missing(frame, ["value"], "bfill")
        self.assertEqual(out["value"].tolist(), [4.0, 4.0, 8.0, 8.0])

    def test_constant_fill(self):
        frame = pd.DataFrame({"value": [None, 5.0]})
        out, _ = fill_missing(frame, ["value"], "constant", fill_value=-1.0)
        self.assertEqual(float(out["value"].iloc[0]), -1.0)

    def test_per_column_strategy(self):
        frame = pd.DataFrame({"value": [None, 10.0], "cost_ms": [None, 100.0]})
        out, filled = fill_missing(frame, ["value", "cost_ms"], {"value": "constant", "cost_ms": "mean"})
        self.assertEqual(float(out["value"].iloc[0]), 0.0)
        self.assertEqual(float(out["cost_ms"].iloc[0]), 100.0)
        self.assertEqual(filled, {"value": 1, "cost_ms": 1})

    def test_all_missing_column_falls_back_to_zero(self):
        frame = pd.DataFrame({"value": [None, None, None]})
        out, filled = fill_missing(frame, ["value"], "median")
        self.assertEqual(filled["value"], 3)
        self.assertTrue((out["value"] == 0.0).all())

    def test_unknown_fill_strategy_raises(self):
        frame = pd.DataFrame({"value": [1.0, None]})
        with self.assertRaises(ValueError):
            fill_missing(frame, ["value"], "quadratic")


class OutlierStrategyTestCase(unittest.TestCase):
    def setUp(self):
        self.series = pd.Series([100.0, 101.0, 99.0, 100.5, 100.0, 9999.0])

    def test_iqr_bounds_clip_extreme(self):
        low, high = iqr_bounds(self.series, 1.5)
        self.assertLess(high, 9999.0)
        self.assertLess(low, high)

    def test_mad_bounds_clip_extreme(self):
        low, high = mad_bounds(self.series, 3.0)
        self.assertLess(high, 1000.0)
        self.assertAlmostEqual((low + high) / 2, float(self.series.median()), places=6)

    def test_zscore_bounds(self):
        low, high = zscore_bounds(pd.Series([10.0, 10.0, 10.0, 10.0]), 3.0)
        self.assertEqual((low, high), (10.0, 10.0))

    def test_percentile_bounds(self):
        low, high = percentile_bounds(pd.Series(range(101)), 5, 95)
        self.assertAlmostEqual(low, 5.0, places=6)
        self.assertAlmostEqual(high, 95.0, places=6)

    def test_strategy_matrix_end_to_end(self):
        frame = pd.DataFrame({"value": [100.0, 101.0, 99.0, 100.5, 100.0, 9999.0]})
        for method in ("iqr", "mad", "percentile"):
            out, report = clean_dataframe(frame, value_columns=["value"], outlier_method=method)
            self.assertEqual(report["clip"]["value"]["method"], method)
            self.assertLess(float(out["value"].max()), 9999.0, method)
            # percentile(1,99) 两侧都截，99 也落在下界外，所以是 >= 1 而不是恰好 1
            self.assertGreaterEqual(report["clip"]["value"]["clipped"], 1, method)
            self.assertGreaterEqual(float(out["value"].min()), report["clip"]["value"]["low"] - 1e-9, method)

    def test_zscore_is_not_robust_to_single_outlier(self):
        """zscore 的崩溃点很低：一个极端值会把均值和标准差一起拉大，反而逃过截断。

        这是真实局限，不是 bug：6 个样本里塞进 9999，mean≈1748、std≈4040，
        均值±3σ 约为 [-10370, 13866]，9999 自然落在区间内。所以默认策略是 iqr，
        需要抗离群点时用 mad / percentile；测试把这个行为钉住，避免以后被"顺手修掉"。
        """
        frame = pd.DataFrame({"value": [100.0, 101.0, 99.0, 100.5, 100.0, 9999.0]})
        out, report = clean_dataframe(frame, value_columns=["value"], outlier_method="zscore")
        self.assertEqual(report["clip"]["value"]["method"], "zscore")
        self.assertEqual(report["clip"]["value"]["clipped"], 0)
        self.assertEqual(float(out["value"].max()), 9999.0)

    def test_zscore_clips_when_spread_is_stable(self):
        """数据本身稳定时（无极端离群点）zscore 正常生效。"""
        frame = pd.DataFrame({"value": [10.0, 10.1, 9.9, 10.05, 9.95, 30.0]})
        out, report = clean_dataframe(frame, value_columns=["value"], outlier_method="zscore", zscore_k=2.0)
        self.assertEqual(report["clip"]["value"]["clipped"], 1)
        self.assertLess(float(out["value"].max()), 30.0)

    def test_chain_tightens_interval(self):
        frame = pd.DataFrame({"value": [100.0, 101.0, 99.0, 100.5, 100.0, 9999.0]})
        iqr_low, iqr_high = iqr_bounds(frame["value"], 1.5)
        p_low, p_high = percentile_bounds(frame["value"], 1.0, 99.0)
        out, report = clean_dataframe(
            frame, value_columns=["value"], outlier_chain=["iqr", "percentile"]
        )
        self.assertEqual(report["outlier_method"], "chain")
        self.assertEqual(report["clip"]["value"]["method"], "chain")
        self.assertEqual(report["clip"]["value"]["methods"], ["iqr", "percentile"])
        # 链式取交集：最终区间不会比任一单策略更宽
        self.assertLessEqual(report["clip"]["value"]["high"], min(iqr_high, p_high) + 1e-9)
        self.assertGreaterEqual(report["clip"]["value"]["low"], max(iqr_low, p_low) - 1e-9)
        # 报告里的边界就是数据真正被压到的边界
        self.assertAlmostEqual(report["clip"]["value"]["high"], float(out["value"].max()), places=4)
        self.assertGreaterEqual(report["clip"]["value"]["clipped"], 1)

    def test_chain_result_independent_of_order(self):
        """交集语义下，策略顺序不影响结果（旧实现是顺序截断，会依赖顺序）。"""
        frame = pd.DataFrame({"value": [100.0, 101.0, 99.0, 100.5, 100.0, 9999.0]})
        a, _ = clean_dataframe(frame, value_columns=["value"], outlier_chain=["iqr", "percentile"])
        b, _ = clean_dataframe(frame, value_columns=["value"], outlier_chain=["percentile", "iqr"])
        pd.testing.assert_frame_equal(a, b)

    def test_external_bounds_override(self):
        """显式给定边界时直接采用（分块模式靠它复用全局边界）。"""
        frame = pd.DataFrame({"value": [1.0, 2.0, 3.0, 100.0]})
        out, report = clean_dataframe(
            frame, value_columns=["value"], cost_column=None, bounds={"value": (0.0, 5.0)}
        )
        self.assertEqual(report["clip"]["value"]["bounds_scope"], "provided")
        self.assertEqual(float(out["value"].max()), 5.0)
        self.assertEqual(report["clip"]["value"]["clipped"], 1)

    def test_multi_column_clipping(self):
        frame = pd.DataFrame({"a": [1.0, 2.0, 3.0, 500.0], "b": [10.0, 11.0, 12.0, 9000.0]})
        out, report = clean_dataframe(frame, value_columns=["a", "b"], cost_column=None)
        self.assertEqual(set(report["clip"]), {"a", "b"})
        self.assertLess(float(out["a"].max()), 500.0)
        self.assertLess(float(out["b"].max()), 9000.0)

    def test_single_sample_does_not_crash(self):
        frame = pd.DataFrame({"value": [42.0]})
        out, report = clean_dataframe(frame, value_columns=["value"], cost_column=None)
        self.assertEqual(float(out["value"].iloc[0]), 42.0)
        self.assertEqual(report["clip"]["value"]["clipped"], 0)

    def test_constant_column_clipped_zero(self):
        frame = pd.DataFrame({"value": [7.0] * 5})
        out, report = clean_dataframe(frame, value_columns=["value"], cost_column=None, outlier_method="mad")
        self.assertEqual(report["clip"]["value"]["clipped"], 0)
        self.assertTrue((out["value"] == 7.0).all())

    def test_empty_frame(self):
        frame = pd.DataFrame({"value": pd.Series([], dtype=float)})
        out, report = clean_dataframe(frame, value_columns=["value"], cost_column=None)
        self.assertEqual(report["rows_in"], 0)
        self.assertEqual(len(out), 0)

    def test_explicit_plugin_registration(self):
        @register_outlier("tight_p50_60")
        def _tight(series):
            numeric = pd.to_numeric(series, errors="coerce").dropna()
            return float(numeric.quantile(0.5)), float(numeric.quantile(0.6))

        frame = pd.DataFrame({"value": [1.0, 2.0, 3.0, 100.0]})
        out, report = clean_dataframe(frame, value_columns=["value"], cost_column=None, outlier_method="tight_p50_60")
        self.assertEqual(report["clip"]["value"]["method"], "tight_p50_60")
        self.assertLess(float(out["value"].max()), 100.0)


class IoTestCase(unittest.TestCase):
    def test_detect_format(self):
        self.assertEqual(detect_format(Path("a.csv")), "csv")
        self.assertEqual(detect_format(Path("a.jsonl")), "jsonl")
        self.assertEqual(detect_format(Path("a.parquet")), "parquet")
        with self.assertRaises(ValueError):
            detect_format(Path("a.xlsx"))

    def test_jsonl_roundtrip(self):
        frame = sample_frame()
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "data.jsonl"
            write_table(frame, path)
            back = read_table(path, chunksize=None)
            self.assertEqual(len(back), len(frame))
            self.assertIn("value", back.columns)

    def test_chunked_reading_yields_multiple_frames(self):
        frame = sample_frame(9)
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "data.csv"
            frame.to_csv(path, index=False)
            chunks = list(read_table(path, chunksize=4))
            self.assertEqual(len(chunks), 3)
            self.assertEqual(sum(len(c) for c in chunks), 9)

    def test_missing_file_raises(self):
        with self.assertRaises(FileNotFoundError):
            read_table(Path("no_such_file.csv"))


class MetricsTestCase(unittest.TestCase):
    def test_streaming_matches_batch(self):
        frame = sample_frame(30)
        cleaned, _ = clean_dataframe(frame, value_columns=["value"], cost_column="cost_ms")
        batch = summarize(cleaned, ["value"], "cost_ms", ["sim_id"])
        agg = StreamingAggregator(["value"], "cost_ms", ["sim_id"])
        for start in range(0, len(cleaned), 7):
            agg.update(cleaned.iloc[start : start + 7])
        streamed = agg.result()
        self.assertEqual(streamed["samples"], batch["samples"])
        self.assertAlmostEqual(streamed["mean"], batch["mean"], places=4)
        self.assertAlmostEqual(streamed["std"], batch["std"], places=4)
        self.assertAlmostEqual(streamed["cost_ms"]["p50"], batch["cost_ms"]["p50"], places=4)

    def test_empty_summary_is_json_safe(self):
        empty = pd.DataFrame({"value": pd.Series([], dtype=float), "cost_ms": pd.Series([], dtype=float)})
        summary = summarize(empty, ["value"], "cost_ms")
        self.assertEqual(summary["samples"], 0)
        json.dumps(summary)


class SchemaQualityTestCase(unittest.TestCase):
    def test_schema_missing_column(self):
        report = validate_schema(pd.DataFrame({"a": [1]}), required_columns=["a", "b"])
        self.assertFalse(report["ok"])
        self.assertEqual(report["missing_columns"], ["b"])

    def test_schema_unparsable_numeric(self):
        report = validate_schema(pd.DataFrame({"a": ["1", "x"]}), numeric_columns=["a"])
        self.assertTrue(report["ok"])
        self.assertEqual(report["unparsable"]["a"], 1)
        self.assertTrue(report["warnings"])

    def test_quality_rules_pass(self):
        frame = pd.DataFrame({"value": [1.0, 2.0, 3.0], "sim_id": ["a", "b", "c"]})
        report = validate_quality(
            frame,
            {"min_rows": 2, "max_missing_ratio": 0.5, "value_range": {"value": [0, 10]}, "unique": ["sim_id"]},
        )
        self.assertTrue(report["ok"], report["failures"])

    def test_quality_rules_fail(self):
        frame = pd.DataFrame({"value": [1.0, None, None, 3.0], "sim_id": ["a", "a", "b", "c"]})
        report = validate_quality(
            frame,
            {"min_rows": 10, "max_missing_ratio": 0.1, "value_range": {"value": [0, 2]}, "unique": ["sim_id"]},
        )
        self.assertFalse(report["ok"])
        self.assertEqual(len(report["failures"]), 4)


class PipelineTestCase(unittest.TestCase):
    def test_full_run_writes_outputs(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            cfg = write_config(tmp_dir, sample_frame())
            result = run_pipeline(cfg, quiet=True)
            self.assertTrue(result["paths"]["cleaned"].is_file())
            self.assertTrue(result["paths"]["summary"].is_file())
            self.assertEqual(result["summary"]["samples"], 6)

    def test_chunked_run_matches_full_run(self):
        frame = sample_frame(30)
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            full = run_pipeline(write_config(tmp_dir, frame), quiet=True)
            chunked_dir = tmp_dir / "chunked"
            chunked_dir.mkdir()
            chunked = run_pipeline(
                write_config(chunked_dir, frame, chunksize=7), quiet=True
            )
            self.assertTrue(chunked["summary"]["cleaning"]["chunked"])
            self.assertEqual(chunked["summary"]["samples"], full["summary"]["samples"])
            self.assertAlmostEqual(chunked["summary"]["mean"], full["summary"]["mean"], places=4)
            self.assertEqual(
                chunked["summary"]["cleaning"]["rows_in"], full["summary"]["cleaning"]["rows_in"]
            )

    def test_manifest_fields(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            cfg = write_config(tmp_dir, sample_frame())
            result = run_pipeline(cfg, quiet=True, write_outputs=False)
            manifest = result["manifest"]
            for key in ("tool", "version", "generated_at", "inputs", "config", "git", "runtime", "cleaning"):
                self.assertIn(key, manifest)
            self.assertEqual(manifest["version"], "1.0.1")
            raw = tmp_dir / "raw.csv"
            self.assertEqual(manifest["inputs"][0]["sha256"], sha256_file(raw))
            self.assertEqual(manifest["inputs"][0]["bytes"], raw.stat().st_size)
            self.assertTrue(manifest["generated_at"].endswith("Z"))
            self.assertIn("python", manifest["runtime"])
            self.assertEqual(manifest["config"]["value_columns"], ["value"])

    def test_manifest_sha256_matches_hashlib(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "x.bin"
            path.write_bytes(b"scidata-pipeline")
            self.assertEqual(sha256_file(path), hashlib.sha256(b"scidata-pipeline").hexdigest())

    def test_missing_input_raises(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            cfg = tmp_dir / "bad.yaml"
            cfg.write_text("input: nope.csv\n", encoding="utf-8")
            with self.assertRaises(FileNotFoundError):
                run_pipeline(cfg, quiet=True)

    def test_schema_failure_blocks_run(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            cfg = write_config(tmp_dir, sample_frame(), schema={"required": ["value", "missing_col"]})
            with self.assertRaises(ValueError):
                run_pipeline(cfg, quiet=True)

    def test_report_files_written(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            cfg = write_config(
                tmp_dir,
                sample_frame(),
                output_report=str(tmp_dir / "report.md"),
                output_html=str(tmp_dir / "report.html"),
                output_manifest=str(tmp_dir / "manifest.json"),
            )
            result = run_pipeline(cfg, quiet=True)
            for key in ("report", "html", "manifest"):
                self.assertTrue(result["paths"][key].is_file(), key)
            text = (tmp_dir / "report.md").read_text(encoding="utf-8")
            self.assertIn("清洗审计", text)
            self.assertIn("sha256", text)

    def test_config_unknown_keys_reported(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            cfg = write_config(tmp_dir, sample_frame(), typo_field=1)
            config = load_config(cfg)
            self.assertEqual(config.unknown_keys, ["typo_field"])

    def test_plugin_file_loaded(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            plugin = tmp_dir / "my_plugin.py"
            plugin.write_text(
                "from scidata_pipeline.registry import register_fill\n"
                "@register_fill('plugin_zero')\n"
                "def _zero(series):\n"
                "    return 0.0\n",
                encoding="utf-8",
            )
            loaded = load_plugins([str(plugin)])
            self.assertEqual(loaded, ["my_plugin.py"])
            frame = pd.DataFrame({"value": [None, 5.0]})
            out, _ = fill_missing(frame, ["value"], "plugin_zero")
            self.assertEqual(float(out["value"].iloc[0]), 0.0)


class ReportTestCase(unittest.TestCase):
    def test_markdown_contains_sections(self):
        summary = summarize(pd.DataFrame({"value": [1.0, 2.0], "cost_ms": [10, 20]}), ["value"], "cost_ms")
        summary["cleaning"] = {"rows_in": 2, "rows_out": 2, "filled": {}, "clip": {}}
        text = render_markdown(summary)
        self.assertIn("总览", text)
        self.assertIn("指标明细", text)
        self.assertIn("清洗审计", text)

    def test_html_is_escaped(self):
        summary = summarize(pd.DataFrame({"value": [1.0]}), ["value"], None)
        summary["source"] = "<script>"
        html = render_html(summary)
        self.assertIn("<!doctype html>", html)
        self.assertNotIn("<script>", html)


class CliTestCase(unittest.TestCase):
    def test_version_command(self):
        self.assertEqual(cli.main(["version"]), 0)

    def test_demo_command(self):
        with tempfile.TemporaryDirectory() as tmp:
            code = cli.main(["demo", "--output-dir", tmp])
            self.assertEqual(code, 0)
            for name in ("summary.json", "cleaned.csv", "manifest.json", "report.md"):
                self.assertTrue((Path(tmp) / name).is_file(), name)

    def test_clean_command(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            cfg = write_config(tmp_dir, sample_frame())
            self.assertEqual(cli.main(["clean", "--config", str(cfg)]), 0)
            self.assertTrue((tmp_dir / "cleaned.csv").is_file())

    def test_summarize_command(self):
        with tempfile.TemporaryDirectory() as tmp:
            cfg = write_config(Path(tmp), sample_frame())
            self.assertEqual(cli.main(["summarize", "--config", str(cfg)]), 0)

    def test_validate_command_ok_and_fail(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            cfg = write_config(tmp_dir, sample_frame(), schema={"required": ["value"]})
            self.assertEqual(cli.main(["validate", "--config", str(cfg)]), 0)

            bad = write_config(tmp_dir, sample_frame(), schema={"required": ["nope"]})
            self.assertEqual(cli.main(["validate", "--config", str(bad)]), 1)

    def test_report_command(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            cfg = write_config(tmp_dir, sample_frame())
            self.assertEqual(cli.main(["report", "--config", str(cfg)]), 0)

    def test_benchmark_command(self):
        self.assertEqual(
            cli.main(["benchmark", "--rows", "2000", "--chunksize", "500"]), 0
        )

    def test_missing_config_returns_1(self):
        self.assertEqual(cli.main(["clean", "--config", "no_such_config.yaml"]), 1)

    def test_unknown_subcommand_exits(self):
        with self.assertRaises(SystemExit):
            cli.main(["nope"])


if __name__ == "__main__":
    unittest.main()



class ConsoleCompatTestCase(unittest.TestCase):
    """Windows 非 UTF-8 控制台下，打印中文不能把流程打挂（CI 上真实踩过）。"""

    def test_safe_print_falls_back_on_encoding_error(self):
        import io

        from scidata_pipeline.console import safe_print

        class NarrowStream(io.StringIO):
            encoding = "cp1252"

            def write(self, text):  # 模拟 charmap 编码失败
                text.encode("cp1252")
                return super().write(text)

        buffer = NarrowStream()
        safe_print("填充缺失 1 个", file=buffer)  # 不应抛异常
        self.assertTrue(buffer.getvalue())

    def test_ensure_utf8_streams_switches_encoding(self):
        import io

        from scidata_pipeline.console import ensure_utf8_streams

        fake = io.TextIOWrapper(io.BytesIO(), encoding="cp1252")
        original_out, original_err = sys.stdout, sys.stderr
        try:
            sys.stdout = fake
            sys.stderr = fake
            ensure_utf8_streams()
            self.assertEqual(sys.stdout.encoding.lower(), "utf-8")
        finally:
            sys.stdout, sys.stderr = original_out, original_err

    def test_ensure_utf8_streams_tolerates_plain_stream(self):
        import io

        from scidata_pipeline.console import ensure_utf8_streams

        original_out = sys.stdout
        try:
            sys.stdout = io.StringIO()  # 没有 reconfigure 的对象
            ensure_utf8_streams()       # 不应抛异常
        finally:
            sys.stdout = original_out
