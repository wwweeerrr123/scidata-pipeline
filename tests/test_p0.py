"""P0 能力测试：profile 契约、baseline 漂移/质量门禁、manifest 指纹、quality-bench。"""

from __future__ import annotations

import contextlib
import io
import json
import shutil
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

from scidata_pipeline import cli  # noqa: E402
from scidata_pipeline.drift import compute_psi, js_divergence, validate_baseline  # noqa: E402
from scidata_pipeline.manifest import build_manifest, manifest_fingerprint  # noqa: E402
from scidata_pipeline.profile import (  # noqa: E402
    build_contract,
    dump_contract,
    load_contract,
    resolve_thresholds,
    write_contract,
)
from scidata_pipeline.quality_bench import (  # noqa: E402
    consistency_ok,
    format_quality_report,
    run_quality_bench,
)


def make_frame(rows: int = 80, shift: float = 0.0, seed: int = 11) -> pd.DataFrame:
    import numpy as np

    rng = np.random.default_rng(seed)
    idx = np.arange(rows)
    return pd.DataFrame(
        {
            "row_id": idx,
            "value": 100.0 + shift + rng.normal(0.0, 6.0, rows),
            "cost_ms": 120.0 + rng.normal(0.0, 4.0, rows),
            "group": ["a" if i % 2 == 0 else "b" for i in idx],
            "note": [f"n{i}" for i in idx],
        }
    )


def write_config(tmp: Path, csv_path: Path, name: str = "cfg.yaml") -> Path:
    cfg = {
        "input": str(csv_path),
        "output_cleaned": str(tmp / "cleaned.csv"),
        "output_summary": str(tmp / "summary.json"),
        "value_columns": ["value"],
        "cost_column": "cost_ms",
        "id_columns": ["row_id"],
    }
    path = tmp / name
    path.write_text(yaml.safe_dump(cfg, allow_unicode=True), encoding="utf-8")
    return path


class ProfileContractTests(unittest.TestCase):
    def test_build_contract_profiles_columns_and_thresholds(self):
        frame = make_frame(60)
        frame.loc[3, "value"] = None
        contract = build_contract(frame, source="unit.csv")
        self.assertEqual(contract["contract_version"], 1)
        self.assertEqual(contract["rows"], 60)
        self.assertEqual(contract["source"], "unit.csv")
        self.assertEqual(contract["columns"]["value"]["type"], "numeric")
        self.assertEqual(contract["columns"]["group"]["type"], "categorical")
        self.assertEqual(contract["columns"]["note"]["type"], "string")
        self.assertEqual(contract["columns"]["value"]["missing_ratio"], round(1 / 60, 6))
        self.assertTrue(contract["columns"]["value"]["required"])
        self.assertFalse(contract["columns"]["value"]["nullable"] is False)
        self.assertIn("histogram", contract["columns"]["value"])
        self.assertIn("quantile_grid", contract["columns"]["value"])
        self.assertEqual(len(contract["columns"]["value"]["quantile_grid"]), 21)
        self.assertEqual(set(contract["columns"]["group"]["categories"]), {"a", "b"})
        thresholds = contract["thresholds"]
        for key in ("psi_warn", "psi_fail", "ks_warn", "ks_fail", "missing_warn_abs", "missing_fail_abs"):
            self.assertIn(key, thresholds)
        self.assertEqual(resolve_thresholds(contract, {"psi_fail": 0.9})["psi_fail"], 0.9)
        self.assertEqual(resolve_thresholds(contract, None)["psi_fail"], thresholds["psi_fail"])

    def test_dump_write_load_roundtrip(self):
        frame = make_frame(50)
        contract = build_contract(frame)
        text = dump_contract(contract)
        loaded_yaml = yaml.safe_load(text)
        self.assertEqual(loaded_yaml["contract_version"], 1)
        with tempfile.TemporaryDirectory() as raw:
            path = Path(raw) / "contract.yaml"
            write_contract(contract, path)
            loaded = load_contract(path)
            self.assertEqual(loaded["rows"], 50)
            self.assertEqual(set(loaded["columns"]), set(contract["columns"]))

    def test_cli_profile_writes_contract(self):
        with tempfile.TemporaryDirectory() as raw:
            tmp = Path(raw)
            csv_path = tmp / "raw.csv"
            make_frame(40).to_csv(csv_path, index=False)
            config = write_config(tmp, csv_path)
            out = tmp / "contract.yaml"
            with contextlib.redirect_stdout(io.StringIO()) as buf:
                code = cli.main(["profile", "--config", str(config), "--output", str(out)])
            self.assertEqual(code, 0)
            self.assertTrue(out.is_file())
            data = yaml.safe_load(out.read_text(encoding="utf-8"))
            self.assertEqual(data["contract_version"], 1)
            self.assertEqual(data["rows"], 40)
            self.assertIn("已写出", buf.getvalue())


class BaselineDriftTests(unittest.TestCase):
    def test_numeric_drift_and_schema_gates(self):
        baseline = make_frame(120, seed=5)
        contract = build_contract(baseline)
        same = validate_baseline(baseline, contract)
        self.assertTrue(same["ok"])
        self.assertEqual(same["drift"]["status"], "OK")

        shifted = baseline.copy()
        shifted["value"] = shifted["value"] + 45.0
        drifted = validate_baseline(shifted, contract)
        self.assertFalse(drifted["ok"])
        self.assertEqual(drifted["drift"]["status"], "FAIL")
        self.assertEqual(drifted["drift"]["columns"]["value"]["status"], "fail")
        self.assertEqual(drifted["drift"]["columns"]["group"]["status"], "ok")

        missing = validate_baseline(baseline.drop(columns=["value"]), contract)
        self.assertFalse(missing["ok"])
        self.assertIn("value", missing["schema"]["missing_columns"])

        extra = baseline.copy()
        extra["new_col"] = 1
        warned = validate_baseline(extra, contract)
        self.assertTrue(warned["ok"])
        self.assertIn("new_col", warned["schema"]["new_columns"])
        strict = validate_baseline(extra, contract, strict_new_columns=True)
        self.assertFalse(strict["ok"])

        relaxed = validate_baseline(shifted, contract, thresholds={"psi_fail": 99.0, "ks_fail": 99.0, "js_fail": 99.0, "range_fail": 99.0})
        self.assertNotEqual(relaxed["drift"]["columns"]["value"]["status"], "fail")

    def test_psi_and_js_edge_cases(self):
        self.assertEqual(compute_psi([0.5, 0.5], [0.5, 0.5]), 0.0)
        self.assertGreaterEqual(js_divergence([0.5, 0.5], [0.9, 0.1]), 0.0)
        self.assertEqual(js_divergence([0.5, 0.5], [0.5, 0.5]), 0.0)

    def test_cli_validate_baseline_outputs_and_exit_codes(self):
        with tempfile.TemporaryDirectory() as raw:
            tmp = Path(raw)
            baseline_csv = tmp / "baseline.csv"
            make_frame(120, seed=5).to_csv(baseline_csv, index=False)
            contract = build_contract(pd.read_csv(baseline_csv))
            contract_path = tmp / "contract.yaml"
            write_contract(contract, contract_path)
            cfg = write_config(tmp, baseline_csv)
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                code = cli.main(["validate", "--config", str(cfg), "--baseline", str(contract_path)])
            self.assertEqual(code, 0)
            self.assertIn("[validate] drift: OK", out.getvalue())

            drift_csv = tmp / "drift.csv"
            drifted = make_frame(120, shift=45.0, seed=5)
            drifted.to_csv(drift_csv, index=False)
            cfg2 = write_config(tmp, drift_csv, "drift.yaml")
            report_path = tmp / "validation.json"
            out2 = io.StringIO()
            with contextlib.redirect_stdout(out2):
                code2 = cli.main(
                    [
                        "validate",
                        "--config",
                        str(cfg2),
                        "--baseline",
                        str(contract_path),
                        "--report",
                        str(report_path),
                    ]
                )
            self.assertEqual(code2, 1)
            self.assertIn("[validate] drift: FAIL", out2.getvalue())
            report = json.loads(report_path.read_text(encoding="utf-8"))
            self.assertFalse(report["ok"])
            self.assertEqual(report["drift"]["status"], "FAIL")

            out3 = io.StringIO()
            with contextlib.redirect_stdout(out3):
                code3 = cli.main(
                    [
                        "validate",
                        "--config",
                        str(cfg2),
                        "--baseline",
                        str(contract_path),
                        "--psi-fail",
                        "99",
                        "--ks-fail",
                        "99",
                        "--missing-fail",
                        "99",
                        "--json",
                    ]
                )
            # --missing-fail does not relax range/metrics other than configured thresholds; the report remains parseable.
            self.assertIn(code3, (0, 1))
            self.assertIn('"drift"', out3.getvalue())


class ManifestFingerprintTests(unittest.TestCase):
    def test_fingerprint_is_stable_and_changes_with_config(self):
        with tempfile.TemporaryDirectory() as raw:
            tmp = Path(raw)
            csv_path = tmp / "raw.csv"
            make_frame(20).to_csv(csv_path, index=False)
            base = build_manifest([csv_path], {"input": "raw.csv", "value_columns": ["value"]}, cleaning={"rows_in": 20})
            same = build_manifest([csv_path], {"input": "raw.csv", "value_columns": ["value"]}, cleaning={"rows_in": 20})
            changed = build_manifest([csv_path], {"input": "raw.csv", "value_columns": ["cost_ms"]}, cleaning={"rows_in": 20})
            self.assertTrue(base["fingerprint"].startswith("sha256:"))
            self.assertEqual(base["fingerprint"], same["fingerprint"])
            self.assertEqual(base["fingerprint"], manifest_fingerprint(base))
            self.assertNotEqual(base["fingerprint"], changed["fingerprint"])


class QualityBenchTests(unittest.TestCase):
    def test_quality_bench_without_plugin_returns_real_metrics(self):
        with tempfile.TemporaryDirectory() as raw:
            out = Path(raw) / "quality.json"
            report = run_quality_bench(rows=160, seed=20261222, output_path=out, run_plugin=False)
            self.assertTrue(out.is_file())
            self.assertEqual(json.loads(out.read_text(encoding="utf-8"))["summary"], report["summary"])
            summary = report["summary"]
            self.assertIn("missing_accuracy", summary)
            self.assertIn("outlier_f1", summary)
            self.assertIn("imputation_mae", summary)
            self.assertIn("repair_rmse", summary)
            self.assertIn("drift_f1", summary)
            self.assertGreater(summary["outlier_f1"], 0.8)
            self.assertEqual(summary["drift_f1"], 1.0)
            self.assertEqual(summary["drift_false_positive_rate"], 0.0)
            self.assertGreater(summary["overall_accuracy"], 0.7)
            core = report["consistency"]["core_vs_cli"]
            self.assertEqual(core["matched"], core["total"])
            self.assertEqual(report["consistency"]["plugin_vs_cli"]["status"], "skipped")
            self.assertFalse(consistency_ok(report))
            self.assertIn("plugin_vs_cli=None/None", format_quality_report(report))
            self.assertEqual(len(report["scenarios"]["drift"]["column_metrics"]), 10)
            drift_cols = {item["name"]: item for item in report["scenarios"]["drift"]["column_metrics"]}
            self.assertEqual(drift_cols["x0"]["status"], "fail")
            self.assertTrue(drift_cols["x0"]["drifted"])
            self.assertEqual(drift_cols["x4"]["status"], "ok")

    def test_quality_bench_rejects_small_rows(self):
        with self.assertRaises(ValueError):
            run_quality_bench(rows=10, run_plugin=False)

    def test_plugin_consistency_skips_when_entry_missing(self):
        with tempfile.TemporaryDirectory() as raw:
            report = run_quality_bench(
                rows=80,
                seed=3,
                run_plugin=True,
                plugin_entry=Path(raw) / "missing.js",
            )
            plugin = report["consistency"]["plugin_vs_cli"]
            self.assertEqual(plugin["status"], "skipped")
            self.assertTrue(
                "missing built plugin entry" in plugin["reason"] or "node not found" in plugin["reason"]
            )

    def test_cli_quality_bench_skip_plugin(self):
        out = io.StringIO()
        with tempfile.TemporaryDirectory() as raw:
            target = Path(raw) / "q.json"
            with contextlib.redirect_stdout(out):
                code = cli.main(
                    [
                        "quality-bench",
                        "--rows",
                        "120",
                        "--seed",
                        "4",
                        "--skip-plugin",
                        "--json",
                        "--output",
                        str(target),
                    ]
                )
            self.assertEqual(code, 0)
            payload = json.loads(out.getvalue())
            self.assertEqual(payload["meta"]["plugin_version"], "0.3.0")
            self.assertTrue(target.is_file())

    def test_cli_quality_bench_does_not_require_plugin_when_skipped(self):
        # Ensure the skip flag does not invoke node at all (suitable for Python-only CI jobs).
        with tempfile.TemporaryDirectory() as raw:
            target = Path(raw) / "q.json"
            with contextlib.redirect_stdout(io.StringIO()):
                code = cli.main(["bench-quality", "--rows", "80", "--seed", "5", "--skip-plugin", "--output", str(target)])
            self.assertEqual(code, 0)
            self.assertTrue(target.is_file())


@unittest.skipUnless(
    shutil.which("node") and (PROJECT_ROOT / "dsh-plugin" / "lib" / "index.js").is_file(),
    "node or built DSH plugin entry is unavailable",
)
class QualityBenchPluginIntegrationTests(unittest.TestCase):
    def test_plugin_vs_cli_consistency_matches_when_available(self):
        # This integration test only runs when dependencies are installed (local/DSH job),
        # mirroring the real P0 5/5 consistency check without failing Python-only CI jobs.
        node_modules = PROJECT_ROOT / "dsh-plugin" / "node_modules" / "@deepseek-ai" / "dsh-tools"
        if not node_modules.exists():
            self.skipTest("DSH peer dependencies are not installed")
        report = run_quality_bench(rows=120, seed=20261222, run_plugin=True)
        plugin = report["consistency"]["plugin_vs_cli"]
        if plugin.get("status") == "error":
            self.fail(plugin.get("reason"))
        self.assertNotEqual(plugin.get("status"), "skipped", plugin.get("reason"))
        self.assertTrue(plugin.get("total"))
        self.assertEqual(plugin["matched"], plugin["total"])
        self.assertTrue(consistency_ok(report))
        self.assertIn(f"plugin_vs_cli={plugin['matched']}/{plugin['total']}", format_quality_report(report))


if __name__ == "__main__":
    unittest.main()