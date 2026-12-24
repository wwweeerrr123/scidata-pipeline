# CLI 参考

入口有两条，行为等价：

```bash
scidata <subcommand>              # console script（pip install 后可用）
python -m scidata_pipeline <subcommand>
```

## 全局

| 参数 | 说明 |
| --- | --- |
| `--version` | 打印 `scidata-pipeline <version>` |

## `demo`

```bash
scidata demo --output-dir out/demo
```

用包内自带的 `sample_raw.csv` 跑端到端，产出 `cleaned.csv`、`summary.json`、`manifest.json`、
`report.md`、`report.html`、`demo.yaml`。默认目录 `./scidata-demo`。

## `clean`

```bash
scidata clean --config configs/demo.yaml
```

只做清洗并写 `output_cleaned`。退出码 0/1。

## `summarize`

```bash
scidata summarize --config configs/demo.yaml
```

清洗 + 汇总，打印 JSON 到标准输出（不写 summary 文件），适合接管道：
`scidata summarize --config x.yaml > metrics.json`。

## `profile`

```bash
scidata profile --input demo_raw.csv [--config my.yaml] --output contract.yaml
```

0.3.0 新增：为真实数据生成 `contract.yaml`（`contract_version: 1`），记录数值列统计/分位数/21 点 `quantile_grid`/直方图、类别 categories、字符串长度统计与默认门禁阈值。不传 `--output` 时把契约打印到标准输出。

## `validate`

```bash
scidata validate --config configs/demo.yaml
scidata validate --config configs/demo.yaml --baseline contract.yaml [--strict-new-columns] [--json] [--report out.json]
```

只跑 schema 与质量规则，不写任何产物。通过返回 0，不通过返回 1 并把失败原因打到 stderr，可以直接放进 CI 当数据门禁。

0.3.0 起可用 `--baseline <contract.yaml>` 追加 schema 与分布漂移检查：缺列/类型退化/新列（`--strict-new-columns` 把新列当失败，否则告警）、PSI、JS 散度、KS 近似、缺失率变化、越界值、均值偏移、未见类别；输出结构为 `{ok, schema, drift, thresholds, errors, warnings}`，`--json` 输出 JSON，`--report` 同时写报告文件；drift 或 schema FAIL 时退出码为 1。

## `quality-bench`（别名 `bench-quality`）

```bash
scidata quality-bench --rows 1200 --seed 20261222 [--json] [--skip-plugin] [--plugin-entry ...] [--plugin-script ...]
```

0.3.0 新增：固定 seed 合成缺失、异常、漂移场景并真实执行清洗与基线门禁，输出缺失/异常/漂移准确率、F1、修复误差、列级漂移指标与核心/CLI/插件一致性。默认 1200 行/场景，真实评测结果与口径见仓库 `bench/quality/`。

## `audit`（1.0.4 新增）

```bash
scidata audit --summary out/summary.json --manifest out/manifest.json \
              [--validation out/validation.json] [--contract contract.yaml] [--json] [--output audit.json]
```

把已有的清洗汇总、运行 manifest、契约与 `validate --baseline` 报告汇总成一份**只读**审计文档（`schema: "scidata-audit/v1"`、`readonly: true`）：`rows`、`cleaning`（真实缺失率 / 填充数 / 截断数 / 保留行数）、`columns`、`gates`（schema / quality / drift → `OK` / `FAIL` / `SKIP`）、`drift`、`fingerprint`、`input`、`contract`、`runtime`、`git` 与分组 `summary.groups`。
`--summary` / `--manifest` / `--validation` / `--contract` 至少传一个，否则退出码 2；`--json` 打印 JSON，`--output <path>` 同时写入文件。**只读已有产物，不修改任何数据文件。**
## `report`

```bash
scidata report --config x.yaml --format md     # 或 --format html
```

生成人读报告；`--format html` 时会做 HTML 转义（有测试覆盖）。配置里没写 `output_report` / `output_html` 时，报告会写到当前目录的 `report.md` / `report.html`。

## `benchmark`

```bash
scidata benchmark --rows 200000 --chunksize 50000
```

合成正态数据 + 注入一个极端值，分别跑单遍与分块，打印真实耗时与统计量。
用于本地复现 README 里的性能表，不做任何估算。

## `version`

```bash
scidata version
```

打印版本、Python / pandas / 平台，以及已注册的填充与异常策略列表（插件注册的方法也会出现）。

## 退出码

| 码 | 含义 |
| --- | --- |
| 0 | 成功 |
| 1 | 配置缺失、schema/质量规则不通过、运行时错误（错误信息到 stderr，不吐堆栈） |

