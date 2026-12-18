# SciData-Pipeline

[![CI](https://github.com/wwweeerrr123/scidata-pipeline/actions/workflows/ci.yml/badge.svg)](https://github.com/wwweeerrr123/scidata-pipeline/actions/workflows/ci.yml)
[![Python 3.9–3.13](https://img.shields.io/badge/python-3.9%20%7C%203.10%20%7C%203.11%20%7C%203.12%20%7C%203.13-blue)](https://www.python.org/)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](LICENSE)
[![Release](https://img.shields.io/github/v/release/wwweeerrr123/scidata-pipeline?label=release)](https://github.com/wwweeerrr123/scidata-pipeline/releases)
[![Docs](https://img.shields.io/badge/docs-mkdocs--material-4B8BBE)](https://wwweeerrr123.github.io/scidata-pipeline/)
[![Reproducible](https://img.shields.io/badge/reproducible-manifest%20%2B%20SHA256-2E7D32)](docs/reproducibility.md)

面向**科研仿真 / 实验原始日志**的轻量清洗与批量评测工具链：把采集下来的 CSV / JSONL / Parquet
日志做数值化、缺失填充、异常截断，再汇总成可追溯的指标 + 审计 manifest。

A lightweight, reproducible cleaning and batch-metrics toolkit for simulation and
experiment logs. Clean once, get a summary you can defend in a paper.

- 运行时依赖只有 `pandas` / `numpy` / `PyYAML`，Python 3.9 起可用
- 旧入口 `python src/run_batch.py --config ...` **保持兼容**，v0.1 → v0.3 的脚本和测试不用改
- 每次运行都写一份 `manifest`：输入 SHA256、配置快照、git commit、运行环境、时间戳

---

## 中文

### 这个项目解决什么问题

跑仿真或对照实验时，日志通常是这样的：某一列偶尔是空值，某一次迭代因为数值溢出冒出一个
`9999`，几十个批次跑完后还要手工统计均值和耗时。这些活重复、易错，而且每次口径不一致，
写报告时说不清洗过程是怎么来的。

SciData-Pipeline 把这段流程固定下来：

1. 一份 YAML 描述"哪些列是指标、哪列是耗时、缺失怎么填、异常怎么截"；
2. 一条命令跑完清洗 + 汇总 + 报告；
3. 输出的 `summary.json` 里带 `cleaning`（填充几个、截断几个、区间是多少）和
   `manifest`（输入哈希、配置快照、git commit、环境版本），指标可复查。

### 安装

```bash
git clone https://github.com/wwweeerrr123/scidata-pipeline.git
cd scidata-pipeline
python -m venv .venv && .venv\Scripts\activate      # Windows
# source .venv/bin/activate                          # macOS / Linux
pip install -e ".[dev]"
```

可选 extras：`.[parquet]`（Parquet 读写）、`.[docs]`（本地构建文档站）。

### 30 秒跑通

```bash
python src/run_batch.py --config configs/demo.yaml    # 老入口，行为与 v0.3.0 完全一致
scidata demo                                          # 新版子命令，产物含报告与 manifest
```

预期输出（这两个个数字是本项目自带的验收点，CI 里也断言了）：

```text
[1/4] 读取原始数据: sample_raw.csv (30 行, 4 列)
[2/4] 清洗完成: 填充缺失 1 个, 截断异常 1 个
[3/4] 指标汇总完成: 样本数 30
[4/4] 结果已保存: ...\examples\cleaned.csv | ...\examples\summary.json
```

### CLI 子命令

| 命令 | 作用 |
| --- | --- |
| `scidata demo` | 用内置示例数据跑端到端，产出 cleaned/summary/manifest/report |
| `scidata clean --config x.yaml` | 只做清洗，写 cleaned 表 |
| `scidata summarize --config x.yaml` | 只做指标汇总 |
| `scidata validate --config x.yaml` | 跑 schema 与质量规则，不写产物（适合当 CI 门禁） |
| `scidata report --config x.yaml` | 生成 Markdown / HTML 报告 |
| `scidata benchmark --rows N --chunksize M` | 合成数据跑单遍 vs 分块，输出真实耗时 |
| `scidata version` | 版本、环境、可用策略列表 |
| `python -m scidata_pipeline <子命令>` | 与上面完全等价（不依赖 console script） |

### 清洗口径

| 维度 | 可选值 | 默认 |
| --- | --- | --- |
| 缺失填充 | `median` `mean` `ffill` `bfill` `constant`（可按列指定） | `median` |
| 异常截断 | `iqr` `mad` `zscore` `percentile`，支持 `outlier_chain` 多策略取交集 | `iqr` |
| 读取格式 | `csv` `jsonl` / `ndjson` / `json` `parquet`（需 pyarrow） | 按扩展名推断 |
| 分块 | `chunksize` 两遍扫描，全局填充值与全局边界 | 不分块 |

数学定义、公式与边界情况见 [docs/cleaning-math.md](docs/cleaning-math.md)。

### 实测性能（本机 Windows 11 / Python 3.13 / pandas 2.3.3）

| 模式 | 行数 | 耗时 | 均值 | 标准差 |
| --- | --- | --- | --- | --- |
| single-pass | 200,000 | 0.379 s | 101.7999 | 1.0677 |
| chunked（chunk=50000，两遍扫描） | 200,000 | 0.426 s | 101.7999 | 1.0677 |

两种模式结果一致（这是 v1.0 的硬要求，有测试钉住）；分块多花一次读盘，换来的是不把整表
所有列读进内存。复现方式：`scidata benchmark --rows 200000 --chunksize 50000`。

### 测试与质量门禁

```bash
python -m unittest discover -s tests -v   # 71 个用例
ruff check .                              # 0 issue
mypy src                                  # 0 error
python -m coverage run --source=src/scidata_pipeline -m unittest discover -s tests
python -m build                           # sdist + wheel
```

本地实测覆盖率 91%（`coverage report`），CI 矩阵覆盖 Ubuntu 24.04 / Windows / macOS ×
Python 3.9–3.13，并额外跑 CodeQL、sdist/wheel 构建与"装完 wheel 再跑 console script"的 smoke。

### 引用 / Citation

机器可读元数据见 [CITATION.cff](CITATION.cff)（CFF 1.2.0），GitHub 侧栏会出现 "Cite this repository"。

```bibtex
@software{fei2026scidata,
  author       = {Fei, Qingfeng and {费清风}},
  title        = {SciData-Pipeline: A Lightweight Data Cleaning and Batch
                  Metrics Pipeline for Simulation/Experiment Logs},
  year         = {2026},
  version      = {1.0.0},
  license      = {MIT},
  url          = {https://github.com/wwweeerrr123/scidata-pipeline}
}
```

准备投期刊、需要 DOI 的话：本仓库已按 Zenodo 的抓取要求放好 `CITATION.cff` 与 `LICENSE`，
在 Zenodo 里授权该仓库后打新 tag 即可自动归档（本版本**没有**实际申请 DOI，别在论文里写
不存在的 DOI）。

### 适合贡献的方向

- 补异常检测方法（STL 残差、对数正态拟合、时序突变点），走 `registry.register_outlier`
- 让分块模式支持真正的常数内存（t-digest / 蓄水池抽样近似分位数）
- 多语言报告模板、Jupyter 集成、更多 schema 规则（唯一性、外键、时间单调）
- 文档里的算例与失败案例补充；发现口径写错的地方直接开 issue

贡献流程见 [CONTRIBUTING.md](CONTRIBUTING.md)，行为准则见 [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)，
安全策略见 [SECURITY.md](SECURITY.md)。

### 社区 / Community

- 用法提问、分享清洗口径、贴 benchmark 结果：去 [Discussions](https://github.com/wwweeerrr123/scidata-pipeline/discussions)
- 确认是 bug 或要提功能：按模板开 [Issue](https://github.com/wwweeerrr123/scidata-pipeline/issues/new/choose)，请附可复现的最小数据
- 安全问题：走 [私密报告](https://github.com/wwweeerrr123/scidata-pipeline/security/advisories/new)，不要开公开 issue
- 想改代码：先看 [CONTRIBUTING.md](CONTRIBUTING.md) 与 [.github/GOOD_FIRST_ISSUES.md](.github/GOOD_FIRST_ISSUES.md)

### 已知局限

- 分块模式仍需要把**数值列**整列拿在内存里（IQR / MAD / 分位数要完整分布），所以不是常数内存；
  内存约等于"指标列数 × 行数"，比整表读入小，但不是 O(1)
- `zscore` 崩溃点低：单极端值会把均值和标准差一起拉大，从而逃过截断（有测试钉住这个行为，
  默认策略因此是 `iqr`）
- `outlier_chain` 是**交集语义**，不是"按顺序越来越紧"的级联；顺序不影响结果
- 空表、全缺失列、全常量列都有兜底，但 `p50` 在分块模式下会缓存耗时列，行数极大时注意内存
- 打包只做到"可安装、可构建 sdist/wheel"，**没有发布到 PyPI**；`src/` 扁平模块保留为兼容薄壳，
  wheel 里仍注册顶层 `clean` / `metrics` / `run_batch`，与同名第三方包存在重名风险
- Star 数只可能来自真实用户认可，本项目不做任何刷量；如果你觉得有用，欢迎 star，但请以代码和
  文档的实际质量为准

---

## English

### What it does

Simulation and experiment logs arrive messy: a column has occasional blanks, one iteration
overflows into `9999`, and after dozens of batches you still have to hand-compute means and
runtime. SciData-Pipeline fixes that loop:

1. one YAML declares metric columns, cost column, missing-value strategy and outlier strategy;
2. one command cleans, summarises and renders a report;
3. `summary.json` carries a `cleaning` audit block plus a `manifest` with input SHA256,
   config snapshot, git commit and runtime versions — so a reviewer can re-derive the numbers.

### Install

```bash
pip install -e ".[dev]"      # extras: .[parquet] .[docs]
```

### Quick start

```bash
python src/run_batch.py --config configs/demo.yaml   # legacy entry point, behaviour unchanged
scidata demo                                         # modern subcommand with report + manifest
```

Expected console output: 30 rows in, 1 missing value filled, 1 outlier clipped, 30 samples out.

### CLI

`demo` · `clean` · `summarize` · `validate` · `report` · `benchmark` · `version`
(also reachable as `python -m scidata_pipeline <cmd>`).

### Strategies

| Dimension | Values | Default |
| --- | --- | --- |
| Missing fill | `median` `mean` `ffill` `bfill` `constant` (per-column allowed) | `median` |
| Outliers | `iqr` `mad` `zscore` `percentile`, combinable via `outlier_chain` (interval intersection) | `iqr` |
| Formats | `csv` `jsonl`/`ndjson`/`json` `parquet` | inferred from suffix |
| Chunked read | `chunksize`, two-pass with global fill values and global bounds | off |

Formal definitions: [docs/cleaning-math.md](docs/cleaning-math.md).

### Quality gates

71 unit tests, `ruff` clean, `mypy` clean, 91% statement coverage locally, CI on
Ubuntu 24.04 / Windows / macOS × Python 3.9–3.13, plus CodeQL, `python -m build`, and a
wheel-install smoke test of the console script.

### Citation

```bibtex
@software{fei2026scidata,
  author  = {Fei, Qingfeng and {费清风}},
  title   = {SciData-Pipeline: A Lightweight Data Cleaning and Batch Metrics Pipeline
             for Simulation/Experiment Logs},
  year    = {2026},
  version = {1.0.0},
  license = {MIT},
  url     = {https://github.com/wwweeerrr123/scidata-pipeline}
}
```

### Limitations

Chunked mode still holds numeric columns in memory (IQR/MAD/percentiles need the full
distribution); `zscore` has a low breakdown point; `outlier_chain` is an intersection, not a
cascade. No PyPI release, no fabricated metrics — stars only come from real users.

### Community

Questions and cleaning-strategy discussion go to [Discussions](https://github.com/wwweeerrr123/scidata-pipeline/discussions);
bugs and feature requests via the [issue templates](https://github.com/wwweeerrr123/scidata-pipeline/issues/new/choose);
security reports privately through [advisories](https://github.com/wwweeerrr123/scidata-pipeline/security/advisories/new).

### License

[MIT](LICENSE), Copyright (c) 2026 费清风 (Fei Qingfeng).

---

文档站：[https://wwweeerrr123.github.io/scidata-pipeline/](https://wwweeerrr123.github.io/scidata-pipeline/)（本地预览 `mkdocs serve`）·
讨论区：[Discussions](https://github.com/wwweeerrr123/scidata-pipeline/discussions) ·
架构：[docs/architecture.md](docs/architecture.md) ·
复现指南：[docs/reproducibility.md](docs/reproducibility.md) ·
FAQ：[docs/faq.md](docs/faq.md) ·
迁移指南：[docs/migration.md](docs/migration.md) ·
故障排查：[docs/troubleshooting.md](docs/troubleshooting.md) ·
变更记录：[CHANGELOG.md](CHANGELOG.md) ·
路线图：[ROADMAP.md](ROADMAP.md)