# API

SciData-Pipeline 1.1.0 提供两层调用方式：面向 Notebook / 独立脚本的稳定 API（`scidata-api/v1`），
以及保持兼容的底层模块与 CLI。

## 1. 稳定 Python API（1.1.0 新增）

```python
import scidata_pipeline as sp

config = {
    "input": "examples/sample_raw.csv",
    "value_columns": ["value"],
    "cost_column": "cost_ms",
    "id_columns": ["sim_id", "step"],
    "fill_strategy": "median",
    "outlier_method": "iqr",
    "iqr_k": 1.5,
}

# 只读画像：返回 contract / summary / audit / manifest / fingerprint / rules，不写任何文件
profile = sp.profile("examples/sample_raw.csv", config=config)

# 只读校验：基线可直接用上一步的契约对象，也可以传 contract.yaml 路径
checked = sp.validate("examples/sample_raw.csv", config=config, baseline=profile["contract"])

# 只读审计：既可审计数据源，也可整理已落盘的 summary / manifest / validation / contract 产物
audit = sp.audit("examples/sample_raw.csv", config=config)
artifacts_audit = sp.audit(summary_path="out/summary.json", manifest_path="out/manifest.json")

# 显式清洗：必须传入配置（YAML 路径 / PipelineConfig / 映射）；原始输入只读
result = sp.run(config, output_dir="out", quiet=True)
print(result["summary"]["samples"])
print(result["audit"]["gates"], result["fingerprint"], result["rules"])
```

### 入口函数

| 函数 | 是否写文件 | 说明 |
| --- | --- | --- |
| `profile(source=None, config=None, thresholds=None, *, output=None, base_dir=None)` | 默认不写；`output` 显式写契约 | 生成画像契约 `contract`、数据集 `summary`、只读 `audit` 骨架、`manifest` / `fingerprint`、清洗规则快照 `rules` |
| `validate(source=None, config=None, baseline=None, thresholds=None, strict_new_columns=False, *, output=None, base_dir=None)` | 默认不写；`output` 显式写校验 JSON | schema / 质量 / 基线漂移三路检查；`baseline` 支持契约文件路径或 `profile()["contract"]` 映射；返回 `validation` / `ok` / `audit` |
| `audit(source=None, config=None, baseline=None, thresholds=None, strict_new_columns=False, *, summary_path=None, manifest_path=None, validation_path=None, contract_path=None, output=None, base_dir=None)` | 默认不写；`output` 显式写快照 | 数据源只读审计（`scidata-audit/v1`）或整理既有产物；不传 `config` 且未要求校验时 `gates` 如实为 `UNKNOWN` |
| `run(config, *, source=None, output_dir=None, write_outputs=True, write_cleaned=True, quiet=True, printer=None, baseline=None, thresholds=None, strict_new_columns=False, base_dir=None)` | 是（显式配置清洗） | 唯一执行清洗的入口；`config` 必填，支持 YAML 路径、`PipelineConfig`、映射；运行前后校验原始输入 SHA-256，拒绝任何把输出指向输入本身的配置；传 `baseline` 时先只读校验，失败则拒绝清洗 |

补充约定：

- `source` 可以是文件路径或内存中的 `pandas.DataFrame`（DataFrame 没有输入 SHA-256，`input` 为 `null`）。
- 所有 API 返回都是可 `json.dumps` 的结构化字典，公共字段包括
  `schema="scidata-api/v1"`、`operation`、`readonly`、`version`、`input`、`config`、
  `rules`（别名 `cleaning_rules`）、`summary`、`audit`、`gates`、`manifest`、`fingerprint`。
- **默认严格只读**：只有 `run(config, ...)` 会执行清洗；任何 API 都不会隐式修改原始输入文件。
- 映射配置未显式指定输出路径且未传 `output_dir` 时，`run()` 默认输出到当前目录下的 `scidata-output/`，避免污染仓库示例目录。
- 配置对象与 YAML 路径共用 `config_from_mapping` 规范化；相对路径按 `base_dir`（默认当前目录）解析，
  YAML 路径仍保持“项目根目录优先”的既有路径语义。

### 结构化结果字段

| 字段 | 含义 |
| --- | --- |
| `summary` | 只读入口为数据集摘要（行数、列数、缺失、列类型）；`run` 为完整清洗汇总 |
| `audit` | `scidata-audit/v1` 只读审计快照（行数、清洗计数、门禁、输入 SHA-256、指纹、漂移列等） |
| `gates` | `audit["gates"]` 的顶层别名：`schema` / `quality` / `drift` / `overall` |
| `manifest` | 生成清单（输入 SHA-256、字节数、配置快照、版本、指纹等）；只读入口为只读 manifest |
| `fingerprint` | `sha256:...` 确定性指纹（来源于 manifest） |
| `rules` / `cleaning_rules` | 规范化清洗规则快照（指标列、耗时列、分组列、填充策略、异常/截断链、k 值、分位数、chunksize、schema/quality/plugins） |
| `input` | 输入文件路径、名称、格式、SHA-256、字节数；`run` 还包含 `sha256After` 与 `unchanged` |
| `contract`（`profile`） | 画像契约（`columns`、`thresholds` 等），可直接作为 `validate(baseline=...)` |
| `validation`（`validate` / `audit` / `run`） | 校验报告与错误/警告列表 |
| `paths` / `artifacts`（`run`） | 本次输出文件的绝对路径字符串 |

### 示例与 Notebook

- 独立脚本：[examples/api_quickstart.py](https://github.com/wwweeerrr123/scidata-pipeline/blob/main/examples/api_quickstart.py)
- Notebook：[examples/notebook_quickstart.ipynb](https://github.com/wwweeerrr123/scidata-pipeline/blob/main/examples/notebook_quickstart.ipynb)

## 2. 科研数据格式（可选依赖）

默认安装只包含 CSV / JSONL / JSON 所需依赖；Parquet、HDF5、NetCDF 都是可选 extras：

| 格式 | 后缀 | 安装命令 |
| --- | --- | --- |
| Parquet | `.parquet` | `pip install 'scidata-pipeline[parquet]'` |
| HDF5 | `.h5` / `.hdf5` | `pip install 'scidata-pipeline[hdf5]'` |
| NetCDF | `.nc` / `.nc4` / `.netcdf` | `pip install 'scidata-pipeline[netcdf]'` |
| HDF5 + NetCDF | — | `pip install 'scidata-pipeline[science]'` |

- HDF5 读取约定：名为 `data` 的数据集（2D 矩阵或 compound 表格）优先；根/组下多个等长 1D 数据集会按列拼表；
  `write_table` 写出时每个列存为一个 1D 数据集并记录列顺序。
- NetCDF 读取约定：用 `xarray.open_dataset(...).to_dataframe().reset_index()`，保留坐标列；
  `write_table` 写出 `scidata_pipeline_format=table/v1` 表格，可无损还原列名与顺序。
- 未安装对应 extras 时：`read_table` / `write_table` 抛出带 `pip install 'scidata-pipeline[...]'` 的 `ImportError`；
  CLI 会捕获后打印 `[error] ...` 并以退出码 1 优雅结束，不影响其他格式。

## 3. 兼容层与底层符号

```python
from scidata_pipeline import run

result = run("configs/demo.yaml")        # 1.1.0 起返回结构化结果，同时兼容旧键
print(result["summary"]["samples"])      # 30
print(result["manifest"]["inputs"])      # 输入文件 SHA256 / 字节数
print(result["paths"])                   # 本次写了哪些文件
```

旧 `pipeline.run(config_path, quiet=False, printer=None, write_outputs=True, write_cleaned=True)` 仍保留在
`scidata_pipeline.pipeline`，CLI 与旧脚本保持兼容；顶层 `scidata_pipeline.run` 是 1.1.0 的 API 入口。

| 符号 | 模块 | 用途 |
| --- | --- | --- |
| `load_config(path)` / `config_from_mapping(payload)` | `config` | 读 YAML / 映射 -> `PipelineConfig`，`unknown_keys` 会被收集 |
| `PipelineConfig` | `config` | dataclass，字段见[配置参考](configuration.md) |
| `clean_dataframe(df, ...)` | `cleaning` | 只清洗，返回 `(cleaned_df, report)` |
| `fill_missing(df, cols, strategy, fill_value)` | `cleaning` | 只填充，返回 `(df, {col: 个数})` |
| `resolve_bounds(series, ...)` | `cleaning` | 把策略（或策略链）解析成 `(low, high, methods)` |
| `clip_outliers(df, cols, ..., bounds=None)` | `cleaning` | 截断，可外部给定边界 |
| `summarize(df, ...)` | `metrics` | 一次性的汇总（适合内存里的数据） |
| `StreamingAggregator` | `metrics` | 在线汇总（分块模式用） |
| `read_table` / `write_table` / `detect_format` | `io` | 多格式读写 + 格式推断（含可选 Parquet/HDF5/NetCDF） |
| `validate_schema` / `validate_quality` | `schema` | 列与质量规则校验 |
| `build_contract` / `write_contract` / `load_contract` / `resolve_thresholds` | `profile` | 从数据生成/读写 `contract.yaml` 与门禁阈值 |
| `validate_baseline` / `compute_psi` / `js_divergence` | `drift` | schema 与分布漂移检查、质量门禁 |
| `run_quality_bench` / `format_quality_report` | `quality_bench` | 注入缺失/异常/漂移的真实清洗评测 |
| `build_manifest` / `manifest_fingerprint` / `sha256_file` | `manifest` | 输入 SHA-256、配置快照、git commit/dirty、运行环境与确定性指纹 |
| `render_markdown` / `render_html` | `report` | 报告渲染 |
| `register_fill` / `register_outlier` / `load_plugins` | `registry` | 插件机制 |
| `build_audit` / `load_audit_files` / `format_audit_text` / `audit_gates` | `audit` | 只读审计文档 `scidata-audit/v1` 的构建、读取、文本格式化与门禁聚合 |
| `build_validation_report` | `validation` | 校验报告构建（`cli._build_validation_report` 为兼容别名） |
| `main(argv)` | `cli` | CLI 入口，返回退出码（测试里直接调它） |

## 4. 自定义策略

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
