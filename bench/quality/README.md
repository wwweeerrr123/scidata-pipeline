# SciData-Pipeline 0.3.0 P0 评测

本目录记录 `0.3.0` P0 能力的真实执行产物；所有数字来自 `python bench/quality/run.py`（本机 Windows 11 / Python 3.12.14 / pandas 2.3.3 / numpy 2.3.5，seed `20261222`），不包含手填或估算值。

## 评测口径

- **样本**：固定 seed 生成三组各 1200 行的合成表（`value`/`cost_ms` 数值列 + `cat` 类别列 + 标识列）。
  - 缺失场景：注入 239 个缺失格（union 行），真实执行 `median` 填充，统计注入位置识别与填充/完整性。
  - 异常场景：注入 60 个越界离群点，真实执行 `iqr` 截断，统计检测 TP/TN/FP/FN、F1、修复误差与截断区间。
  - 漂移场景：10 列中 5 列发生均值/分布/缺失/类别漂移，构造 `contract.yaml` 后调用 `validate --baseline`，按列统计 PSI/JS/KS、告警/失败状态与漂移识别。
- **一致性**：同一配置与数据分别由 Python 核心、Python CLI、DSH 插件调用，比较清洗产物/摘要（5 个场景全部一致）。
- **复现**：

```bash
PYTHONPATH=src:.pydeps python bench/quality/run.py
```

脚本会重写本目录的 `results-0.3.0.json`、`contract-demo.yaml`、`validation-demo.json`、`demo-run-manifest.json`。

## 实测结果（`results-0.3.0.json`）

| 指标 | 实测值 |
| --- | --- |
| 整体准确率 `overall_accuracy` | 0.858489（85.85%） |
| 缺失填充完整率 / MAE / RMSE | 1.000 / 4.83597 / 5.658954 |
| 异常检测准确率 / F1 / 精确率 / 召回率 | 0.994167 / 0.938053 / 1.000 / 0.883333 |
| 异常修复 MAE / RMSE | 25.58065 / 26.296162 |
| 漂移准确率 / F1 / 误报率 | 1.000 / 1.000 / 0.000 |
| 漂移列均值 PSI / 稳定列均值 PSI | 0.792604 / 0.0 |
| 核心 vs CLI 一致 | 5/5 |
| 插件 vs CLI 一致 | 5/5 |

### 漂移列级结果（`scenarios.drift.column_metrics`）

| 列 | 状态 | PSI |
| --- | --- | --- |
| x0 | fail | 2.525995 |
| x1 | fail | 0.406606 |
| x2 | warn | 0.217461 |
| x3 | fail | 0.020355 |
| x4–x7 | ok | 0.0 |
| cat0 | fail | 5.372519 |
| cat1 | ok | 0.0 |

### 产物

- `contract-demo.yaml`：`scidata profile` 生成的 `contract_version: 1` 契约（含分位数、直方图、类别分布、默认阈值）。
- `validation-demo.json`：`scidata validate --baseline` 报告，`ok: true`。
- `demo-run-manifest.json`：一次真实运行生成的 manifest（含确定性 `fingerprint`）。
- `results-0.3.0.json`：完整评测 JSON；DSH 数据面板由 `dsh-plugin/scripts/sync-dashboard.mjs` 从这里读取并渲染。