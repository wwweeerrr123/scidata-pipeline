# 迁移指南（v0.3 → v1.0）

## 结论先说

**大多数情况下不用改任何东西**：`configs/*.yaml` 不用动，`python src/run_batch.py --config ...`
的输出仍然是那四行。下面列的是"会感觉到变化"的地方。

## 1. 目录布局变了，但旧路径还能用

| v0.3 | v1.0 |
| --- | --- |
| `src/clean.py`（实现） | `src/scidata_pipeline/cleaning.py`（实现）+ `src/clean.py`（re-export） |
| `src/metrics.py`（实现） | `src/scidata_pipeline/metrics.py` + 薄壳 |
| `src/run_batch.py`（实现） | `src/scidata_pipeline/pipeline.py` + 薄壳 |

旧代码 `from clean import clean_dataframe` 仍然工作。新代码建议 `from scidata_pipeline import clean_dataframe`。

## 2. `outlier_chain` 的语义变了

v0.3：按顺序依次截断，前一步会改变后一步的分位数，结果依赖顺序。
v1.0：各策略在原始（填充后）序列上分别算区间，取**交集**，与顺序无关。

如果你依赖旧的"顺序级联"，请显式改成单策略或自行串联两次 `clip_outliers`。
变化原因与验证方式见 [清洗口径](cleaning-math.md) 与 `test_chain_result_independent_of_order`。

## 3. `clean_dataframe` 的返回值

- 参数新增 `bounds`（外部给定边界），默认 `None`，旧调用不受影响。
- 报告的 `clip[col]` 新增 `bounds_scope` 字段；`method` 语义不变（链式时为 `"chain"`）。
- `clipped` 现在是"最终区间外的样本数"，链式下不再是把每步计数相加。

## 4. 新增能力（不用也得）

- 填充：`ffill` `bfill` `constant`，支持 `fill_strategy: {col: strategy}`
- 异常：`zscore` `percentile`，`outlier_chain` 可任意组合
- 输入：JSONL / JSON / Parquet，`chunksize` 分块
- 输出：Markdown / HTML 报告，独立 `manifest.json`
- CLI：`scidata demo|clean|summarize|validate|report|benchmark|version`
- `python -m scidata_pipeline` 与 console script 等价

## 5. 配置字段兼容性

- 未知字段不再报错，只收集到 `config.unknown_keys` 并在 CLI 提示一次（旧配置加新版本更平滑）
- 新增 `schema` / `quality` / `plugins` / `output_report` / `output_html` / `output_manifest`
- `output_report` 默认 `None`：**不会**因为升级就多写一个 `examples/report.md`

## 6. 测试数量变化

v0.3：15 个用例。当前（v1.0.2）：74 个。原有 15 个全部保留（其中 `test_unknown_method_raises` 的
"非法策略名"从 `zscore` 改成 `not_a_strategy`，因为 v1.0 起 `zscore` 是合法策略）。

## 7. 升级检查清单

```bash
pip install -e ".[dev]"
python -m unittest discover -s tests -v      # 应全绿
python src/run_batch.py --config configs/demo.yaml
# 确认输出仍是：填充缺失 1 个, 截断异常 1 个, 样本数 30
```
