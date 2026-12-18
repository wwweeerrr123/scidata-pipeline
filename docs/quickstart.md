# 快速开始

## 1. 准备环境

```bash
git clone https://github.com/wwweeerrr123/scidata-pipeline.git
cd scidata-pipeline
python -m venv .venv
# Windows
.venv\Scripts\activate
# macOS / Linux
source .venv/bin/activate
pip install -e ".[dev]"
```

## 2. 跑内置示例（老入口，行为与 v0.3.0 一致）

```bash
python src/run_batch.py --config configs/demo.yaml
```

```text
[1/4] 读取原始数据: sample_raw.csv (30 行, 4 列)
[2/4] 清洗完成: 填充缺失 1 个, 截断异常 1 个
[3/4] 指标汇总完成: 样本数 30
[4/4] 结果已保存: ...\examples\cleaned.csv | ...\examples\summary.json
```

## 3. 跑新入口（多出报告与 manifest）

```bash
scidata demo --output-dir out/demo
```

产物：

| 文件 | 内容 |
| --- | --- |
| `cleaned.csv` | 清洗后明细 |
| `summary.json` | 指标 + `cleaning` 审计 + `manifest` |
| `manifest.json` | 复现用：输入 SHA256、配置快照、git commit、环境 |
| `report.md` / `report.html` | 人读的报告 |
| `demo.yaml` | 本次实际生效的配置副本 |

## 4. 换成自己的数据

复制 `configs/demo.yaml`，改三处：

```yaml
input: data/my_log.csv
value_columns: [latency]
cost_column: elapsed_ms
```

再跑 `scidata clean --config my.yaml`。列名对不上会直接报错并列出现有列名，不会静默产出空结果。

## 5. 想让 CI 拦住脏数据

```bash
scidata validate --config my.yaml   # 0 = 通过，1 = schema/质量规则不满足
```
