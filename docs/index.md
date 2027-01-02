# SciData-Pipeline

**Scientific data cleaning for simulation logs — reproducible, auditable, pandas-based.**
面向科研仿真 / 实验日志的清洗与批量评测工具链：一份 YAML，一条命令，一份能被评审复现的指标。

当前版本 1.1.0 · Python 3.9+ · 依赖仅 `pandas` / `numpy` / `PyYAML`（Parquet / HDF5 / NetCDF 为可选 extras）· MIT

> **关键词**：scientific data cleaning · simulation logs · reproducible research ·
> pandas pipeline · research data quality · batch metrics · audit manifest

## 30 秒跑通

```bash
git clone https://github.com/wwweeerrr123/scidata-pipeline.git && cd scidata-pipeline
python -m venv .venv && source .venv/bin/activate   # Windows: .venv\Scripts\activate
pip install -e .
scidata demo          # 等价：python -m scidata_pipeline demo
```

```text
[1/4] 读取原始数据: sample_raw.csv (30 行, 4 列)
[info] 质量规则全部通过
[2/4] 清洗完成: 填充缺失 1 个, 截断异常 1 个
[3/4] 指标汇总完成: 样本数 30
[4/4] 结果已保存: ...\scidata-demo\cleaned.csv | ...\scidata-demo\summary.json
```

三类产物：`cleaned.csv`（清洗后的明细）、`summary.json`（指标 + `cleaning` 审计块）、
`manifest.json`（输入 SHA256、配置快照、git commit、运行环境）。

## 我要做什么

| 我想…… | 看这篇 |
| --- | --- |
| 五分钟跑通一遍 | [快速开始](quickstart.md) |
| 装到自己的环境里 | [安装](install.md) |
| 知道配置每个字段啥意思 | [配置参考](configuration.md) |
| 确认清洗口径的数学定义 | [清洗口径](cleaning-math.md) |
| 和 pandas 脚本 / 其他工具比一比 | [对比说明](comparison.md) |
| 在代码里调用而不是命令行 | [API](api.md) |
| 查某个子命令参数 | [CLI 参考](cli.md) |
| 理解模块怎么分层 | [架构](architecture.md) |
| 让结果可被复查 | [复现实验](reproducibility.md) |
| 处理大文件 / 关心内存 | [性能与分块](performance.md) |
| 从 v0.3 升上来 | [迁移指南](migration.md) |
| 报错了不知道咋办 | [故障排查](troubleshooting.md) |
| 字段含义、示例数据里埋了什么 | [数据字典](data_dictionary.md) |
| 常见疑问 | [FAQ](faq.md) |

## 配置参考（最小可用）

```yaml
input: demo_raw.csv                 # csv / jsonl / ndjson / json / parquet（可选 h5/hdf5 / nc/nc4/netcdf）
output_cleaned: out/cleaned.csv
output_summary: out/summary.json
value_columns: [value]              # 做缺失填充 + 异常截断的指标列
cost_column: cost_ms                # 耗时列，只做数值化与填充
id_columns: [sim_id, step]          # 分组字段，不参与数值计算
fill_strategy: median               # median | mean | ffill | bfill | constant
outlier_method: iqr                 # iqr | mad | zscore | percentile | outlier_chain
iqr_k: 1.5
chunksize: 50000                    # 可选：两遍扫描分块读，结果与单遍一致
schema:
  min_rows: 10
  max_missing_ratio: 0.2
```

全字段说明见 [配置参考](configuration.md)，逐条示例见 [快速开始](quickstart.md)。

## 方法说明（口径摘要）

| 环节 | 做法 | 为什么 |
| --- | --- | --- |
| 缺失填充 | 列级 `median` / `mean` / `ffill` / `bfill` / `constant`，填多少记在 `cleaning.filled` | 样本量小，均值容易被极端值带跑，默认 median |
| 异常截断 | `iqr`：`[Q1 - k·IQR, Q3 + k·IQR]`；`mad` / `zscore` / `percentile` 同理；`outlier_chain` 取交集 | 截断不删行，`rows_in == rows_out` 可当审计条件 |
| 数值化 | 指标列与耗时列强制转数值，失败即报错并指出列名 | 静默 `NaN` 会让后面的均值变成谎言 |
| 可复现 | 输入 SHA256 + 配置快照 + git commit + 运行环境写进 manifest | 评审拿到 manifest 能反推每个数 |
| 分块 | 第一遍算全局填充值与全局边界，第二遍套用并写出 | 分块与单遍结果严格一致，避免 `chunksize` 影响结论 |

公式推导与边界情况（空表、全缺失列、单极端值）见 [清洗口径](cleaning-math.md)。

## FAQ 精选

**为什么不删异常行？** 删行会改变样本量，"30 个 batch 的均值"会变成"28 个 batch 的均值"，报告里很难交代；
截断保留样本、只压数值。

**`zscore` 为什么没截住那个 `9999`？** z-score 不稳健，单个极端值同时抬高均值与标准差，区间被撑到它自己之外。
这是记录在案的局限（有测试钉住），抗离群请用 `mad` / `percentile`。

**能不能只当库用，不写文件？** 可以：`run(path, write_outputs=False)`，或直接 `clean_dataframe` + `summarize`。

完整 10 条见 [FAQ](faq.md)。

## 对比说明

和"直接写 pandas 脚本"、"通用数据质量框架"、"数据版本工具"的定位差异见 [对比说明](comparison.md)。
一句话：这个工具只解决**科研日志 → 可交付指标**这一段，不碰存储、不做建模、不替你决定口径。

## 许可与引用

MIT。机器可读引用信息见仓库 `CITATION.cff`；没有 DOI，请不要在论文里写不存在的 DOI。