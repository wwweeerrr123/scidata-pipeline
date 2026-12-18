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