# Changelog

本文件遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，
版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## [Unreleased]

### DSH Plugin 0.2.0（`dsh-scidata-plugin`，不改变 Python 核心版本与行为）

- 严格 `Config`（Standard Schema）校验与 `apply()` 同源校验：`projectRoot`/`pythonPath`/`timeoutMs`/`maxOutputBytes`，拒绝未知键与越界值
- 每流有界输出捕获（`maxOutputBytes` / `SCIDATA_MAX_OUTPUT_BYTES`，默认 32 KiB，保留头尾）；`summary.json` 读取上限 5 MiB；渲染摘要超 16K 字符时安全截断
- 取消/超时/卸载清理升级：POSIX 进程组 `SIGTERM`/`SIGKILL`、Windows 首次终止即 `taskkill /T /F`（父进程仍存活时清理整棵进程树，taskkill 失败回退直接子进程），2 秒宽限 + 1 秒硬停止兜底；修复后代进程持有管道导致永久挂起、Windows 孙进程在宽限期间孤儿化存活、abort 与 spawn 同步竞态时 AbortError 被误报为 spawnError、POSIX 上 Node 转发 signal 的 AbortError 事件抢先 settle 使进程组清理被跳过的问题，并新增真实进程树超时/abort 集成测试
- `validate` 真实校验失败仅在有 schema/quality 判定行且无 traceback 时映射为 `VALIDATION_FAILED`，内部崩溃保持 `NON_ZERO_EXIT`；新增 `ARTIFACT_MISSING`、`INVALID_MAX_OUTPUT_BYTES`、`INVALID_PROJECT_ROOT` 等明确错误
- `scidata_run` 使用 `yaml@2.9.1` 解析并编辑派生配置（支持 flow 根映射、`...` 后注释/空行，以及按 PyYAML 语义接受的重复键；覆盖前先删除所有同名键确保覆盖值最后生效；非法 YAML/非 mapping 提前报 `INVALID_CONFIG`）；`outlierMethod` 覆盖会清除 `outlier_chain` 确保生效；有界输出按 UTF-8 码点边界截断，不再产生 U+FFFD
- 新增 `locale/en.json`、`locale/zh.json`、`icon.svg`、`CHANGELOG.md`、`tsconfig.test.json`，完善 `exports`/`files`/`publishConfig`/`sideEffects`/`peerDependenciesMeta`，类型检查覆盖源码与测试
- TS 测试扩充到 68 个用例；README 同步配置、错误码、安全边界、打包发布与验证记录

## [1.0.3] - 2026-12-19

文档与工程卫生补丁版。**清洗/统计口径零改动**，`summary.json` / `manifest.json` 字段不变
（只有 `manifest.version` 从 `1.0.2` 变成 `1.0.3`），1.0.0–1.0.2 的配置文件与产物继续可用。

### Docs

- FAQ 每条问题改成独立二级标题，`docs/troubleshooting.md` 里原本指向不存在锚点的跳转现在能落到具体问题
- 修掉 FAQ 里两个在文档站上会 404 的链接（`../CITATION.cff`、`../ROADMAP.md` 改为 GitHub 绝对地址）
- 文档站开启 `mkdocs.yml` 的 `strict: true`：内部链接或页面缺失会直接把构建打红，而不是静默上线
- FAQ 的 13 个标题改用 `attr_list` 显式英文锚点（如 `#zscore-not-robust`）：mkdocs-material 默认
  会把中文标题的 id 压成 `_1`、`_2`，一旦增删条目旧链接就会指向别处
- Docs 工作流加 `pull_request` 触发（只构建、不部署），让 strict 在合并前就能拦住断链

### Changed

- 静态检查收紧：ruff 规则集从 `E,F` 扩到 `E,F,I,B,C4,RUF`（忽略中文全角标点相关的
  `RUF001/002/003`），一次清掉 30 处问题（多余 `int()` 转换 10、失效 `noqa` 8、
  `__all__` 未排序 4、import 未排序 4、推导式可简化 2、字面量拼接 2）
- mypy 开启 `warn_unused_ignores` / `warn_redundant_casts` / `check_untyped_defs`，
  删除 4 处失效的 `# type: ignore`
- 刻意不启用 pyupgrade（`UP`）：`X | None`、`list[str]` 在 Python 3.9 上需要 `from __future__`
  才安全，现在改是 170+ 处纯风格改动，收益不抵风险
- 打包元数据补 `Typing :: Typed` 分类器（包里本来就带 `py.typed`，之前元数据看不出来），
  并在 `pyproject.toml` 注明 mypy 目标写 3.10 的原因（mypy 2.x 不再支持 `--python-version 3.9`，
  3.9 兼容性由 CI 的 py3.9 job 保证）

## [1.0.2] - 2026-12-19

安全与质量收尾版本。**没有改动任何清洗/统计口径**，1.0.0 / 1.0.1 的配置与产物完全兼容。

### Added

- 覆盖率下限门禁：`coverage report --fail-under=85`（当前 91%），本地 `pyproject.toml` 与 CI 同步生效
- `.gitattributes`：统一 `eol=lf` 并把图片/压缩包标记为 binary，避免 Windows 检出后出现整文件 diff

### Fixed

- 消除两处循环导入（`registry` ↔ `cleaning`、`cleaning` ← `registry` 的运行期反向 import）：
  把 `MAD_TO_SIGMA` / `SCALAR_FILLS` / `POSITIONAL_FILLS` 下沉到无依赖的 `constants.py`，
  `cleaning` 继续再导出这些名字，老写法 `from scidata_pipeline.cleaning import POSITIONAL_FILLS`
  与 `from clean import POSITIONAL_FILLS` 均不变（对应 CodeQL `py/cyclic-import` 两条告警）
- `tests/test_v1.py` 同一模块既 `import scidata_pipeline` 又 `from scidata_pipeline import ...`
  的重复导入（对应 CodeQL `py/import-and-import-from` 告警）
- `.github/workflows/ci.yml` 补 `permissions: contents: read`，把 `GITHUB_TOKEN` 收窄到只读
- 版本号 `1.0.1` → `1.0.2`（`pyproject.toml`、`__version__`、`CITATION.cff`、README 引用块与示例产物、文档站页脚、manifest 断言同步）

（暂无计划中的破坏性变更，见 [ROADMAP.md](ROADMAP.md)）

## [1.0.1] - 2026-12-18

展示面、可发现性与文档补全版本。**没有改动清洗/统计逻辑**，1.0.0 的配置与产物完全兼容。

### Added

- `docs/comparison.md`：与"直接写 pandas 脚本"、数据质量断言框架、数据剖析工具、版本/编排工具、
  GUI 清洗工具的逐项对比，并明确写出不适用的场景
- README 新增"为什么用它 / 与直接 pandas 的区别 / 30 秒快速体验 / 真实输出示例 / 适用与不适用"五个区块，
  中英双语，首屏用一张 4 行表格回答"解决什么问题、给谁用、怎么跑、有什么效果"
- 文档站首页补齐快速开始、配置参考（最小可用 YAML）、方法说明（口径摘要表）、FAQ 精选、对比说明入口，
  并在正文与 `site_description` 中自然覆盖 scientific data cleaning / simulation logs /
  reproducible research / pandas pipeline / research data quality 等关键词
- README 徽章补 CodeQL 与 coverage（数值为本机 `coverage report` 实测 91%，非估算）
- `RELEASE_NOTES_v1.0.1.md`：面向使用者的发布说明（适合谁、装法、有什么变化、没有做什么）
- FAQ 新增 3 条：与 pandas 脚本的取舍、能处理多大数据量、Windows 控制台/GBK 编码怎么办

### Changed

- 版本号 `1.0.0` → `1.0.1`（`pyproject.toml`、`__version__`、`CITATION.cff`、manifest 断言同步）
- README 测试数从过期的 71 修正为实测 74，文档站架构图页脚同步为 `v1.0.1 · 74 tests`
- 文档站 `site_description` 改为中英双语 + 关键词，供搜索引擎与社交抓取使用

### Fixed

- README 中"30 秒跑通"的真实输出块补上实际会打印的 `[info] 质量规则全部通过` 一行，
  避免读者以为自己的输出少了东西
- 示例配置、构建产物文件名等处的版本号与当前版本对齐（`1.0.1`）

## [1.0.0] - 2026-12-18

### Added

- **src-layout 包化**：实现迁到 `src/scidata_pipeline/`，`src/clean.py`、`src/metrics.py`、
  `src/run_batch.py` 保留为 re-export 薄壳，旧命令与旧 API 继续可用
- **CLI 子命令**：`demo` `clean` `summarize` `validate` `report` `benchmark` `version`；
  `scidata` console script 与 `python -m scidata_pipeline` 等价
- **填充策略**：`ffill` `bfill` `constant`（原有 `median` `mean`），支持按列指定
- **异常策略**：`mad` `zscore` `percentile`（原有 `iqr`），新增 `outlier_chain` 多策略取交集
- **多格式 IO**：CSV / JSONL / NDJSON / JSON / Parquet（Parquet 需 `.[parquet]`）
- **分块读取**：`chunksize` 两遍扫描，全局填充值 + 全局边界，结果与单遍严格一致
- **schema 与质量规则**：必需列、数值可解析性、`min_rows`、`max_missing_ratio`、`value_range`、`unique`
- **审计 manifest**：输入 SHA256、配置快照、git commit/dirty、运行环境、UTC 时间戳
- **报告**：Markdown 与 HTML（HTML 做转义），新增 `output_report` / `output_html` / `output_manifest`
- **插件机制**：`register_fill` / `register_outlier` / `load_plugins`，附示例自定义方法
- **测试**：15 → 71 个用例，覆盖策略矩阵、分块一致性、报告、CLI、错误输入、边界值
- **工程**：ruff + mypy 通过、coverage 报告、`python -m build` 构建验证、
  CI 矩阵（Ubuntu 24.04 / Windows / macOS × Python 3.9–3.13）、CodeQL、Dependabot、pre-commit
- **文档**：MkDocs Material 站点（快速开始 / 配置 / 清洗口径数学定义 / API / CLI / 架构 / 数据字典 /
  FAQ / 迁移 / 排错 / 性能 / 复现实验），原创 SVG logo 与架构图
- **可运行示例**：合成数据生成器、端到端脚本、基准脚本与实测结果表、失败案例
- **容器**：`Dockerfile` 与 `.devcontainer/devcontainer.json`

### Changed

- `outlier_chain` 语义由"按顺序级联截断"改为"各策略区间取交集"，结果不再依赖列出顺序
- `clean_dataframe` 新增 `bounds` 参数；报告新增 `bounds_scope`、`methods` 字段
- `clip[col].clipped` 现在统计"最终区间外的样本数"，不再是把每步计数相加
- `pyproject.toml` 升到 1.0.0，新增 extras `dev` / `docs` / `parquet` 与 `scidata` 入口
- `license` 字段改为 SPDX 标识 `MIT` + `license-files`，去掉已弃用的 License 分类器
- 未知配置字段不再报错，收进 `config.unknown_keys` 并在 CLI 提示

### Fixed

- 分块模式与单遍结果不一致（原先按块算填充值与边界，结果随 `chunksize` 漂移）
- 旧测试 `test_unknown_method_raises` 用 `zscore` 当非法策略名（v1.0 起 zscore 合法），改用 `not_a_strategy`
- `zscore` 在小样本 + 单极端值下不截断的行为被测试与文档明确记录（不是修成"能截"，而是说清楚局限）

## [0.3.0] - 2026-12-17

### Added

- MAD 异常值策略（`outlier_method: mad`），默认仍为 `iqr`，旧配置兼容
- `pyproject.toml` 基础打包与 `scidata-pipeline` 命令行入口
- 测试扩充（含 MAD 口径、CLI 层用例）

## [0.2.0] - 2026-12-17

### Added

- MIT LICENSE、CITATION.cff（CFF 1.2.0）
- GitHub Actions CI、README 徽章与引用章节

## [0.1.0] - 2026-12-17

### Added

- 首个可用版本：数值化 / 中位数填充 / IQR 截断 / 批量指标汇总 / 配置驱动 CLI
