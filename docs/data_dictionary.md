# 数据字典（Data Dictionary）

本文件说明 `examples/sample_raw.csv` 与中间产物 `examples/cleaned.csv` 的字段含义。
示例数据为脱敏后的仿真日志片段，字段结构与真实采集日志保持一致，未做额外加工。

## 1. 原始数据 `examples/sample_raw.csv`

| 字段 | 含义 | 类型 | 说明 |
| --- | --- | --- | --- |
| `sim_id` | 仿真/实验批次编号 | string | 每个批次包含若干 step，同一批次内唯一 |
| `step` | 批次内的步序号 | int | 从 1 开始递增，代表一次迭代或一次采样 |
| `value` | 该步的观测指标值 | float | 本示例为归一化后的无量纲指标；可能含缺失、异常大值 |
| `cost_ms` | 该步的耗时（毫秒） | float | 用于统计平均耗时，反映脚本/程序的计算开销 |

## 2. 清洗后数据 `examples/cleaned.csv`

字段与原始数据完全一致，区别在于：

| 处理 | 作用字段 | 规则 |
| --- | --- | --- |
| 数值化 | `value`, `cost_ms` | 用 `pd.to_numeric(errors="coerce")`，无法解析的值（空串、`N/A`、`--` 等）转为 NaN |
| 缺失填充 | `value`, `cost_ms` | 用该列**中位数**填充（小样本下比均值稳健）；列全空时退化为 `0.0` |
| 异常截断 | `value` | 口径由配置 `outlier_method` 决定：`iqr`（默认）用 `[Q1 - 1.5*IQR, Q3 + 1.5*IQR]`，`mad` 用 `[M - 3*1.4826*MAD, M + 3*1.4826*MAD]`；超界值截断到边界，**不删除行** |

`cost_ms` 只做数值化与填充，不做截断：耗时本身抖动较大，强行截断会掩盖真实的性能问题。

## 3. 汇总产物 `examples/summary.json`

| 键 | 含义 |
| --- | --- |
| `samples` | 清洗后的样本行数 |
| `metrics.<col>` | 指标列的 `count / mean / std / min / max`，`std` 为样本标准差（`ddof=1`） |
| `cost_ms` | 平均耗时 `mean`、中位耗时 `p50`、最大耗时 `max`、总耗时 `total` |
| `groups.unique_sim_id` | 批次数量 |
| `cleaning` | 本次清洗的审计信息：填充个数、截断个数、所用口径（`outlier_method`）、截断上下界，便于答辩时逐条核对 |

## 4. 示例数据里埋的两个"坑"

| 位置 | 内容 | 用途 |
| --- | --- | --- |
| `S02, step=3` | `value` 为空 | 演示缺失值填充 |
| `S05, step=1` | `value = 9999.0` | 演示 IQR 异常截断（其余取值均在 97~104 区间） |

运行一次 `python src/run_batch.py --config configs/demo.yaml`，控制台应打印
"填充缺失 1 个, 截断异常 1 个"，可与 `summary.json` 中 `cleaning` 字段互相印证。
## 5. v1.0 新增：`summary.json` 的 `manifest` 字段

`manifest` 是复现用的，跟指标本身无关，但报告里引用过哪些口径就靠它坐实。

| 字段 | 含义 | 示例 |
| --- | --- | --- |
| `tool` / `version` | 工具名与版本 | `scidata-pipeline` / `1.0.0` |
| `generated_at` | UTC 时间戳 | `2026-12-18T07:21:33Z` |
| `inputs` | 输入文件名 → `{path, bytes, sha256}` | 30 行示例的 sha256 以 `b1e33c35…` 开头 |
| `config` | 本次生效配置快照（含默认值补全） | 含 `fill_strategy`、`outlier_method`、`chunksize` 等 |
| `config_path` | 配置文件路径 | `configs/demo.yaml` |
| `git` | `commit`（短哈希）与 `dirty`（是否带未提交改动） | `{"commit": "959a869", "dirty": false}` |
| `runtime` | Python / pandas / numpy / 平台 | `python 3.13.16 \| pandas 2.3.3 \| Windows-…` |
| `cleaning` | 与 `summary.cleaning` 同源的审计字段 | 便于单文件自证 |
| `extra` | 调用方自定义附加信息 | 默认 `{}` |

## 6. v1.0 新增：`cleaning` 里多出来的字段

| 字段 | 含义 |
| --- | --- |
| `cleaning.outlier_chain` | 本次启用的策略链（空数组表示单策略） |
| `cleaning.zscore_k` / `percentile` | z-score 阈值 / 分位区间，报告里要写清楚 |
| `cleaning.clip.<col>.methods` | 实际参与计算的策略列表；链式时多项 |
| `cleaning.clip.<col>.bounds_scope` | `column`（按列算）或 `provided`（外部给定，分块模式复用全局边界） |
| `cleaning.chunked` / `chunksize` | 是否分块、块大小 |
| `cleaning.filled_total` | 所有列填充个数之和 |

## 7. 示例数据里埋的两处构造

| 位置 | 构造 | 期望结果 |
| --- | --- | --- |
| `S02` / `step=3` | `value` 缺失 | 被中位数填充，`cleaning.filled.value = 1` |
| `S05` / `step=1` | `value = 9999` | 被截断到 IQR 上界，`cleaning.clip.value.clipped = 1` |

这两个数字是 CI 的断言点，改示例数据必须同步改断言，否则流水线会红。
