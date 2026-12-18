# 故障排查

报错信息一律走 stderr，退出码 1，不打印堆栈。下面按出现频率排序。

## `[error] 配置里的列在数据中不存在`

```
ValueError: 配置中的 value_columns 在输入数据里不存在，请检查 configs 与 CSV 列名是否一致
```

先看真实列名：

```bash
python -c "import pandas as pd;print(list(pd.read_csv('你的文件.csv', nrows=1).columns))"
```

常见原因：CSV 带 BOM（首列名前面多了 `\ufeff`）、分隔符不是逗号、`value_columns` 写成 `Values`。

## `[error] 运行失败: ...`（配置路径写错）

`scidata clean --config x.yaml` 找不到文件时返回 1。相对路径以**仓库根**为基准，
不是当前工作目录。跨目录使用时一律写绝对路径最省心。

## `[error] schema 校验失败: 缺少必需列: ...`

`schema.required` 里列的列名在数据里不存在。要不改数据，要不改配置——不要在代码里 try/except 糊过去。

## `ModuleNotFoundError: No module named 'scidata_pipeline'`

没装包。`pip install -e ".[dev]"`；或者用老入口 `python src/run_batch.py`（不要求安装）。

## `ModuleNotFoundError: No module named 'clean'`（老代码）

`python src/xxx.py` 时 `sys.path[0]` 是 `src/`，所以 `from clean import ...` 只有在该目录下才成立。
两个办法：把 `src` 加进 `PYTHONPATH`，或改成 `from scidata_pipeline import ...`。

## 读 Parquet 报"需要 pyarrow"

```bash
pip install "scidata-pipeline[parquet]"
```

## `ModuleNotFoundError: No module named 'yaml'`

只装了 pandas 没装 PyYAML：`pip install -r requirements.txt`。

## 分块模式结果与单遍不一致

v1.0 起不应出现。如果真遇到：确认 `cleaning.clip.<col>.bounds_scope` 是 `global` 而不是 `per_chunk`；
再确认运行期间输入文件没被改写（manifest 里有 `inputs.*.sha256`）。这属于 bug，请开 issue 附上两份 summary。

## `zscore` 没截掉明显的异常值

预期行为，见 [FAQ](faq.md#zscore-为什么不截那个-9999)。改用 `mad` 或 `percentile`。

## Windows 下中文乱码

读写默认 UTF-8。CSV 若是 GBK，先转码：

```bash
python -c "import pandas as pd;pd.read_csv('a.csv',encoding='gbk').to_csv('b.csv',index=False,encoding='utf-8')"
```

## CI 里 `The version '3.9' ... was not found for Ubuntu 26.04`

`ubuntu-latest` 已滚到 26.04，setup-python 没有 3.9 在该镜像的构建。workflow 里固定 `runs-on: ubuntu-24.04`。
