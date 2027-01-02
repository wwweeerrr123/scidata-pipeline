# FAQ

下面这些是实际被问过、或者自己踩过的问题。每条都对应仓库里的代码或测试，能点进去核对。

## 为什么不删异常行，只截断？ {: #no-row-deletion }

删行会改变样本量，让"30 个 batch 的均值"变成"28 个 batch 的均值"，报告里很难交代。
截断保留样本、只压数值，`rows_in == rows_out` 可以当审计条件用。确实要删的场景可以在下游自己过滤。

## 默认为什么是 median + iqr？ {: #default-median-iqr }

仿真日志样本量通常不大（几十到几百），均值容易被单个溢出值带跑；IQR 只看四分位，
比 z-score 抗离群。两者都保守，适合"先跑通再调"。

## zscore 为什么不截那个 9999？ {: #zscore-not-robust }

因为 z-score 不稳健。单个极端值同时抬高均值与标准差，区间被撑到它自己之外。
这不是 bug，测试 `test_zscore_is_not_robust_to_single_outlier` 有意钉住。要抗离群用 `mad` / `percentile`。

## 分块模式的数字和小数据时不一样怎么办？ {: #chunked-consistency }

v1.0 起不会不一样了：分块走两遍扫描，第一遍算全局填充值与全局边界，第二遍套用。
`test_chunked_run_matches_full_run` 断言两种模式 4 位小数相等。

## 能不能只用某几列，别的不读？ {: #column-subset }

分块模式下第一遍只读数值列（指标列 + 耗时列），其余列不参与计算，但仍会随第二遍逐块读入并写出。

## 支持 Parquet 吗？ {: #parquet-support }

支持，但需要 `pip install "scidata-pipeline[parquet]"`（装 pyarrow）。没装时读 `.parquet` 会给出
明确的中文提示而不是 `ImportError` 堆栈。

## 能不能当库用，不要写文件？ {: #use-as-library }

`run(path, write_outputs=False)` 或者直接调 `clean_dataframe` + `summarize`。

## 为什么仓库里同时有 `src/clean.py` 和 `src/scidata_pipeline/cleaning.py`？ {: #compat-shim }

前者是兼容薄壳（re-export），保证 v0.1–v0.3 的脚本与文档继续可用；真正实现只在包里一份。

## 会不会发到 PyPI？ {: #pypi-status }

截至 v1.1.0 没有发。打包元数据与 `python -m build` 已验证（wheel 里 `py.typed`、示例数据、
`constants.py` 与 Python API 模块都在），发布属于需要账号权限的外部动作，由维护者决定。

## 能引用吗？ {: #citation }

可以，见 [CITATION.cff](https://github.com/wwweeerrr123/scidata-pipeline/blob/main/CITATION.cff)
与 README 的 BibTeX。没有 DOI，别写不存在的 DOI。

## 和直接写一段 pandas 脚本比，多花了什么、省了什么？ {: #vs-pandas-script }

多花的是一次读配置的成本（10 分钟）；省下的是口径漂移、手写 manifest、手写分块一致性校验、
报告拼装和 CI 门禁。逐项对照见 [对比说明](comparison.md)。一次性分析用 pandas 更省事。

## 能处理多大数据量？ {: #scale-and-memory }

本机（Windows 11 / Python 3.13 / pandas 2.3.3）20 万行单遍 0.379 s，分块（chunk=50000）0.426 s，
两者结果一致；测到几百万行没问题。但**分块不是 O(1) 内存**：IQR/MAD/分位数要完整分布，
数值列仍在内存里。复现命令 `scidata benchmark --rows 200000 --chunksize 50000`。

## Windows 控制台中文乱码 / `UnicodeEncodeError` 怎么办？ {: #windows-encoding }

v1.0 起包内做了 UTF-8 兜底（`console.ensure_utf8_streams()`），CI 在 windows-latest 上跑同一套用例。
如果是**输入文件**是 GBK 编码，目前需要先转成 UTF-8（`iconv` 或 pandas 读进来再写 CSV），
编码自动探测列在 [ROADMAP](https://github.com/wwweeerrr123/scidata-pipeline/blob/main/ROADMAP.md) 的 v1.1 里。