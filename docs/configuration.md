# 配置参考

配置是一个 YAML 文件，`scidata` 的所有子命令都吃它。未知字段会被忽略并给出一次提示（不报错），
这样旧配置加新版本不会直接跑不起来。

## 字段总表

| 字段 | 类型 | 默认 | 说明 |
| --- | --- | --- | --- |
| `input` | str | 必填 | 输入文件路径；相对路径以仓库根为基准 |
| `value_columns` | list[str] | `["value"]` | 参与截断与汇总的指标列 |
| `cost_column` | str / null | `cost_ms` | 耗时列；只参与填充与汇总，不截断 |
| `id_columns` | list[str] | `[]` | 分组维度（如 `sim_id`），用于 `groups` 汇总 |
| `output_cleaned` | str | `examples/cleaned.csv` | 清洗后明细输出路径 |
| `output_summary` | str | `examples/summary.json` | 汇总输出路径 |
| `output_report` | str / null | `null` | 设为路径才写 Markdown 报告 |
| `output_html` | str / null | `null` | 设为路径才写 HTML 报告 |
| `output_manifest` | str / null | `null` | 设为路径才单独落 manifest（summary 里始终内嵌） |
| `fill_strategy` | str / dict | `median` | `median` `mean` `ffill` `bfill` `constant`，可写成 `{col: strategy}` |
| `fill_value` | float | `0.0` | `constant` 策略用的填充值 |
| `outlier_method` | str | `iqr` | `iqr` `mad` `zscore` `percentile` |
| `outlier_chain` | list[str] / null | `null` | 多策略取交集，如 `[iqr, percentile]` |
| `iqr_k` | float | `1.5` | IQR 系数 |
| `mad_k` | float | `3.0` | MAD 系数（乘 1.4826 后近似标准差倍数） |
| `zscore_k` | float | `3.0` | z 分数阈值 |
| `percentile` | list[float,float] | `[1.0, 99.0]` | 分位区间，两侧都截 |
| `chunksize` | int / null | `null` | 分块行数；设了就两遍扫描 |
| `schema.required` | list[str] | `[]` | 必须存在的列 |
| `schema.numeric` | list[str] | `value_columns` | 必须可转数值的列 |
| `quality` | dict | `{}` | 质量规则，见下 |
| `plugins` | list[str] | `[]` | 插件模块路径（`module:function` 或模块名） |

## 质量规则

```yaml
quality:
  min_rows: 10               # 少于 10 行判为失败
  max_missing_ratio: 0.2     # 任意一列缺失比例超过 20% 判为失败（逐列检查）
  value_range:               # 取值区间越界计数
    value: [0, 1000]
  unique: [sim_id]           # 该列不允许重复
```

`schema` 与 `quality` 的失败语义不同：`schema` 不过（缺列、必需列不存在）说明数据根本不可用；
`quality` 不过说明"数据可疑"，拒绝还是继续由调用方决定 —— `scidata validate` 返回 1，`clean` 则直接终止。

规则不满足时：`scidata validate` 返回 1；`clean` / `run` 直接抛 `ValueError` 终止，不写半成品。

## 一份完整的配置

```yaml
input: examples/sample_raw.csv
value_columns: [value]
cost_column: cost_ms
id_columns: [sim_id]
output_cleaned: examples/cleaned.csv
output_summary: examples/summary.json

fill_strategy: median
outlier_method: iqr
outlier_chain: null
iqr_k: 1.5
chunksize: null

schema:
  required: [sim_id, step, value, cost_ms]
  numeric: [value, cost_ms]
quality:
  min_rows: 5
```

## 按列指定填充策略

```yaml
fill_strategy:
  value: median
  cost_ms: ffill
```

`ffill` / `bfill` 依赖行顺序，输入顺序即时间顺序时才有意义。

