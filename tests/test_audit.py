"""v1.0.4 只读审计输出（scidata-audit/v1）的测试。

全部基于真实调用产生的 summary / manifest / validation 产物，只断言可复现字段。
"""

import io
import json
import sys
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[1]
SRC_DIR = PROJECT_ROOT / "src"
if str(SRC_DIR) not in sys.path:
    sys.path.insert(0, str(SRC_DIR))

from scidata_pipeline import __version__, build_audit, cli, load_audit_files  # noqa: E402
from scidata_pipeline.audit import AUDIT_SCHEMA, audit_gates, format_audit_text  # noqa: E402
from scidata_pipeline.profile import build_contract, write_contract  # noqa: E402
from scidata_pipeline.drift import validate_baseline  # noqa: E402
import pandas as pd  # noqa: E402


def real_summary():
    """仓库自带的 30 行样例（与 demo 口径一致：填充 1 / 截断 1）。"""
    return pd.read_csv(PROJECT_ROOT / "examples" / "sample_raw.csv")


def fixture(tmp: Path):
    """真实跑一遍流水线 + profile + validate，返回三个产物路径。"""
    frame = real_summary()
    raw = tmp / "raw.csv"
    frame.to_csv(raw, index=False)
    cfg = tmp / "demo.yaml"
    cfg.write_text(
        "\n".join(
            [
                f'input: "{raw.as_posix()}"',
                f'output_cleaned: "{(tmp / "cleaned.csv").as_posix()}"',
                f'output_summary: "{(tmp / "summary.json").as_posix()}"',
                f'output_manifest: "{(tmp / "manifest.json").as_posix()}"',
                "value_columns: [value]",
                "cost_column: cost_ms",
                "id_columns: [sim_id, step]",
                "fill_strategy: median",
                "outlier_method: iqr",
                "iqr_k: 1.5",
                "",
            ]
        ),
        encoding="utf-8",
    )
    from scidata_pipeline.pipeline import run as run_pipeline

    result = run_pipeline(cfg, quiet=True)
    contract_path = tmp / "contract.yaml"
    write_contract(build_contract(frame, source="raw.csv"), contract_path)
    from scidata_pipeline.profile import load_contract

    validation = validate_baseline(frame, load_contract(str(contract_path)))
    validation_path = tmp / "validation.json"
    validation_path.write_text(json.dumps(validation, ensure_ascii=False, indent=2), encoding="utf-8")
    return {
        "summary": tmp / "summary.json",
        "manifest": tmp / "manifest.json",
        "validation": validation_path,
        "contract": contract_path,
        "result": result,
    }


class AuditSnapshotTestCase(unittest.TestCase):
    def test_empty_inputs_are_unavailable_and_never_fabricate(self):
        audit = build_audit()
        self.assertEqual(audit["schema"], AUDIT_SCHEMA)
        self.assertTrue(audit["readonly"])
        self.assertFalse(audit["available"])
        self.assertEqual(audit["rows"], 0)
        self.assertEqual(audit["columns"], [])
        self.assertEqual(audit["gates"]["overall"], "UNKNOWN")
        self.assertEqual(audit["version"], __version__)
        self.assertIsNone(audit["fingerprint"])

    def test_audit_from_real_run_artifacts(self):
        with tempfile.TemporaryDirectory() as tmp:
            paths = fixture(Path(tmp))
            summary = json.loads(paths["summary"].read_text(encoding="utf-8"))
            manifest = json.loads(paths["manifest"].read_text(encoding="utf-8"))
            validation = json.loads(paths["validation"].read_text(encoding="utf-8"))
            audit = build_audit(summary, manifest, validation, contract_sha256="sha256:abc")
            self.assertTrue(audit["available"])
            self.assertEqual(audit["rows"], 30)
            cleaning = audit["cleaning"]
            self.assertEqual(cleaning["rowsIn"], 30)
            self.assertEqual(cleaning["rowsOut"], 30)
            self.assertEqual(cleaning["rowsDropped"], 0)
            self.assertEqual(cleaning["filled"], 1)
            self.assertEqual(cleaning["clipped"], 1)
            self.assertEqual(cleaning["fill"], {"value": 1, "cost_ms": 0})
            self.assertEqual(cleaning["clip"]["value"]["clipped"], 1)
            self.assertEqual(cleaning["fillStrategy"], "median")
            self.assertEqual(cleaning["outlierMethod"], "iqr")
            self.assertAlmostEqual(cleaning["missingRate"], round(1 / 30, 6))
            self.assertEqual(cleaning["retainedRatio"], 1.0)
            self.assertEqual(audit["gates"], {"schema": "OK", "quality": "OK", "drift": "OK", "overall": "PASS"})
            names = [column["name"] for column in audit["columns"]]
            self.assertEqual(names, sorted(names))
            self.assertEqual(len(names), 4)
            value_column = next(column for column in audit["columns"] if column["name"] == "value")
            self.assertEqual(value_column["filled"], 1)
            self.assertEqual(value_column["clipped"], 1)
            self.assertEqual(value_column["status"], "ok")
            self.assertEqual(audit["fingerprint"], manifest["fingerprint"])
            self.assertEqual(audit["contract"], {"sha256": "sha256:abc"})
            self.assertEqual(audit["input"]["name"], "raw.csv")
            self.assertEqual(audit["version"], __version__)
            self.assertEqual(audit["summary"]["samples"], 30)
            self.assertEqual(audit["summary"]["primaryMetric"], "value")
            self.assertIn("value", audit["summary"]["metrics"])
            self.assertEqual(audit["drift"]["checked"], 4)
            self.assertEqual(audit["drift"]["failed"], 0)

    def test_load_audit_files_reads_json_and_hashes_contract(self):
        with tempfile.TemporaryDirectory() as tmp:
            paths = fixture(Path(tmp))
            audit = load_audit_files(
                str(paths["summary"]),
                str(paths["manifest"]),
                str(paths["validation"]),
                str(paths["contract"]),
            )
            self.assertTrue(audit["available"])
            self.assertTrue(str(audit["contract"]["sha256"]).startswith("sha256:"))
            self.assertEqual(audit["rows"], 30)
            self.assertEqual(audit["gates"]["overall"], "PASS")
            text = format_audit_text(audit)
            self.assertIn("填充=1", text)
            self.assertIn("截断=1", text)
            self.assertIn("overall=PASS", text)

    def test_load_audit_files_missing_returns_reason(self):
        audit = load_audit_files("nope/summary.json", "nope/manifest.json", None, "nope/contract.yaml")
        self.assertFalse(audit["available"])
        self.assertIn("reason", audit)
        self.assertIsNone(audit["contract"]["sha256"])

    def test_gate_derivation_marks_failures(self):
        self.assertEqual(audit_gates({"ok": False, "schema": {"ok": False}, "drift": {"ok": True}})["overall"], "FAIL")
        gates = audit_gates({"ok": True, "schema": {"ok": True}, "drift": {"ok": False}, "quality": None})
        self.assertEqual(gates["drift"], "FAIL")
        self.assertEqual(gates["quality"], "OK")
        self.assertEqual(gates["overall"], "FAIL")
        quality_fail = audit_gates({"ok": False, "schema": {"ok": True}, "drift": {"ok": True}, "quality": {"ok": False}})
        self.assertEqual(quality_fail["quality"], "FAIL")


class AuditCliTestCase(unittest.TestCase):
    def run_cli(self, argv):
        out = io.StringIO()
        err = io.StringIO()
        with redirect_stdout(out), redirect_stderr(err):
            code = cli.main(argv)
        return code, out.getvalue(), err.getvalue()

    def test_cli_requires_at_least_one_input(self):
        code, _, err = self.run_cli(["audit"])
        self.assertEqual(code, 2)
        self.assertIn("--manifest", err)

    def test_cli_audit_json_and_output_file(self):
        with tempfile.TemporaryDirectory() as tmp:
            paths = fixture(Path(tmp))
            out_file = Path(tmp) / "audit.json"
            code, out, _ = self.run_cli(
                [
                    "audit",
                    "--summary",
                    str(paths["summary"]),
                    "--manifest",
                    str(paths["manifest"]),
                    "--validation",
                    str(paths["validation"]),
                    "--contract",
                    str(paths["contract"]),
                    "--output",
                    str(out_file),
                    "--json",
                ]
            )
            self.assertEqual(code, 0)
            payload = json.loads(out)
            self.assertEqual(payload["schema"], AUDIT_SCHEMA)
            self.assertEqual(payload["cleaning"]["filled"], 1)
            self.assertEqual(payload["cleaning"]["clipped"], 1)
            self.assertEqual(payload["rows"], 30)
            self.assertEqual(json.loads(out_file.read_text(encoding="utf-8"))["rows"], 30)

    def test_cli_audit_text_output_and_failure_code(self):
        with tempfile.TemporaryDirectory() as tmp:
            paths = fixture(Path(tmp))
            validation = json.loads(paths["validation"].read_text(encoding="utf-8"))
            validation["drift"]["ok"] = False
            validation["ok"] = False
            failed = Path(tmp) / "failed.json"
            failed.write_text(json.dumps(validation), encoding="utf-8")
            code, out, _ = self.run_cli(
                ["audit", "--summary", str(paths["summary"]), "--validation", str(failed)]
            )
            self.assertEqual(code, 1)
            self.assertIn("overall=FAIL", out)
            code, _, _ = self.run_cli(["audit", "--manifest", str(Path(tmp) / "missing.json")])
            self.assertEqual(code, 1)

    def test_cli_keeps_validation_report_alias(self):
        from scidata_pipeline.validation import build_validation_report

        self.assertIs(cli._build_validation_report, build_validation_report)


if __name__ == "__main__":
    unittest.main()