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
from typing import List, Optional

from . import __version__
from .console import ensure_utf8_streams, safe_print
from .config import load_config
from .io import read_table
from .manifest import runtime_info
from .pipeline import run as run_pipeline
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


def cmd_validate(args: argparse.Namespace) -> int:
    cfg = load_config(args.config)
    input_path = cfg.resolve(cfg.input, cfg.source_path)
    frame = read_table(input_path, chunksize=None)
    schema_report = validate_schema(
        frame,  # type: ignore[arg-type]
        required_columns=cfg.schema.get("required", []) or [],
        numeric_columns=cfg.schema.get("numeric", []) or cfg.value_columns,
    )
    print(f"[validate] 行数={schema_report['rows']} 列={', '.join(schema_report['columns'])}")
    print(f"[validate] schema: {'OK' if schema_report['ok'] else 'FAIL'}")
    for err in schema_report["errors"]:
        print(f"  - {err}")
    for warn in schema_report["warnings"]:
        print(f"  ! {warn}")

    if cfg.quality:
        quality_report = validate_quality(frame, cfg.quality)  # type: ignore[arg-type]
        print(f"[validate] quality: {'OK' if quality_report['ok'] else 'FAIL'}")
        for failure in quality_report["failures"]:
            print(f"  - {failure}")
        if not quality_report["ok"]:
            return 1

    return 0 if schema_report["ok"] else 1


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

    p_val = sub.add_parser("validate", help="按 schema / 质量规则检查数据")
    p_val.add_argument("--config", required=True)
    p_val.set_defaults(func=cmd_validate)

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




