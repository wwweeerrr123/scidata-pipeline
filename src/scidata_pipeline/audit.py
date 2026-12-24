"""只读审计输出：把一次真实运行的 summary / manifest / validate 产物整理成
稳定的只读审计快照（``schema: scidata-audit/v1``）。

设计约束：

* **只读**：只读文件、只整理字段与派生比例，不修改任何数据、不重新清洗、
  不调用任何模型；所有"清洗效果"都以配置驱动的既有产物为准。
* **轻量**：只用标准库 + json，不回读 CSV，不改变默认清洗语义。
* **可对齐**：DSH 插件侧的 ``/scidata-audit`` 命令按同一份字段规范生成快照，
  两边用 ``schema`` 字段互相校验（见 ``dsh-plugin/bench/audit-parity.mjs``）。
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Dict, List, Mapping, Optional, Sequence

from .manifest import sha256_file

AUDIT_SCHEMA = "scidata-audit/v1"


def _as_mapping(value: Any) -> Mapping[str, Any]:
    return value if isinstance(value, Mapping) else {}


def _read_json(path: Optional[Path]) -> Optional[Dict[str, Any]]:
    """读取 JSON 文件；路径为空、不存在或内容不是对象时返回 None。"""
    if path is None:
        return None
    try:
        raw = Path(path).read_text(encoding="utf-8")
    except OSError:
        return None
    try:
        data = json.loads(raw)
    except ValueError:
        return None
    return data if isinstance(data, dict) else None


def _ratio(part: float, whole: float) -> float:
    if not whole:
        return 0.0
    return round(float(part) / float(whole), 6)


def _fill_counts(cleaning: Mapping[str, Any]) -> Dict[str, int]:
    filled = _as_mapping(cleaning.get("filled"))
    out: Dict[str, int] = {}
    for name, count in filled.items():
        try:
            out[str(name)] = int(count)
        except (TypeError, ValueError):
            out[str(name)] = 0
    return out


def _clip_details(cleaning: Mapping[str, Any]) -> Dict[str, Dict[str, Any]]:
    clip = _as_mapping(cleaning.get("clip"))
    out: Dict[str, Dict[str, Any]] = {}
    for name, item in clip.items():
        info = _as_mapping(item)
        try:
            clipped = int(info.get("clipped") or 0)
        except (TypeError, ValueError):
            clipped = 0
        out[str(name)] = {
            "clipped": clipped,
            "low": info.get("low"),
            "high": info.get("high"),
            "method": info.get("method"),
        }
    return out


def _gate_ok(value: Any, default: bool) -> bool:
    if value is None:
        return default
    if isinstance(value, Mapping):
        return bool(value.get("ok", default))
    return bool(value)


def audit_gates(validation: Optional[Mapping[str, Any]]) -> Dict[str, str]:
    """把 validate 报告的三个门禁折成 OK/FAIL；没有 validate 时整体为 UNKNOWN。"""
    if not isinstance(validation, Mapping) or not validation:
        return {"schema": "UNKNOWN", "quality": "UNKNOWN", "drift": "UNKNOWN", "overall": "UNKNOWN"}
    schema_ok = _gate_ok(validation.get("schema"), True)
    drift_obj = validation.get("drift")
    drift_ok = True if drift_obj is None else _gate_ok(drift_obj, True)
    quality_ok = _gate_ok(validation.get("quality"), True)
    overall = bool(validation.get("ok", schema_ok and drift_ok and quality_ok)) and schema_ok and drift_ok and quality_ok
    return {
        "schema": "OK" if schema_ok else "FAIL",
        "quality": "OK" if quality_ok else "FAIL",
        "drift": "OK" if drift_ok else "FAIL",
        "overall": "PASS" if overall else "FAIL",
    }


def _drift_columns(validation: Optional[Mapping[str, Any]]) -> List[Dict[str, Any]]:
    if not isinstance(validation, Mapping):
        return []
    drift = _as_mapping(validation.get("drift"))
    columns = _as_mapping(drift.get("columns"))
    out: List[Dict[str, Any]] = []
    for name in sorted(columns):
        item = _as_mapping(columns[name])
        reasons = item.get("reasons")
        out.append(
            {
                "name": str(name),
                "type": str(item.get("type") or "unknown"),
                "count": item.get("count"),
                "missingRatio": item.get("missing_ratio"),
                "psi": item.get("psi"),
                "ks": item.get("ks"),
                "js": item.get("js"),
                "status": str(item.get("status") or "ok"),
                "reasons": [str(reason) for reason in reasons] if isinstance(reasons, Sequence) and not isinstance(reasons, str) else [],
            }
        )
    return out


def build_audit(
    summary: Optional[Mapping[str, Any]] = None,
    manifest: Optional[Mapping[str, Any]] = None,
    validation: Optional[Mapping[str, Any]] = None,
    *,
    contract_sha256: Optional[str] = None,
) -> Dict[str, Any]:
    """把 summary / manifest / validation 整理成只读审计快照。

    三个入参都可以缺省：缺省的字段输出 ``None`` 或空列表，绝不臆造数值。
    """
    from . import __version__

    summary_obj: Mapping[str, Any] = summary if isinstance(summary, Mapping) else {}
    manifest_obj: Mapping[str, Any] = manifest if isinstance(manifest, Mapping) else {}
    validation_obj: Optional[Mapping[str, Any]] = validation if isinstance(validation, Mapping) else None

    cleaning_src = _as_mapping(summary_obj.get("cleaning")) or _as_mapping(manifest_obj.get("cleaning"))
    fill = _fill_counts(cleaning_src)
    clip = _clip_details(cleaning_src)
    filled_total = sum(fill.values())
    clipped_total = sum(item["clipped"] for item in clip.values())
    rows_in = int(cleaning_src.get("rows_in") or 0)
    rows_out = int(cleaning_src.get("rows_out") or 0)
    rows_dropped = int(cleaning_src.get("rows_dropped") or 0)
    samples = summary_obj.get("samples")
    if samples is None:
        samples = rows_out or rows_in
    samples = int(samples)

    columns = _drift_columns(validation_obj)
    for column in columns:
        column["filled"] = fill.get(column["name"], 0)
        column["clipped"] = clip.get(column["name"], {}).get("clipped", 0)

    inputs = manifest_obj.get("inputs")
    first_input: Mapping[str, Any] = {}
    if isinstance(inputs, Sequence) and not isinstance(inputs, str) and inputs:
        candidate = inputs[0]
        if isinstance(candidate, Mapping):
            first_input = candidate

    manifest_cleaning = _as_mapping(manifest_obj.get("cleaning")) or cleaning_src
    gates = audit_gates(validation_obj)
    drift_summary = _as_mapping(_as_mapping(validation_obj).get("drift")).get("summary") if validation_obj else None
    drift_summary_map = _as_mapping(drift_summary)

    metrics: Dict[str, Any] = {}
    for name, stats in _as_mapping(summary_obj.get("metrics")).items():
        stats_map = _as_mapping(stats)
        metrics[str(name)] = {
            "count": stats_map.get("count"),
            "mean": stats_map.get("mean"),
            "std": stats_map.get("std"),
            "min": stats_map.get("min"),
            "max": stats_map.get("max"),
        }

    groups_src = _as_mapping(summary_obj.get("groups"))
    id_columns_src = groups_src.get("id_columns")
    id_columns = (
        [str(name) for name in id_columns_src]
        if isinstance(id_columns_src, Sequence) and not isinstance(id_columns_src, str)
        else []
    )
    group_unique = {str(name): groups_src[name] for name in sorted(groups_src) if name != "id_columns"}

    return {
        "schema": AUDIT_SCHEMA,
        "readonly": True,
        "available": bool(summary_obj or manifest_obj or validation_obj),
        "generatedAt": manifest_obj.get("generated_at")
        or (validation_obj.get("generated_at") if validation_obj else None),
        "tool": manifest_obj.get("tool") or "scidata-pipeline",
        "version": manifest_obj.get("version") or __version__,
        "rows": samples,
        "cleaning": {
            "rowsIn": rows_in,
            "rowsOut": rows_out,
            "rowsDropped": rows_dropped,
            "missingCells": filled_total,
            "missingRate": _ratio(filled_total, rows_in),
            "retainedRatio": _ratio(rows_out, rows_in),
            "filled": filled_total,
            "clipped": clipped_total,
            "fillStrategy": manifest_cleaning.get("fill_strategy"),
            "outlierMethod": manifest_cleaning.get("outlier_method"),
            "fill": fill,
            "clip": clip,
        },
        "columns": columns,
        "gates": gates,
        "drift": {
            "checked": int(drift_summary_map.get("checked") or len(columns)),
            "passed": int(drift_summary_map.get("passed") or 0),
            "warned": int(drift_summary_map.get("warned") or 0),
            "failed": int(drift_summary_map.get("failed") or 0),
            "maxPsi": drift_summary_map.get("max_psi"),
        },
        "fingerprint": manifest_obj.get("fingerprint"),
        "input": {
            "name": first_input.get("name"),
            "sha256": first_input.get("sha256"),
            "bytes": first_input.get("bytes"),
        },
        "contract": {"sha256": contract_sha256},
        "runtime": {
            "python": _as_mapping(manifest_obj.get("runtime")).get("python"),
            "pandas": _as_mapping(manifest_obj.get("runtime")).get("pandas"),
            "platform": _as_mapping(manifest_obj.get("runtime")).get("platform"),
        },
        "git": {
            "commit": _as_mapping(manifest_obj.get("git")).get("commit"),
            "dirty": _as_mapping(manifest_obj.get("git")).get("dirty"),
        },
        "summary": {
            "samples": samples,
            "primaryMetric": summary_obj.get("primary_metric"),
            "mean": summary_obj.get("mean"),
            "std": summary_obj.get("std"),
            "metrics": metrics,
            "groups": {
                "idColumns": id_columns,
                "unique": group_unique,
            },
            "cost": {
                "count": _as_mapping(summary_obj.get("cost_ms")).get("count"),
                "mean": _as_mapping(summary_obj.get("cost_ms")).get("mean"),
                "p50": _as_mapping(summary_obj.get("cost_ms")).get("p50"),
                "max": _as_mapping(summary_obj.get("cost_ms")).get("max"),
                "total": _as_mapping(summary_obj.get("cost_ms")).get("total"),
            },
        },
    }


def load_audit_files(
    summary_path: Optional[str] = None,
    manifest_path: Optional[str] = None,
    validation_path: Optional[str] = None,
    contract_path: Optional[str] = None,
) -> Dict[str, Any]:
    """从给定产物路径组装只读审计快照；只读文件，不写任何东西。"""
    contract_sha: Optional[str] = None
    if contract_path:
        contract_file = Path(contract_path)
        if contract_file.is_file():
            contract_sha = "sha256:" + sha256_file(contract_file)
    audit = build_audit(
        _read_json(Path(summary_path) if summary_path else None),
        _read_json(Path(manifest_path) if manifest_path else None),
        _read_json(Path(validation_path) if validation_path else None),
        contract_sha256=contract_sha,
    )
    if not audit["available"]:
        audit["reason"] = "summary / manifest / validation 产物均不存在或不可读"
    return audit


def format_audit_text(audit: Mapping[str, Any]) -> str:
    """把只读审计快照渲染成几行纯文本（CLI 与日志用）。"""
    cleaning = _as_mapping(audit.get("cleaning"))
    gates = _as_mapping(audit.get("gates"))
    drift = _as_mapping(audit.get("drift"))
    lines = [
        f"[audit] schema={audit.get('schema')} readonly=true version={audit.get('version')}",
        (
            "[audit] 样本数={rows} 行数 {rows_in}->{rows_out} 丢弃={dropped} 填充={filled} 截断={clipped} "
            "缺失率={missing} 保留率={retained}".format(
                rows=audit.get("rows"),
                rows_in=cleaning.get("rowsIn"),
                rows_out=cleaning.get("rowsOut"),
                dropped=cleaning.get("rowsDropped"),
                filled=cleaning.get("filled"),
                clipped=cleaning.get("clipped"),
                missing=f"{float(cleaning.get('missingRate') or 0) * 100:.2f}%",
                retained=f"{float(cleaning.get('retainedRatio') or 0) * 100:.1f}%",
            )
        ),
        (
            "[audit] gates: schema={schema} quality={quality} drift={drift} overall={overall} "
            "columns={checked} failed={failed} max_psi={max_psi}".format(
                schema=gates.get("schema"),
                quality=gates.get("quality"),
                drift=gates.get("drift"),
                overall=gates.get("overall"),
                checked=drift.get("checked"),
                failed=drift.get("failed"),
                max_psi=drift.get("maxPsi"),
            )
        ),
        f"[audit] fingerprint={audit.get('fingerprint')} input_sha256={_as_mapping(audit.get('input')).get('sha256')}",
        f"[audit] contract={_as_mapping(audit.get('contract')).get('sha256')}",
    ]
    return "\n".join(lines)