"""面向 Notebook / 独立脚本的稳定 Python API（``scidata-api/v1``）。

v1.1.0 新增 4 个可导入入口：

* ``profile(source, config=None, ...)``：只读画像，生成契约字典（不写文件，除非显式 output）。
* ``validate(source, config=None, baseline=..., ...)``：只读校验（schema / 质量 / 漂移）。
* ``audit(source=None, config=None, ..., summary_path=..., manifest_path=...)``：
  只读审计快照，既可直接审计数据源，也可整理已落盘的 summary / manifest / validation 产物。
* ``run(config, ...)``：唯一会执行清洗的显式入口，必须传入配置（YAML 路径、
  ``PipelineConfig`` 或映射）；返回 summary、审计字段、manifest/SHA-256 指纹与规则快照，
  执行前后校验原始输入 SHA-256，绝不隐式修改原始文件。

所有返回对象都是可 ``json.dumps`` 的结构化字典；只读入口默认不写任何文件。
"""

from __future__ import annotations

import copy
import hashlib
import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, Mapping, Optional, Tuple, Union

import pandas as pd

from .audit import build_audit, load_audit_files
from .config import PipelineConfig, config_from_mapping, load_config
from .io import detect_format, read_table, write_json
from .manifest import build_manifest, sha256_file
from .pipeline import run as _pipeline_run
from .profile import build_contract, write_contract
from .validation import build_validation_report

API_SCHEMA = "scidata-api/v1"

ConfigInput = Union[str, Path, PipelineConfig, Mapping[str, Any]]
SourceInput = Union[str, Path, pd.DataFrame]


def _jsonable(value: Any) -> Any:
    if isinstance(value, Path):
        return str(value)
    if isinstance(value, Mapping):
        return {str(key): _jsonable(item) for key, item in value.items()}
    if isinstance(value, (list, tuple, set)):
        return [_jsonable(item) for item in value]
    if isinstance(value, (str, int, float, bool)) or value is None:
        return value
    return str(value)


def _utc_now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _rules_snapshot(cfg: PipelineConfig) -> Dict[str, Any]:
    fill_strategy: Any = cfg.fill_strategy
    if isinstance(fill_strategy, Mapping):
        fill_strategy = {str(key): str(val) for key, val in fill_strategy.items()}
    return {
        "value_columns": list(cfg.value_columns),
        "cost_column": cfg.cost_column,
        "id_columns": list(cfg.id_columns),
        "fill_strategy": fill_strategy,
        "fill_value": cfg.fill_value,
        "outlier_method": cfg.outlier_method,
        "outlier_chain": list(cfg.outlier_chain),
        "iqr_k": cfg.iqr_k,
        "mad_k": cfg.mad_k,
        "zscore_k": cfg.zscore_k,
        "percentile": [float(cfg.percentile[0]), float(cfg.percentile[1])],
        "chunksize": cfg.chunksize,
        "schema": _jsonable(cfg.schema),
        "quality": _jsonable(cfg.quality),
        "plugins": list(cfg.plugins),
        "format": cfg.raw.get("format") if isinstance(cfg.raw, Mapping) else None,
    }


def rules_snapshot(config: ConfigInput) -> Dict[str, Any]:
    """返回规范化清洗规则快照（供报告或其他工具复用）。"""
    cfg = _prepare_config(config)
    return _rules_snapshot(cfg)


def _resolve_api_path(cfg: PipelineConfig, path_like: Union[str, Path], base_dir: Optional[Path]) -> Path:
    raw = Path(str(path_like)).expanduser()
    if raw.is_absolute():
        return raw
    if cfg.source_path is not None:
        return cfg.resolve(str(path_like), cfg.source_path)
    base = Path.cwd() if base_dir is None else Path(base_dir).expanduser()
    return (base / raw).resolve()


def _prepare_config(
    config: ConfigInput,
    base_dir: Optional[Union[str, Path]] = None,
    *,
    source: Optional[Union[str, Path]] = None,
) -> PipelineConfig:
    base = Path(base_dir).expanduser() if base_dir is not None else None
    if isinstance(config, PipelineConfig):
        cfg = copy.deepcopy(config)
    elif isinstance(config, Mapping):
        cfg = config_from_mapping(config)
    elif isinstance(config, (str, Path)):
        cfg = load_config(config)
    else:
        raise TypeError(f"配置必须是 YAML 路径、PipelineConfig 或映射，实际是 {type(config).__name__}")

    cfg.input = str(_resolve_api_path(cfg, cfg.input, base))
    for attr in (
        "output_cleaned",
        "output_summary",
        "output_report",
        "output_html",
        "output_manifest",
    ):
        value = getattr(cfg, attr)
        if value:
            setattr(cfg, attr, str(_resolve_api_path(cfg, value, base)))

    if source is not None:
        src = Path(source).expanduser()
        if not src.is_absolute():
            src = ((base if base is not None else Path.cwd()) / src).resolve()
        cfg.input = str(src)
    return cfg


def _default_readonly_config(source_path: Path) -> PipelineConfig:
    return config_from_mapping({"input": str(source_path)})


def _load_frame(source: Optional[SourceInput], cfg: PipelineConfig) -> Tuple[pd.DataFrame, Optional[Dict[str, Any]]]:
    if isinstance(source, pd.DataFrame):
        return source, None
    input_path = Path(cfg.input)
    if not input_path.is_file():
        raise FileNotFoundError(f"输入数据不存在: {input_path}")
    frame = read_table(input_path, chunksize=None)
    if not isinstance(frame, pd.DataFrame):
        raise TypeError("读取完整数据失败：read_table 未返回 DataFrame")
    return frame, _input_info(input_path)


def _input_info(path: Path) -> Dict[str, Any]:
    return {
        "path": str(path),
        "name": path.name,
        "format": detect_format(path),
        "sha256": sha256_file(path),
        "bytes": path.stat().st_size,
    }


def _dataset_summary(frame: pd.DataFrame, cfg: Optional[PipelineConfig] = None) -> Dict[str, Any]:
    rows = len(frame)
    missing_by_col = {str(col): int(frame[col].isna().sum()) for col in frame.columns}
    missing_cells = int(sum(missing_by_col.values()))
    types: Dict[str, str] = {}
    for col in frame.columns:
        series = frame[col]
        if pd.api.types.is_bool_dtype(series):
            types[str(col)] = "boolean"
        elif pd.api.types.is_numeric_dtype(series):
            types[str(col)] = "numeric"
        else:
            types[str(col)] = "string"
    summary: Dict[str, Any] = {
        "rows": rows,
        "columns": len(frame.columns),
        "columnNames": [str(col) for col in frame.columns],
        "missingCells": missing_cells,
        "missingRate": round(missing_cells / (rows * len(frame.columns)), 6) if rows and len(frame.columns) else 0.0,
        "missingByColumn": missing_by_col,
        "columnTypes": types,
    }
    if cfg is not None:
        summary["valueColumns"] = list(cfg.value_columns)
        summary["costColumn"] = cfg.cost_column
    return summary


def _readonly_manifest(
    cfg: PipelineConfig,
    input_info: Optional[Dict[str, Any]],
    operation: str,
    extra: Optional[Mapping[str, Any]] = None,
) -> Dict[str, Any]:
    inputs: list[Path] = []
    if input_info is not None:
        inputs = [Path(str(input_info["path"]))]
    extra_payload: Dict[str, Any] = {"operation": operation, "readonly": True}
    if extra:
        extra_payload.update(_jsonable(dict(extra)))
    return build_manifest(
        inputs=inputs,
        config=cfg.raw,
        config_path=cfg.source_path,
        cleaning=None,
        extra=extra_payload,
    )


def _readonly_audit(
    frame: pd.DataFrame,
    cfg: PipelineConfig,
    manifest: Mapping[str, Any],
    validation: Optional[Mapping[str, Any]] = None,
    contract_sha256: Optional[str] = None,
) -> Dict[str, Any]:
    rows = len(frame)
    missing = {str(col): int(frame[col].isna().sum()) for col in frame.columns}
    summary = {
        "samples": rows,
        "cleaning": {
            "rows_in": rows,
            "rows_out": rows,
            "rows_dropped": 0,
            "fill_strategy": cfg.fill_strategy,
            "outlier_method": cfg.outlier_method,
            "filled": missing,
            "clip": {},
        },
        "metrics": {},
    }
    audit = build_audit(summary, manifest, validation, contract_sha256=contract_sha256)
    audit["source"] = "dataset-readonly"
    return audit


def _baseline_parts(
    baseline: Optional[Union[str, Path, Mapping[str, Any]]], base_dir: Optional[Path] = None
) -> Tuple[Optional[Union[str, Path, Mapping[str, Any]]], Optional[str]]:
    """返回传给 build_validation_report 的 baseline 以及审计用 SHA-256。"""
    if baseline is None:
        return None, None
    if isinstance(baseline, Mapping):
        contract = dict(baseline)
        encoded = json.dumps(_jsonable(contract), sort_keys=True, ensure_ascii=False, separators=(",", ":"))
        digest = "sha256:" + hashlib.sha256(encoded.encode("utf-8")).hexdigest()
        return contract, digest
    path = Path(str(baseline)).expanduser()
    if not path.is_absolute():
        path = ((base_dir if base_dir is not None else Path.cwd()) / path).resolve()
    if not path.is_file():
        raise FileNotFoundError(f"基线契约文件不存在: {path}")
    return str(path), "sha256:" + sha256_file(path)


def _envelope(
    operation: str,
    cfg: PipelineConfig,
    *,
    readonly: bool,
    input_info: Optional[Mapping[str, Any]],
    summary: Mapping[str, Any],
    audit: Mapping[str, Any],
    manifest: Optional[Mapping[str, Any]],
    fingerprint: Optional[str],
    artifacts: Optional[Mapping[str, Any]] = None,
    extra: Optional[Mapping[str, Any]] = None,
) -> Dict[str, Any]:
    rules = _rules_snapshot(cfg)
    from . import __version__

    payload: Dict[str, Any] = {
        "schema": API_SCHEMA,
        "operation": operation,
        "readonly": readonly,
        "version": __version__,
        "generatedAt": _utc_now(),
        "input": _jsonable(dict(input_info)) if input_info is not None else None,
        "config": _jsonable(cfg.raw),
        "rules": rules,
        "cleaning_rules": copy.deepcopy(rules),
        "summary": _jsonable(dict(summary)),
        "audit": _jsonable(dict(audit)),
        "gates": _jsonable(dict(audit.get("gates") or {})),
        "manifest": _jsonable(dict(manifest)) if manifest is not None else None,
        "fingerprint": fingerprint,
    }
    if artifacts is not None:
        payload["paths"] = _jsonable(dict(artifacts))
        payload["artifacts"] = _jsonable(dict(artifacts))
    if extra:
        payload.update(_jsonable(dict(extra)))
    return payload


def profile(
    source: Optional[SourceInput] = None,
    config: Optional[ConfigInput] = None,
    thresholds: Optional[Mapping[str, float]] = None,
    *,
    output: Optional[Union[str, Path]] = None,
    base_dir: Optional[Union[str, Path]] = None,
) -> Dict[str, Any]:
    """只读画像并返回契约（``contract``）及结构化审计字段；默认不写任何文件。"""
    if source is None and config is None:
        raise TypeError("profile() 需要提供 source 或 config")
    base = Path(base_dir).expanduser() if base_dir is not None else None
    if source is not None and isinstance(source, (str, Path)):
        source_path = Path(source).expanduser()
        if not source_path.is_absolute():
            source_path = ((base if base is not None else Path.cwd()) / source_path).resolve()
    else:
        source_path = None
    if config is not None:
        cfg = _prepare_config(config, base, source=source_path)
    elif isinstance(source, pd.DataFrame):
        cfg = _default_readonly_config(Path("<memory>"))
    else:
        assert source_path is not None
        cfg = _default_readonly_config(source_path)

    if isinstance(source, pd.DataFrame):
        frame = source
        input_info: Optional[Dict[str, Any]] = None
    else:
        frame, input_info = _load_frame(None, cfg)

    contract = build_contract(
        frame,
        source=input_info["name"] if input_info else None,
        thresholds=thresholds,
    )
    manifest = _readonly_manifest(cfg, input_info, "profile", {"thresholds": contract.get("thresholds")})
    audit = _readonly_audit(frame, cfg, manifest, None, None)
    summary = _dataset_summary(frame, cfg)
    summary["columnTypes"] = {str(name): info.get("type") for name, info in contract["columns"].items()}

    if output is not None:
        write_contract(contract, output)

    result = _envelope(
        "profile",
        cfg,
        readonly=True,
        input_info=input_info,
        summary=summary,
        audit=audit,
        manifest=manifest,
        fingerprint=manifest.get("fingerprint"),
        extra={"contract": contract, "ok": True},
    )
    if output is not None:
        result["output"] = str(Path(output).expanduser())
    return result


def validate(
    source: Optional[SourceInput] = None,
    config: Optional[ConfigInput] = None,
    baseline: Optional[Union[str, Path, Mapping[str, Any]]] = None,
    thresholds: Optional[Mapping[str, float]] = None,
    strict_new_columns: bool = False,
    *,
    output: Optional[Union[str, Path]] = None,
    base_dir: Optional[Union[str, Path]] = None,
) -> Dict[str, Any]:
    """只读校验（schema / 质量规则 / 基线漂移），返回 ``validation`` 报告与审计字段。"""
    if source is None and config is None:
        raise TypeError("validate() 需要提供 source 或 config")
    base = Path(base_dir).expanduser() if base_dir is not None else None
    source_path: Optional[Path] = None
    if source is not None and isinstance(source, (str, Path)):
        source_path = Path(source).expanduser()
        if not source_path.is_absolute():
            source_path = ((base if base is not None else Path.cwd()) / source_path).resolve()
    if config is not None:
        cfg = _prepare_config(config, base, source=source_path)
    elif isinstance(source, pd.DataFrame):
        cfg = _default_readonly_config(Path("<memory>"))
    else:
        assert source_path is not None
        cfg = _default_readonly_config(source_path)

    if isinstance(source, pd.DataFrame):
        frame = source
        input_info: Optional[Dict[str, Any]] = None
    else:
        frame, input_info = _load_frame(None, cfg)

    baseline_arg, contract_sha = _baseline_parts(baseline, base)
    report = build_validation_report(
        cfg,
        frame,
        baseline_arg,
        thresholds=dict(thresholds) if thresholds else None,
        strict_new_columns=strict_new_columns,
    )
    manifest = _readonly_manifest(
        cfg,
        input_info,
        "validate",
        {
            "baseline": report.get("baseline"),
            "strict_new_columns": strict_new_columns,
            "thresholds": thresholds or {},
        },
    )
    audit = _readonly_audit(frame, cfg, manifest, report, contract_sha)
    summary = _dataset_summary(frame, cfg)
    summary["validationOk"] = bool(report["ok"])

    if output is not None:
        write_json(report, Path(output).expanduser())

    result = _envelope(
        "validate",
        cfg,
        readonly=True,
        input_info=input_info,
        summary=summary,
        audit=audit,
        manifest=manifest,
        fingerprint=manifest.get("fingerprint"),
        extra={"ok": bool(report["ok"]), "validation": report, "baselineSha256": contract_sha},
    )
    if output is not None:
        result["output"] = str(Path(output).expanduser())
    return result


def _read_json_file(path: Optional[Union[str, Path]]) -> Optional[Dict[str, Any]]:
    if path is None:
        return None
    try:
        parsed = json.loads(Path(path).expanduser().read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    return parsed if isinstance(parsed, dict) else None


def _rules_from_artifact(manifest_payload: Optional[Mapping[str, Any]]) -> Optional[Dict[str, Any]]:
    if not isinstance(manifest_payload, Mapping):
        return None
    raw = manifest_payload.get("config")
    if not isinstance(raw, Mapping):
        return None
    payload = dict(raw)
    if "input" not in payload:
        payload["input"] = "<artifact>"
    try:
        return _rules_snapshot(config_from_mapping(payload))
    except Exception:
        return _jsonable(dict(raw))


def audit(
    source: Optional[SourceInput] = None,
    config: Optional[ConfigInput] = None,
    baseline: Optional[Union[str, Path, Mapping[str, Any]]] = None,
    thresholds: Optional[Mapping[str, float]] = None,
    strict_new_columns: bool = False,
    *,
    summary_path: Optional[Union[str, Path]] = None,
    manifest_path: Optional[Union[str, Path]] = None,
    validation_path: Optional[Union[str, Path]] = None,
    contract_path: Optional[Union[str, Path]] = None,
    output: Optional[Union[str, Path]] = None,
    base_dir: Optional[Union[str, Path]] = None,
) -> Dict[str, Any]:
    """只读审计。

    两种用法二选一：
    1. 传入 ``source`` / ``config``：直接读取数据源生成只读审计（不写文件、不清洗）；
    2. 只传 ``summary_path`` / ``manifest_path`` / ``validation_path`` / ``contract_path``：
       整理既有运行产物（等价于 ``load_audit_files`` 的结构化封装）。
    """
    artifact_mode = any(arg is not None for arg in (summary_path, manifest_path, validation_path, contract_path))
    if artifact_mode and source is not None:
        raise ValueError("audit() 不能同时传入 source 与 summary_path/manifest_path/validation_path/contract_path")
    if not artifact_mode and source is None and config is None:
        raise TypeError("audit() 需要 source/config 或至少一个 *_path 产物路径")

    if artifact_mode:
        snapshot = load_audit_files(
            summary_path=str(summary_path) if summary_path is not None else None,
            manifest_path=str(manifest_path) if manifest_path is not None else None,
            validation_path=str(validation_path) if validation_path is not None else None,
            contract_path=str(contract_path) if contract_path is not None else None,
        )
        if output is not None:
            write_json(snapshot, Path(output).expanduser())
        manifest_payload = _read_json_file(manifest_path)
        validation_payload = _read_json_file(validation_path)
        rules = _rules_from_artifact(manifest_payload)
        from . import __version__

        result: Dict[str, Any] = {
            "schema": API_SCHEMA,
            "operation": "audit",
            "readonly": True,
            "version": __version__,
            "generatedAt": _utc_now(),
            "available": bool(snapshot.get("available")),
            "ok": bool(snapshot.get("available")),
            "input": _jsonable(snapshot.get("input")),
            "config": _jsonable(manifest_payload.get("config")) if isinstance(manifest_payload, Mapping) else None,
            "rules": rules,
            "cleaning_rules": copy.deepcopy(rules),
            "summary": _jsonable(snapshot.get("summary") or {"rows": snapshot.get("rows", 0), "samples": snapshot.get("rows", 0)}),
            "audit": _jsonable(snapshot),
            "gates": _jsonable(snapshot.get("gates") or {}),
            "manifest": _jsonable(manifest_payload),
            "fingerprint": snapshot.get("fingerprint"),
            "validation": _jsonable(validation_payload),
        }
        if output is not None:
            result["output"] = str(Path(output).expanduser())
        return result

    base = Path(base_dir).expanduser() if base_dir is not None else None
    source_path: Optional[Path] = None
    if source is not None and isinstance(source, (str, Path)):
        source_path = Path(source).expanduser()
        if not source_path.is_absolute():
            source_path = ((base if base is not None else Path.cwd()) / source_path).resolve()
    if config is not None:
        cfg = _prepare_config(config, base, source=source_path)
        config_explicit = True
    elif isinstance(source, pd.DataFrame):
        cfg = _default_readonly_config(Path("<memory>"))
        config_explicit = False
    else:
        assert source_path is not None
        cfg = _default_readonly_config(source_path)
        config_explicit = False

    if isinstance(source, pd.DataFrame):
        frame = source
        input_info: Optional[Dict[str, Any]] = None
    else:
        frame, input_info = _load_frame(None, cfg)

    validation_report: Optional[Dict[str, Any]] = None
    contract_sha: Optional[str] = None
    if config_explicit or baseline is not None:
        baseline_arg, contract_sha = _baseline_parts(baseline, base)
        validation_report = build_validation_report(
            cfg,
            frame,
            baseline_arg,
            thresholds=dict(thresholds) if thresholds else None,
            strict_new_columns=strict_new_columns,
        )

    manifest = _readonly_manifest(
        cfg,
        input_info,
        "audit",
        {
            "baseline": validation_report.get("baseline") if validation_report else None,
            "strict_new_columns": strict_new_columns,
        },
    )
    audit_snapshot = _readonly_audit(frame, cfg, manifest, validation_report, contract_sha)
    summary = _dataset_summary(frame, cfg)

    if output is not None:
        write_json(audit_snapshot, Path(output).expanduser())

    result = _envelope(
        "audit",
        cfg,
        readonly=True,
        input_info=input_info,
        summary=summary,
        audit=audit_snapshot,
        manifest=manifest,
        fingerprint=manifest.get("fingerprint"),
        extra={
            "available": bool(audit_snapshot.get("available")),
            "ok": bool(audit_snapshot.get("available")),
            "validation": validation_report,
            "baselineSha256": contract_sha,
        },
    )
    if output is not None:
        result["output"] = str(Path(output).expanduser())
    return result


def _output_name(path_like: str, fallback: str) -> str:
    name = Path(str(path_like)).name
    return name or fallback


def run(
    config: ConfigInput,
    *,
    source: Optional[Union[str, Path]] = None,
    output_dir: Optional[Union[str, Path]] = None,
    write_outputs: bool = True,
    write_cleaned: bool = True,
    quiet: bool = True,
    printer: Optional[Any] = None,
    baseline: Optional[Union[str, Path, Mapping[str, Any]]] = None,
    thresholds: Optional[Mapping[str, float]] = None,
    strict_new_columns: bool = False,
    base_dir: Optional[Union[str, Path]] = None,
) -> Dict[str, Any]:
    """显式配置清洗与汇总（唯一会执行清洗的 API 入口）。

    ``config`` 必须是 YAML 路径、``PipelineConfig`` 或映射，不能缺省；原始输入
    只读：运行前后都会校验 SHA-256，且拒绝任何指向输入文件的输出路径。
    """
    if config is None:
        raise TypeError("run() 需要显式传入配置（YAML 路径、PipelineConfig 或映射）")
    if isinstance(config, Mapping) and output_dir is None:
        # 映射配置未显式指定输出路径时，落到独立的 scidata-output 目录，避免污染当前目录。
        has_outputs = any(
            key in config
            for key in (
                "output_cleaned",
                "output_summary",
                "output_report",
                "output_html",
                "output_manifest",
            )
        )
        if not has_outputs:
            output_dir = Path.cwd() / "scidata-output"
    base = Path(base_dir).expanduser() if base_dir is not None else None
    cfg = _prepare_config(config, base, source=source)

    out_dir: Optional[Path] = None
    if output_dir is not None:
        out_dir = Path(output_dir).expanduser()
        if not out_dir.is_absolute():
            out_dir = ((base if base is not None else Path.cwd()) / out_dir).resolve()
        cfg.output_cleaned = str(out_dir / _output_name(cfg.output_cleaned, "cleaned.csv"))
        cfg.output_summary = str(out_dir / _output_name(cfg.output_summary, "summary.json"))
        if cfg.output_report:
            cfg.output_report = str(out_dir / _output_name(cfg.output_report, "report.md"))
        if cfg.output_html:
            cfg.output_html = str(out_dir / _output_name(cfg.output_html, "report.html"))
        if cfg.output_manifest:
            cfg.output_manifest = str(out_dir / _output_name(cfg.output_manifest, "manifest.json"))
        for key, attr in (
            ("output_cleaned", "output_cleaned"),
            ("output_summary", "output_summary"),
            ("output_report", "output_report"),
            ("output_html", "output_html"),
            ("output_manifest", "output_manifest"),
        ):
            value = getattr(cfg, attr)
            if value:
                cfg.raw[key] = value

    input_path = Path(cfg.input)
    if not input_path.is_file():
        raise FileNotFoundError(f"输入数据不存在: {input_path}")
    before = _input_info(input_path)

    validation_report: Optional[Dict[str, Any]] = None
    contract_sha: Optional[str] = None
    if baseline is not None:
        frame, _ = _load_frame(None, cfg)
        baseline_arg, contract_sha = _baseline_parts(baseline, base)
        validation_report = build_validation_report(
            cfg,
            frame,
            baseline_arg,
            thresholds=dict(thresholds) if thresholds else None,
            strict_new_columns=strict_new_columns,
        )
        if not validation_report["ok"]:
            raise ValueError("基线校验未通过，已拒绝执行清洗: " + "; ".join(validation_report.get("errors", [])))

    outcome = _pipeline_run(
        cfg,
        quiet=quiet,
        printer=printer,
        write_outputs=write_outputs,
        write_cleaned=write_cleaned,
    )
    after_sha = sha256_file(input_path)
    if after_sha != before["sha256"]:
        raise RuntimeError(
            f"原始输入只读保护触发：运行前后 SHA-256 不一致 ({before['sha256']} -> {after_sha})"
        )
    after = {**before, "sha256After": after_sha, "unchanged": True}

    manifest = outcome["manifest"]
    audit_snapshot = build_audit(
        outcome["summary"],
        manifest,
        validation_report,
        contract_sha256=contract_sha,
    )
    artifacts = {
        key: (str(value) if value is not None else None)
        for key, value in outcome["paths"].items()
    }
    result = _envelope(
        "run",
        cfg,
        readonly=False,
        input_info=after,
        summary=outcome["summary"],
        audit=audit_snapshot,
        manifest=manifest,
        fingerprint=manifest.get("fingerprint"),
        artifacts=artifacts,
        extra={
            "ok": True,
            "cleaningExecuted": True,
            "rawUnchanged": True,
            "sha256Before": before["sha256"],
            "sha256After": after_sha,
            "validation": validation_report,
        },
    )
    return result
