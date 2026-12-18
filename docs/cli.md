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

## `validate`

```bash
scidata validate --config configs/demo.yaml
```

只跑 schema 与质量规则，不写任何产物。通过返回 0，不通过返回 1 并把失败原因打到 stderr，
可以直接放进 CI 当数据门禁。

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

