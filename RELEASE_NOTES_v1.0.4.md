# v1.0.4 — 只读审计与模块边界

**发布日期**：2026-12-24 · [对比 1.0.3…1.0.4](https://github.com/wwweeerrr123/scidata-pipeline/compare/v1.0.3...v1.0.4)

这个版本**没有改任何清洗或统计口径**：`summary.json`、`manifest.json`、`cleaned.csv` 与 1.0.3 逐字段一致
（只有 `manifest.version` 从 `1.0.3` 变成 `1.0.4`），`python src/run_batch.py --config configs/demo.yaml`
依旧输出“填充缺失 1 个，截断异常 1 个 / 样本数 30”。改的是**读侧**：新增一份只读审计文档格式
`scidata-audit/v1` 与 `scidata audit` 子命令，并把校验报告的构建逻辑从 CLI 内部拆成独立模块。

## 适合谁

- 需要把一次清洗运行的“结果 + 门禁 + 指纹”打包成可复核 JSON / 文本的人
- 下游工具（例如 DSH 插件 `dsh-scidata-plugin 0.3.3` 的实时数据面板）想用**统一 schema** 读审计结果，而不是各自猜 `summary.json` 字段
- 想在不改变默认清洗行为的前提下，确认 Python 包仍然只有 `pandas` / `numpy` / `PyYAML` 三个依赖的人

## 有什么变化

### 只读审计 `scidata-audit/v1`

新增 `scidata_pipeline.audit` 模块：

| 导出 | 作用 |
| --- | --- |
| `AUDIT_SCHEMA` | 固定为 `"scidata-audit/v1"` |
| `build_audit(...)` | 由清洗汇总、manifest、契约、校验报告汇总出审计文档，固定 `readonly: true` |
| `load_audit_files(...)` | 只读取指定 JSON 文件（`summary` / `manifest` / `validation` / `contract`），缺文件时在 `available` 中如实标记 |
| `format_audit_text(audit)` | 生成人读文本摘要 |
| `audit_gates(validation)` | 把 `validate --baseline` 的 schema / quality / drift 结果聚合成 `OK` / `FAIL` / `SKIP` |

审计文档包含：`rows`、`cleaning`（真实缺失率、填充数、截断数、保留行数）、`columns`、`gates`、`drift`、
`fingerprint`（产物 SHA-256）、`input`、`contract`、`runtime`、`git`，以及按列分组的 `summary.groups`
（标识列与唯一值计数）。它**只读已有产物**，不写回任何数据文件。

### CLI

```bash
scidata audit --summary out/summary.json --manifest out/manifest.json \
              --validation out/validation.json --contract contract.yaml --json
```

- `--summary` / `--manifest` / `--validation` / `--contract` 至少传一个，否则退出码 2 并提示
- `--json` 把审计文档打印到标准输出；`--output <path>` 同时写入文件
- 只读：不修改被读入的任何文件

### 模块边界

- `build_validation_report` 从 `cli.py` 拆到 `scidata_pipeline.validation`，CLI 保留 `_build_validation_report` 别名，旧调用方无需改动
- `cli.py` 只负责参数解析与输出编排，校验/审计逻辑各自成模块

## 兼容性

- Python 3.9+，依赖仍只有 `pandas` / `numpy` / `PyYAML`
- 旧入口（`python src/run_batch.py --config …`、`python -m scidata_pipeline …`、console script `scidata`）与旧 tag `v1.0.0`–`v1.0.3` 均不变
- `bench/quality/` 新增审计样例：`demo-audit.json`、`demo-summary.json`、`validation-demo.json`、`demo-run-manifest.json`、`contract-demo.yaml`

## 测试

- `python -m unittest discover -s tests`：**96/96** 通过（新增 `tests/test_audit.py` 9 例）
- demo 输出回归：填充缺失 1 个，截断异常 1 个，样本数 30