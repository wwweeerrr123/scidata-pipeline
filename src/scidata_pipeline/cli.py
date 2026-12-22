"""命令行入口：`scidata <subcommand>` 与 `python -m scidata_pipeline`。

子命令刻意保持少而正交：demo 用内置样例做端到端演示，clean/summarize/report
是同一条流水线的三种"只做一段"的用法，validate 只做检查，benchmark 只做测速。
"""

from __future__ import annotations

import argparse
import json
import sys
import tempfile
import time
from pathlib import Path
from typing import Any, Dict, List, Optional

from . import __version__
from .config import load_config
from .console import ensure_utf8_streams, safe_print
from .drift import validate_baseline
from .io import read_table
from .manifest import runtime_info
from .pipeline import run as run_pipeline
from .profile import build_contract, dump_contract, load_contract, write_contract
from .quality_bench import format_quality_report, run_quality_bench
from .registry import all_fill_methods, loaded_plugins, outlier_methods
from .schema import validate_quality, validate_schema

DEMO_CONFIG_TEMPLATE = """\
# 由 `scidata demo` 自动生成，指向内置样例数据
input: '{input}'
output_cleaned: '{cleaned}'
output_summary: '{summary}'
output_report: '{report}'
output_html: '{html}'
output_manifest: '{manifest}'
value_columns: [value]
cost_column: cost_ms
id_columns: [sim_id, step]
fill_strategy: median
outlier_method: iqr
iqr_k: 1.5
schema:
  required: [sim_id, step, value, cost_ms]
  numeric: [value, cost_ms]
quality:
  min_rows: 1
  max_missing_ratio: 0.2
  value_range:
    value: [0, 100000]
"""


def _sample_csv_text() -> str:
    """内置样例数据（与仓库 examples/sample_raw.csv 内容一致）。"""
    from importlib import resources

    return resources.files("scidata_pipeline").joinpath("data/sample_raw.csv").read_text(encoding="utf-8")


def cmd_version(_: argparse.Namespace) -> int:
    info = runtime_info()
    print(f"scidata-pipeline {__version__}")
    print(f"python {info['python']} | pandas {info['pandas']} | {info['platform']}")
    print(f"fill strategies: {', '.join(all_fill_methods())}")
    print(f"outlier strategies: {', '.join(outlier_methods())}")
    plugins = loaded_plugins()
    if plugins:
        print(f"plugins: {', '.join(plugins)}")
    return 0


def cmd_demo(args: argparse.Namespace) -> int:
    out_dir = Path(args.output_dir).expanduser().resolve()
    out_dir.mkdir(parents=True, exist_ok=True)

    sample = out_dir / "sample_raw.csv"
    sample.write_text(_sample_csv_text(), encoding="utf-8")

    config_path = out_dir / "demo.yaml"
    config_path.write_text(
        DEMO_CONFIG_TEMPLATE.format(
            input=sample,
            cleaned=out_dir / "cleaned.csv",
            summary=out_dir / "summary.json",
            report=out_dir / "report.md",
            html=out_dir / "report.html",
            manifest=out_dir / "manifest.json",
        ),
        encoding="utf-8",
    )

    run_pipeline(config_path)
    print(f"[demo] 产物目录: {out_dir}")
    return 0


def cmd_clean(args: argparse.Namespace) -> int:
    result = run_pipeline(args.config, write_cleaned=True)
    print(f"[clean] 明细已写出: {result['paths']['cleaned']}")
    return 0


def cmd_summarize(args: argparse.Namespace) -> int:
    result = run_pipeline(args.config, write_cleaned=False)
    print(json.dumps(result["summary"], ensure_ascii=False, indent=2))
    return 0


def cmd_profile(args: argparse.Namespace) -> int:
    cfg = load_config(args.config)
    input_path = cfg.resolve(cfg.input, cfg.source_path)
    frame = read_table(input_path, chunksize=None)
    if not hasattr(frame, "columns"):
        raise ValueError("profile 需要一次性读取完整数据")
    table: Any = frame
    contract = build_contract(table, source=input_path.name)
    if args.output:
        target = write_contract(contract, args.output)
        print(f"[profile] 行数={len(table)} 列={len(table.columns)}")
        print(f"[profile] contract 已写出: {target}")
        print(
            "[profile] 门禁阈值: psi_warn={psi_warn} psi_fail={psi_fail} "
            "ks_fail={ks_fail} missing_fail={missing_fail_abs}".format(**contract["thresholds"])
        )
    else:
        print(dump_contract(contract), end="")
    return 0


def _build_validation_report(
    cfg: object,
    frame: object,
    baseline_path: Optional[str],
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
    baseline_obj = None
    if baseline_path:
        baseline_obj = load_contract(baseline_path)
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
                "baseline": str(baseline_path),
                "thresholds": drift_report["thresholds"],
            }
            if drift_report is not None
            else None
        ),
        "baseline": str(baseline_path) if baseline_path else None,
        "errors": combined_errors,
        "warnings": combined_warnings,
    }
    return report


def cmd_validate(args: argparse.Namespace) -> int:
    cfg = load_config(args.config)
    input_path = cfg.resolve(cfg.input, cfg.source_path)
    frame = read_table(input_path, chunksize=None)
    if not hasattr(frame, "columns"):
        raise ValueError("validate 需要一次性读取完整数据")
    overrides = {
        "psi_warn": getattr(args, "psi_warn", None),
        "psi_fail": getattr(args, "psi_fail", None),
        "ks_warn": getattr(args, "ks_warn", None),
        "ks_fail": getattr(args, "ks_fail", None),
        "missing_warn_abs": getattr(args, "missing_warn", None),
        "missing_fail_abs": getattr(args, "missing_fail", None),
    }
    report = _build_validation_report(
        cfg,
        frame,
        getattr(args, "baseline", None),
        thresholds=overrides,
        strict_new_columns=bool(getattr(args, "strict_new_columns", False)),
    )
    report_path = getattr(args, "report", None)
    if report_path:
        Path(report_path).expanduser().write_text(
            json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
        )
    if getattr(args, "json", False):
        print(json.dumps(report, ensure_ascii=False, indent=2))
        return 0 if report["ok"] else 1

    print(f"[validate] 行数={report['rows']} 列={', '.join(report['columns'])}")
    print(f"[validate] schema: {'OK' if report['schema']['ok'] else 'FAIL'}")
    for err in report["schema"]["errors"]:
        print(f"  - {err}")
    for warn in report["schema"]["warnings"]:
        print(f"  ! {warn}")
    if report["quality"] is not None:
        print(f"[validate] quality: {'OK' if report['quality']['ok'] else 'FAIL'}")
        for failure in report["quality"]["failures"]:
            print(f"  - {failure}")
    if report["drift"] is not None:
        drift = report["drift"]
        status = str(drift["status"])
        print(f"[validate] drift: {status}")
        for column, item in drift["columns"].items():
            if item.get("status") == "fail":
                for reason in item.get("reasons", []):
                    print(f"  - {column}: {reason}")
            elif item.get("status") == "warn":
                print(
                    f"  ! {column}: PSI={item.get('psi', 0.0)} KS={item.get('ks', 0.0)} "
                    f"JS={item.get('js', 0.0)}"
                )
    return 0 if report["ok"] else 1


def cmd_quality_bench(args: argparse.Namespace) -> int:
    workdir = getattr(args, "workdir", None)
    report = run_quality_bench(
        rows=int(args.rows),
        seed=int(args.seed),
        output_path=getattr(args, "output", None),
        workdir=workdir,
        run_plugin=not bool(getattr(args, "skip_plugin", False)),
        keep_workdir=bool(workdir),
    )
    if getattr(args, "json", False):
        print(json.dumps(report, ensure_ascii=False, indent=2))
    else:
        print(format_quality_report(report))
        if getattr(args, "output", None):
            print(f"[quality-bench] JSON 已写出: {Path(args.output).expanduser()}")
    core = report.get("consistency", {}).get("core_vs_cli", {})
    plugin = report.get("consistency", {}).get("plugin_vs_cli", {})
    core_ok = bool(core.get("total")) and core.get("matched") == core.get("total")
    plugin_status = plugin.get("status")
    plugin_ok = plugin_status == "skipped" or (
        bool(plugin.get("total")) and plugin.get("matched") == plugin.get("total")
    )
    return 0 if core_ok and plugin_ok else 1


def cmd_report(args: argparse.Namespace) -> int:
    result = run_pipeline(args.config, write_cleaned=False)
    if args.format == "html":
        target = result["paths"]["html"]
    else:
        target = result["paths"]["report"]
    if target is None:
        # 配置里没指定输出路径时，退化成写到当前目录
        suffix = ".html" if args.format == "html" else ".md"
        target = Path.cwd() / f"report{suffix}"
        from .report import render_html, render_markdown

        text = (
            render_html(result["summary"], result["manifest"])
            if args.format == "html"
            else render_markdown(result["summary"], result["manifest"])
        )
        target.write_text(text, encoding="utf-8")
    print(f"[report] 已生成: {target}")
    return 0


def cmd_benchmark(args: argparse.Namespace) -> int:
    rows = int(args.rows)
    chunk = int(args.chunksize)
    with tempfile.TemporaryDirectory() as tmp:
        tmp_dir = Path(tmp)
        raw = tmp_dir / "bench_raw.csv"
        _write_benchmark_data(raw, rows)

        base = (
            f"input: {raw}\n"
            "value_columns: [value]\n"
            "cost_column: cost_ms\n"
            "id_columns: [sim_id]\n"
        )
        cfg_full = tmp_dir / "full.yaml"
        cfg_full.write_text(
            base
            + f"output_cleaned: {tmp_dir / 'full.csv'}\noutput_summary: {tmp_dir / 'full.json'}\n",
            encoding="utf-8",
        )
        cfg_chunk = tmp_dir / "chunk.yaml"
        cfg_chunk.write_text(
            base
            + f"chunksize: {chunk}\n"
            + f"output_cleaned: {tmp_dir / 'chunk.csv'}\noutput_summary: {tmp_dir / 'chunk.json'}\n",
            encoding="utf-8",
        )

        results = []
        for name, cfg in (("single-pass", cfg_full), ("chunked", cfg_chunk)):
            start = time.perf_counter()
            result = run_pipeline(cfg, quiet=True)
            elapsed = time.perf_counter() - start
            results.append((name, elapsed, result["summary"]))

    print(f"[benchmark] rows={rows} chunk={chunk} engine=pandas")
    print(f"{'mode':<14}{'seconds':>10}{'samples':>10}{'mean':>12}{'std':>10}")
    for name, elapsed, summary in results:
        print(
            f"{name:<14}{elapsed:>10.3f}{summary['samples']:>10}"
            f"{summary.get('mean', 0.0):>12.4f}{summary.get('std', 0.0):>10.4f}"
        )
    return 0


def _write_benchmark_data(path: Path, rows: int) -> None:
    import pandas as pd

    frame = pd.DataFrame(
        {
            "sim_id": [f"S{i // 3:05d}" for i in range(rows)],
            "step": [i % 3 + 1 for i in range(rows)],
            "value": [100.0 + (i % 37) * 0.1 for i in range(rows)],
            "cost_ms": [120 + (i % 11) for i in range(rows)],
        }
    )
    if rows > 10:
        frame.loc[3, "value"] = None
        frame.loc[7, "value"] = 9999.0
    frame.to_csv(path, index=False)


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="scidata",
        description="SciData-Pipeline: 科研仿真/实验日志的清洗与批量指标汇总",
    )
    parser.add_argument("--version", action="version", version=f"scidata-pipeline {__version__}")
    sub = parser.add_subparsers(dest="command", required=True)

    p_demo = sub.add_parser("demo", help="用内置样例跑一遍端到端流程")
    p_demo.add_argument("--output-dir", default="scidata-demo", help="产物目录（默认 ./scidata-demo）")
    p_demo.set_defaults(func=cmd_demo)

    p_clean = sub.add_parser("clean", help="只做清洗并写出明细")
    p_clean.add_argument("--config", required=True)
    p_clean.set_defaults(func=cmd_clean)

    p_sum = sub.add_parser("summarize", help="汇总指标并打印 JSON")
    p_sum.add_argument("--config", required=True)
    p_sum.set_defaults(func=cmd_summarize)

    p_val = sub.add_parser("validate", help="按 schema / 质量规则 / 基线契约检查数据")
    p_val.add_argument("--config", required=True)
    p_val.add_argument("--baseline", default=None, help="由 profile 生成的 contract.yaml")
    p_val.add_argument("--psi-warn", type=float, default=None)
    p_val.add_argument("--psi-fail", type=float, default=None)
    p_val.add_argument("--ks-warn", type=float, default=None)
    p_val.add_argument("--ks-fail", type=float, default=None)
    p_val.add_argument("--missing-warn", type=float, default=None)
    p_val.add_argument("--missing-fail", type=float, default=None)
    p_val.add_argument("--strict-new-columns", action="store_true")
    p_val.add_argument("--json", action="store_true")
    p_val.add_argument("--report", default=None, help="把校验报告写成 JSON 文件")
    p_val.set_defaults(func=cmd_validate)

    p_profile = sub.add_parser("profile", help="生成数据画像与基线契约 contract.yaml")
    p_profile.add_argument("--config", required=True)
    p_profile.add_argument("--output", default=None, help="输出 contract.yaml 路径；省略时打印到 stdout")
    p_profile.set_defaults(func=cmd_profile)

    p_quality = sub.add_parser(
        "quality-bench",
        aliases=["bench-quality"],
        help="注入缺失/异常/漂移，评测真实清洗效果与一致性",
    )
    p_quality.add_argument("--rows", default=1200)
    p_quality.add_argument("--seed", default=20261222)
    p_quality.add_argument("--output", default=None, help="写出 JSON 评测结果")
    p_quality.add_argument("--workdir", default=None, help="保留中间夹具与产物目录")
    p_quality.add_argument("--skip-plugin", action="store_true", help="跳过 DSH 插件一致性评测")
    p_quality.add_argument("--json", action="store_true")
    p_quality.set_defaults(func=cmd_quality_bench)

    p_rep = sub.add_parser("report", help="生成 Markdown 或 HTML 报告")
    p_rep.add_argument("--config", required=True)
    p_rep.add_argument("--format", choices=["md", "html"], default="md")
    p_rep.set_defaults(func=cmd_report)

    p_bench = sub.add_parser("benchmark", help="合成数据下的吞吐对比")
    p_bench.add_argument("--rows", default=200000)
    p_bench.add_argument("--chunksize", default=50000)
    p_bench.set_defaults(func=cmd_benchmark)

    p_ver = sub.add_parser("version", help="打印版本与可用策略")
    p_ver.set_defaults(func=cmd_version)
    return parser


def main(argv: Optional[List[str]] = None) -> int:
    ensure_utf8_streams()
    parser = build_parser()
    args = parser.parse_args(argv)
    try:
        return int(args.func(args))
    except (FileNotFoundError, KeyError, ValueError, ImportError) as exc:
        safe_print(f"[error] {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(main())




