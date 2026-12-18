"""报告渲染：把 summary + manifest 变成 Markdown / HTML。

刻意不引入模板引擎：报告结构固定（总览表 + 指标表 + 清洗审计表 + 复现信息），
三四十行字符串拼接就够了，多一个依赖反而让"装完就能跑"变复杂。
"""

from __future__ import annotations

import html
from typing import Any, List, Mapping


def _fmt(value: Any) -> str:
    if isinstance(value, float):
        return f"{value:g}"
    return str(value)


def _table(header: List[str], rows: List[List[Any]]) -> str:
    lines = ["| " + " | ".join(header) + " |", "| " + " | ".join(["---"] * len(header)) + " |"]
    for row in rows:
        lines.append("| " + " | ".join(_fmt(c) for c in row) + " |")
    return "\n".join(lines)


def render_markdown(
    summary: Mapping[str, Any],
    manifest: Mapping[str, Any] | None = None,
    title: str = "SciData-Pipeline 运行报告",
) -> str:
    parts: List[str] = [f"# {title}", ""]

    parts.append("## 总览")
    parts.append("")
    parts.append(
        _table(
            ["项目", "值"],
            [
                ["样本数", summary.get("samples", 0)],
                ["主指标", summary.get("primary_metric", "-")],
                ["均值", summary.get("mean", 0.0)],
                ["标准差", summary.get("std", 0.0)],
                ["数据来源", summary.get("source", "-")],
            ],
        )
    )

    metrics = summary.get("metrics") or {}
    if metrics:
        parts += ["", "## 指标明细", ""]
        rows = [
            [col, st.get("count"), st.get("mean"), st.get("std"), st.get("min"), st.get("max")]
            for col, st in metrics.items()
        ]
        parts.append(_table(["指标", "count", "mean", "std", "min", "max"], rows))

    cost = summary.get("cost_ms")
    if isinstance(cost, Mapping):
        parts += ["", "## 耗时", ""]
        parts.append(
            _table(
                ["count", "mean", "p50", "max", "total"],
                [[cost.get("count"), cost.get("mean"), cost.get("p50"), cost.get("max"), cost.get("total")]],
            )
        )

    cleaning = summary.get("cleaning") or {}
    if isinstance(cleaning, Mapping) and cleaning:
        parts += ["", "## 清洗审计", ""]
        parts.append(
            _table(
                ["项目", "值"],
                [
                    ["行数 in -> out", f"{cleaning.get('rows_in')} -> {cleaning.get('rows_out')}"],
                    ["丢弃行数", cleaning.get("rows_dropped")],
                    ["填充策略", cleaning.get("fill_strategy")],
                    ["填充个数", cleaning.get("filled")],
                    ["异常值口径", cleaning.get("outlier_method")],
                    ["截断明细", cleaning.get("clip")],
                ],
            )
        )

    if manifest:
        parts += ["", "## 复现信息", ""]
        git = manifest.get("git") or {}
        runtime = manifest.get("runtime") or {}
        inputs = manifest.get("inputs") or []
        rows = [
            ["工具版本", manifest.get("version")],
            ["生成时间(UTC)", manifest.get("generated_at")],
            ["git commit", git.get("commit")],
            ["工作区有未提交改动", git.get("dirty")],
            ["Python", runtime.get("python")],
            ["pandas", runtime.get("pandas")],
            ["平台", runtime.get("platform")],
        ]
        for item in inputs:
            rows.append([f"输入 {item.get('name')}", f"sha256={item.get('sha256', '-')[:16]}..."])
        parts.append(_table(["项目", "值"], rows))

    parts.append("")
    return "\n".join(parts)


def render_html(
    summary: Mapping[str, Any],
    manifest: Mapping[str, Any] | None = None,
    title: str = "SciData-Pipeline 运行报告",
) -> str:
    markdown_like_rows: List[str] = []
    metrics = summary.get("metrics") or {}
    for col, st in metrics.items():
        markdown_like_rows.append(
            "<tr><td>{}</td><td>{}</td><td>{}</td><td>{}</td><td>{}</td><td>{}</td></tr>".format(
                html.escape(str(col)),
                st.get("count"),
                _fmt(st.get("mean", 0.0)),
                _fmt(st.get("std", 0.0)),
                _fmt(st.get("min", 0.0)),
                _fmt(st.get("max", 0.0)),
            )
        )

    cleaning = summary.get("cleaning") or {}
    git = (manifest or {}).get("git") or {}
    inputs = (manifest or {}).get("inputs") or []
    input_rows = "".join(
        f"<li>{html.escape(str(i.get('name')))} — sha256 <code>{html.escape(str(i.get('sha256', '-'))[:16])}…</code></li>"
        for i in inputs
    )

    return f"""<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>{html.escape(title)}</title>
<style>
  :root {{ color-scheme: light dark; }}
  body {{ font-family: -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
         max-width: 900px; margin: 2rem auto; padding: 0 1rem; line-height: 1.6; }}
  table {{ border-collapse: collapse; width: 100%; margin: 1rem 0; }}
  th, td {{ border: 1px solid #8884; padding: .45rem .6rem; text-align: left; font-size: .95rem; }}
  th {{ background: #8881; }}
  code {{ background: #8882; padding: .1rem .3rem; border-radius: 3px; }}
  .kpi {{ display: flex; gap: 2rem; flex-wrap: wrap; margin: 1rem 0; }}
  .kpi div {{ border: 1px solid #8884; border-radius: 8px; padding: .6rem 1rem; }}
</style>
</head>
<body>
<h1>{html.escape(title)}</h1>
<div class="kpi">
  <div><strong>样本数</strong><br>{summary.get("samples", 0)}</div>
  <div><strong>均值</strong><br>{_fmt(summary.get("mean", 0.0))}</div>
  <div><strong>标准差</strong><br>{_fmt(summary.get("std", 0.0))}</div>
  <div><strong>平均耗时</strong><br>{_fmt((summary.get("cost_ms") or {}).get("mean", 0.0))} ms</div>
</div>
<h2>指标明细</h2>
<table>
  <tr><th>指标</th><th>count</th><th>mean</th><th>std</th><th>min</th><th>max</th></tr>
  {''.join(markdown_like_rows) or '<tr><td colspan="6">无指标列</td></tr>'}
</table>
<h2>清洗审计</h2>
<table>
  <tr><th>行数 in -> out</th><td>{cleaning.get('rows_in')} -&gt; {cleaning.get('rows_out')}</td></tr>
  <tr><th>填充策略</th><td>{html.escape(str(cleaning.get('fill_strategy')))}</td></tr>
  <tr><th>填充个数</th><td>{html.escape(str(cleaning.get('filled')))}</td></tr>
  <tr><th>异常值口径</th><td>{html.escape(str(cleaning.get('outlier_method')))}</td></tr>
  <tr><th>截断明细</th><td>{html.escape(str(cleaning.get('clip')))}</td></tr>
</table>
<h2>复现信息</h2>
<ul>
  <li>工具版本：{html.escape(str((manifest or {}).get('version', '-')))}</li>
  <li>生成时间（UTC）：{html.escape(str((manifest or {}).get('generated_at', '-')))}</li>
  <li>git commit：<code>{html.escape(str(git.get('commit', '-')))}</code></li>
  {input_rows}
</ul>
</body>
</html>
"""
