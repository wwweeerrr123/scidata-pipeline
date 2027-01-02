"""校验报告组装：把 schema / 质量规则 / 基线契约三路检查合并成一份报告。

从 ``cli.py`` 拆出的独立模块（v1.0.4 模块边界整理）：只做检查与汇总，
不写文件、不改数据；``cli.py`` 保留 ``_build_validation_report`` 别名以兼容
旧调用方。v1.1.0 起基线可以是契约文件路径，也可以是 ``profile()`` 返回的
契约映射对象（Notebook 中无需先落盘）。
"""

from __future__ import annotations

from pathlib import Path
from typing import Any, Dict, Mapping, Optional, Tuple, Union

from .drift import validate_baseline
from .profile import load_contract
from .schema import validate_quality, validate_schema

BaselineInput = Union[str, Path, Mapping[str, Any]]


def _load_baseline(baseline: BaselineInput) -> Tuple[Dict[str, Any], Optional[str]]:
    if isinstance(baseline, Mapping):
        baseline_obj = dict(baseline)
        columns = baseline_obj.get("columns")
        if not isinstance(columns, Mapping) or not columns:
            raise ValueError("内联基线契约缺少 columns 映射")
        return baseline_obj, None
    obj = load_contract(baseline)
    return obj, str(baseline)


def build_validation_report(
    cfg: object,
    frame: object,
    baseline_path: Optional[BaselineInput],
    thresholds: Optional[dict] = None,
    strict_new_columns: bool = False,
) -> dict:
    assert hasattr(cfg, "schema") and hasattr(cfg, "value_columns") and hasattr(cfg, "quality")
    config_obj: Any = cfg
    df: Any = frame
    schema_report = validate_schema(
        df,
        required_columns=config_obj.schema.get("required", []) or [],
        numeric_columns=config_obj.schema.get("numeric", []) or config_obj.value_columns,
    )
    schema_errors = list(schema_report["errors"])
    schema_warnings = list(schema_report["warnings"])
    schema_ok = bool(schema_report["ok"])
    drift_report = None
    baseline_label: Optional[str] = None
    if baseline_path:
        baseline_obj, baseline_label = _load_baseline(baseline_path)
        baseline_result = validate_baseline(
            df,
            baseline_obj,
            thresholds=thresholds,
            strict_new_columns=strict_new_columns,
        )
        for error in baseline_result["schema"]["errors"]:
            if error not in schema_errors:
                schema_errors.append(error)
        for warning in baseline_result["schema"]["warnings"]:
            if warning not in schema_warnings:
                schema_warnings.append(warning)
        schema_ok = schema_ok and bool(baseline_result["schema"]["ok"])
        drift_report = baseline_result

    quality_report: Optional[dict] = None
    quality_ok = True
    if config_obj.quality:
        quality_report = validate_quality(df, config_obj.quality)
        quality_ok = bool(quality_report["ok"])

    drift_ok = True if drift_report is None else bool(drift_report["drift"]["ok"])
    overall = schema_ok and quality_ok and drift_ok
    combined_errors = list(schema_errors)
    combined_warnings = list(schema_warnings)
    if drift_report is not None:
        for column, item in drift_report["drift"]["columns"].items():
            if item.get("status") == "fail":
                for reason in item.get("reasons", []):
                    combined_errors.append(f"{column}: {reason}")
            elif item.get("status") == "warn":
                combined_warnings.append(
                    f"{column}: PSI={item.get('psi', 0.0)} KS={item.get('ks', 0.0)} "
                    f"JS={item.get('js', 0.0)}"
                )
    if quality_report is not None and not quality_report["ok"]:
        combined_errors.extend(quality_report.get("failures", []))

    report: Dict[str, Any] = {
        "ok": overall,
        "rows": int(schema_report["rows"]),
        "columns": list(schema_report["columns"]),
        "schema": {"ok": schema_ok, "errors": schema_errors, "warnings": schema_warnings},
        "quality": (
            {
                "ok": bool(quality_report["ok"]),
                "failures": list(quality_report.get("failures", [])),
                "details": quality_report.get("details", {}),
            }
            if quality_report is not None
            else None
        ),
        "drift": (
            {
                "ok": drift_report["drift"]["ok"],
                "status": drift_report["drift"]["status"],
                "columns": drift_report["drift"]["columns"],
                "summary": drift_report["drift"]["summary"],
                "baseline": baseline_label if baseline_label is not None else "inline",
                "thresholds": drift_report["thresholds"],
            }
            if drift_report is not None
            else None
        ),
        "baseline": baseline_label if baseline_label is not None else ("inline" if baseline_path else None),
        "errors": combined_errors,
        "warnings": combined_warnings,
    }
    return report
