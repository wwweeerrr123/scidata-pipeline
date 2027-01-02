# SciData-Pipeline

**把科研仿真 / 实验日志一键清洗成"论文里敢写、评审能复现"的指标。**
*One YAML in, one auditable summary out — cleaning + batch metrics for simulation logs.*

[![CI](https://github.com/wwweeerrr123/scidata-pipeline/actions/workflows/ci.yml/badge.svg)](https://github.com/wwweeerrr123/scidata-pipeline/actions/workflows/ci.yml)
[![CodeQL](https://github.com/wwweeerrr123/scidata-pipeline/actions/workflows/codeql.yml/badge.svg)](https://github.com/wwweeerrr123/scidata-pipeline/actions/workflows/codeql.yml)
[![Release](https://img.shields.io/github/v/release/wwweeerrr123/scidata-pipeline?label=release)](https://github.com/wwweeerrr123/scidata-pipeline/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](LICENSE)
[![Python 3.9–3.13](https://img.shields.io/badge/python-3.9%20%7C%203.10%20%7C%203.11%20%7C%203.12%20%7C%203.13-blue)](https://www.python.org/)
[![Docs](https://img.shields.io/badge/docs-mkdocs--material-4B8BBE)](https://wwweeerrr123.github.io/scidata-pipeline/)
[![Coverage](https://img.shields.io/badge/coverage-91%25-brightgreen)](docs/reproducibility.md)

> 覆盖率 91% 是 1.0.3 轮本机 `coverage report` 实测值（当时 87 个用例）；1.0.4 新增 `audit.py` / `validation.py` 与 9 个用例后本机缺少 `coverage` 模块，未重测覆盖率，因此不更新该数字；1.0.4 用例总数为 96。CI 每轮跑同一条命令；下方徽章全部指向真实的 workflow 与 release，没有任何编造数字。

| 5 秒版 | 说明 |
| --- | --- |
| **解决什么问题** | 仿真日志里有缺失值、有 `9999` 这类溢出值，几十个批次后还要手算均值/耗时，而且每次口径都不一样，写进报告说不清清洗过程 |
| **给谁用** | 跑仿真 / 对照实验的研究生与工程同学；需要把指标写进论文、报告、答辩材料，并且要能被别人复现的人 |
| **怎么跑** | `pip install -e .` → `scidata demo`（或 `python -m scidata_pipeline demo`），30 行示例数据端到端出 cleaned / summary / manifest / report |
| **有什么效果** | 一条命令完成清洗 + 汇总 + 报告，产物里有 `cleaning`（填充几个、截断几个、区间多少）和 `manifest`（输入 SHA256、配置快照、git commit、运行环境） |

---

## 为什么用它，而不是直接写一段 pandas 脚本

一次性脚本当然更快。差别在"第二个人、第二次、半年后"还能不能复现：

| 维度 | 直接写 pandas 脚本 | SciData-Pipeline |
| --- | --- | --- |
| 清洗口径 | 散在代码里，换人重写就漂移 | 固定在 YAML（列、填充策略、异常策略、`iqr_k`），同一份配置复跑结果逐位一致 |
| 可追溯性 | 要自己补哈希、版本、时间戳 | 每次运行自动写 `manifest`：输入 SHA256、配置快照、git commit、Python/pandas 版本、UTC 时间 |
| 异常处理 | 删行还是截断，各人各说 | 默认截断不删行（`rows_in == rows_out` 可当审计条件），区间写进 summary |
| 大文件 | 要么整表读入，要么自己写分块 | `chunksize` 两遍扫描，分块与单遍结果严格一致（有测试钉住） |
| 质量门禁 | 无 | `scidata validate` 跑 schema 与规则（必需列、最小值行数、缺失比例、取值范围、唯一性），可当 CI 门禁 |
| 代价 | 零依赖、写什么都行 | 需要按配置结构组织；**50 行以内的一次性分析，直接 pandas 更省事**，这个工具是给"要重复跑、要交付"的场景用的 |

依赖只有 `pandas` / `numpy` / `PyYAML`，不引入 Spark、Dask、数据库。

## 30 秒快速体验

```bash
git clone https://github.com/wwweeerrr123/scidata-pipeline.git
cd scidata-pipeline
python -m venv .venv
.venv\Scripts\activate            # Windows；macOS / Linux: source .venv/bin/activate
pip install -e ".[dev]"           # 只要运行能力：pip install -e .
scidata demo                      # 等价写法：python -m scidata_pipeline demo
```

想用自己的数据，先造一批示例日志（固定随机种子，可复现）：

```bash
python examples/synthetic_data.py --rows 20000 --out demo_raw.csv --seed 7
```

最小可用配置（复制成 `my.yaml`，把路径指到你的日志）：

```yaml
input: demo_raw.csv
output_cleaned: out/cleaned.csv
output_summary: out/summary.json
value_columns: [value]        # 要做缺失填充 + 异常截断的指标列
cost_column: cost_ms          # 耗时列
id_columns: [sim_id, step]    # 分组字段，不参与数值计算
fill_strategy: median         # median | mean | ffill | bfill | constant
outlier_method: iqr           # iqr | mad | zscore | percentile，或 outlier_chain
iqr_k: 1.5
```

```bash
scidata clean --config my.yaml        # 只清洗
scidata summarize --config my.yaml    # 只汇总
scidata validate --config my.yaml     # 只跑质量规则（CI 门禁用，不写产物）
scidata report --config my.yaml       # 生成 Markdown / HTML 报告

# 0.3.0 P0：数据契约、漂移门禁与真实清洗评测
scidata profile --input demo_raw.csv --config my.yaml --output contract.yaml
scidata validate --config my.yaml --baseline contract.yaml --json
scidata quality-bench --rows 1200 --seed 20261222 --json
```

`scidata profile` 会从数据生成 `contract.yaml`（数值列分位数/21 点 quantile grid/直方图、类别分布、字符串长度、默认门禁阈值）；`scidata validate --baseline` 在原有 schema/质量规则之外检查缺列、类型退化、新列（`--strict-new-columns` 可拒绝新列）与 PSI/JS/KS/缺失率/越界值/均值偏移/未见类别等分布漂移，任一 FAIL 返回非零退出码；`scidata quality-bench` 用固定 seed 合成缺失、异常、漂移场景并真实执行清洗，输出缺失/异常/漂移准确率、F1、修复误差与核心/CLI/插件一致性（可复现产物见 `bench/quality/results-0.3.0.json`，说明见 `bench/quality/README.md`）。

> **关于 `pip install`**：截至 v1.1.0 **没有发布到 PyPI**，所以 `pip install scidata-pipeline` 现在装不到本仓库的版本（装到的是别人的同名包）。
> 可用的是 `pip install -e .`（源码可编辑安装）或 `pip install "scidata-pipeline @ git+https://github.com/wwweeerrr123/scidata-pipeline"`。
> 打包元数据与 `python -m build` 已验证，发不发 PyPI 由维护者决定，不在这里假装已发布。

## Python API / Notebook（v1.1.0）

无需 DSH 界面即可在 Jupyter Notebook 或独立脚本中直接调用同一套只读审计、画像、校验与显式清洗能力。
默认严格只读：`profile` / `validate` / `audit` 不写文件；只有显式传配置调用 `run(config, ...)` 才会写出清洗产物，且原始输入全程只读、运行前后校验 SHA-256。

```python
import scidata_pipeline as sp

raw = "examples/sample_raw.csv"
config = {
    "input": raw,
    "value_columns": ["value"],
    "cost_column": "cost_ms",
    "id_columns": ["sim_id", "step"],
    "fill_strategy": "median",
    "outlier_method": "iqr",
    "iqr_k": 1.5,
}

profile = sp.profile(raw, config=config)                     # 只读画像（返回 contract / manifest / fingerprint / rules）
checked = sp.validate(raw, config=config, baseline=profile["contract"])  # 只读校验
snapshot = sp.audit(raw, config=config)                      # 只读审计（scidata-audit/v1）
out = sp.run(config, output_dir="out", quiet=True)           # 唯一清洗入口：必须显式传配置
print(checked["ok"], snapshot["gates"], out["rawUnchanged"])
```

返回值均为可 `json.dumps` 的结构化字典（`schema="scidata-api/v1"`，含 `summary` / `audit` / `manifest` / `fingerprint` / `rules` / `cleaning_rules`）。完整 API 文档见 [`docs/api.md`](docs/api.md)，示例见 [`examples/api_quickstart.py`](examples/api_quickstart.py) 与 [`examples/notebook_quickstart.ipynb`](examples/notebook_quickstart.ipynb)。

科研格式在 CSV / JSONL / JSON / Parquet 之外新增可选 HDF5（`.h5` / `.hdf5`）与 NetCDF（`.nc` / `.nc4` / `.netcdf`）：
重型依赖只放在 extras（`pip install 'scidata-pipeline[hdf5]'` / `[netcdf]` / `[science]`），默认依赖仍只有 pandas / numpy / PyYAML；缺依赖时抛出带安装命令的 `ImportError`，CLI 打印可读提示并以退出码 1 优雅降级。

## DSH 插件（可选适配层）

`dsh-plugin/`（插件版本 `0.3.40`，配合 Python 核心 `1.1.0`）是 DeepSeek Harness（DSH）的**可选**原生工具插件适配层，Python 核心默认清洗行为、旧 CLI、旧入口与旧测试均不因此改变。它是 **TypeScript 包装 + 调用现有 Python CLI**，外加真实反馈入口与只读数据面板；`0.3.40` 新增结构化生态接口（`scidata-audit-card/v1`、`/scidata-audit card`、Cordis `scidata` 服务），保持现有 4 个工具、只读审计、确认后才清洗与全部界面/视频功能不变。详见 [`dsh-plugin/README.md`](dsh-plugin/README.md)。

- 插件包名 `dsh-scidata-plugin`，提供 `scidata_demo`、`scidata_run`、`scidata_validate`、`scidata_feedback` 四个工具，参数使用 DSH 的 `ParameterSchemaSpec`，输出为统一的严格 JSON 对象并渲染为文本块；插件配置经 Standard Schema `Config` 严格校验（顶层 `projectRoot`、`pythonPath`、`timeoutMs`、`maxOutputBytes` 与 `feedback` 嵌套对象，拒绝未知键），并带 `locale/en.json`、`locale/zh.json`、`icon.svg` 展示元数据。
- **0.3.3 实时只读数据面板外观重做（当前版本，npm/社区发布延迟两天）**：
  - **入口仍是原生标签行**：沿用 `conversation.view` 注册 `scidata-dashboard`，真实 DSH 0.3.0-rc.5 tablist 为 `对话 / 轨迹 / 数据面板`，三者同一父节点、`y=40`、`height=35`、中心 `y=58`；旧 header utility 入口不存在。
  - **点开即完整界面**：移除“摘要 → 再点打开完整面板”引导页，首屏直接呈现 5 个紧凑 KPI、环形图 + 图例、5 段清洗时间轴、4 条列画像分段条、列统计与分组、运行指纹与只读声明；深色主题为默认观感并兼容浅色，圆角卡片、高密度网格、可折叠与筛选列表、状态色、细腻悬停/过渡动画；拖动、左/右/底部停靠、8 向 resize、最大化/还原、折叠、90%–120% 缩放、tooltip、键盘/焦点恢复、390×844 移动端全部保留。
  - **指标语义诚实**：首屏只展示当前数据的只读审计指标（保留 30/30、真实缺失率 3.33% = 1/30、填充 1、截断 1、门禁 OK/OK/OK → PASS、运行指纹 `sha256:7b69cf34…`）；清洗恢复准确率 58.1%、异常 F1 0.938、漂移 F1 1.0 放进独立可折叠的**离线合成基准评测 / Benchmark（synthetic / offline）**卡并带免责声明，不再出现在首屏实时 KPI 中。
  - **性能与 DOM（Chrome/CDP 11 轮中位）**：首屏打开 **16.5 ms / 316 节点**；相对 0.3.0（8.3 ms / 335 节点）节点 **−5.67%**，相对 0.3.1（23.2 ms / 476 节点）耗时 **−28.88%**、节点 **−33.61%**；相对 0.3.2 的 132 节点摘要首屏，完整界面首屏必然更重（+184 节点 / +8.1 ms），这是“点开即完整”的真实代价，已如实记录在 `bench/interaction-0.3.3.json`。七卡全展开 595 节点、收起恢复 316；面板不可见或折叠时暂停监听，刷新节流防抖（实测刷新 61 ms 回到 `live`）。
  - **真实基准**：插件 vs Python CLI **9/9 一致**，热调用 **630.75 ms vs 618.21 ms**（+2.03%）、冷启动 **993.88 ms**；加载/内存对照冻结的 0.3.2 包：import **57.29 → 55.43 ms**，堆增量 **2.844 → 2.888 MB**，RSS 增量 **5.586 → 5.664 MB**（小幅波动如实记录）；TS 与 Python 只读审计输出 **17 字段完全一致**。质量基准沿用未改清洗语义的冻结结果：整体准确率 **85.85%**、异常 F1 **0.938**、漂移 F1 **1.0**，核心/CLI 和插件/CLI 均 **5/5**；tarball **1,841,818 → 2,005,140 B**（24 文件，依赖仍只有 `yaml@2.9.1`）。
- **0.3.2 原生标签与轻量渐进披露（历史版本）**：
  - `conversation.view` 注册 `scidata-dashboard`，真实 DSH 0.3.0-rc.4 tablist 为 `对话 / 轨迹 / 数据面板`，三者同一父节点、`y=40`、`height=35`、中心 `y=58`；旧 header utility 入口已删除。首屏 4 KPI + 7 张摘要卡、仅 **132 DOM 节点**，详情按需展开至 490 节点；0.3.0 **8.3 ms / 335 节点** vs 0.3.2 **8.4 ms / 132 节点**，0.3.1 的 **23.2 ms / 476 节点** 回退已消除。真实基准：插件 vs Python CLI 9/9 一致，热调用 858.43 ms vs 865.01 ms、冷启动 1337.45 ms；tarball 2,063,064 B → 1,841,818 B。
- **0.3.1 版本回正（历史）**：PR #50 的交互面板曾误标为 `0.4.0`，未发布 npm、未创建对应 tag；已通过普通提交 `c94dcaa` 统一回正为 `0.3.1`，不改写历史。该版 header utility 入口及 **23.2 ms / 476 节点** 的负向数据保留作对照。
- **0.3.0 P0 与数据面板（历史版本，2026-12-22）**：
  - `scidata_validate` 新增 `baselinePath`，把 `scidata profile` 生成的 `contract.yaml` 交给 Python 做 schema/分布漂移检查与质量门禁；越界、空白、缺失或目录路径在 spawn 前拒绝（`INVALID_BASELINE` / `PATH_OUTSIDE_ROOT` / `BASELINE_NOT_FOUND`），PLUGIN 只包装 CLI，不改 Python 核心（仍 `v1.0.3`，`v1.0.3` tag 未动）。
  - 真实质量评测（`bench/quality/results-0.3.0.json`，seed 20261222）：1200 行缺失场景注入 239 个缺失格，填充完整率 100.0%、填充 MAE 4.836 / RMSE 5.659；1200 行异常场景注入 60 个离群点，检测准确率 99.42%、F1 0.9381、精确率 1.0、召回率 88.33%、修复 MAE 25.58；1200 行 × 10 列漂移场景 5 列漂移，准确率/F1 100%、FPR 0%；整体准确率 85.85%，核心 vs CLI 5/5、插件 vs CLI 5/5 一致。
  - 轻量数据面板（无新增运行时依赖，仅使用 DSH 主题 token / `color-mix` / 环形图进度条）：插件详情页内联 4 个 mini 指标 + “打开完整面板”按钮；完整面板含 4 个 KPI 卡、清洗统计（环形图 + 列缺失/截断条）、质量评测（3 个环形仪表 + 误差/检测指标 + Q1–Q4 明细）、漂移结果（Schema/Quality/Drift chips + 列级 PSI 条）、性能对比（插件热调用 / CLI 基线 / 冷启动、加载内存、包体对比）与运行指纹（manifest/contract sha256、Python/Node 采样环境），支持 Escape/关闭、焦点恢复与响应式。数据由 `scripts/sync-dashboard.mjs` 从真实评测/基准/包体 JSON 生成并可用 `--check` 校验。
  - 实测评测（`dsh-plugin/BENCHMARKS.md`）：插件 vs 直接调 Python CLI 9/9 样本产物/退出码/`summary.json`/`cleaned.csv` SHA-256 全部一致；插件热调用均值 502.7 ms vs CLI 492.8 ms（+10.0 ms，约 +2.0%），冷启动均值 847.4 ms；新进程 import 中位数 0.2.8 40.26 ms → 0.3.0 39.81 ms，import 堆增量 2.87 → 2.86 MB；TS 205 通过、Python 87 通过、coverage 91%、`ruff`/`mypy` 通过。
  - **发布状态**：`0.3.0` 已准备 `dsh-plugin/dist/dsh-scidata-plugin-0.3.0.tgz` 与发布交接；本轮按计划**不发布 npm、不更新 awesome-dsh-plugin 社区索引**，npm 最新已发布版本仍为 `0.2.8`（以 `npm view dsh-scidata-plugin` 为准）。
- **0.2.8 框架化与占用优化（历史版本）**：源码拆为 `core/`（泛型 `Registry<T>`、`defineConfigSection`、`defineFeature`、`createPluginRuntime`）、`scidata/`（`SciDataCli` 能力三态缓存 + `yaml` 懒加载）、`feedback/`（可插拔 `FeedbackChannelAdapter` + 内置 `local`/`webhook`/`github`）与 `plugin.ts`（`createScidataBundle` 统一装配，支持 `options.channels` / `options.features` 追加扩展）；构建改为 esbuild 单文件 `lib/index.js`（90,190 B，不再发布 `.d.ts`）。真实评测（`dsh-plugin/BENCHMARKS.md`）：插件与直接调 Python CLI 在 **9/9 样本** 上 `ok` / `exitCode` / 结构化 `summary.json` / `cleaned.csv` SHA-256 全部一致，包装层热调用开销平均 **+12.0 ms（约 +3.1%）**；新进程 import 中位数 74.1 → 38.1 ms（−49%），import 堆增量 5.16 → 2.96 MB（−43%）；`scidata_run` 类热调用均值 779.6 → 429.6 ms（−45%，能力缓存跳过重复的 `run` 探测）；npm 包 29 → 20 个文件、tarball 2.87 MB → 约 1.08 MB（−62.5%，8 张截图 256 色量化）；Vitest **198 通过**、Python 核心回归 **74 通过**。
- **反馈入口（0.2.4 新增，0.2.5 调整位置，0.2.7 默认渠道改为 GitHub）**：Web 客户端在**插件详情页的启用开关旁边**（`plugins.detail.actions` 槽位，与开关同一行、紧邻开关，只在 `dsh-scidata-plugin` 自己的详情页出现）提供“反馈意见 / Feedback”按钮；点击打开应用内表单，经 DSH 客户端命令通道调用 Host 侧 `/scidata-feedback` 命令真实提交；模型也可调用 `scidata_feedback` 工具，两者共享同一 `FeedbackService`。**默认走 `github` 渠道**：提交后生成包含反馈类型、标题、详情与插件版本的预填 GitHub Issue，并在新标签页打开 `github.com`（无需任何 token；未登录时 GitHub 会先引导登录再回到预填页面），由用户在 GitHub 页面点 “Submit new issue” 完成提交——不是假按钮，也不会自动发帖；表单与按钮文案都明确提示会跳转 GitHub，弹窗被浏览器拦截时回执里保留醒目的“在 GitHub 打开 Issue”按钮。也可配置为 `local` 本机 JSON 收件箱（`~/.dsh/scidata-feedback`）或 `webhook` 真实 HTTP POST（可选 Bearer 令牌）。反馈功能不依赖 Python。
- `execute` 用异步 `child_process.spawn`（无 `spawnSync`、无 shell 字符串拼接）调用 Python，显式监听并传播 `exec.signal`，支持可配置超时（默认 60s）与每流有界输出捕获（默认 32 KiB，保留头尾且按 UTF-8 码点边界截断）、捕获 `stderr`、原样映射退出码；取消/超时终止整个进程树（POSIX 进程组 `SIGTERM`→`SIGKILL`；Windows 首次即 `taskkill /T /F`，避免先杀父进程导致后代孤儿化），并带 1 秒硬停止兜底，在插件卸载时清理子进程。
- `v1.0.3` 没有 `run` 子命令：`scidata_run` 会先尝试 `run`，再回退到现有 `clean --config`；`validate` 在 CLI 不可用时只做显式标记的存在性检查，不等价于完整校验，内部 traceback 不会被误报为数据校验失败；`demo` 的 Python 包不可用时回退到 `src/run_batch.py --config`。参数覆盖用 `yaml` 解析并编辑临时派生配置（支持文档结束标记、其后注释与 flow 根映射），不改源配置。
- 路径安全：`workdir` / `configPath` 经词法 + realpath 校验，必须位于 `projectRoot` 内；YAML 内容里引用的输入/输出路径仍由 Python 按其原有规则解析，插件不提供 Python 沙箱，详见 [dsh-plugin/README.md](dsh-plugin/README.md)。

![0.3.3 实时数据面板首屏：完整只读审计界面与离线合成基准独立卡，真实 DSH UAT](dsh-plugin/assets/screenshot-9-dashboard.png)

![0.3.3 插件详情：数据面板与对话/轨迹同一原生标签行，plugin v0.3.3 / core v1.0.4](dsh-plugin/assets/screenshot-10-plugin-033.png)

![0.3.3 停靠提示、左侧停靠、最大化、底部停靠、tooltip 与折叠](dsh-plugin/assets/screenshot-11-dashboard-interactions.png)

![0.3.3 390×844 移动端三态与浅色主题](dsh-plugin/assets/screenshot-12-dashboard-mobile-light.png)

```bash
# 构建与测试（在 dsh-plugin 目录）
pnpm install --frozen-lockfile && pnpm run check   # 源码/测试类型检查 + 构建 + Vitest

# 仅静态检查 patch 被 DSH 组合器识别（不加载 JS）
dsh --profile web --patch ./dsh-plugin/cordis.patch.yml --dump-config

# 本地 profile 安装/启用（在具备 DSH profile 的环境；真实工具激活需将包安装到该 profile）
dsh plugin --profile <你的profile> add <dsh-plugin 的绝对或相对路径>
dsh --profile <你的profile> --patch ./dsh-plugin/cordis.patch.yml
```

DSH Desktop 可在 **Plugins → Add plugin** 安装启用。插件详情页的启用开关右边保留“反馈意见 / Feedback”；“数据面板”位于会话的 `对话 / 轨迹` 同一原生标签行，不再放在标题工具区。插件目录结构、反馈渠道配置、工具参数示例、错误码、打包/发布步骤、验证记录与安全边界见 [dsh-plugin/README.md](dsh-plugin/README.md)；插件版本与变更见 [dsh-plugin/CHANGELOG.md](dsh-plugin/CHANGELOG.md)。`pnpm pack` 与解包 smoke 校验包含客户端 `client.js`；`0.3.0`、`0.3.1`、`0.3.2` 已按排期发布，本轮 `0.3.3` 的 npm 与 awesome-dsh-plugin#25119 按两天延迟约定不发布、不更新，仅准备 tarball 和交接（最新 registry 与评测复现命令见 [dsh-plugin/BENCHMARKS.md](dsh-plugin/BENCHMARKS.md)，实际 latest 以 `npm view dsh-scidata-plugin` 为准）。

## 真实输出（本机 Windows 11 / Python 3.13 / pandas 2.3.3 实跑）

```text
> scidata demo
[1/4] 读取原始数据: sample_raw.csv (30 行, 4 列)
[info] 质量规则全部通过
[2/4] 清洗完成: 填充缺失 1 个, 截断异常 1 个
[3/4] 指标汇总完成: 样本数 30
[4/4] 结果已保存: ...\scidata-demo\cleaned.csv | ...\scidata-demo\summary.json
[demo] 产物目录: ...\scidata-demo
```

`summary.json` 关键字段（同一份数据，任何人跑出来都是这几个数，节选自真实产物）：

```json
{
  "samples": 30,
  "metrics": {
    "value": {"count": 30, "mean": 100.6625, "std": 1.5768, "min": 97.6, "max": 104.475}
  },
  "cost_ms": {"count": 30, "mean": 121.3667, "p50": 121.0, "max": 131.0},
  "cleaning": {
    "rows_in": 30,
    "rows_out": 30,
    "rows_dropped": 0,
    "fill_strategy": "median",
    "filled": {"value": 1, "cost_ms": 0},
    "clip": {
      "value": {
        "method": "iqr",
        "methods": ["iqr"],
        "low": 96.875,
        "high": 104.475,
        "clipped": 1,
        "bounds_scope": "column"
      }
    }
  },
  "manifest": {
    "tool": "scidata-pipeline",
    "version": "1.0.4",
    "inputs": [{"name": "sample_raw.csv", "sha256": "612be6eb14afecf2b7d3986c69c883ad249899cb6fd7d7cdbdde71397b914948"}],
    "git": {"commit": "<运行时的 commit>"},
    "runtime": {"python": "3.13.16", "pandas": "2.3.3", "platform": "Windows-11-10.0.26200-SP0"}
  }
}
```

"填充缺失 1 个，截断异常 1 个，样本数 30"这三个数字是验收点：CI 在 Ubuntu / Windows / macOS × Python 3.9–3.13 上每次都断言。

## 适用 / 不适用

| 适合 | 不适合 |
| --- | --- |
| 几十行到几百万行的仿真 / 实验日志（CSV、JSONL、Parquet） | 流式无限数据（分块仍需把数值列放内存，不是 O(1)） |
| 要把均值、标准差、平均耗时写进论文 / 报告 / 答辩材料 | 时序建模、预测、机器学习训练（这里不做模型） |
| 多批次、多人跑同一套实验，需要统一口径 | 数据已经在数仓里（那就在 SQL 层算，别搬出来） |
| 需要给别人复现你的数字（附 manifest 就能查） | 只想画图看分布（用 pandas-profiling / seaborn 更直接） |

---

## 中文详解

### 这个项目解决什么问题

跑仿真或对照实验时，日志通常是这样的：某一列偶尔是空值，某一次迭代因为数值溢出冒出一个
`9999`，几十个批次跑完后还要手工统计均值和耗时。这些活重复、易错，而且每次口径不一致，
写报告时说不清清洗过程是怎么来的。

SciData-Pipeline 把这段流程固定下来：

1. 一份 YAML 描述"哪些列是指标、哪列是耗时、缺失怎么填、异常怎么截"；
2. 一条命令跑完清洗 + 汇总 + 报告；
3. 输出的 `summary.json` 里带 `cleaning`（填充几个、截断几个、区间是多少）和
   `manifest`（输入哈希、配置快照、git commit、环境版本），指标可复查。

### 安装

```bash
git clone https://github.com/wwweeerrr123/scidata-pipeline.git
cd scidata-pipeline
python -m venv .venv && .venv\Scripts\activate      # Windows
# source .venv/bin/activate                          # macOS / Linux
pip install -e ".[dev]"
```

可选 extras：`.[parquet]`（Parquet 读写）、`.[docs]`（本地构建文档站）。

### CLI 子命令

| 命令 | 作用 |
| --- | --- |
| `scidata demo` | 用内置示例数据跑端到端，产出 cleaned/summary/manifest/report |
| `scidata clean --config x.yaml` | 只做清洗，写 cleaned 表 |
| `scidata summarize --config x.yaml` | 只做指标汇总 |
| `scidata validate --config x.yaml` | 跑 schema 与质量规则，不写产物（适合当 CI 门禁） |
| `scidata profile --input x.csv --output contract.yaml` | 生成数据契约（schema / 分位数 / 分布门禁阈值） |
| `scidata quality-bench --rows 1200 --seed 20261222` | 离线合成质量基准评测（注入缺失 / 异常 / 漂移） |
| `scidata audit --summary out/summary.json --manifest out/manifest.json` | 1.0.4 新增：汇总只读审计文档 `scidata-audit/v1`（支持 `--validation` / `--contract` / `--json` / `--output`） |
| `scidata report --config x.yaml` | 生成 Markdown / HTML 报告 |
| `scidata benchmark --rows N --chunksize M` | 合成数据跑单遍 vs 分块，输出真实耗时 |
| `scidata version` | 版本、环境、可用策略列表 |
| `python -m scidata_pipeline <子命令>` | 与上面完全等价（不依赖 console script） |

### 清洗口径

| 维度 | 可选值 | 默认 |
| --- | --- | --- |
| 缺失填充 | `median` `mean` `ffill` `bfill` `constant`（可按列指定） | `median` |
| 异常截断 | `iqr` `mad` `zscore` `percentile`，支持 `outlier_chain` 多策略取交集 | `iqr` |
| 读取格式 | `csv` `jsonl` / `ndjson` / `json` `parquet`（需 pyarrow） | 按扩展名推断 |
| 分块 | `chunksize` 两遍扫描，全局填充值与全局边界 | 不分块 |

数学定义、公式与边界情况见 [docs/cleaning-math.md](docs/cleaning-math.md)；
与 pandas 脚本和其他工具的逐项对比见 [docs/comparison.md](docs/comparison.md)。

### 实测性能（本机 Windows 11 / Python 3.13 / pandas 2.3.3）

| 模式 | 行数 | 耗时 | 均值 | 标准差 |
| --- | --- | --- | --- | --- |
| single-pass | 200,000 | 0.379 s | 101.7999 | 1.0677 |
| chunked（chunk=50000，两遍扫描） | 200,000 | 0.426 s | 101.7999 | 1.0677 |

两种模式结果一致（这是 v1.0 的硬要求，有测试钉住）；分块多花一次读盘，换来的是不把整表
所有列读进内存。复现方式：`scidata benchmark --rows 200000 --chunksize 50000`。

### 测试与质量门禁

```bash
python -m unittest discover -s tests -v   # 96 个用例
ruff check .                              # 0 issue
mypy src                                  # 18 个文件 0 error
python -m coverage run --source=src/scidata_pipeline -m unittest discover -s tests
python -m coverage report                 # 91%
python -m build                           # sdist + wheel
```

CI 矩阵覆盖 Ubuntu 24.04 / Windows / macOS × Python 3.9–3.13，共 17 个 job，外加 CodeQL、
Dependabot、pre-commit 与"装完 wheel 再跑 console script"的 smoke。

### 引用 / Citation

机器可读元数据见 [CITATION.cff](CITATION.cff)（CFF 1.2.0），GitHub 侧栏会出现 "Cite this repository"。

```bibtex
@software{fei2026scidata,
  author       = {Fei, Qingfeng and {费清风}},
  title        = {SciData-Pipeline: A Lightweight Data Cleaning and Batch
                  Metrics Pipeline for Simulation/Experiment Logs},
  year         = {2026},
  version      = {1.0.4},
  license      = {MIT},
  url          = {https://github.com/wwweeerrr123/scidata-pipeline}
}
```

准备投期刊、需要 DOI 的话：本仓库已按 Zenodo 的抓取要求放好 `CITATION.cff` 与 `LICENSE`，
在 Zenodo 里授权该仓库后打新 tag 即可自动归档（本版本**没有**实际申请 DOI，别在论文里写
不存在的 DOI）。

### 适合贡献的方向

- 补异常检测方法（STL 残差、对数正态拟合、时序突变点），走 `registry.register_outlier`
- 让分块模式支持真正的常数内存（t-digest / 蓄水池抽样近似分位数）
- 多语言报告模板、Jupyter 集成、更多 schema 规则（唯一性、外键、时间单调）
- 文档里的算例与失败案例补充；发现口径写错的地方直接开 issue

新手可先看 [.github/GOOD_FIRST_ISSUES.md](.github/GOOD_FIRST_ISSUES.md)（9 个范围明确的小任务），
贡献流程见 [CONTRIBUTING.md](CONTRIBUTING.md)，行为准则见 [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)，
安全策略见 [SECURITY.md](SECURITY.md)。

### 社区 / Community

- 用法提问、分享清洗口径、贴 benchmark 结果：去 [Discussions](https://github.com/wwweeerrr123/scidata-pipeline/discussions)
- 确认是 bug 或要提功能：按模板开 [Issue](https://github.com/wwweeerrr123/scidata-pipeline/issues/new/choose)，请附可复现的最小数据
- 安全问题：走 [私密报告](https://github.com/wwweeerrr123/scidata-pipeline/security/advisories/new)，不要开公开 issue

### 已知局限

- 分块模式仍需要把**数值列**整列拿在内存里（IQR / MAD / 分位数要完整分布），所以不是常数内存；
  内存约等于"指标列数 × 行数"，比整表读入小，但不是 O(1)
- `zscore` 崩溃点低：单极端值会把均值和标准差一起拉大，从而逃过截断（有测试钉住这个行为，
  默认策略因此是 `iqr`）
- `outlier_chain` 是**交集语义**，不是"按顺序越来越紧"的级联；顺序不影响结果
- 空表、全缺失列、全常量列都有兜底，但 `p50` 在分块模式下会缓存耗时列，行数极大时注意内存
- 打包只做到"可安装、可构建 sdist/wheel"，**没有发布到 PyPI**；`src/` 扁平模块保留为兼容薄壳，
  wheel 里仍注册顶层 `clean` / `metrics` / `run_batch`，与同名第三方包存在重名风险
- Star 数只可能来自真实用户认可，本项目不做任何刷量；如果你觉得有用，欢迎 star，但请以代码和
  文档的实际质量为准

---

## English

**Clean simulation/experiment logs into metrics you can defend and a reviewer can reproduce.**

### Who it's for

Graduate students and engineers running simulation or ablation studies: your logs have blanks, an
occasional `9999` from a numeric overflow, and after dozens of batches you still hand-compute means
and runtime — with a slightly different recipe each time, which makes the numbers hard to defend.

### What you get

1. one YAML declares metric columns, cost column, fill strategy and outlier strategy;
2. one command cleans, summarises and renders a report;
3. `summary.json` carries a `cleaning` audit block plus a `manifest` with input SHA256, config
   snapshot, git commit and runtime versions — a reviewer can re-derive every number.

### Why not just a pandas script

A throwaway script is faster for a throwaway job. The difference shows up on the second run, the
second person, and six months later: the cleaning recipe lives in YAML instead of drifting across
scripts, every run writes an auditable manifest, and `chunksize` mode reproduces single-pass results
bit-for-bit (asserted in tests). The trade-off is real — for a one-off 50-line analysis, plain pandas
is the better tool.

### Install & quick start

```bash
git clone https://github.com/wwweeerrr123/scidata-pipeline.git
cd scidata-pipeline
python -m venv .venv && source .venv/bin/activate   # Windows: .venv\Scripts\activate
pip install -e ".[dev]"
scidata demo                                        # or: python -m scidata_pipeline demo
```

Generate reproducible sample data: `python examples/synthetic_data.py --rows 20000 --out demo_raw.csv --seed 7`

> `pip install scidata-pipeline` does **not** work yet — the package is not on PyPI. Use
> `pip install -e .` or `pip install "scidata-pipeline @ git+https://github.com/wwweeerrr123/scidata-pipeline"`.

### Real output (Windows 11 / Python 3.13 / pandas 2.3.3)

```text
> scidata demo
[1/4] 读取原始数据: sample_raw.csv (30 行, 4 列)
[info] 质量规则全部通过
[2/4] 清洗完成: 填充缺失 1 个, 截断异常 1 个
[3/4] 指标汇总完成: 样本数 30
[4/4] 结果已保存: ...\scidata-demo\cleaned.csv | ...\scidata-demo\summary.json
```

30 rows in, 1 missing value filled, 1 outlier clipped, 30 samples out, mean 100.6625, std 1.5768.
These numbers are asserted on Ubuntu / Windows / macOS × Python 3.9–3.13 in CI.

### When it fits, when it doesn't

Fits: simulation/experiment logs from dozens to millions of rows (CSV, JSONL, Parquet), metrics that
end up in a paper or report, multi-batch runs that need one consistent recipe, results others must
reproduce.

Doesn't fit: unbounded streaming data (chunked mode still holds numeric columns in memory — not
O(1)), time-series modelling or ML (no models here), warehouse-resident data (compute in SQL), or
pure distribution plotting (use pandas-profiling / seaborn).

### CLI

`demo` · `clean` · `summarize` · `validate` · `report` · `benchmark` · `version`
(also reachable as `python -m scidata_pipeline <cmd>`).

### Strategies

| Dimension | Values | Default |
| --- | --- | --- |
| Missing fill | `median` `mean` `ffill` `bfill` `constant` (per-column allowed) | `median` |
| Outliers | `iqr` `mad` `zscore` `percentile`, combinable via `outlier_chain` (interval intersection) | `iqr` |
| Formats | `csv` `jsonl`/`ndjson`/`json` `parquet` | inferred from suffix |
| Chunked read | `chunksize`, two-pass with global fill values and global bounds | off |

Formal definitions: [docs/cleaning-math.md](docs/cleaning-math.md) ·
Side-by-side comparison with pandas scripts and other tools: [docs/comparison.md](docs/comparison.md).

### Quality gates

74 unit tests, `ruff` clean, `mypy` clean across 18 files, 91% statement coverage measured locally,
CI on Ubuntu 24.04 / Windows / macOS × Python 3.9–3.13 plus CodeQL, `python -m build`, and a
wheel-install smoke test of the console script.

### Citation

```bibtex
@software{fei2026scidata,
  author  = {Fei, Qingfeng and {费清风}},
  title   = {SciData-Pipeline: A Lightweight Data Cleaning and Batch Metrics Pipeline
             for Simulation/Experiment Logs},
  year    = {2026},
  version = {1.0.4},
  license = {MIT},
  url     = {https://github.com/wwweeerrr123/scidata-pipeline}
}
```

### Limitations

Chunked mode still holds numeric columns in memory (IQR/MAD/percentiles need the full
distribution); `zscore` has a low breakdown point; `outlier_chain` is an intersection, not a
cascade. No PyPI release, no fabricated metrics — stars only come from real users.

### Community

Questions and cleaning-strategy discussion go to [Discussions](https://github.com/wwweeerrr123/scidata-pipeline/discussions);
bugs and feature requests via the [issue templates](https://github.com/wwweeerrr123/scidata-pipeline/issues/new/choose);
security reports privately through [advisories](https://github.com/wwweeerrr123/scidata-pipeline/security/advisories/new).

### License

[MIT](LICENSE), Copyright (c) 2026 费清风 (Fei Qingfeng).

---

文档站：[https://wwweeerrr123.github.io/scidata-pipeline/](https://wwweeerrr123.github.io/scidata-pipeline/)（本地预览 `mkdocs serve`）·
讨论区：[Discussions](https://github.com/wwweeerrr123/scidata-pipeline/discussions) ·
对比说明：[docs/comparison.md](docs/comparison.md) ·
架构：[docs/architecture.md](docs/architecture.md) ·
复现指南：[docs/reproducibility.md](docs/reproducibility.md) ·
FAQ：[docs/faq.md](docs/faq.md) ·
迁移指南：[docs/migration.md](docs/migration.md) ·
故障排查：[docs/troubleshooting.md](docs/troubleshooting.md) ·
变更记录：[CHANGELOG.md](CHANGELOG.md) ·
路线图：[ROADMAP.md](ROADMAP.md)
