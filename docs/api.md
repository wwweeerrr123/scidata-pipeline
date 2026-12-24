# API

在代码里调用时，最短路径是 `run_pipeline`：

```python
from scidata_pipeline import run

result = run("configs/demo.yaml")        # 传配置路径，不是 cfg 对象
print(result["summary"]["samples"])      # 30
print(result["summary"]["cleaning"]["clip"]["value"])
print(result["manifest"]["inputs"])      # 输入文件 SHA256 / 字节数
print(result["paths"])                   # 本次写了哪些文件
```

`run()` 的签名是 `run(config_path, quiet=False, printer=None, write_outputs=True, write_cleaned=True)`，
返回 `{"summary": ..., "manifest": ..., "paths": ...}`。不想落盘时传 `write_outputs=False`。

## 主要符号

| 符号 | 模块 | 用途 |
| --- | --- | --- |
| `load_config(path)` | `config` | 读 YAML -> `PipelineConfig`，`unknown_keys` 会被收集 |
| `PipelineConfig` | `config` | dataclass，字段见[配置参考](configuration.md) |
| `run(config_path, ...)` | `pipeline` | 完整流程：读取 → 校验 → 清洗 → 汇总 → 写产物 → manifest |
| `clean_dataframe(df, ...)` | `cleaning` | 只清洗，返回 `(cleaned_df, report)` |
| `fill_missing(df, cols, strategy, fill_value)` | `cleaning` | 只填充，返回 `(df, {col: 个数})` |
| `resolve_bounds(series, ...)` | `cleaning` | 把策略（或策略链）解析成 `(low, high, methods)` |
| `clip_outliers(df, cols, ..., bounds=None)` | `cleaning` | 截断，可外部给定边界 |
| `summarize(df, ...)` | `metrics` | 一次性的汇总（适合内存里的数据） |
| `StreamingAggregator` | `metrics` | 在线汇总（分块模式用） |
| `read_table` / `write_table` / `detect_format` | `io` | 多格式读写 + 格式推断 |
| `validate_schema` / `validate_quality` | `schema` | 列与质量规则校验 |
| `build_contract` / `write_contract` / `load_contract` / `resolve_thresholds` | `profile` | 0.3.0：从数据生成/读写 `contract.yaml` 与门禁阈值 |
| `validate_baseline` / `compute_psi` / `js_divergence` | `drift` | 0.3.0：schema 与分布漂移检查、质量门禁 |
| `run_quality_bench` / `format_quality_report` | `quality_bench` | 0.3.0：注入缺失/异常/漂移的真实清洗评测 |
| `build_audit_manifest` / `manifest_fingerprint` | `manifest` | 生成含 SHA256 / git / 环境与确定性指纹的 manifest |
| `render_markdown` / `render_html` | `report` | 报告渲染 |
| `register_fill` / `register_outlier` / `load_plugins` | `registry` | 插件机制 |
| `build_audit` / `load_audit_files` / `format_audit_text` / `audit_gates` | `audit` | 1.0.4：只读审计文档 `scidata-audit/v1` 的构建、读取、文本格式化与门禁聚合 |
| `build_validation_report` | `validation` | 1.0.4：校验报告构建（`cli._build_validation_report` 为兼容别名） |
| `main(argv)` | `cli` | CLI 入口，返回退出码（测试里直接调它） |

## 自定义策略

```python
from scidata_pipeline.registry import register_fill

@register_fill("p10")            # 用第 10 百分位填充
def fill_p10(series):
    return float(series.quantile(0.10))
```

注册后 `fill_strategy: p10` 即可在配置里用；`scidata version` 也会列出 `p10`。
异常策略同理，用 `register_outlier` 注册一个返回 `(low, high)` 的函数。

插件也可以写在独立模块里，配置 `plugins: ["my_module"]`，`load_plugins` 会去 import 并注册。

## 兼容层

老代码 `from clean import clean_dataframe` / `from metrics import summarize` / `import run_batch`
仍然可用：`src/clean.py`、`src/metrics.py`、`src/run_batch.py` 是 re-export 薄壳。
新代码建议直接用 `scidata_pipeline.*`。

