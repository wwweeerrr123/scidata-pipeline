# 架构

## 分层

```mermaid
flowchart TD
    subgraph 入口
        A1[scidata CLI] --> P
        A2[python -m scidata_pipeline] --> P
        A3[src/run_batch.py 兼容薄壳] --> P
    end

    subgraph 编排
        P[pipeline.run] --> C1[config.load_config]
        P --> IO[io.read_table]
        P --> SC[schema.validate_*]
        P --> CL[cleaning.clean_dataframe]
        P --> ME[metrics.summarize / StreamingAggregator]
        P --> RP[report.render_markdown / render_html]
        P --> MF[manifest.build_audit_manifest]
    end

    subgraph 策略层
        CL --> RG[registry: fill / outlier 注册表]
        CL --> B1[iqr / mad / zscore / percentile]
        CL --> B2[median / mean / ffill / bfill / constant]
    end

    P --> OUT[(cleaned.csv<br/>summary.json<br/>manifest.json<br/>report.md/html)]
```

![架构示意](architecture.svg)

## 模块职责

| 模块 | 职责 | 依赖 |
| --- | --- | --- |
| `config.py` | YAML → `PipelineConfig`，收集未知字段，路径解析 | PyYAML |
| `io.py` | 按扩展名推断格式，CSV/JSONL/JSON/Parquet 读写，HDF5/NetCDF 可选格式适配（缺依赖友好提示），`chunksize` 迭代 | pandas（可选 h5py / xarray+netCDF4 / pyarrow） |
| `schema.py` | 列存在性 / 数值可解析性 / 质量规则 | pandas |
| `cleaning.py` | 数值化、填充、边界解析、截断、审计报告 | pandas, registry |
| `metrics.py` | 一次性汇总与在线汇总（`StreamingAggregator`） | pandas |
| `registry.py` | 填充/异常策略注册表，插件加载 | 标准库 |
| `manifest.py` | 输入 SHA256、配置快照、git commit/dirty、运行环境、UTC 时间 | 标准库 |
| `report.py` | Markdown / HTML 渲染（HTML 做转义） | 标准库 |
| `pipeline.py` | 编排单遍与分块两条执行路径 | 上面全部 |
| `validation.py` | `build_validation_report`：校验报告构建；基线支持契约路径或内联契约映射（1.0.4 从 cli 拆出，`cli._build_validation_report` 保留别名） | pandas |
| `audit.py` | 只读审计 `scidata-audit/v1`：`build_audit` / `load_audit_files` / `format_audit_text` / `audit_gates` | 标准库 |
| `api.py` | 1.1.0：Notebook / 脚本入口 `audit` / `profile` / `validate` / `run`，`scidata-api/v1` 结构化结果、原始输入 SHA-256 只读保护、规则快照 | 上面模块 |
| `cli.py` | 子命令与退出码 | argparse |
| `compat.py` | 旧 API 的兼容实现（`main`、`parse_args`、`resolve_path`） | 上面全部 |
| `src/clean.py` 等 | re-export 薄壳，保证 v0.1–v0.3 的调用方式继续可用 | 包 |

## 两条执行路径

**单遍（默认）**：`read_table(chunksize=None)` 一次读入 DataFrame → 校验 → 清洗 → 汇总 → 写出。

**分块（`chunksize` 设了才走）**：

1. 第一遍只读**数值列**（指标列 + 耗时列），拼成整列，算出**全局填充值**与**全局边界**；
2. 第二遍再逐块读，把第一遍算好的填充值按行偏移贴回去，用全局边界截断，流式汇总并追加写盘。

这样分块与单遍的结果严格一致（`test_chunked_run_matches_full_run` 断言 4 位小数相等），
代价是多读一遍文件；收益是不把整表所有列（id、备注等文本列）读进内存。

## Python API 边界（1.1.0）

```text
Notebook / 脚本
   └─ scidata_pipeline（顶层导出：audit / profile / validate / run）
        └─ api.py（scidata-api/v1 封装，默认只读）
             ├─ profile.py / validation.py / drift.py / schema.py  → 只读画像与校验
             ├─ audit.py + manifest.py                             → 只读审计与指纹
             ├─ pipeline.py（显式配置清洗）                         → 写产物前做输入只读保护
             └─ io.py（CSV / JSON / JSONL + 可选 Parquet / HDF5 / NetCDF）
```

- 只读入口（`audit` / `profile` / `validate`）默认不写文件；只有显式传 `output` 才写结果文件。
- 只有 `run(config, ...)` 执行清洗；`config` 必须是 YAML 路径、`PipelineConfig` 或映射；
  `pipeline.run` 写盘前拒绝任何指向输入文件的输出路径，`api.run` 运行前后校验输入 SHA-256，绝不覆盖原始输入。
- 可选格式重依赖只在 `pyproject.toml` 的 `[project.optional-dependencies]` 中声明，默认依赖不变。

## 为什么保留 `src/` 扁平模块

v0.1–v0.3 的文档、脚本、CI 都是 `python src/run_batch.py`、`from clean import ...` 的写法。
v1.0 把实现搬到 `src/scidata_pipeline/` 后，老文件变成 re-export 薄壳——**兼容优先于整洁**。
代价是 wheel 里仍会注册顶层 `clean` / `metrics` / `run_batch` 三个模块名，与同名第三方包有冲突风险，
这一点写在 README 的"已知局限"里，不藏。
