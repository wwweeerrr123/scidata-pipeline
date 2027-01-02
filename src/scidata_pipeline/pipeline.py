"""编排层：读配置 -> 读数据（可分块）-> 清洗 -> 汇总 -> 落盘 -> manifest / 报告。

这里是 v1.0 所有入口（`scidata` 子命令、`python -m scidata_pipeline`、
以及兼容入口 `src/run_batch.py`）共用的唯一一条主链路，避免多份实现漂移。

兼容性约定：控制台仍打印 v0.1 就固定的四行摘要，格式不改。
"""

from __future__ import annotations

from pathlib import Path
from typing import Any, Callable, Dict, List, Mapping, Optional, Tuple, Union, cast

import pandas as pd

from .cleaning import clean_dataframe, clip_outliers, fill_missing, resolve_bounds
from .config import PipelineConfig, config_from_mapping, load_config
from .console import safe_print
from .io import read_table, write_json, write_table
from .manifest import build_manifest
from .metrics import StreamingAggregator, summarize
from .registry import load_plugins
from .report import render_html, render_markdown
from .schema import validate_quality, validate_schema

Printer = Callable[[str], None]


def _empty_clip_report() -> Dict[str, Any]:
    return {}


def _merge_clip(target: Dict[str, Any], incoming: Dict[str, Any]) -> None:
    """分块模式下把每列的截断计数累加，区间取各块交集包络。"""
    for col, item in incoming.items():
        if col not in target:
            target[col] = {
                "method": item.get("method"),
                "methods": item.get("methods"),
                "low": item.get("low"),
                "high": item.get("high"),
                "clipped": 0,
                "bounds_scope": "per_chunk",
            }
        target[col]["clipped"] = int(target[col]["clipped"]) + int(item.get("clipped", 0))
        target[col]["low"] = min(float(target[col]["low"]), float(item.get("low", 0.0)))
        target[col]["high"] = max(float(target[col]["high"]), float(item.get("high", 0.0)))


def _clean_keys(cfg: PipelineConfig) -> Dict[str, Any]:
    return {
        "value_columns": cfg.value_columns,
        "cost_column": cfg.cost_column,
        "iqr_k": cfg.iqr_k,
        "fill_strategy": cfg.fill_strategy,
        "fill_value": cfg.fill_value,
        "outlier_method": cfg.outlier_method,
        "mad_k": cfg.mad_k,
        "zscore_k": cfg.zscore_k,
        "percentile": cfg.percentile,
        "outlier_chain": cfg.outlier_chain,
    }


def _coerce_config(
    config: Union[str, Path, PipelineConfig, Mapping[str, Any]]
) -> PipelineConfig:
    if isinstance(config, PipelineConfig):
        return config
    if isinstance(config, Mapping):
        return config_from_mapping(config)
    return load_config(config)


def _assert_input_not_overwritten(cfg: PipelineConfig, input_path: Path, cleaned_path: Path) -> None:
    """原始输入只读：拒绝任何把输出指向输入本身的配置，避免误覆盖/删除原始数据。"""
    resolved_input = input_path.resolve()
    candidates = [("output_cleaned", cleaned_path)]
    for label, raw, enabled in (
        ("output_summary", cfg.output_summary, True),
        ("output_manifest", cfg.output_manifest, bool(cfg.output_manifest)),
        ("output_report", cfg.output_report, bool(cfg.output_report)),
        ("output_html", cfg.output_html, bool(cfg.output_html)),
    ):
        if enabled and raw:
            candidates.append((label, cfg.resolve(raw, cfg.source_path)))
    for label, target in candidates:
        if target.resolve() == resolved_input:
            raise ValueError(f"原始输入只读保护：{label} 不能指向输入文件本身: {input_path}")


def run(
    config_path: Union[str, Path, PipelineConfig, Mapping[str, Any]],
    quiet: bool = False,
    printer: Optional[Printer] = None,
    write_outputs: bool = True,
    write_cleaned: bool = True,
) -> Dict[str, Any]:
    """执行一次完整流程，返回 {summary, manifest, paths}。

    v1.1.0 起 `config_path` 也接受 ``PipelineConfig`` 或映射对象（与 YAML 路径
    共用同一套规范化与校验），并在写盘前拒绝任何覆盖原始输入文件的输出路径。
    """
    say: Printer = printer or (lambda msg: safe_print(msg) if not quiet else None)
    cfg = _coerce_config(config_path)
    if cfg.unknown_keys:
        say(f"[warn] 配置中有未识别字段（忽略）: {', '.join(cfg.unknown_keys)}")
    if cfg.plugins:
        loaded = load_plugins([str(cfg.resolve(p, cfg.source_path)) for p in cfg.plugins])
        say(f"[info] 已加载插件: {', '.join(loaded)}")

    input_path = cfg.resolve(cfg.input, cfg.source_path)
    cleaned_path = cfg.resolve(cfg.output_cleaned, cfg.source_path)
    summary_path = cfg.resolve(cfg.output_summary, cfg.source_path)
    _assert_input_not_overwritten(cfg, input_path, cleaned_path)

    if cfg.chunksize:
        summary, cleaning = _run_chunked(cfg, input_path, cleaned_path, say, write_cleaned)
    else:
        summary, cleaning = _run_full(cfg, input_path, cleaned_path, say, write_cleaned)

    summary["source"] = input_path.name
    summary["cleaning"] = cleaning

    manifest = build_manifest(
        inputs=[input_path],
        config=cfg.raw,
        config_path=cfg.source_path,
        cleaning=cleaning,
        extra={
            "chunksize": cfg.chunksize,
            "outputs": {
                "cleaned": str(cleaned_path),
                "summary": str(summary_path),
                "report": str(cfg.output_report) if cfg.output_report else None,
                "html": str(cfg.output_html) if cfg.output_html else None,
            },
        },
    )
    summary["manifest"] = manifest

    if write_outputs:
        write_json(summary, summary_path)
        if cfg.output_manifest:
            write_json(manifest, cfg.resolve(cfg.output_manifest, cfg.source_path))
        if cfg.output_report:
            report_path = cfg.resolve(cfg.output_report, cfg.source_path)
            report_path.parent.mkdir(parents=True, exist_ok=True)
            report_path.write_text(render_markdown(summary, manifest), encoding="utf-8")
        if cfg.output_html:
            html_path = cfg.resolve(cfg.output_html, cfg.source_path)
            html_path.parent.mkdir(parents=True, exist_ok=True)
            html_path.write_text(render_html(summary, manifest), encoding="utf-8")

    say(f"[4/4] 结果已保存: {cleaned_path} | {summary_path}")
    return {
        "summary": summary,
        "manifest": manifest,
        "paths": {
            "input": input_path,
            "cleaned": cleaned_path,
            "summary": summary_path,
            "manifest": cfg.resolve(cfg.output_manifest, cfg.source_path) if cfg.output_manifest else None,
            "report": cfg.resolve(cfg.output_report, cfg.source_path) if cfg.output_report else None,
            "html": cfg.resolve(cfg.output_html, cfg.source_path) if cfg.output_html else None,
        },
    }


def _run_full(
    cfg: PipelineConfig,
    input_path: Path,
    cleaned_path: Path,
    say: Printer,
    write_cleaned: bool = True,
) -> Tuple[Dict[str, Any], Dict[str, Any]]:
    raw_df = read_table(input_path, chunksize=None)
    if not isinstance(raw_df, pd.DataFrame):  # 单文件读入时不会是迭代器
        raise TypeError("未分块读取时应当返回 DataFrame")
    say(f"[1/4] 读取原始数据: {input_path.name} ({len(raw_df)} 行, {raw_df.shape[1]} 列)")

    _validate(cfg, raw_df, say)

    cleaned_df, cleaning = clean_dataframe(raw_df, **_clean_keys(cfg))
    filled_map_report = cast(Dict[str, int], cleaning["filled"])
    clip_map_report = cast(Dict[str, Dict[str, Any]], cleaning["clip"])
    filled_total = sum(int(v) for v in filled_map_report.values())
    clipped_total = sum(int(item["clipped"]) for item in clip_map_report.values())
    say(f"[2/4] 清洗完成: 填充缺失 {filled_total} 个, 截断异常 {clipped_total} 个")

    summary = summarize(
        cleaned_df,
        value_columns=cfg.value_columns,
        cost_column=cfg.cost_column,
        id_columns=cfg.id_columns,
    )
    say(f"[3/4] 指标汇总完成: 样本数 {summary['samples']}")

    if write_cleaned:
        write_table(cleaned_df, cleaned_path)
    return summary, cleaning


def _numeric_columns(cfg: PipelineConfig) -> List[str]:
    cols: List[str] = list(cfg.value_columns)
    if cfg.cost_column and cfg.cost_column not in cols:
        cols.append(cfg.cost_column)
    return cols


def _first_pass(
    cfg: PipelineConfig, input_path: Path, say: Printer
) -> Tuple[Dict[str, pd.Series], Dict[str, Tuple[float, float]], int]:
    """第一遍：只读数值列，攒成"每列一条 Series"，并算出全局填充值与全局边界。

    内存只与"数值列数 × 行数"成正比，不会把整表（含 id、备注等文本列）读进来，
    也不做多份拷贝。之所以要攒下整列，是因为 IQR / MAD / 分位数都需要完整分布；
    想要真正常数内存得用近似分位数（t-digest 之类），留给后续版本。

    填充也在这一遍做：分块模式下如果按块算中位数，落在"含极端值那一块"的缺失值
    会被填成一个离谱的数，结果就随 chunksize 漂移。所以这里一次性填好整列，
    第二遍只做"切片赋值"，保证分块与单遍口径完全一致。
    """
    cols = _numeric_columns(cfg)
    collected: Dict[str, List[pd.Series]] = {col: [] for col in cols}
    rows = 0
    for chunk in read_table(input_path, chunksize=cfg.chunksize):
        rows += len(chunk)
        for col in cols:
            if col in chunk.columns:
                collected[col].append(pd.to_numeric(chunk[col], errors="coerce"))
    if rows == 0:
        raise ValueError(f"输入文件为空或无法分块读取: {input_path}")

    filled_map: Dict[str, pd.Series] = {}
    bounds: Dict[str, Tuple[float, float]] = {}
    for col, parts in collected.items():
        if not parts:
            continue
        series = pd.concat(parts, ignore_index=True)
        filled_frame, _ = fill_missing(
            pd.DataFrame({col: series}), [col], strategy=cfg.fill_strategy, fill_value=cfg.fill_value
        )
        filled = filled_frame[col]
        filled_map[col] = filled
        if col in cfg.value_columns:
            low, high = resolve_bounds(
                filled,
                method=cfg.outlier_method,
                chain=cfg.outlier_chain,
                iqr_k=cfg.iqr_k,
                mad_k=cfg.mad_k,
                zscore_k=cfg.zscore_k,
                percentile=cfg.percentile,
            )[:2]
            bounds[col] = (float(low), float(high))
    say(f"[info] 分块第一遍完成: {rows} 行, 数值列 {len(filled_map)} 个, 边界已全局固定")
    return filled_map, bounds, rows


def _run_chunked(
    cfg: PipelineConfig,
    input_path: Path,
    cleaned_path: Path,
    say: Printer,
    write_cleaned: bool = True,
) -> Tuple[Dict[str, Any], Dict[str, Any]]:
    # --- 第一遍：全局填充值 + 全局边界 ---
    filled_map, bounds, rows_first_pass = _first_pass(cfg, input_path, say)

    aggregator = StreamingAggregator(
        value_columns=cfg.value_columns,
        cost_column=cfg.cost_column,
        id_columns=cfg.id_columns,
    )

    rows_in = 0
    rows_out = 0
    filled_total = 0
    filled_by_col: Dict[str, int] = dict.fromkeys(cfg.value_columns, 0)
    clipped_total = 0
    clip_report: Dict[str, Any] = _empty_clip_report()
    first_chunk = True
    columns = 0
    validated = False
    offset = 0

    cleaned_path.parent.mkdir(parents=True, exist_ok=True)
    # 记下写之前是否已存在：write_cleaned=False 时只做"临时中转"，结束时清掉自己产生的文件
    pre_existing = cleaned_path.exists()

    # --- 第二遍：套用全局填充列 -> 用全局边界截断 -> 写出 + 流式汇总 ---
    for chunk in read_table(input_path, chunksize=cfg.chunksize):
        if first_chunk:
            columns = chunk.shape[1]
            say(f"[1/4] 读取原始数据: {input_path.name} (分块 {cfg.chunksize} 行/块, {columns} 列)")
        if not validated:
            _validate(cfg, chunk, say)
            validated = True

        rows_in += len(chunk)
        stop = offset + len(chunk)

        # 缺失个数要在赋值前统计（赋值后就是填充好了的值）
        chunk_filled: Dict[str, int] = {}
        for col, filled_series in filled_map.items():
            if col not in chunk.columns:
                continue
            original = pd.to_numeric(chunk[col], errors="coerce")
            if col in filled_by_col:
                count = int(original.isna().sum())
                chunk_filled[col] = count
                filled_by_col[col] += count
            chunk[col] = pd.Series(filled_series.iloc[offset:stop].to_numpy(), index=chunk.index)

        cleaned_chunk, clip = clip_outliers(
            chunk,
            cfg.value_columns,
            k=cfg.iqr_k,
            method=cfg.outlier_method,
            mad_k=cfg.mad_k,
            chain=cfg.outlier_chain,
            zscore_k=cfg.zscore_k,
            percentile=cfg.percentile,
            bounds=bounds,
        )
        offset = stop
        rows_out += len(cleaned_chunk)
        filled_total += sum(chunk_filled.values())
        clipped_total += sum(int(item["clipped"]) for item in clip.values())
        _merge_clip(clip_report, clip)
        aggregator.update(cleaned_chunk)

        mode = "w" if first_chunk else "a"
        header = first_chunk
        if cleaned_path.suffix.lower() == ".csv":
            cleaned_chunk.to_csv(cleaned_path, mode=mode, header=header, index=False, encoding="utf-8")
        else:
            # 非 CSV 输出在分块模式下先落 CSV 临时文件，最后统一转换
            tmp = cleaned_path.with_suffix(".part.csv")
            cleaned_chunk.to_csv(tmp, mode=mode, header=header, index=False, encoding="utf-8")
        first_chunk = False

    if first_chunk:  # 第二遍一个块都没读到：理论上不会发生（第一遍已经校验过行数）
        raise ValueError(f"输入文件为空或无法分块读取: {input_path}")

    if cleaned_path.suffix.lower() != ".csv":
        tmp = cleaned_path.with_suffix(".part.csv")
        write_table(pd.read_csv(tmp), cleaned_path)
        tmp.unlink(missing_ok=True)

    say(f"[2/4] 清洗完成: 填充缺失 {filled_total} 个, 截断异常 {clipped_total} 个")

    summary = aggregator.result()
    say(f"[3/4] 指标汇总完成: 样本数 {summary['samples']}")

    cleaning: Dict[str, Any] = {
        "rows_in": rows_in,
        "rows_out": rows_out,
        "rows_dropped": rows_in - rows_out,
        "fill_strategy": cfg.fill_strategy,
        "fill_value": cfg.fill_value,
        "filled": filled_by_col,
        "filled_total": filled_total,
        "outlier_method": "chain" if cfg.outlier_chain else cfg.outlier_method,
        "outlier_chain": list(cfg.outlier_chain or []),
        "iqr_k": cfg.iqr_k,
        "mad_k": cfg.mad_k,
        "zscore_k": cfg.zscore_k,
        "percentile": list(cfg.percentile),
        "clip": clip_report,
        "chunked": True,
        "chunksize": cfg.chunksize,
        "bounds_scope": "global",
    }
    if rows_first_pass != rows_in:  # 文件在两次扫描之间被改动过
        cleaning["rows_first_pass"] = rows_first_pass
        say("[warn] 两遍扫描行数不一致，输入可能在运行期间被修改")
    if not write_cleaned and not pre_existing:
        cleaned_path.unlink(missing_ok=True)
    return summary, cleaning


def _validate(cfg: PipelineConfig, df: pd.DataFrame, say: Printer) -> None:
    if not cfg.schema and not cfg.quality:
        return
    report = validate_schema(
        df,
        required_columns=cfg.schema.get("required", []) or [],
        numeric_columns=cfg.schema.get("numeric", []) or cfg.value_columns,
    )
    if not report["ok"]:
        raise ValueError("schema 校验失败: " + "; ".join(report["errors"]))
    for warning in report["warnings"]:
        say(f"[warn] {warning}")
    if cfg.quality:
        quality = validate_quality(df, cfg.quality)
        if not quality["ok"]:
            raise ValueError("质量规则未通过: " + "; ".join(quality["failures"]))
        say("[info] 质量规则全部通过")






