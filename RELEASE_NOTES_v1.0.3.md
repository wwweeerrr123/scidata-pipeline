# v1.0.3 — 文档与工程卫生补丁

**发布日期**：2026-12-19 · [对比 1.0.2…1.0.3](https://github.com/wwweeerrr123/scidata-pipeline/compare/v1.0.2...v1.0.3)

这个版本一个算法都没动，改的全是"读的人会踩空"和"以后会慢慢腐烂"的地方：文档站的死链与错位锚点、
只在合并后才生效的文档校验、静态检查规则，以及一条打包元数据。之所以发一个正式 tag，是为了让
下载 Release 压缩包的人拿到的文档，和仓库里修好的版本是同一份。

## 适合谁

- 从 v1.0.2 的 Release 下载过源码包、发现文档站链接点不开的人
- 会照着 README / 文档站上手的人：FAQ 现在每条问题都能被精确跳转，不再"点过去停在页顶"
- 想提 PR 的人：文档 PR 现在在合并前就会跑 `mkdocs build --strict`，写错链接当场红
- 关心代码质量的人：ruff 从 `E,F` 扩到 `E,F,I,B,C4,RUF`，mypy 三个更严开关打开，仍是 0 issue / 0 error

## 有什么变化

### 文档（面向读者）

- `docs/faq.md` 的 13 条问题改成独立二级标题，并挂语义化英文锚点：
  `#no-row-deletion`、`#default-median-iqr`、`#zscore-not-robust`、`#chunked-consistency`、
  `#column-subset`、`#parquet-support`、`#use-as-library`、`#compat-shim`、`#pypi-status`、
  `#citation`、`#vs-pandas-script`、`#scale-and-memory`、`#windows-encoding`
- 修掉 FAQ 里两个在文档站上会 404 的相对链接（`../CITATION.cff`、`../ROADMAP.md` → GitHub 绝对地址）
- `docs/troubleshooting.md` 里"zscore 为什么不截 9999"的跳转，现在真的落到那条 FAQ 上

> 为什么之前是坏的：`mkdocs-material` 的 slugify 只保留 ASCII，中文标题会被整段丢弃，
> `## zscore 为什么不截那个 9999？` 实际生成 `zscore-9999`；纯中文标题更会退化成 `_1`、`_2`，
> 增删一条 FAQ 就让后面所有 id 整体错位。显式锚点把这个隐患一次解决。

### 文档工程

- `mkdocs.yml` 开启 `strict: true`：内部链接、锚点、缺页会直接让构建失败，而不是静默发布断链站点
- `.github/workflows/docs.yml` 增加 `pull_request` 触发（只构建、不部署），strict 在合并前生效
- 打开 `attr_list` 扩展，支持标题自定义锚点

### 静态检查与元数据

- ruff 规则集 `E,F` → `E,F,I,B,C4,RUF`，清掉 30 处问题（多余 `int()`、失效 `noqa`、`__all__` 未排序、
  import 未排序、可简化推导式、字面量拼接）；`RUF001/002/003`（中文全角标点误报）显式忽略
- mypy 打开 `warn_unused_ignores`、`warn_redundant_casts`、`check_untyped_defs`，删掉 4 处失效的
  `# type: ignore`
- 刻意不启用 pyupgrade（`UP`）：`X | None` / `list[str]` 在 Python 3.9 上需要 `from __future__`
  才安全，那是 170+ 处纯风格改动，收益不抵风险
- `pyproject.toml` 补 `Typing :: Typed` 分类器（包内本来就带 `py.typed`），并注明 mypy 目标写 3.10
  的原因：mypy 2.x 已不接受 `--python-version 3.9`，3.9 兼容性由 CI 的 py3.9 job 兜住

## 怎么装

```bash
git clone https://github.com/wwweeerrr123/scidata-pipeline.git
cd scidata-pipeline
pip install -e ".[dev]"
scidata demo        # 填充缺失 1 个，截断异常 1 个，样本数 30
```

仍未发布到 PyPI——`pip install scidata-pipeline` 会命中同名第三方包，请用上面的方式或
`pip install "scidata-pipeline @ git+https://github.com/wwweeerrr123/scidata-pipeline.git@v1.0.3"`。

## 验证

| 项 | 结果 |
| --- | --- |
| 单元测试 | 74 passed（3 OS × Python 3.9–3.13 矩阵） |
| 覆盖率 | 91%（980 statements / 90 missed），门禁 85% |
| ruff / mypy | 0 issue / 18 文件 0 error |
| CodeQL / Dependabot / 密钥扫描 | 0 / 0 / 0 告警 |
| 文档站 | `mkdocs build --strict` 通过，线上 15 个页面 0 断链 |
| 构建 | sdist + wheel，wheel 内含 `py.typed`、`data/sample_raw.csv`、`constants.py` |

## 兼容性

- 清洗算法、统计口径、`summary.json` / `manifest.json` 字段结构全部不变
  （只有 `manifest.version` 从 `1.0.2` 变成 `1.0.3`）
- CLI 七个命令、旧入口 `python src/run_batch.py --config ...`、`clean` / `metrics` 薄壳全部不变
- 依赖下限不变：`pandas>=2.0,<3.0`、`numpy>=1.23,<3.0`、`PyYAML>=6.0,<7.0`

## 没有做什么

- 没有改任何清洗/统计行为，`rows_in == rows_out` 的截断语义照旧
- 没有新增运行时依赖，没有改 Python 版本下限（仍 3.9+）
- 没有刷星、互赞或任何流量操作；star 只来自真实用户