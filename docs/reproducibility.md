# 复现实验

这一页回答一个问题：**别人拿到你的仓库，能不能复现出同一份 `summary.json`？**

## 1. manifest 里有什么

每次运行都会生成 `manifest`（内嵌在 `summary.json` 里，也可通过 `output_manifest` 单独落盘）：

| 字段 | 内容 |
| --- | --- |
| `tool` / `version` | `scidata-pipeline` / `1.0.0` |
| `generated_at` | UTC 时间戳（ISO 8601） |
| `inputs` | 每个输入文件的名字、字节数、**SHA256** |
| `config` | 本次生效的配置快照（含默认值） |
| `config_path` | 原始配置文件路径 |
| `git` | `commit`、`dirty`（工作区是否有未提交改动） |
| `runtime` | Python / pandas / numpy / 平台 |
| `cleaning` | 与 `summary.cleaning` 同源的审计字段 |
| `extra` | 调用方自定义附加信息 |

有了 `inputs.*.sha256` 和 `config` 快照，别人不需要你的原始数据也能确认"是不是同一份输入、同一套口径"。

## 2. 复现步骤

```bash
git clone https://github.com/wwweeerrr123/scidata-pipeline.git
cd scidata-pipeline
python -m venv .venv && .venv\Scripts\activate
pip install -e ".[dev]"

python src/run_batch.py --config configs/demo.yaml
python -c "import json;d=json.load(open('examples/summary.json',encoding='utf-8'));print(d['samples'], d['cleaning']['filled'], d['cleaning']['clip']['value']['clipped'])"
```

预期 `30 {'value': 1, 'cost_ms': 0} 1`。

## 3. 校验输入没被改过

```bash
python -c "import json,hashlib;m=json.load(open('examples/summary.json',encoding='utf-8'))['manifest'];p=list(m['inputs'])[0];print(m['inputs'][p]['sha256']);print(hashlib.sha256(open(p,'rb').read()).hexdigest())"
```

两行一致就说明输入文件与运行时是同一份。

## 4. 论文里怎么写

建议在方法或补充材料里写清四件事：

1. 工具版本与 commit：`scidata-pipeline 1.0.0`，commit 见 `manifest.git.commit`
2. 清洗口径：`fill_strategy`、`outlier_method`（或 `outlier_chain`）、对应系数
3. 输入数据指纹：`manifest.inputs.<file>.sha256`
4. 环境：`manifest.runtime`

这四行比"我们用 Python 做了数据清洗"有用得多。

## 5. DOI 说明

仓库已具备 Zenodo 归档条件（`CITATION.cff` + `LICENSE` + tag），但 **v1.0.0 没有申请 DOI**。
如果之后在 Zenodo 授权并归档，请只引用真实生成的 DOI，不要提前写一个不存在的编号。
