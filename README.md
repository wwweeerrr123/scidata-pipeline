# SciData-Pipeline

[![CI](https://github.com/wwweeerrr123/scidata-pipeline/actions/workflows/ci.yml/badge.svg)](https://github.com/wwweeerrr123/scidata-pipeline/actions/workflows/ci.yml)
[![Python 3.9+](https://img.shields.io/badge/python-3.9%2B-blue)](https://www.python.org/)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](LICENSE)
[![Release](https://img.shields.io/github/v/release/wwweeerrr123/scidata-pipeline?label=release)](https://github.com/wwweeerrr123/scidata-pipeline/releases)

一个用于**科研仿真 / 实验原始日志**的轻量数据处理脚本集：把采集下来的 CSV 日志做数值化、
缺失值填充、异常值截断，再批量汇总成一份可直接写进报告的 JSON 指标。

定位很明确——它是**数据处理与批量评测的辅助脚本**，不是算法框架，也不是某个大型项目的核心组件。
核心代码约 400 行（含 1 个测试文件），运行时依赖只有 pandas / numpy / PyYAML，开发期可选 ruff 做风格检查，
已支持 `pip install -e .` 与 `scidata-pipeline --config ...` 命令行入口，适合作为实验流程中的一个小环节长期使用。

## 解决什么问题

做仿真或跑对照实验时，日志通常是这样的状态：某一列偶尔是空值，某一次迭代因为数值溢出出现了
一个极端大值，跑完几十个批次后又要手工统计均值和耗时。这些工作重复、易错，而且每次口径不一致，
写报告时说不清洗过程怎么来的。

本项目把这套流程固定下来：

1. 配置文件描述"哪一列是指标、哪一列是耗时、异常截断用多大系数"；
2. 一条命令跑完清洗与汇总；
3. 输出的 `summary.json` 里带 `cleaning` 审计字段（填充了几个、截断在哪、上下界是多少），
   指标可追溯。

## 功能列表

- 目标列数值化：非数值内容统一转 NaN，不抛异常中断流程
- 缺失值填充：默认中位数（小样本比均值稳健），可切换均值
- 异常值处理：IQR 规则截断到 `[Q1-1.5IQR, Q3+1.5IQR]`，保留样本不删行
- **v0.3.0 新增 MAD 口径**：以中位数为中心、`1.4826×MAD` 为尺度截断，配置 `outlier_method: mad` 切换，默认仍是 `iqr`，旧配置不用改
- 批量指标汇总：样本数、均值、样本标准差、最小/最大值、平均耗时、中位耗时
- 清洗审计信息：每列填充个数、截断个数、所用口径（`method`）、上下界
- 配置驱动：换数据集只改 YAML，不改代码
- 路径健壮：相对路径以项目根目录为基准，在任意目录执行都能跑通
- **v0.3.0 新增打包与命令行**：`pyproject.toml` 声明依赖与 `scidata-pipeline` 入口，`pip install -e .` 后可直接当命令用

## 快速开始

```bash
git clone <你的仓库地址> scidata-pipeline
cd scidata-pipeline

# 建议使用虚拟环境
python -m venv .venv
# Windows
.venv\Scripts\activate
# macOS / Linux
source .venv/bin/activate

pip install -r requirements.txt

python src/run_batch.py --config configs/demo.yaml
```

或者装成命令行工具（v0.3.0 起）：

```bash
pip install -e .
scidata-pipeline --config configs/demo.yaml
```

两者输出完全一致，`pip install -e .` 只是额外把 `scidata-pipeline` 注册到环境里，方便在别的目录调用。

预期输出：

```text
[1/4] 读取原始数据: sample_raw.csv (30 行, 4 列)
[2/4] 清洗完成: 填充缺失 1 个, 截断异常 1 个
[3/4] 指标汇总完成: 样本数 30
[4/4] 结果已保存: ...\examples\cleaned.csv | ...\examples\summary.json
```

产物：

- `examples/cleaned.csv`：清洗后的明细表，字段与原始数据一致
- `examples/summary.json`：汇总指标 + 清洗审计信息

## 目录结构

```text
scidata-pipeline/
├── README.md
├── requirements.txt
├── pyproject.toml             # 包元数据 + `scidata-pipeline` 命令行入口 + ruff 配置
├── .gitignore
├── LICENSE                    # MIT
├── CITATION.cff               # 引用元数据（CFF 1.2.0）
├── .github/
│   └── workflows/
│       └── ci.yml             # CI：Python 3.9 / 3.11 / 3.13 跑测试与 demo
├── configs/
│   └── demo.yaml              # 演示配置：输入输出、目标列、IQR 系数
├── src/
│   ├── clean.py               # 数值化 / 缺失填充 / IQR 截断
│   ├── metrics.py             # 样本数、均值、标准差、平均耗时
│   └── run_batch.py           # CLI 入口：读配置 -> 清洗 -> 汇总 -> 落盘
├── tests/
│   └── test_pipeline.py       # unittest 冒烟测试（清洗 / 汇总 / 端到端）
├── docs/
│   └── data_dictionary.md     # 数据字典与清洗口径
├── examples/
│   └── sample_raw.csv         # 内置示例数据（含 1 个缺失值、1 个异常大值）
└── scripts/
    └── init_git_history.sh    # 分步 git init / add / commit 脚本
```

## 模块说明

| 模块 | 关键函数 | 职责 |
| --- | --- | --- |
| `src/clean.py` | `clean_dataframe()` | 串起数值化 → 填充 → 截断，返回 `(cleaned_df, report)`；另有 `to_numeric` / `fill_missing` / `iqr_bounds` / `mad_bounds` / `clip_outliers` 可单独复用 |
| `src/metrics.py` | `summarize()` | 输出 `{samples, metrics, cost_ms, cleaning}` 等纯 Python 结构，可直接 `json.dump` |
| `src/run_batch.py` | `main()` | `argparse` 接收 `--config`，`yaml.safe_load` 读配置，调用上面两个模块并落盘 |

### 关于 src 目录的导入

`python src/run_batch.py` 运行时 `sys.path[0]` 是 `src/`，而不是项目根目录，所以 `import src.clean`
会失败。`run_batch.py` 里显式把自身所在目录加入 `sys.path`，再以模块名导入：

```python
SRC_DIR = Path(__file__).resolve().parent
if str(SRC_DIR) not in sys.path:
    sys.path.insert(0, str(SRC_DIR))
from clean import clean_dataframe
```

这样无论 `cd` 到哪个目录执行都不会 `ModuleNotFoundError`。

## 异常值策略：IQR 与 MAD

v0.3.0 把"怎么判定异常"抽成了一个可选项，由配置里的 `outlier_method` 控制，默认 `iqr`。

| 策略 | 区间 | 系数 | 适用情况 |
| --- | --- | --- | --- |
| `iqr`（默认） | `[Q1 - k·IQR, Q3 + k·IQR]` | `iqr_k`，默认 1.5 | 样本量小、分布未知时的通用箱子法 |
| `mad` | `[M - k·1.4826·MAD, M + k·1.4826·MAD]` | `mad_k`，默认 3.0 | 日志里混入少数明显错误读数（溢出值、9999 占位） |

```yaml
outlier_method: mad   # iqr | mad
mad_k: 3.0
```

`1.4826` 是正态分布下 MAD 到标准差的换算系数，乘上去之后 `mad_k` 的量纲和"几倍标准差"接近，写报告时更好解释。

两个口径的真实差别，不是"MAD 区间更窄"，而是**区间中心更稳**：IQR 的上下界由四分位数决定，
`mad` 的中心是中位数、尺度是绝对偏差的中位数，把同一个异常值从 9999 放大到 1e9，
`mad` 的区间几乎不动（有对应的单元测试），这对"数值越界但不知道具体算法"的日志更省心。

已知退化情况：当超过半数样本完全相同时 `MAD = 0`，区间会收缩成一条线把正常样本一起截断，
此时代码自动回退到 IQR 区间，行为写在 `clean.py:mad_bounds()` 的 docstring 里，也有测试覆盖。

## 测试

仓库只带一个测试文件，用标准库 `unittest`，不额外引入依赖：

```bash
python -m unittest discover -s tests -v
```

预期 15 个用例全部通过（`OK`），v0.3.0 新增了 MAD 口径与 CLI 层的用例：

| 用例 | 验证内容 |
| --- | --- |
| `test_missing_value_filled` | 缺失值被中位数填充，且不删行（`rows_dropped` 为 0） |
| `test_outlier_clipped_to_iqr_bound` | 异常大值被截断到 IQR 上界，而不是删除 |
| `test_input_frame_not_mutated` | 清洗过程不修改入参 DataFrame |
| `test_mad_clips_outlier` | `mad` 策略同样截断异常值，且报告里 `method` 为 `mad`、区间与 `mad_bounds()` 一致 |
| `test_mad_interval_is_centered_on_median` | MAD 区间以中位数为中心、上下对称 |
| `test_mad_center_is_robust_to_outlier_magnitude` | 异常值从 9999 放大到 1e9，MAD 区间中心不动 |
| `test_mad_falls_back_to_iqr_when_mad_is_zero` | `MAD = 0` 时回退 IQR，不把正常样本一起截断 |
| `test_unknown_method_raises` | 策略名写错直接抛 `ValueError`，不静默退回默认值 |
| `test_summary_is_json_serializable` | `summary` 可直接 `json.dump`，不含 `NaN` |
| `test_summary_field_set` | `samples` / `metrics` / `groups` 等对外字段不缺失 |
| `test_single_sample_std_is_zero` | 单样本时标准差兜底为 `0.0`（`ddof=1` 会算出 NaN） |
| `test_parse_args_reads_config_flag` | `--config` 参数被正确解析 |
| `test_cli_runs_with_config_file` | 通过 `main(["--config", ...])` 走一遍 CLI，用 `mad` 口径校验产物与审计字段 |
| `test_cli_returns_1_on_missing_config` | 配置不存在时返回退出码 1，不抛堆栈 |
| `test_pipeline_on_temp_dir` | 临时目录跑完整 `run()`，校验产物文件与审计字段 |

测试全部使用 `tempfile.TemporaryDirectory()`，不会覆盖 `examples/` 下的示例产物。

## 审计字段说明

`summary.json` 里的 `cleaning` 是给复核用的，不是装饰：

| 字段 | 含义 | 怎么用 |
| --- | --- | --- |
| `cleaning.rows_in` / `rows_out` | 清洗前后行数 | 两者相等说明没有丢样本（本项目只截断不删行） |
| `cleaning.filled.<col>` | 该列被填充的缺失个数 | 与原始数据的空值数量对照，能确认填充是否漏做 |
| `cleaning.outlier_method` | 本次用的异常值口径（`iqr` / `mad`） | 换口径后指标会变，报告里必须写清楚用的是哪个 |
| `cleaning.clip.<col>.method` | 该列实际生效的口径 | 与全局字段对照，便于发现配置没传进去的情况 |
| `cleaning.clip.<col>.low` / `high` | 该列截断区间的上下界 | 报告里可直接引用"异常值截断区间" |
| `cleaning.clip.<col>.clipped` | 被截断的样本个数 | 大于 0 时要能指出具体是哪些行 |

示例数据跑完应为 `filled.value=1`、`clip.value.clipped=1`，与 `docs/data_dictionary.md`
第 4 节埋的两处构造一一对应。

## 数据字典

字段含义、清洗口径、示例数据里故意埋的缺失值与异常值位置，见
[docs/data_dictionary.md](docs/data_dictionary.md)。

## 复现步骤

1. 确认 Python ≥ 3.9，`pip install -r requirements.txt`；
2. 在项目根目录执行 `python src/run_batch.py --config configs/demo.yaml`；
3. 检查控制台第 2 行是否为 "填充缺失 1 个, 截断异常 1 个"（对应示例数据里的两处刻意构造）；
4. 打开 `examples/summary.json`，核对 `samples` 为 30、`cleaning.filled.value` 为 1、
   `cleaning.clip.value.clipped` 为 1；
5. 打开 `examples/cleaned.csv`，确认 `S02/step=3` 的 `value` 已被中位数填充、`S05/step=1` 的
   `9999.0` 已被截断到 IQR 上界；
6. 想对照 MAD 口径：把 `configs/demo.yaml` 里的 `outlier_method` 改成 `mad` 再跑一次，
   `summary.json` 的 `cleaning.outlier_method` 会变成 `mad`，控制台四行输出格式不变。

换自己的数据：复制 `configs/demo.yaml`，改 `input` 和列名即可，代码无需改动。

## 引用 / Citation

如果这个脚本在你的论文、课程报告或项目文档里帮你处理过数据，可以按下面任一方式引用。
机器可读的元数据在 [CITATION.cff](CITATION.cff)，GitHub 侧边栏会据此显示 "Cite this repository"。

BibTeX：

```bibtex
@software{fei2026scidata,
  author       = {Fei, Qingfeng and {费清风}},
  title        = {SciData-Pipeline: A Lightweight Data Cleaning and Batch
                  Metrics Pipeline for Simulation/Experiment Logs},
  year         = {2026},
  version      = {0.3.0},
  license      = {MIT},
  url          = {https://github.com/wwweeerrr123/scidata-pipeline}
}
```

纯文本：

> 费清风 (Fei Qingfeng). SciData-Pipeline: A Lightweight Data Cleaning and Batch Metrics
> Pipeline for Simulation/Experiment Logs (v0.3.0). 2026.
> https://github.com/wwweeerrr123/scidata-pipeline

## 许可

本项目采用 [MIT License](LICENSE)，Copyright (c) 2026 费清风 (Fei Qingfeng)。

## 已知局限

- 异常值判定只有 IQR 与 MAD 两种，未做分布拟合（如对数正态拟合）或时间序列层面的突变检测；
- MAD 在小样本（< 10）下本身也不稳，`mad_k` 默认 3.0 只是一个通用起点，真要写进报告得按各自数据的量级调；
- 单文件读入内存，未做分块处理，十万行以上的日志需要改造 `read_csv` 的 chunksize；
- 打包只做到"可安装、可当命令用"，没有发布到 PyPI，也没有锁文件；`src/` 仍是扁平模块布局，
  所以安装后在别的项目里 `import clean` 有重名风险（这是刻意不做包重命名的取舍）；
- 非 editable 安装时，配置里的相对路径仍以源码目录为基准，跨目录使用时建议一律写绝对路径；
- 测试覆盖了清洗、汇总、两种口径与 CLI，但非数值字符串列、整列全空、多列同时截断这些边界还没写成用例。

这几条也是后续可以继续补的地方。