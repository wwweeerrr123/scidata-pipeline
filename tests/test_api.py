"""v1.1.0 Python API（audit / profile / validate / run）回归测试。"""

from __future__ import annotations

import hashlib
import json
import tempfile
import unittest
from pathlib import Path

import pandas as pd
import yaml

import scidata_pipeline as sp
from scidata_pipeline import audit, profile, rules_snapshot, run, validate

ROOT = Path(__file__).resolve().parents[1]
SAMPLE = ROOT / "examples" / "sample_raw.csv"
DEMO_YAML = ROOT / "configs" / "demo.yaml"


def _hash(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


class PythonApiTestCase(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.tmp = Path(self._tmp.name)
        self.raw = self.tmp / "raw.csv"
        self.raw.write_bytes(SAMPLE.read_bytes())
        self.raw_sha = _hash(self.raw)
        self.config = {
            "input": str(self.raw),
            "value_columns": ["value"],
            "cost_column": "cost_ms",
            "id_columns": ["sim_id", "step"],
            "fill_strategy": "median",
            "outlier_method": "iqr",
            "iqr_k": 1.5,
        }

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def _assert_raw_untouched(self) -> None:
        self.assertEqual(_hash(self.raw), self.raw_sha)

    # ---------- 公共 API 契约 ----------
    def test_public_exports_and_version(self) -> None:
        self.assertEqual(sp.__version__, "1.1.0")
        for name in ("audit", "profile", "validate", "run", "rules_snapshot"):
            self.assertTrue(callable(getattr(sp, name)), name)
        self.assertEqual(sp.API_SCHEMA, "scidata-api/v1")
        snap = rules_snapshot(DEMO_YAML)
        self.assertEqual(snap["value_columns"], ["value"])
        self.assertEqual(snap["iqr_k"], 1.5)
        self.assertEqual(snap["fill_strategy"], "median")

    # ---------- profile：只读画像 ----------
    def test_profile_is_structured_readonly_and_never_writes(self) -> None:
        before = sorted(p.relative_to(self.tmp) for p in self.tmp.rglob("*"))
        result = profile(self.raw, config=self.config)
        after = sorted(p.relative_to(self.tmp) for p in self.tmp.rglob("*"))

        self.assertEqual(before, after, "profile() 默认不得写任何文件")
        self._assert_raw_untouched()
        self.assertEqual(result["schema"], "scidata-api/v1")
        self.assertEqual(result["operation"], "profile")
        self.assertTrue(result["readonly"])
        self.assertEqual(result["version"], "1.1.0")
        self.assertEqual(result["summary"]["rows"], 30)
        self.assertEqual(result["summary"]["columns"], 4)
        self.assertIn("value", result["contract"]["columns"])
        self.assertEqual(result["rules"]["value_columns"], ["value"])
        self.assertEqual(result["cleaning_rules"], result["rules"])
        self.assertEqual(result["input"]["sha256"], self.raw_sha)
        self.assertTrue(str(result["fingerprint"]).startswith("sha256:"))
        self.assertEqual(result["audit"]["schema"], "scidata-audit/v1")
        self.assertEqual(result["audit"]["rows"], 30)
        # profile 只做画像，不产生校验门禁；未校验时 gates 必须如实为 UNKNOWN
        self.assertEqual(result["gates"]["schema"], "UNKNOWN")
        # 结构化结果必须能直接 JSON 序列化
        encoded = json.dumps(result, ensure_ascii=False, allow_nan=False)
        self.assertIn("scidata-api/v1", encoded)

    def test_profile_output_explicit_contract_and_inline_baseline(self) -> None:
        contract_path = self.tmp / "contract.json"
        result = profile(SAMPLE, config={"input": str(SAMPLE)}, output=contract_path)
        self.assertTrue(contract_path.is_file())
        self.assertEqual(result["output"], str(contract_path))

        # validate 同时支持契约文件路径与 profile 返回的契约映射对象
        by_path = validate(SAMPLE, config={"input": str(SAMPLE)}, baseline=contract_path)
        by_obj = validate(SAMPLE, config={"input": str(SAMPLE)}, baseline=result["contract"])
        self.assertTrue(by_path["ok"])
        self.assertTrue(by_obj["ok"])
        self.assertTrue(by_path["readonly"])
        self.assertIsNotNone(by_path["validation"]["drift"])
        self.assertEqual(by_path["validation"]["baseline"], str(contract_path))
        self.assertEqual(by_obj["validation"]["baseline"], "inline")
        self.assertTrue(str(by_path["baselineSha256"]).startswith("sha256:"))
        self.assertTrue(str(by_obj["baselineSha256"]).startswith("sha256:"))
        json.dumps(by_obj, ensure_ascii=False, allow_nan=False)

    # ---------- validate：只读校验 ----------
    def test_validate_reports_failure_without_writing(self) -> None:
        bad_config = {**self.config, "schema": {"required": ["missing_column"]}}
        before = sorted(p.relative_to(self.tmp) for p in self.tmp.rglob("*"))
        result = validate(self.raw, config=bad_config)
        after = sorted(p.relative_to(self.tmp) for p in self.tmp.rglob("*"))
        self.assertEqual(before, after)
        self._assert_raw_untouched()
        self.assertFalse(result["ok"])
        self.assertFalse(result["validation"]["ok"])
        self.assertEqual(result["gates"]["schema"], "FAIL")
        self.assertTrue(any("missing_column" in err for err in result["validation"]["errors"]))
        json.dumps(result, ensure_ascii=False, allow_nan=False)

    # ---------- audit：只读审计（数据源与产物两种用法） ----------
    def test_audit_source_readonly_and_gates(self) -> None:
        before = sorted(p.relative_to(self.tmp) for p in self.tmp.rglob("*"))
        result = audit(self.raw, config=self.config)
        after = sorted(p.relative_to(self.tmp) for p in self.tmp.rglob("*"))
        self.assertEqual(before, after)
        self._assert_raw_untouched()
        self.assertEqual(result["operation"], "audit")
        self.assertTrue(result["readonly"])
        self.assertTrue(result["available"])
        self.assertEqual(result["audit"]["schema"], "scidata-audit/v1")
        self.assertEqual(result["summary"]["rows"], 30)
        self.assertEqual(result["summary"]["missingCells"], result["audit"]["cleaning"]["missingCells"])
        self.assertEqual(result["input"]["sha256"], self.raw_sha)
        self.assertTrue(str(result["fingerprint"]).startswith("sha256:"))
        self.assertEqual(result["gates"]["schema"], "OK")
        json.dumps(result, ensure_ascii=False, allow_nan=False)

        without_config = audit(self.raw)
        self.assertTrue(without_config["readonly"])
        self.assertIsNone(without_config["validation"])
        self.assertEqual(without_config["gates"]["schema"], "UNKNOWN")
        self._assert_raw_untouched()

    def test_audit_artifacts_and_explicit_output(self) -> None:
        out_dir = self.tmp / "artifacts"
        run_config = {
            **self.config,
            "output_cleaned": str(out_dir / "cleaned.csv"),
            "output_summary": str(out_dir / "summary.json"),
            "output_manifest": str(out_dir / "manifest.json"),
        }
        run_result = run(run_config, quiet=True)
        validation = validate(
            self.raw,
            config=self.config,
            output=out_dir / "validation.json",
        )
        profile_result = profile(self.raw, config=self.config, output=out_dir / "contract.json")
        audit_path = out_dir / "audit.json"
        result = audit(
            summary_path=out_dir / "summary.json",
            manifest_path=out_dir / "manifest.json",
            validation_path=out_dir / "validation.json",
            contract_path=out_dir / "contract.json",
            output=audit_path,
        )
        self.assertTrue(audit_path.is_file())
        self.assertTrue(result["available"])
        self.assertTrue(result["readonly"])
        self.assertEqual(result["audit"]["schema"], "scidata-audit/v1")
        self.assertEqual(result["fingerprint"], run_result["fingerprint"])
        self.assertEqual(result["input"]["sha256"], self.raw_sha)
        self.assertEqual(result["rules"]["value_columns"], ["value"])
        self.assertTrue(validation["ok"])
        self.assertEqual(profile_result["version"], "1.1.0")
        json.dumps(result, ensure_ascii=False, allow_nan=False)

    def test_audit_argument_validation(self) -> None:
        with self.assertRaises(TypeError):
            audit()
        with self.assertRaises(ValueError):
            audit(source=self.raw, summary_path=self.tmp / "summary.json")
        with self.assertRaises(TypeError):
            profile()
        with self.assertRaises(TypeError):
            validate()

    # ---------- run：唯一显式清洗入口，原始输入只读 ----------
    def test_run_mapping_returns_structured_result_and_preserves_raw(self) -> None:
        out_dir = self.tmp / "out"
        result = run(self.config, output_dir=out_dir, quiet=True)
        self._assert_raw_untouched()

        self.assertEqual(result["operation"], "run")
        self.assertFalse(result["readonly"])
        self.assertTrue(result["cleaningExecuted"])
        self.assertTrue(result["rawUnchanged"])
        self.assertEqual(result["sha256Before"], self.raw_sha)
        self.assertEqual(result["sha256After"], self.raw_sha)
        self.assertEqual(result["summary"]["samples"], 30)
        self.assertEqual(result["summary"]["source"], "raw.csv")
        self.assertEqual(result["manifest"]["inputs"][0]["sha256"], self.raw_sha)
        self.assertEqual(result["fingerprint"], result["manifest"]["fingerprint"])
        self.assertTrue(str(result["fingerprint"]).startswith("sha256:"))
        self.assertEqual(result["rules"]["outlier_method"], "iqr")
        self.assertEqual(result["rules"]["value_columns"], ["value"])
        self.assertEqual(result["audit"]["schema"], "scidata-audit/v1")
        self.assertEqual(result["audit"]["rows"], 30)
        self.assertIn("gates", result)
        self.assertTrue(Path(result["paths"]["cleaned"]).is_file())
        self.assertTrue(Path(result["paths"]["summary"]).is_file())
        self.assertEqual(result["paths"]["cleaned"], str(out_dir / "cleaned.csv"))
        encoded = json.dumps(result, ensure_ascii=False, allow_nan=False)
        self.assertIn("cleaningExecuted", encoded)

    def test_run_yaml_path_compatible_with_cli_pipeline(self) -> None:
        out_dir = self.tmp / "yaml-out"
        payload = {
            "input": str(self.raw),
            "output_cleaned": str(out_dir / "cleaned.csv"),
            "output_summary": str(out_dir / "summary.json"),
            "value_columns": ["value"],
            "cost_column": "cost_ms",
            "id_columns": ["sim_id", "step"],
            "fill_strategy": "median",
            "outlier_method": "iqr",
            "iqr_k": 1.5,
        }
        yaml_path = self.tmp / "config.yaml"
        yaml_path.write_text(yaml.safe_dump(payload, allow_unicode=True), encoding="utf-8")
        result = run(yaml_path, quiet=True)
        self._assert_raw_untouched()
        self.assertTrue((out_dir / "cleaned.csv").is_file())
        self.assertTrue((out_dir / "summary.json").is_file())
        self.assertEqual(result["summary"]["samples"], 30)
        self.assertEqual(result["manifest"]["inputs"][0]["sha256"], self.raw_sha)
        json.dumps(result, ensure_ascii=False, allow_nan=False)

    def test_run_refuses_to_overwrite_raw_input(self) -> None:
        payload = {**self.config, "output_cleaned": str(self.raw)}
        before_files = sorted(p.name for p in self.tmp.iterdir())
        with self.assertRaises(ValueError) as ctx:
            run(payload, quiet=True)
        self.assertIn("原始输入只读保护", str(ctx.exception))
        self._assert_raw_untouched()
        self.assertEqual(sorted(p.name for p in self.tmp.iterdir()), before_files)

        with self.assertRaises(TypeError):
            run(None)  # type: ignore[arg-type]

    def test_run_with_baseline_blocks_on_failed_validation(self) -> None:
        contract = profile(self.raw, config=self.config)["contract"]
        bad_config = {**self.config, "schema": {"required": ["missing_column"]}}
        out_dir = self.tmp / "blocked"
        with self.assertRaises(ValueError) as ctx:
            run(
                {**bad_config, "output_cleaned": str(out_dir / "cleaned.csv")},
                baseline=contract,
                quiet=True,
            )
        self.assertIn("基线校验未通过", str(ctx.exception))
        self._assert_raw_untouched()
        self.assertFalse((out_dir / "cleaned.csv").exists())

        # 基线通过时正常清洗，并在结果中给出验证与审计门禁
        ok_out = self.tmp / "ok-out"
        result = run(
            {**self.config, "output_cleaned": str(ok_out / "cleaned.csv")},
            baseline=contract,
            quiet=True,
        )
        self._assert_raw_untouched()
        self.assertTrue(result["validation"]["ok"])
        self.assertEqual(result["audit"]["gates"]["schema"], "OK")
        self.assertEqual(result["audit"]["gates"]["drift"], "OK")

    def test_api_works_with_dataframe_and_chunked_config(self) -> None:
        frame = pd.read_csv(SAMPLE)
        prof = profile(frame)
        self.assertTrue(prof["readonly"])
        self.assertIsNone(prof["input"])

        chunked_config = dict(self.config)
        chunked_config["chunksize"] = 7
        chunked_config["output_cleaned"] = str(self.tmp / "chunked-cleaned.csv")
        chunked_config["output_summary"] = str(self.tmp / "chunked-summary.json")
        result = run(chunked_config, quiet=True)
        self._assert_raw_untouched()
        self.assertTrue(result["summary"]["cleaning"]["chunked"])
        self.assertEqual(result["summary"]["cleaning"]["chunksize"], 7)
        self.assertEqual(result["summary"]["samples"], 30)

    def test_run_write_outputs_false_does_not_write_summary(self) -> None:
        payload = {
            **self.config,
            "output_cleaned": str(self.tmp / "noclean.csv"),
            "output_summary": str(self.tmp / "nosummary.json"),
        }
        # write_outputs=False 只跳过 summary/manifest/report，cleaned 由 write_cleaned 控制
        result = run(payload, write_outputs=False, write_cleaned=False, quiet=True)
        self.assertFalse((self.tmp / "nosummary.json").exists())
        self.assertFalse((self.tmp / "noclean.csv").exists())
        self.assertEqual(result["summary"]["samples"], 30)
        self._assert_raw_untouched()


if __name__ == "__main__":
    unittest.main()
