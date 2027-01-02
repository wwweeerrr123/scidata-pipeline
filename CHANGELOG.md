# Changelog

本文件遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，
版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## [Unreleased]

### Python Core 1.1.0（2027-01-02，生态化连接与开放接口）

- **可导入 Python API（`scidata-api/v1`）**：新增 `src/scidata_pipeline/api.py`，顶层导出 `scidata_pipeline.audit` / `profile` / `validate` / `run` / `rules_snapshot`；支持配置对象（`PipelineConfig` / 映射 / YAML 路径）与内存 `DataFrame`，返回可 `json.dumps` 的结构化结果，包含 `summary`、`audit`、`gates`、`manifest` / `fingerprint`、`rules` / `cleaning_rules`、`input`、`paths` / `artifacts`。默认严格只读：只有显式传配置调用 `run(config, ...)` 才执行清洗，拒绝任何把输出写回输入文件的配置，运行前后校验原始输入 SHA-256。`validate` 的 `baseline` 同时支持 `contract.yaml` 路径与 `profile()["contract"]` 内联契约；`audit` 支持数据源只读审计与既有 summary / manifest / validation / contract 产物整理两种模式。底层 `pipeline.run` 与旧符号保持兼容。
- **科研数据格式可选扩展**：新增 `extras`：`hdf5 = ["h5py>=3.8"]`、`netcdf = ["xarray>=2023.1", "netCDF4>=1.6"]`、`science`（两者）；默认依赖仍仅 `pandas` / `numpy` / `PyYAML`，不污染默认安装。`io.py` 支持 `.h5` / `.hdf5`（优先 `data` 数据集、compound / 2D 矩阵 / 多个等长 1D 列）与 `.nc` / `.nc4` / `.netcdf`（保留坐标与列顺序）；缺依赖抛出带 `pip install 'scidata-pipeline[hdf5|netcdf]'` 的 `ImportError`，CLI 打印可读错误并以退出码 1 优雅降级。CSV / JSONL / JSON / Parquet 既有行为不变。
- **示例、文档与测试**：新增 `examples/api_quickstart.py`、`examples/notebook_quickstart.ipynb`、`docs/api.md`（API / formats / 兼容层），更新 `docs/install.md`、`docs/index.md`、`docs/architecture.md`、`docs/data_dictionary.md`、`docs/faq.md`；新增 `tests/test_api.py`、`tests/test_formats_optional.py`、`tests/test_examples.py`。版本、`CITATION.cff` 与包元数据升至 **1.1.0**；Python 全量测试、ruff、mypy、coverage（≥85%）与 sdist/wheel 构建验证通过。
- 配套 DSH 插件 **0.3.40** 新增结构化生态接口（`scidata-audit-card/v1`、`/scidata-audit card`、Cordis `scidata` 服务与 `createScidataBundle().ecosystem`），详见 `dsh-plugin/CHANGELOG.md`；UI、4 个工具、只读审计与确认后才清洗原则不变。

### DSH Plugin 0.3.24（`dsh-scidata-plugin`，2026-12-29，配合 Python 核心 1.0.4）

- **修复界面问题 1（派生卡片选中框）**：左侧「当前对话数据」列表中派生结果卡片右侧、「删除」按钮上方的「选中」勾选框（`.cl-derived-check` / `input[data-clean-field="derived-check"]`）与对应样式/事件分支已移除；派生行只保留「删除」按钮，保留顶部「全选派生 → 删除所选（N）」批量操作、二次确认弹窗、单条删除确认、原始输入保护及 API 403 `RAW_INPUT_PROTECTED`。
- **修复界面问题 2（列画像重叠）**：`liveColsRows()` 将缺失率/PSI 指标包入 `.col-metrics`；`.colrows` 启用容器查询，窄窗（容器 ≤560px，含 1200×800 默认窗口）`.colrow` 两行排布（首行列名/类型/行数，次行两项指标等宽占满整行），宽屏保持单行，`.col-metric u` 最小宽度 42px 且不换行，恢复 `.col-flags` 行数徽标；1200×800 下 `clientWidth=scrollWidth=282`、`value`/`cost_ms` 行完整显示「缺失 5.56%」「PSI —」「36 行」，无重叠/截断。
- **兼容 DSH 0.4.x**：`engines.dsh` 与 `peerDependencies["@deepseek-ai/dsh-tools"]` 放宽为 `>=0.2.0 <0.5.0`；本机 DSH `0.4.0-rc.1` 隔离环境真实加载 `dsh-scidata-plugin@0.3.24` 并完成内嵌纯视频与悬浮窗 UAT；运行依赖仍仅 `yaml@2.9.1`，`@deepseek-ai/cordis` 仍 `~4.2.1`。
- **验证与对比**：TS **306/306**（9 文件）、`npm run check`、`npm run typecheck`、`node --check client.js`、`npm run build`、`audit --check` 21/21、`sync-dashboard --check` 通过。真实回环 UAT `tmp/uat-0324/results-real.json`（7 组断言、page errors 0、截断 0）：5 文件单列表（2 原始/3 派生）自动绑定 `raw.csv` 36 行，派生行无「选中」框且可单删/顶部全选批量删（取消保留、确认后删除，原始 SHA 不变、零清洗），顶部全选只选 2 个派生；`raw-extra.csv` 6 行只读切换与派生只读零清洗；保存托管基线零清洗后确认 `clean-20261229023323-5960c1`（36→36、填充 4、截断 2、gates PASS、drift 4/4、新派生带删除无勾选框进列表）；1200×800 列画像零溢出/零重叠/零截断（5.56% / 36 行），1800×1200 单行无溢出；门禁/底部基线/确认按钮布局正常。真实隔离 DSH 0.4.0-rc.1 Web UAT `tmp/uat-0324/results-dsh.json`（3 组断言、main/float errors 0）：内嵌纯视频 `280,76 1153×652` / `280,78 1153×649`、7 段、`transition=0s`、cleaner=0/buttons=0/cleaningRequests=[]；真实 DSH 会话 `session-4e4953a95209b568925dce45.json`；DSH 悬浮窗 `v0.3.24` 自动绑定真实工作区 36 行 `raw.csv`（跳过 3 个派生，单列表 4 文件=1 原始/3 派生，零 demo、零 run），派生行仅删除无勾选框、1200×800 列画像零重叠/截断。真实对比：`bench/interaction-0.3.24.json` 冷导航 39 ms（0.3.23 54 ms）、DOM 1359（0.3.23 1223，如实记录）、12 卡/44 项/6 KPI/charts 不变、0 错误、`derivedCheckboxCount=0`、`topSelectAllPresent=true`、列画像 4 行/8 指标 overflow/overlap 均 false；`bench/results-load-0.3.24.json`（0.3.23 已发布包 vs 0.3.24 构建，21 次交错）import 52.65→52.18 ms、create 3.41→3.34 ms、import 堆增量 3,294,544→3,276,464 B、RSS 6,119,424→6,144,000 B、导出 74/工具 4 不变；`bench/package-stats-0.3.24.json` 真实本地 pack 统计。只读审计、确认后才清洗、原始文件只读、内嵌纯视频、悬浮窗规则面板/审计卡片/详情/视频、默认规则与对话同源、Python 核心 1.0.4 与旧功能均保持不变。
### DSH Plugin 0.3.23（`dsh-scidata-plugin`，2026-12-28，配合 Python 核心 1.0.4）

- **删除默认 demo 数据源**：不再回退/绑定内置 `examples/sample_raw.csv`（30 行 demo）。当前对话无真实产出时返回空态源与空态只读快照（`kind:"empty"`、`live.empty:true`、`rows:0`、`columns:[]`、`series:null`、四门禁 `EMPTY`、`audit.files:[]`），前端显示「当前对话暂无产出数据」空态横幅/空卡与规则面板空态提示，确认清洗返回 HTTP 409 `INPUT_UNAVAILABLE`；空态不合并任何 demo 卡片/序列。
- **清理 0.3.22 UAT 污染并隔离验证**：已清理真实 DSH 状态与真实工作区的 `out/dsh-0322` 12 行 `raw-dsh.csv`、17:26 的 4 个 `cleaning-runs` 目录、`cleaning-state.json` 对应 run/基线与账本记录；0.3.23 所有验证均在 `tmp/uat-0323` 与独立 `tmp/float-state-0323-*` / `tmp/dsh-home-0323` 执行，不向真实工作区/真实 `.dsh/scidata-floating` 写入测试数据。
- **统一当前对话数据列表**：移除「当下最新数据 / 本对话历史数据」二级拆分与历史分组，合并为单一按时间倒序的「当前对话数据」列表（摘要含总数/原始数/派生数、默认最新原始输入）；每项显示文件名、格式、行数、时间、相对路径、最新/历史、原始输入/派生结果、已选择/受保护徽标；默认选中最新原始输入并标「最新」，点击最新原始发送 `latest`，点击其他文件仅发送路径；切换只更新只读审计与列识别、零自动清洗。
- **派生结果单删 / 批量删除 + 确认保护**：会话账本升级 `scidata-session-files/v2`（兼容读取 v1 并迁移）；派生结果每项提供删除按钮与复选框，「全选派生」只选派生、原始行无复选框且受保护；单删与批量删均先弹确认框（可取消）；新增 `deleteDerivedResults()` 与 `POST /api/cleaning/derived/delete`，原始路径 403 `RAW_INPUT_PROTECTED`、未知路径 404 `DELETE_TARGET_NOT_FOUND`，删除派生文件时同步清理对应 `cleaning-runs/<run-id>` 目录、历史/基线记录；原始输入只读、SHA 前后一致。
- **布局修复**：`.gates-layout` 网格保证 `CROSS_DATASET` / 需重建 baseline 等门禁文案完整、不挤压截断不重叠；左侧规则面板底部固定区重排，基线状态/说明与「重建/保存当前基线」按钮位于确认操作上方并保持在面板左下角内部，不溢出面板。
- **保持不变**：内嵌「数据面板」纯视频（清晰完整、四边平滑渐隐、7 段随机瞬时切换、无规则面板/按钮/清洗请求）；独立悬浮窗左侧规则面板 + 右侧只读审计卡片/逐项详情/视频；默认规则与对话同源、确认后才清洗、重建基线零清洗、原始文件只读、Python 核心 1.0.4、旧功能与 demo 输出（30 样本/填充 1/截断 1）不回退。
- **验证与对比（DSH CLI 0.3.0-rc.5，Python 核心 1.0.4 未改）**：TS **306/306**（9 文件）、`npm run typecheck`、`node --check client.js`、`npm run build`、`audit --check`、`sync-dashboard --check` 通过。真实回环 UAT `tmp/uat-0323/results-real.json`（7 组断言、page errors 0、截断 0）：隔离会话 A 单列表 5 文件（2 原始/3 派生）自动绑定 `raw.csv` 10 行（跳过更新派生 `cleaned.csv`、排除会话前 `old.csv`），选 `raw-extra.csv` 只读 6 行、选派生只读提示（零清洗），单删 `cleaned-b.csv` 取消保留/确认删除，批量勾选 `cleaned-a.csv`+`cleaned.csv` 确认删除，原始 403 `RAW_INPUT_PROTECTED`/未知 404 `DELETE_TARGET_NOT_FOUND`，原始 SHA 不变；保存基线（零清洗）后确认 `clean-20261228102805-409565`（10→10、填充 2、截断 1、gates PASS、drift 4/4、原始 SHA 不变、新派生带删除按钮）。空对话 UAT `tmp/uat-0323/empty/results-empty.json`：rows 0/columns []/series null/gates EMPTY/audit.files []、confirm 409 `INPUT_UNAVAILABLE`、UI 仅空态且确认/基线禁用。真实隔离 DSH Web UAT `tmp/uat-0323/results-dsh.json`（main/float errors 0）：内嵌纯视频 `shell=page 280,76 1153×652` / `fit=video 280,78 1153×649`、objectFit contain、7 段、`transition=0s`、cleaner=0/buttons=0/cleaningRequests=[]；真实 DSH 会话 `session-3a5a5436-6395-4928-a69f-5957b22280d0` 账本 v2；DSH 悬浮窗 `v0.3.23` 自动绑定既有 36 行 `raw.csv`（跳过 4 个派生文件，单列表 1 原始/4 派生，零 demo、零 run），派生只读/回最新零清洗。真实对比：`bench/interaction-0.3.23.json` 冷导航 54 ms（0.3.22 41 ms，如实记录）、DOM 1223（0.3.22 1229）、12 卡/44 项/6 KPI/charts 不变、0 错误；`bench/results-load-0.3.23.json`（0.3.22 已发布包 vs 0.3.23 构建，21 次交错）import 50.56→62.41 ms（如实记录）、create 3.86→3.93 ms、堆增量 3,306,440→3,279,936 B、RSS 增量 6,144,000→6,168,576 B、导出 74/工具 4；`bench/package-stats-0.3.23.json` 真实 pack 统计。截图 `tmp/uat-0323/shots/`（floating-list、floating-raw-extra、floating-derived-selected、floating-delete-dialog、floating-batch-delete-dialog、floating-after-batch-delete、floating-baseline-saved、floating-confirmed、floating-empty、embedded-video-only、embedded-video-after-switch、floating-dsh-list、floating-dsh-derived-selected）。
### DSH Plugin 0.3.22（`dsh-scidata-plugin`，2026-12-28，配合 Python 核心 1.0.4）

- **数据源按当前对话 / 会话隔离**：从 DSH `CommandInvocation` 提取真实 `agent.session.id` / `header.createdAt` / `cwd` 并透传至回环服务；按会话文件账本 `session-files/session-<sha>.json` 只识别本会话创建窗口内工作区产出的数据，排除预存旧文件与其他会话文件，不跨对话/全局扫描；`latest` 自动绑定最新原始输入并跳过 cleaned 派生输出，`history` 按原始输入 / 派生结果分组展示文件名、类型、行数、时间、最新/历史、原始/派生、已选择；切换仅刷新只读审计与列识别，零自动清洗；`getState()` 按 sessionId 过滤 lastRun/history，避免跨会话状态泄漏。
- **移除「粘贴 CSV 内容」功能及入口**：删除前端粘贴入口与文案；`POST /api/cleaning/bind` 对 `kind=pasted/csv` 返回 410 `PASTE_CSV_REMOVED`；保留 `latest`/`history` 范围选择与本对话历史路径覆盖（非本会话账本路径 403 `SOURCE_OUT_OF_SCOPE`）。
- **选择框与历史分类 UI**：左侧规则面板新增当前对话隔离提示（总数/原始/派生）、「当下最新数据 / 本对话历史数据」选择框、当下最新说明、按「原始输入」「派生结果（已清洗）」分组的可点选历史列表（文件名/格式/行数/时间/相对路径/最新/历史/原始/派生/已选择徽标）、「回到当下最新数据」；选中派生文件提示建议改绑原始输入。
- **验证与对比（DSH CLI 0.3.0-rc.5，Python 核心 1.0.4 未改）**：TS **300/300**（9 文件）、三套 `tsc --noEmit`、`node --check client.js`、`audit --check` 21/21、`sync-dashboard --check` 通过。真实回环 UAT `tmp/uat-0322/results-real.json`（6 组断言、page errors 0）：会话 A 初始绑定 `raw.csv` 10 行（跳过更晚 `cleaned.csv`、排除预存 `old.csv`，3 文件=2 原始/1 派生）；切历史显示原始 2/派生 1，选 `raw-extra.csv` 只读 6 行、选 `cleaned.csv` 只读提示派生（零清洗）；显式保存基线（零清洗）后确认 `clean-20261228071253-0627ae`（10→10、填充 2、截断 1、PASS、drift 4/4、原始 SHA 不变、新派生进历史）；会话 B 仅识别 `raw-b.csv` 4 行且 `lastRun=null/history=0`，paste 410 `PASTE_CSV_REMOVED`、跨会话路径 403 `SOURCE_OUT_OF_SCOPE`；切回 A 恢复 `raw.csv` 与 PASS run（仍仅 1 次运行），原始 SHA 不变。真实 DSH Web UAT `tmp/uat-0322/results-dsh.json`（5 组断言、main/float errors 0）：内嵌纯视频 `280,76 1153×652` / fit-video `280,78 1153×649`、objectFit contain、7 段、`transition=0s`、cleaner=0/buttons=0/cleaningRequests=[]；真实 DSH session id `session-3a5a5436-6395-4928-a69f-5957b22280d0` 透传；DSH 悬浮窗 `v0.3.22` 自动绑定 `raw-dsh.csv` 12 行（跳过派生），历史 2 原始/5 派生，显式保存基线后确认 `clean-20261228071449-ff638e`（12→12、填充 2、截断 1、PASS、drift 4/4、原始 SHA 不变、8 文件=2 原始/6 派生）。`bench/interaction-0.3.22.json` 冷导航 41 ms、DOM 1229、12 卡/45 项/6 KPI/charts/0 错误；`bench/results-load-0.3.22.json`（0.3.21 已发布包 vs 0.3.22 构建，21 次交错）import 43.76→56.07 ms（如实记录）、create 3.83→3.68 ms、堆增量 3,321,784→3,267,792 B、RSS 6,131,712→6,193,152 B、导出 74/工具 4；`bench/package-stats-0.3.22.json` 真实 pack 统计。截图 `tmp/uat-0322/shots/`（latest/history/confirmed/session-b/embedded-video/dsh 系列）。内嵌纯视频、悬浮窗规则面板+审计卡片/详情/视频、默认规则同源、确认后才清洗、只读审计、重建基线、Python 1.0.4、demo 输出（30 样本/填充 1/截断 1）均不变。
### DSH Plugin 0.3.21（`dsh-scidata-plugin`，2026-12-28，配合 Python 核心 1.0.4）

- **基线闭环（重建/保存当前基线，门禁给真实 PASS/FAIL）**：`BaselineCompatibility` 增 `managed/createdAt/inputSha256/contractSha256/stale`，按输入路径+SHA 判断基线与过期；托管基线持久化到 `cleaning-state.json`，新增只读 `rebuildBaseline()` 与 `POST /api/cleaning/baseline`，仅用 Python 核心 1.0.4 `profile` 并只写插件 `stateDir/baselines/`，原始输入/配置/仓库只读且 SHA/字节前后一致；重建基线不触发清洗，确认清洗复用托管基线，过期标 `STALE_BASELINE`，不再长期停在 `CROSS_DATASET`，无基线/跨数据集不误报 FAIL。针对 Python 核心 pandas 默认 NA 不识别 `--`/`?` 而插件已按缺失处理的口径差异，在插件派生目录生成只读校验副本（仅规范化 `--`/`?` 为空，`trace.validationInput` 可追溯），原始 `raw.csv` 不改。真实 raw.csv 36 行（cost_ms 含 `--`）重建基线后确认：schema OK / quality OK / drift OK(4/4, max PSI 0) / overall PASS，重复确认同基线 contract SHA 与校验输入 SHA 再 PASS。
- **KPI / 卡片完整可读与有效序列口径统一**：取消 KPI/卡片标题/脚注/门禁/规则提示的 ellipsis/line-clamp，允许换行；门禁文案完整映射「待校验/待清洗/基线已过期/跨数据集/PASS/FAIL」。value 有效序列统一为 `32/36`（36 行 − 缺失 2 − 异常候选 2），折线头 `32/36 有效 · 缺失 2 · 异常候选 2`，图注/逐项详情一致列出缺失 `#6 S02·step 3`、`#20 S07·step 2` 与异常候选 `#13 S05·step 1 = 9999`、`#30 S10·step 3 = -500`，并说明全表缺失 4 格（value 2 + cost_ms 2），无旧 `sample_raw.csv · 30 行` 残留。
- **规则来源提示纠偏**：自动绑定 raw/file/pasted 源时左侧规则面板底部显示「内置默认规则 · 自动派生配置」，仅内置 demo 源显示 `configs/demo.yaml`；auto raw 36 行页面不再出现误导性的 `configs/demo.yaml`。
- **验证与对比（DSH CLI 0.3.0-rc.5，Python 核心 1.0.4 未改）**：TS **295/295**（9 文件）、三套 `tsc --noEmit`、`node --check client.js`、`audit --check` 21/21、`sync-dashboard --check` 通过。真实隔离 DSH Web UAT `tmp/uat-0321/results-dsh.json`（errors 0）：内嵌纯视频几何 `280,76 1153×652` / fit-video `280,78 1153×649`、7 段、`transition=0s`、`cleaner=0/buttons=0/cleaningRequests=[]`；DSH 悬浮窗 `v0.3.21` 自动绑定 raw.csv 36 行，显式保存托管基线 `raw-53149449c7d5/contract.yaml`（`lastRun:null` 零清洗），确认 `clean-20261228024317-87e05a` 36→36、填充 4、截断 2、输入 SHA 不变、gates PASS、validation ok/drift 4/4。独立回环真实 UI UAT `tmp/uat-0321/results-real.json`：run `clean-20261228024010-9f373b` 与复现 run `clean-20261228024015-7ee50c` 均 PASS，KPI/32 有效详情/规则来源断言全过，可见文案截断 0 处。`bench/interaction-0.3.21.json` 冷导航 48 ms、DOM 1435、12 卡/66 项/6 KPI/charts/0 错误；`bench/results-load-0.3.21.json` import 40.31→52.69 ms（如实记录）、create 3.46→3.37 ms、堆增量 3,316,048→3,297,160 B、RSS 6,139,904→6,184,960 B；`bench/package-stats-0.3.21.json` 真实 pack 统计。截图 `tmp/uat-0321/floating-real-before.png`、`floating-real-baseline-saved.png`、`floating-real-confirmed.png`、`floating-real-gate-detail.png`、`floating-dsh-baseline-saved.png`、`floating-dsh-auto-raw-confirmed.png`、`embedded-video-only.png`、`embedded-video-after-switch.png`。只读审计、确认后才清洗、内嵌纯视频、悬浮窗规则面板+审计卡片/详情/视频、手动绑定/粘贴覆盖、Python 1.0.4、demo 输出（30 样本/填充 1/截断 1）均不变。
### DSH Plugin 0.3.20（`dsh-scidata-plugin`，2026-12-28，配合 Python 核心 1.0.4）

- **原始输入 vs 派生输出**：自动绑定最新工作区/会话数据时跳过 `cleaned*.csv`、`*_cleaned.csv`、`cleaning-runs/`、`cleaned/` 等已清洗派生输出，优先按 mtime 选最新原始 CSV/JSONL/NDJSON/Parquet；真实 `out/sim-cleanup-20261227/cleaned.csv` 不再抢在 `raw.csv` 前面。手动绑定派生文件时明确标注「派生输出（已清洗）」并提示建议改绑原始输入；仅存在派生文件时回退同源 demo 并在提示里说明跳过了哪些派生文件。
- **切换数据源全量同步，清除 30 行 demo 残留**：新增只读源审计视图 `sourceAudit.ts`，自动/手动绑定非 demo 源后，首帧与后续刷新统一替换 `live`（pending 原始画像：真实缺失 4、异常候选 2、`cleaning.filled=0/clipped=0`、`gates.overall='PENDING'`）、`series`（当前输入列/行/缺失/异常索引/主辅列与真实 source）、`audit`（只读溯源只含当前输入）和 `provenance`；主卡 KPI、折线图、树状图、扇形图、饼图、右侧 67 项逐项详情与审计溯源全部一致刷新。确认后仅复用与当前输入路径及 SHA-256 匹配的 run，旧 run 不串到新数据源。
- **跨数据集门禁不误报 FAIL**：解析 contract `source` 与当前输入比较，无对应 baseline 时不传 `--baseline` 硬比 demo；`patchCrossDatasetAudit` 保留 schema/quality 实际结果，`drift` 标记 `CROSS_DATASET` / 需重建 baseline（`baselineApplicable:false`、`needsRebuild:true`、中文说明），`trace.baseline` 记录判定与原因；演示源仍按原 demo baseline 正常 PASS。确认后的列画像用 manifest `value_columns/cost_column` + 当前只读数值列识别类型（`cost_ms` 为 numeric），并按清洗填充计数回填缺失率（`value`/`cost_ms` 各 5.56%）。
- **真实验证（Python 核心 1.0.4 未改）**：TS **288/288**（9 文件；`cleaning.test.ts` 新增 0.3.20 三组、`floating.test.ts` +4 项覆盖 pending/confirmed 全卡同步、跨数据集门禁 info、Parquet 无 series 不显示 demo 折线）、Python **96/96**、三套 `tsc --noEmit`、`node --check client.js`、`audit --check` 21/21、`sync-dashboard --check` 通过。真实隔离 DSH Web UAT `tmp/uat-0320/results-dsh.json`：内嵌「数据面板」纯视频不变（shell/main/page `280,76 1153×652`、fit/video `280,78 1153×649`、cleaner=0/buttons=0/cleaningRequests=[]、7 段、`transition=0s`）；DSH 悬浮窗 `v0.3.20` 自动绑定 `out/sim-cleanup-20261227/raw.csv`（36 行、581 B、SHA-256 `53149449…9962`、列 `sim_id,step,value,cost_ms`、可用 `value,cost_ms`、提示已跳过 cleaned 派生输出），打开零清洗；UI 点击确认生成 `clean-20261228005856-2cc4f3`（36→36 行、填充 4、截断 2、输入 SHA 不变、`trace.baseline.status=cross-dataset`、gates `schema OK/quality OK/drift CROSS_DATASET/overall CROSS_DATASET`），0 页面/控制台错误。独立回环真实 UI UAT `tmp/uat-0320/results-real.json` 再次验证同一流程（run `clean-20261228010648-940eb2`、缺失率 2.78%、所有卡片/折线/详情无 `sample_raw.csv · 30 行` 残留）。真实对比：`bench/interaction-0.3.20.json` 冷导航 **45 ms**、DOM **1426**、12 卡/66 项/6 KPI/charts 不变、筛选 0.8/固定 2.3/搜索 0.3/排序 0.8/键盘 9.7/恢复详情 4.4 ms、refresh 7.2 ms、0 错误；`bench/results-load-0.3.20.json`（0.3.19 已发布包 vs 0.3.20 构建，21 次交错）import **52.17 → 50.98 ms**、create **3.36 → 3.34 ms**、堆增量 3,303,040→3,297,184 B、RSS 6,123,520→6,148,096 B、导出 74/工具 4；`bench/package-stats-0.3.20.json` 记录真实 pack 统计。只读原则、内嵌纯视频、悬浮窗规则面板+审计卡片/详情、手动绑定/粘贴 CSV 覆盖、Python 1.0.4、旧入口/旧 tag/demo 输出（30 样本、填充 1、截断 1）均不变。不要 force push、不改历史。

### DSH Plugin 0.3.19（`dsh-scidata-plugin`，2026-12-27，配合 Python 核心 1.0.4）

- **修复悬浮窗「自动绑定最新产出数据」回退 demo**：根因是 0.3.18 的 `discoverLatestWorkspaceData` 在会话工作区为 `scidata-pipeline` 父目录（真实 `Deepseek_2`）时跳过整个 `projectRoot` 子树并跳过 `tmp`，漏掉真实最新产出 `scidata-pipeline\out\sim-cleanup-20261227\cleaned.csv`，导致无候选回退 `examples/sample_raw.csv`（30 行 demo）；同时自动扫描支持任意 `.json` 会误把 `dsh-plugin/package.json` 当数据。现改为只排除仓库内 bundled `examples/scidata-demo/tests/bench/fixtures/configs/src/scripts/docs` 等非产出目录，保留 `out/outputs/exports/results` 等产出目录；自动发现只接受 `.csv/.jsonl/.ndjson/.parquet`（手动路径绑定仍支持 `.json`），按 mtime 选最新非空产出；只有确实没有任何产出才回退同源 demo。
- **新产出自动识别并切换**：新增只读 `rescanAutoSource()`；无手动覆盖时 `GET /api/cleaning/state`、`POST /api/refresh`、同工作区重开（`POST /api/cleaning/workspace`）及面板可见时每 4s 元数据轮询会重新扫描，产出新增/原地更新/消失时只读重载元数据、列/数值列/行数并规范化草稿，不执行任何清洗；手动路径绑定或粘贴 CSV（`sourceOverride`）优先且不被自动切换。点击「确认并清洗」前先重扫，确保清洗当前自动绑定的最新文件而不是旧 demo/旧文件；若新数据在点击前刚出现且 UI 提交旧列规则，则使用已按新数据规范化的草稿，原始文件 SHA-256 前后一致、结果与 `trace.json` 可追溯；普通对话未明确调用或面板未确认仍不自动清洗。
- **真实验证与对比**：TS **282/282**（9 文件；`cleaning.test.ts` 新增 4 项覆盖嵌套仓库 `out/` 自动绑定、排除更新 fixture/`scidata-demo`/`package.json`、新增与原地更新自动切换、手动覆盖优先、确认清洗最新文件、无产出回退 demo、API 自动切换不触发清洗）、Python **96/96**、三套 `tsc --noEmit`、`node --check client.js`、`audit --check` 21/21、`sync-dashboard --check` 通过；隔离 DSH Web UAT `tmp/uat-0319/results-dsh.json`（main/float errors 0）：内嵌纯视频几何/切换不变（shell/main/page `280,76 1153×652`、fit/video `280,78 1153×649`、cleaner=0/buttons=0/cleaningRequests=[]、7 段视频、`transition=0s`）；DSH 悬浮窗 `v0.3.19` 打开即自动绑定真实最新产出 `out\sim-cleanup-20261227\cleaned.csv`（`source.kind=auto`、36 行、`value,cost_ms`、`history=0`、打开零清洗），UI 确认生成 `clean-20261227125039-80fec8`（36→36 行、输入 SHA 不变、`trace.source.kind=auto`）；独立悬浮窗自动切换 UAT（`tmp/uat-0319/results-auto-switch.json`）验证打开后新增嵌套仓库 `out/` JSONL 在 4s 轮询内自动切换并清洗新文件。`bench/interaction-0.3.19.json`：冷导航 46→63 ms、DOM 1426 不变、12 卡/66 项/6 KPI/charts 不变、0 错误；`bench/results-load-0.3.19.json`：import 77.44→75.60 ms、create 4.67→4.82 ms、堆增量 3,314,048→3,291,008 B、RSS 6,144,000→6,217,728 B，导出 74/工具 4；`bench/package-stats-0.3.19.json`：46 文件、约 80.4 MB（本地 pack 实测，详见 JSON），无新增运行时依赖（仍仅 `yaml@2.9.1`）。Python 核心保持 1.0.4、只读审计/不自动改数、内嵌纯视频、悬浮窗规则面板+审计卡片/详情、手动绑定/粘贴 CSV 覆盖、旧入口/旧 tag、demo 输出（填充缺失 1、截断异常 1、样本数 30）均不回退。

### DSH Plugin 0.3.18（`dsh-scidata-plugin`，2026-12-27，配合 Python 核心 1.0.4）

- **明确区分两个数据面板职责**：DSH 顶部内嵌「数据面板」移除左侧清洗规则面板、`.dsh-sd-cleaner` CSS 及全部 `/api/cleaning/*` 请求，恢复纯视频展示（`data-panel-mode="video-only"`，shell 仅含 `.dsh-sd-dashboard-main → .dsh-sd-video-page`）；保留 0.3.11/0.3.12/0.3.13 清晰完整 16:9 满幅、四边窄羽化、无空隙/脏边/光斑/硬框、7 段视频播完随机瞬时切换（0s）及 0.3.7 任务面板叠加几何锁。系统级独立悬浮窗保留左侧「数据清洗规则面板」（同源默认规则、预置保存/复用、明确「确认并清洗」）与右侧只读审计卡片/逐项详情/只读视频完整功能。
- **悬浮窗默认自动绑定最新产出 CSV/JSONL/Parquet**：`CleaningManager` 新增有界只读扫描 `discoverLatestWorkspaceData`（跳过 VCS/依赖/构建/临时/stateDir/派生目录与嵌套仓库源码/fixture/examples，保留 outputs/exports/results 等；按 mtime 取最新非空），新增 `source.kind='auto'`（`auto:true`、`format`）；无产出时回退同源 `configs/demo.yaml` demo；支持手动绑定 CSV/JSONL/NDJSON/JSON/Parquet 路径或粘贴 CSV 覆盖及「恢复自动/默认源」。CSV/JSONL/JSON 由 TS 只读识别列/数值列/行数；Parquet 由只读 Python 元数据检查（可选 `pyarrow`，缺失时返回可操作 `readError`/`sourceHint` 与 `409 SOURCE_UNREADABLE`）；打开/绑定不调用 clean/validate，仅显式确认后 Python 核心 1.0.4 `clean` + `validate --baseline` 读取所选格式并写派生结果到 `stateDir/cleaning-runs/<runId>/`；原始输入/配置只读且 SHA-256 前后一致，`trace.json` 记录 `source`（含 auto/format）与 `configBeforeSha256`，结果/历史可追溯；普通对话未明确调用或面板未确认不清洗。
- **真实验证与对比**：TS **278/278**（9 文件；`cleaning.test.ts` +3、`client.test.ts` 2 项改为内嵌纯视频断言）、Python **96/96**、三套 `tsc --noEmit`、`node --check client.js`、`audit --check` 21/21、`sync-dashboard --check` 通过；隔离 DSH Web UAT `tmp/uat-0318/results-dsh.json`（main/float errors 0）：内嵌 shell/main/page `280,76 1153×652`、fit/video `280,78 1153×649`、cleaner=0/buttons=0/cleaningRequests=0、ended 后 01→07 且 transition 0s；DSH 悬浮窗 v0.3.18 默认 demo 30 行 / 12 卡 / 6 KPI / 66 项 / 2 折线；独立悬浮窗自动绑定 `latest.parquet`（4 行 / `amount,latency` / 打开零清洗）→ UI 确认 `clean-20261227110823-fb5893`（4→4、填充 1、截断 1、输入 SHA 不变、trace.source.kind=auto）；手动绑定 `records.jsonl` 确认 `clean-20261227105857-9e4179`（4→4、填充 1、截断 1、trace.source.kind=file）。`bench/interaction-0.3.18.json`：冷导航 52→46 ms、DOM 1426 不变、12 卡/66 项/6 KPI/charts 不变、0 错误；`bench/results-load-0.3.18.json`：import 42.01→53.51 ms、create 3.56→3.65 ms、堆增量 3,313,544→3,264,752 B、RSS 6,225,920→6,176,768 B，导出 74/工具 4；`bench/package-stats-0.3.18.json`：46 文件、约 80.4 MB（本地 pack 实测，详见 `bench/package-stats-0.3.18.json`），无新增运行时依赖（仍仅 `yaml@2.9.1`）。Python 核心保持 1.0.4、只读审计/不自动改数、旧入口/旧 tag、demo 输出（填充缺失 1、截断异常 1、样本数 30）与既有功能不回退。

### DSH Plugin 0.3.16（`dsh-scidata-plugin`，2026-12-27，配合 Python 核心 1.0.4）

- **修复 DSH 顶部「数据面板」内嵌页退化为原始文本/错乱布局且背景视频消失**：根因是真实 DSH 热更新后宿主文档仍保留旧 `<style id="dsh-sd-styles">`，0.3.15 `ensureStyles()` 只在 id 不存在时注入，导致 0.3.15 新增的 `dashboard-shell/main/cleaner` CSS 从未写入内嵌页（独立悬浮窗为独立页面重新加载 CSS 所以正常）。`STYLES_VERSION` 升为 `0.3.16`，旧 style 存在时比对 `data-version` 与内容并刷新；`.dsh-sd-cleaner` 补 `box-sizing: border-box; min-height: 0`。内嵌页恢复左侧规则面板 + 清晰完整视频背景（四边窄羽化、无大空隙、播完随机瞬时切换）+ 右侧只读数据卡片/详情，底部任务面板拉起时视频剖面大小和位置不变。
- **修复左侧「数据清洗规则面板」数据源/列识别绑定**：真实 DSH 插件进程 `projectRoot` 为 profile 目录，没有 `configs/demo.yaml` / `examples/sample_raw.csv`，而会话 workspace 指向含仓库的工作区，导致列/行数读取失败误报“未发现可用数值列 / 数据不可用”。新增共享 `projectRoot` 解析器并接入工具调用、悬浮窗 host/command/server：按 explicit > env > workspace > cwd > pluginRoot 解析真实仓库；`CleaningManager` 支持 `workspaceDir`/`setWorkspace`、默认同源源、当前 CSV 路径绑定（只读校验）与粘贴 CSV 派生副本（`<stateDir>/cleaning-sources/pasted-*.csv`，不改原始文件），绑定后自动识别列/数值列并规范化草稿，真实不可用时给出可操作 `sourceHint`；新增 `POST /api/cleaning/source` 与 `/api/cleaning/workspace`（只读、不调用 Python）；确认清洗的 `trace.json` 额外记录 `source` 与 `configBeforeSha256`。
- **双面板同步与只读确认门控不变**：内嵌与悬浮窗都显示「数据源」控件并可绑定默认源/路径/粘贴 CSV；绑定不触发清洗，仍只有打开面板、调规则并点击「确认并清洗」才运行 Python 核心 1.0.4 `clean` + `validate`；普通对话未显式调用或面板未确认不清洗，原始文件只读且 SHA 校验一致，结果与历史可追溯；保存预置、右侧详情、视频、悬浮窗、任务面板几何锁全部保留。
- **真实验证与对比**：真实隔离 DSH Web UAT 全流程通过（main/float errors 0，截图 `tmp/uat-cleaning-0316/embedded-*.png` / `floating-*.png`）：默认源 30 行/`value,cost_ms`、路径绑定 3 行/`amount,latency` 未清洗、粘贴 CSV 3 行/派生副本未清洗、两侧保存预置并分别显式确认（constant+percentile：30/填充 1/截断 4/PASS；ffill+zscore k=3：30/填充 1/截断 1/PASS）且内嵌与悬浮窗经 SSE 同步，输入 SHA 前后不变。TS **275/275**（9 文件）、Python **96/96**、三套 `tsc --noEmit`、`node --check client.js`、`audit --check` 21/21、`sync-dashboard --check` 通过；交互基准 `bench/interaction-0.3.16.json`：open 53→52 ms、DOM 1416→1426（+10 数据源控件）、12 卡/66 项/6 KPI/charts 不变、0 错误；加载基准 `bench/results-load-0.3.16.json`（21 进程交错 A/B）：import 43.75→43.80 ms、create 3.63→3.39 ms、堆增量 +3,255,912→+3,317,592 B、RSS 增量 6,184,960→6,332,416 B，导出 74/工具 4 不变；`bench/package-stats-0.3.16.json`：46 文件、tarball 约 80.4 MB（精确字节见 `bench/package-stats-0.3.16.json` 与发布回执）；无新增依赖（仍仅 `yaml@2.9.1`）。Python 核心保持 1.0.4、只读不改数、旧入口/旧 tag/demo 输出（填充缺失 1、截断异常 1、样本数 30）不变。合并 main 后立即发布 npm 0.3.16 并同步社区条目/索引。

### DSH Plugin 0.3.15（`dsh-scidata-plugin`，2026-12-27，配合 Python 核心 1.0.4）

- **版本说明**：用户本轮原话要求升到 0.3.14，但 npm `dsh-scidata-plugin@0.3.14` 已是 latest（上一轮已发布、不可重发），按顺延规则本轮实际版本为 `0.3.15`。
- **两个面板左侧新增同步「数据清洗规则面板」**：DSH 顶部「数据面板」内嵌面板与系统级独立悬浮窗左侧都提供目标列多选（value/cost_ms）、缺失值填充策略（median/mean/ffill/bfill/constant + 常数填充值）、异常值方法（iqr/mad/zscore/percentile + 对应参数）控件与内置默认规则；默认规则与 `configs/demo.yaml` / Python Core 1.0.4 `PipelineConfig` 默认值同源一致（`value:['value']`、`cost_ms`、`id_columns:['sim_id','step']`、median、iqr k=1.5）。支持命名保存自定义规则、选择/复用与删除（内置默认不可删），草稿与预置经回环服务持久化到 `stateDir/cleaning-state.json`，两侧通过 SSE `/api/events`（`cleaning`/`update`）与状态接口实时同步。
- **必须显式确认才清洗，只读不改原文件**：修改规则/草稿/预置只更新规则状态，不运行 Python、不改面板结果；只有用户在任一面板调好规则并点击「确认并清洗」后，服务才在 `<stateDir>/cleaning-runs/<run-id>/` 写出派生 `config.yaml` 并调用真实 Python 核心 1.0.4 的 `clean` 与 `validate --baseline`，清洗前后比对原始输入与源配置 SHA-256/字节（不一致则拒绝并返回 `INPUT_CHANGED`），生成只读 live 快照、校验输出与 `trace.json`（`triggeredBy:'explicit-confirm'`、规则快照、输入/配置哈希、输出目录），刷新并同步两个面板的结果卡片。历史保留最近 20 条，重启只恢复上次确认结果、不自动重跑；普通对话不显式调用插件、或只打开面板不点确认时绝不触发清洗。Python 解释器自动探测并补充 `.pydeps` 搜索路径以兼容真实运行时依赖。
- **保留与不回退**：只读复述/审计/不自动改数原则、Python 核心 1.0.4（本轮未改 Python 代码）、旧入口/旧 tag、demo 输出（填充缺失 1、截断异常 1、样本数 30）、数据面板视频播放/边缘效果/任务面板几何锁、系统级悬浮窗全部能力、右侧逐项详情浏览器及恢复入口均保留；运行时依赖仍仅 `yaml@2.9.1`。
- **真实对比与验证**：TS **269/269**（9 文件，新增 `tests/cleaning.test.ts` 7 项并扩展 client/floating 同步与确认测试）、Python **96/96**、三套 `tsc --noEmit`、`node --check client.js`、真实 Python 核心 1.0.4 默认与 3 组替代规则（constant+percentile、ffill+zscore、bfill+mad）授权确认清洗成功且原始输入/配置 SHA 不变、demo 输出不变；`bench/interaction-0.3.15.json` 冷导航 47→43 ms、DOM 1340→1416（新增左侧清洗规则面板的 76 个真实控件节点；12 卡 / 66 项 / 6 KPI / 图表结构不变）、筛选 1.0 / 固定 2.6 / 搜索 0.4（真实 3 项命中）/ 排序 0.9 / 键盘 9.8 / 恢复详情 4.3 ms、0 错误；`bench/results-load-0.3.15.json`（15 进程交错 A/B，0.3.14 registry 包 vs 0.3.15 包）import 42.04→41.40 ms、create 3.50→3.42 ms、import 堆增量 3,259,920→3,264,648 B（+4.7 KB）、RSS 增量 6,103,040→6,062,080 B（−40.9 KB），导出 74 / 工具 4 不变；`bench/package-stats-0.3.15.json` 记录最终 tarball 精确字节。合并 main 后立即发布 npm 0.3.15 并同步 awesome-dsh-plugin 社区条目/索引。

### DSH Plugin 0.3.14（`dsh-scidata-plugin`，2026-12-27，配合 Python 核心 1.0.4）

- **只改插件市场展示页/卡片（简介与截图）**：简介精简为两三行，只保留核心定位；英文简介（`package.json` description、`locale/en.json`）与中文简介（`locale/zh.json`、README 顶部）不再堆叠历史版本细节。`screenshots.json` 从 17 张（超出 awesome-dsh-plugin 1–8 张上限）收敛为 6 张 0.3.13 已发布真实界面截图（dsh-market 客户端上限 6 张、卡片取前 3 张）：真实原生悬浮窗、深色数据面板视频页、浅色悬浮窗、浅色数据面板视频页、底部任务面板叠加、逐项详情浏览器恢复；README 顶部在短简介后直接展示同一组 6 张截图。新增 `tests/market.test.ts` 3 项测试锁定简介长度/单行/无历史细节、截图数量与存在性及 README 顺序。
- **其余全部不变**：只读复述/审计/验证/可视化与不自动改数原则、Python 核心 1.0.4（Python 代码未改）、旧入口/旧 tag、demo 输出（填充缺失 1、截断异常 1、样本数 30）、系统级悬浮窗、数据面板视频页、逐项详情浏览器及既有交互均未改；运行时依赖仍仅 `yaml@2.9.1`。
- **验证与真实对比**：TS **260/260**（8 文件）、Python **96/96**、三套 `tsc --noEmit`、`node --check client.js`、`audit --check` 21/21、`sync-dashboard --check` 通过；`bench/interaction-0.3.14.json` 冷导航中位 60→47 ms（浮窗代码未改，同机波动）、DOM 1340 不变、12 卡 / 66 项 / 6 KPI / charts 不变、筛选 0.9 / 固定 2.5 / 搜索 0.3 / 排序 0.7 / 主题 0.1 / 键盘 9.8 / 恢复详情 4.5 / refresh 8.8 ms、0 错误；`bench/results-load-0.3.14.json`（15 进程交错 A/B）import 43.01→43.11 ms、create 3.60→3.64 ms、堆增量 3,261,720→3,271,256 B、RSS 增量 6,447,104→6,299,648 B，导出 74 / 工具 4 不变；`bench/package-stats-0.3.14.json` 46 文件约 80.4 MB（PNG 7,741,467 B）。合并 main 后立即发布 npm 0.3.14 并同步 awesome-dsh-plugin 社区条目/索引。

### DSH Plugin 0.3.13（`dsh-scidata-plugin`，2026-12-26，配合 Python 核心 1.0.4）

- **版本说明**：用户原话要求升到 0.3.12，但 npm 0.3.12 已被上一轮占用，按「若已占用则顺延」实际发布 0.3.13。
- **只改「数据面板」视频素材与多视频随机切换**：删除 `floating/media/dashboard-loop.mp4`，替换为 7 段新视频 `dashboard-01..07.mp4`（合计 72,215,143 B，H.264 High 1920×1080、无音轨、faststart）；`<video>` 去掉 `loop`，`onEnded` 从存活列表随机选一段不同于当前的视频瞬时切换（无淡入淡出/转场、单 `<video>`），`onError` 跳过失败片段，全部不可用回退 0.3.5 纯 CSS 降级背景；服务端新增 `/api/media`、白名单 `/media/<name>.mp4`（Range/HEAD/CORS/防目录穿越）、旧 `/media/dashboard.mp4` 别名指向首段，`/api/health` 增加 `mediaCount/mediaAvailable`；`host.ts` 改传 `--media-dir`。0.3.11/0.3.12 的清晰画面、满幅 16:9 适配盒、四边窄羽化、主题底色、无大空隙/脏边/光斑/硬框/按钮、0.3.7 任务面板几何锁及浮窗/详情/只读原则全部保留。
- **真机与 UAT（最终 66 项构建）**：隔离 DSH Web 0.3.13 视频 38/38（mountMs 45 / videoReadyMs 1137，初始 dashboard-01、count=7、loop=false、transition=0s、fit 280,78 1153×649、羽化 16.952px；真实播完自动随机切换 01→06，switchWaitMs 630ms、矩形不变、无过渡）；深色/浅色/移动端各 21/21；任务面板展开四矩形不变；媒体 404 fallback（3 orbs+grid，mediaCount=0）；原生 WebView2 详情 12/12（66 项、DOM 1360）、浅色 6/6。真实桌面 DeepSeek Harness（主窗 PID 3844/hwnd 1641640 1941×1243@150%）启动后 server PID 7796/port 57951（version 0.3.13、--media-dir）+ 原生窗 PID 15688/hwnd 855654/1800×1200；真实视频页显示新首段并随后自动切到另一新片段；真实点 × 隐藏后再次点击「数据面板」标签同 hwnd 恢复；主窗最小化瞬间浮窗保持可见非最小化；任务面板展开叠加视频区位置尺寸不变。
- **真实对比与验证**：交互基准 `bench/interaction-0.3.13.json`（最终 66 项）冷导航中位 39→60 ms（浮窗 UI/JS 未改；审计项 60→66 使 DOM 1298→1340（CDP）/1360（原生），同机全屏游戏高负载下 7 轮样本 294/74/62/53/52/60/52 ms，最小化后台窗口后复测，负向如实记录）、12 卡/66 项/6 KPI/charts 不变、筛选 1.4 / 固定 3.2 / 搜索 0.4 / 排序 1.1 / 主题 0.1 / 离线基准 1.7 / 键盘 13.2 / 恢复详情 7.5 / refresh 10.8 ms、0 错误；加载 A/B 15 进程 `bench/results-load-0.3.13.json`：import 55.69→57.14 ms、create 4.34→4.40 ms、堆增量 3,239,792→3,247,624 B、RSS 7,999,488→8,802,304 B；`bench/package-stats-0.3.13.json` 46 文件约 80.4 MB（7 mp4 72,215,143 B、PNG 7,741,467 B，无新增依赖仍仅 `yaml@2.9.1`）；TS 257/257、Python 96/96、三套 tsc、`audit --check` 21/21、`sync-dashboard --check` 通过；Python 核心 1.0.4、demo 输出不变（填充 1、截断异常 1、样本数 30）。合并 main 后立即发布 npm 0.3.13 并同步 awesome-dsh-plugin 条目。

### DSH Plugin 0.3.12（`dsh-scidata-plugin`，2026-12-26，配合 Python 核心 1.0.4）

- **只修「数据面板」视频留白：16:9 适配盒从 90% 改为满幅铺满面板主区域**：0.3.11 的 `.dsh-sd-video-fit` 仍是 `width: min(90cqw, 160cqh); height: min(90cqh, 50.625cqw)`、回退 `inset: 5%; width: 90%; height: 90%`，在 1440×900 舞台 `280,76 1153×652` 中视频仅 `338,110 1038×584`（左右各约 58px、上下各约 34px 空白），真实桌面 1941×1243 窗口里像小框悬在中间。0.3.12 改为 `width: min(100cqw, 177.778cqh); height: min(100cqh, 56.25cqw); max-width: 100%; max-height: 100%; aspect-ratio: 16 / 9`，回退 `inset: 0; width: 100%; height: 100%`；保持 `object-fit: contain`、单层 `<video>`、两条 `linear-gradient` + `mask-composite: intersect`、羽化 18px/clamp(10px, 2.6cqmin, 24px)、主题 token 背景、无 ambient/暗角/光斑/硬框/圆角/按钮、仅视频缺失时 fallback 与 0.3.7 task-panel layout-lock。其余功能代码未动。
- **真机与 UAT**：隔离 DSH Web 视频 UAT 桌面 **26/26**（`mountMs=67`/`videoReadyMs=226`，stage `280,76 1153×652`，fit/video `280,78 1153×649`，左右 0px、上下各 2px、宽 100% / 高 99.54%、羽化 16.952px），深色 17/17（`rgb(21,21,23)`）、浅色 17/17、移动端 17/17（fit `0,266 383×215`、左右 0px、羽化 10px），任务面板展开 viewArea 652→512 而视频四矩形不变并叠加命中任务面板；媒体 404 → fallback（3 orbs+grid、无 video/stage、无按钮）；真实桌面 DeepSeek Harness（Electron 44.11.5，主窗 PID 31852/hwnd 3736928 1941×1243@150%）点「数据面板」→ 0.3.12 服务 PID 17220/port 58613 + 原生窗 PID 29588/1800×1200@150%；真实截图满幅清晰视频、左右无大空隙；浮窗 v0.3.12 6 KPI/12 卡/60 项详情固定、snapshot 含完整 sample series；最小化主窗浮窗仍可见存活；WebView2 详情浏览器 12/12、浅色 6/6。
- **真实对比与验证**：浮窗交互 7 轮中位 44→39 ms、DOM 1298 不变、12 卡/60 项/6 KPI/charts 不变、筛选 0.8 / 固定 2.4 / 搜索 0.4 / 排序 0.6 / 主题 0.1 / 键盘 8.7 / 恢复详情 3.5 / refresh 7.9 ms、0 错误；加载 A/B 15 进程中位（0.3.11 最终包 vs 0.3.12 包）import 49.30→48.92 ms、create 3.41→3.29 ms、堆增量 3,247,616→3,242,744 B、RSS 6,070,272→6,090,752 B；包体 40 文件约 11.33 MB（精确字节见 `dsh-plugin/bench/package-stats-0.3.12.json`，PNG 8,151,532 B，无新增依赖）；TS 255/255、Python 96/96、三套 tsc、`audit --check` 15/15、`sync-dashboard --check` 通过。只读审计、不自动改数；Python 核心 1.0.4、旧入口/旧 tag/demo 输出（填充缺失 1、截断异常 1、样本数 30）不变。合并 main 后立即发布 npm 0.3.12 并同步 awesome-dsh-plugin 条目。

### DSH Plugin 0.3.11（`dsh-scidata-plugin`，2026-12-26，配合 Python 核心 1.0.4）

- **只收窄「数据面板」视频边缘羽化范围**：0.3.10 的单层清晰 16:9 视频 + 四边 linear-gradient 渐隐方向正确，但羽化宽度 `42px` / `clamp(20px, 6.5cqmin, 64px)`（1440×900 实测 42.38px、移动端 24.895px）过宽，形成黑/白/灰晕边并挤小清晰画面。0.3.11 仅将 `--dsh-sd-video-feather` 改为 `18px` / `clamp(10px, 2.6cqmin, 24px)`（实测 16.952px / 移动端 10px）；其余视频 CSS/逻辑（主题 token 背景、单层 `<video>`、两条 linear-gradient + `mask-composite:intersect`、无 ambient/暗角/光斑/硬框/按钮、仅视频缺失时 fallback、0.3.7 layout-lock）与全部浮窗/详情功能均未动。
- **真机与 UAT**：真实桌面 DeepSeek Harness（Electron 44.11.5）部署 0.3.11 最终构建重启后点「数据面板」→ 0.3.11 服务 pid 22712/port 54319 + 原生窗 pid 31556（1800×1200@150%，firstPaintMs 192 / navToReadyMs 187.87）；真实深色 1941×1243 截图为单层清晰视频、仅最外缘窄羽化融入纯深色底（无宽黑边/暗角/灰白晕边/放大光斑/双层框、无按钮）；真实浮窗 v0.3.11 6 KPI / 12 卡 / 60 项详情并固定，snapshot 含完整 sample series；最小化主窗浮窗仍可见存活。隔离 DSH Web 视频 UAT 桌面 **25/25**（`mountMs=64`/`videoReadyMs=858`、page=stage `280,76 1153×652`、fit/video `338,110 1038×584`、pageBg=bodyBg=token、`fallbackPresent=false/orbs=0/grid=false`、羽化 **16.952px**），深色 16/16（`rgb(21,21,23)`）、浅色 16/16、移动端 16/16（羽化 **10px**），任务面板展开 viewArea 652→512 而视频四矩形不变并叠加命中任务面板；媒体 404 → fallback（3 orbs+grid、无 video/stage、无按钮）；WebView2 详情浏览器 12/12、浅色 6/6。
- **真实对比与验证**：浮窗交互 7 轮中位 45→44 ms、DOM 1298 不变、12 卡/60 项/6 KPI/charts 不变、筛选 1.1 / 固定 2.5 / 搜索 0.3 / 排序 0.6 / 主题 0.0 / 键盘 9.5 / 恢复详情 4.1 / refresh 6.4 ms（±1 ms 级波动）、0 错误；加载 A/B 15 进程中位（0.3.10 最终包 vs 0.3.11 包）import 45.05→45.25 ms、create 3.66→3.64 ms、堆增量 3,243,944→3,228,760 B、RSS 6,225,920→6,283,264 B；包体 40 文件约 11.1 MB（精确字节见 `dsh-plugin/bench/package-stats-0.3.11.json`，无新增依赖）；TS 255/255、Python 96/96、三套 tsc、`audit --check` 15/15、`sync-dashboard --check` 通过。只读审计、不自动改数；Python 核心 1.0.4、旧入口/旧 tag/demo 输出（填充缺失 1、截断异常 1、样本数 30）不变。合并 main 后立即发布 npm 0.3.11 并同步 awesome-dsh-plugin 条目。

### DSH Plugin 0.3.10（`dsh-scidata-plugin`，2026-12-26，配合 Python 核心 1.0.4）

- **只修「数据面板」视频外观：单层清晰视频 + 四边线性渐隐到面板背景色**：0.3.9 的深色页底（浅色主题下也呈深炭色宽黑框）+ 同源放大模糊 `video.dsh-sd-video-ambient` + 舞台 `::after` 暗角 + 径向前景羽化 + 37.8px 圆角框，并且始终渲染的 `.dsh-sd-video-fallback`（3 orbs + 网格）垫在真实视频后面透过羽化边缘显现，造成黑边、暗角、放大光斑与双层框。0.3.10 将 `.dsh-sd-video-page` 背景改为主题 token `var(--dsw-alias-bg-base, Canvas)`，删除 ambient CSS/节点、stage `::after`、radial mask、blur 滤镜和圆角框；单层 16:9 `<video>` 居中 `object-fit:contain`，四条边使用两条 `linear-gradient` 遮罩（`mask-composite:intersect`，`feather` 默认 42px / `clamp(20px, 6.5cqmin, 64px)`）平滑渐隐到面板背景；`.dsh-sd-video-fallback` 仅在 `videoSrc` 为空时渲染（404 降级保留）；0.3.7 layout-lock 不变。其余功能代码未动。
- **真机与 UAT**：真实桌面 DeepSeek Harness（Electron 44.11.5）部署 0.3.10 重启后点「数据面板」→ 0.3.10 服务 pid 5732/port 52498 + 原生窗 pid 17228（1800×1200@150%）；真实深色 1941×1243 截图单层清晰视频、四边融入纯深色底、无黑框/暗角/网格/光斑/双层框、无按钮；浮窗 v0.3.10 12 卡/6 KPI/60 项详情；最小化主窗浮窗仍可见存活。隔离 DSH Web 视频 UAT 桌面 **24/24**（`mountMs=67`/`videoReadyMs=530`、page=stage `280,76 1153×652`、fit/video `338,110 1038×584`、pageBg=bodyBg=token、`fallbackPresent=false/orbs=0/grid=false`、羽化 42.38px），深色 15/15（`rgb(21,21,23)`）、浅色 15/15、移动端 15/15（羽化 24.895px），任务面板展开 viewArea 652→512 而视频四矩形不变并叠加命中任务面板；媒体 404 → fallback（3 orbs+grid、无 video/stage、无按钮）；WebView2 详情浏览器 12/12、浅色 6/6。
- **真实对比与验证**：浮窗交互 7 轮中位 45 ms（0.3.9 44 ms，+1 ms 波动）、DOM 1298 不变、12 卡/60 项/6 KPI/charts 不变、筛选 1.1 / 固定 2.5 / 搜索 0.5 / 排序 0.7 / 主题 0.1 / 键盘 9.3 / 恢复详情 4.6 / refresh 5.7 ms、0 错误；加载 A/B 15 进程中位（0.3.9 最终包 vs 0.3.10 包）import 47.05→46.96 ms、create 3.85→3.75 ms、堆增量 3,260,680→3,246,288 B、RSS 6,213,632→6,230,016 B；包体 40 文件约 11.68 MB（精确字节见 `dsh-plugin/bench/package-stats-0.3.10.json`；PNG 8,536,609 B，无新增依赖）；TS 255/255、Python 96/96、三套 tsc、`audit --check` 15/15、`sync-dashboard --check` 通过。只读审计、不自动改数；Python 核心 1.0.4、旧入口/旧 tag/demo 输出（填充缺失 1、截断异常 1、样本数 30）不变。合并 main 后立即发布 npm 0.3.10 并同步 awesome-dsh-plugin 条目。

### DSH Plugin 0.3.9（`dsh-scidata-plugin`，2026-12-26，配合 Python 核心 1.0.4）

- **修复「数据面板」清晰前景视频完全消失、只剩一团模糊色块**：真实桌面 DeepSeek Harness（Electron 44.11.5）复现为 3-orbs fallback 背景（无 `<video>`）。根因：原生窗宿主 `SciDataFloatingWindow.cs` 使用会话级全局 mutex `Local\SciDataFloatingWindowHost_SingleInstance`，同机隔离 0.3.8 测试窗（pid 13372）持锁使真实 profile 新窗进程退出码 0 静默退出、host 超时返回 `ok:false`，`client.js` 的 `if (ok && status.url)` 丢弃健康回环 URL 而回退模糊降级。修复：① 原生窗 mutex 改为按 profile 状态文件路径 FNV-1a 哈希隔离（`Local\SciDataFloatingWindowHost_<hash8>`），不同 profile 不互锁、同 profile 仍单实例，C# 5 兼容；② `client.js` 只要拿到 `status.url` 就渲染清晰前景 + ambient 全幅模糊底（即使 `ok:false`），真 404 缺失仍优雅降级。0.3.8 视频 CSS（无硬框/无脏边/径向羽化/全幅同源模糊底/任务面板叠加几何不变）未改，其他功能代码未动。
- **真机验证**：真实桌面 profile 部署 0.3.9 重启后，自动停旧 0.3.8 server pid 10984，启 0.3.9 server pid 16804 / port 64844 与原生窗 pid 28712（hwnd 166266834，1800×1200@150%，firstPaintMs 265 / navToReadyMs 260.54），真实深色「数据面板」清晰前景完整显示；隔离 0.3.9 原生窗 pid 29988 同时存活；隔离 DSH Web 视频 UAT 21/21、浅色 8/178 ms、移动端 2/3 ms、媒体 404 fallback 3 orbs/grid/buttons 0；WebView2 详情浏览器 12/12、浅色 6/6；PrintWindow 真实截图 v0.3.9。
- **真实对比与验证**：浮窗交互 7 轮中位 44 ms（0.3.8 43 ms，+1 ms 波动；首轮可见高负载 57 ms，最小化重测）、DOM 1298 不变、12 卡/60 项/6 KPI/charts 不变、筛选 1.0 ms、固定 2.8 ms、refresh 7.6 ms、0 错误；加载 A/B 15 进程中位（0.3.8 最终包 vs 0.3.9 包）import 46.86→45.08 ms、create 3.72→3.49 ms、堆增量 3,240,384→3,243,936 B、RSS 6,254,592→6,176,768 B；包体 40 文件约 10.68 MB（精确字节见 `dsh-plugin/bench/package-stats-0.3.9.json`；PNG 7,505,663 B，无新增依赖）；TS 255/255、Python 96/96、三套 tsc、`audit --check` 15/15、`sync-dashboard --check` 通过。只读审计、不自动改数；Python 核心 1.0.4、旧入口/旧 tag/demo 输出（填充缺失 1、截断异常 1、样本数 30）不变；0.3.4–0.3.8 浮窗/详情浏览器不回退。合并 main 后立即发布 npm 0.3.9 并同步 awesome-dsh-plugin 条目。

### DSH Plugin 0.3.8（`dsh-scidata-plugin`，2026-12-26，配合 Python 核心 1.0.4）

- **只改「数据面板」视频边缘展示（全幅同源模糊氛围底 + 清晰前景径向羽化）**：`client.js` 去掉 0.3.7 的暗色圆角舞台/镜头框、fit 背景、阴影与 1px 白色描边，不再出现灰糊双边/硬边框/双层矩形；page padding 0、stage 全幅透明无边框无阴影；同源 ambient 视频 `inset:-16%`/132% 宽高/`object-fit:cover`/`blur(52px) saturate(1.22) contrast(1.06) brightness(.58)`/`opacity:1`/`scale(1.04)` 放大铺满整面板作无缝氛围底，`stage::after` 仅保留径向（中心透明→边缘 black 58%）+纵向（black 26%→透明→black 38%）暗角；前景 `.dsh-sd-video-fit` 居中 `min(90cqw,160cqh) × min(90cqh,50.625cqw)`（精确 16:9、无背景/无阴影/无描边、radius `clamp(24px,4.2vmin,56px)`），`video.dsh-sd-video` 保持 `object-fit:contain` 并用 `mask-image` 径向羽化（black 58% → 黑 86% 72% → 黑 42% 88% → transparent 100%）自然融进背景。仍无按钮、缺失媒体 3 orbs + grid 降级、`prefers-reduced-motion`/`visibilitychange` 保留。
- **真实 DSH UAT（隔离 `DSH_HOME`，DSH 0.3.0-rc.5 web，Chrome headless CDP）**：桌面 1440×900@1.5 → mount 76 ms / ready 238 ms，page=stage `280,76 1153×652` 全幅、ambient `65,-46 1583×895` 覆盖整页、fit=video `338,110 1038×584`（16:9、radius 37.8px、无背景/阴影/描边）、mask radial-gradient、buttons 0、videos 2，20/20 检查 true；任务面板展开后 viewArea 652→512、composerSeat 172→312、taskPanel 176px，而视频区矩形全部不变并命中任务面板（叠加）；浅色 10/186 ms；移动端 390×844@2 2/2 ms、page 383×596、fit 345×194；媒体 404 → fallback/orbs=3/grid=true/buttons=0。真实原生 WebView2 复测详情浏览器关闭×→恢复胶囊→重开 12/12、浅色 6/6；Win32 PrintWindow 1800×1200 真实截图 v0.3.8。
- **真实对比与验证**：浮窗交互 7 轮中位 43 ms（0.3.7 42 ms，属波动）、DOM 1298 不变、12 卡/60 项/6 KPI/charts 不变、refresh 6.0 ms、0 错误；加载 A/B 15 进程中位（0.3.7 最终包 vs 0.3.8 包）import 43.31→43.62 ms、create 3.55→3.61 ms、堆增量 3,249,032→3,239,736 B、RSS 6,000,640→6,041,600 B；包体 40 文件约 10.32 MB（精确字节见 `dsh-plugin/bench/package-stats-0.3.8.json`；PNG 7,795,097→7,153,110 B，无新增依赖）；TS 254/254、Python 96/96、三套 tsc、`audit --check` 15/15、`sync-dashboard --check` 通过。只读审计、不自动改数；Python 核心 1.0.4、旧入口/旧 tag/demo 输出（填充缺失 1、截断异常 1、样本数 30）不变；0.3.4–0.3.7 浮窗/详情浏览器不回退。合并 main 后立即发布 npm 0.3.8 并同步 awesome-dsh-plugin 条目。

### DSH Plugin 0.3.7（`dsh-scidata-plugin`，2026-12-26，配合 Python 核心 1.0.4）

- **重做「数据面板」视频外观**：`client.js` 移除 0.3.6 的彩色光晕/彩色羽化/前景 mask，改为中性暗色圆角镜头框（radius 23.4px）+ 同源视频放大模糊环境层（`blur(48px) saturate(.9) brightness(.56)`、opacity .82）+ 平滑中性暗角渐变 + 前景 `object-fit:contain`（无 mask、radius 18px），16:9 完整显示、无按钮（`buttons=0`）、缺失仍 3 orbs + grid 降级；真实截图无彩色脏边/糊边。
- **固定视频区尺寸与位置**：`DashboardVideoView` 以 `pageRef` + layout-lock 锁定会话 viewArea 的 `position:fixed` 几何；真实 DSH 1440×900@1.5 任务面板展开后 page `280,76 1153×652`、stage `296,92 1121×620`、fit/video `306,92 1102×620` 全部不变（viewArea 652→512、composerSeat 172→312），任务面板叠加在上层（`elementFromPoint(854,600)` 命中任务面板），18/18 检查通过。
- **修复真实界面右侧「逐项详情浏览器」不显示**：根因是真实 profile 旧 0.3.6 运行时被旧回环服务复用（只查 `health.ok`）；`host.ts` 新增严格 `serverVersionMatches` 并在不匹配时自动停旧窗/旧服务并启动 0.3.7（实测旧 0.3.6 server 21120/window 22460 → 0.3.7 server 9692/port 52625/window 15200）；`app.ts` 不再持久化 `inspectorOpen`，启动/恢复默认打开详情，关闭 × 有右侧「逐项详情 60」恢复胶囊；真实 WebView2 指针 UAT 12/12 + 浅色 6/6 全通过（含旧 prefs `inspectorOpen:false` 重载仍打开、固定项逐字保留）。
- **真实对比与验证**：浮窗交互 DOM **1298 不变**、12 卡 / 60 项 / 6 KPI 不变、冷导航 178→42 ms；加载 A/B 15 进程中位 import **38.21 → 38.03 ms**、create **3.29 → 3.31 ms**、堆增量 3,230,296→3,206,792 B、RSS 6,098,944→6,062,080 B；tarball **40 文件、约 10.96 MB（精确 10,959,907 B）**；TS **254/254**、Python **96/96**、三套 tsc、`audit --check` 15/15、`sync-dashboard --check` 通过；停掉 DSH web 后浮窗独立存活、重启复用同一 server/window。只读审计、不自动改数；Python 1.0.4 与 demo 输出（填充缺失 1、截断异常 1、样本数 30）不变。合并 main 后立即发布 npm 0.3.7 并同步 awesome-dsh-plugin 条目。

### DSH Plugin 0.3.6（`dsh-scidata-plugin`，2026-12-25，配合 Python 核心 1.0.4）

- **数据面板背景视频完整显示 + 圆角羽化（仅此两处修复之一）**：`client.js` 由 `object-fit: cover` 改为 `contain`，16:9 视频置于圆角舞台 `.dsh-sd-video-stage`（25.2px、`blur(38px)` 光晕）与 `.dsh-sd-video-fit`（19.8px、精确 16:9）内完整显示不裁切；`<video>` 加径向 82% mask，`.fit::after` 加径向羽化叠层；仍无任何按钮，缺失时保留 3 orbs + grid 纯 CSS 降级。第一版 `backdrop-filter: blur(13px)` 在真实截图中把视频糊成一团，已删除重做。
- **修复右侧「逐项详情浏览器」关闭后无法恢复（之二）**：`src/floating/app.ts` / `app.css` 新增仅关闭时创建的右侧竖排 `.insp-reopen` 胶囊 tab（30×125、「逐项详情 60」），`toggleInspector()` 统一处理开关/`aria-hidden`/焦点/偏好，支持 `i` 键；重开后固定项/筛选/搜索状态完整保留，首屏 DOM 仍 1298。
- **真实 UAT 与性能**：视频页桌面 `mountMs=62` / `videoReadyMs=394`、fit/video `1153×649`、9/9 布局检查、`buttons=0`；浅色 9/172 ms；移动端视频 `383×215` 完整居中；缺失降级 `orbs=3`、`grid=true`；原生浮窗 pid 25540 / 1800×1200 / `firstPaintMs=2231`；关闭→恢复 `hidden:true→false` 同 pid；详情关闭→恢复 5.9 ms、状态逐字保留。浮窗交互 7 轮中位 **178 ms / 1298 DOM**（0.3.5 181 ms，−1.7% 属波动）；加载 A/B 15 进程中位 import **42.68 → 42.84 ms**、create **3.63 → 3.62 ms**、堆增量 3.101 → 3.079 MB、RSS 5.836 → 5.816 MB；tarball **39 文件、约 10.40 MB**（精确字节见 `dsh-plugin/bench/package-stats-0.3.6.json`）。
- **验证与发布**：TS **253/253**、Python **96/96**、三套 tsc、`audit --check` 15/15、`sync-dashboard --check`；Python 核心 1.0.4 与 demo 输出（填充 1、截断 1、样本 30）不变，只读审计、不自动改数。合并 main 后立即发布 npm 0.3.6 并同步 awesome-dsh-plugin 条目。完整说明见 [`dsh-plugin/CHANGELOG.md`](dsh-plugin/CHANGELOG.md) 与 [`dsh-plugin/README.md`](dsh-plugin/README.md)。

### DSH Plugin 0.3.3（`dsh-scidata-plugin`，配合 Python 核心 1.0.4）

- **实时数据面板外观与体验重做**：点开原生 `数据面板` 标签后第一眼就是完整只读审计界面（不再停留在“打开完整面板”引导页）。采用 DSH context 面板风格并升级：高密度多卡片网格、深色主题（兼容浅色）、圆角卡片、紧凑 KPI、环形图 + 图例、分段进度条 / 时间轴、分组统计、可折叠与筛选列表、状态色高亮、细腻悬停/过渡动画；全部颜色来自 DSH 主题 token，支持 `prefers-reduced-motion`。
- **指标语义严格区分**：首屏实时总览只呈现当前数据的只读审计指标（真实缺失率 3.33% = 1/30、填充 1、异常截断 1、保留行数 30/30、契约/质量/漂移门禁 OK/OK/OK → PASS、运行指纹 `sha256:7b69cf34…`）。清洗恢复准确率（58.1%）、异常 F1（0.938）、漂移 F1（1.0）移入独立的可折叠 **离线合成基准评测 / Benchmark（synthetic / offline）** 卡片，并带“离线 · synthetic / offline”徽标与免责声明，避免被误读为实时自动改数。
- **插件侧架构**：客户端拆为事件/状态适配层（实时审计快照摄入、不可见或折叠时暂停的按需监听、节流防抖刷新）、渲染层（由纯 view-model 辅助函数生成 KPI / 环形图 / 时间轴 / 分段条 / 列表卡片）与缓存及生命周期层（per-mount controller、快照缓存、卸载/关闭时释放 observer 与 listener）。新增 `src/scidata/audit.ts` 在 TypeScript 侧镜像 `scidata-audit/v1`，用于校验与一致性测试。
- **Python 核心 1.0.4**：新增 `scidata_pipeline.audit` 模块（`AUDIT_SCHEMA = "scidata-audit/v1"`、`build_audit` / `load_audit_files` / `format_audit_text` / `audit_gates`、分组 `summary.groups`），`build_validation_report` 拆到 `scidata_pipeline.validation`（保留 `cli._build_validation_report` 别名），新增 `scidata audit` 子命令（`--summary` / `--manifest` / `--validation` / `--contract` / `--json` / `--output`）。默认清洗语义、旧 CLI 入口与 demo 输出（填充缺失 1 个，截断异常 1 个，样本数 30）不变。
- **真实性能与对比**：Chrome/CDP 实测数据在 `dsh-plugin/bench/interaction-0.3.3.json` 与 `dsh-plugin/BENCHMARKS.md`；负向或无收益方案（transform 拖拽）在探针测量后已回退，不包装成提升。
- **验证**：TS 222/222、Python 96/96、`pnpm run audit`（11 个文件）与 `sync-dashboard --check` 通过；插件 vs Python CLI 9/9 一致；TS 与 Python 的只读审计输出 17 个字段完全一致；隔离 `DSH_HOME` 全新安装 0.3.3 tarball 的真实 Web UAT（深/浅色、桌面/移动端、拖动/停靠/最大化/折叠/筛选/tooltip/键盘）通过。
- **打包与发布状态**：`dsh-plugin/dist/dsh-scidata-plugin-0.3.3.tgz` 24 个文件、约 2.01 MB（精确字节与最终 SHA-256 见 `dsh-plugin/bench/package-stats-0.3.3.json` 与发布交接）；npm 与 awesome-dsh-plugin 按两天延迟约定本轮不发布，只准备 GitHub 合并与交接。详细条目见 [`dsh-plugin/CHANGELOG.md`](dsh-plugin/CHANGELOG.md)。

### DSH Plugin 0.3.2 / 0.3.1 / 0.3.0（历史条目索引）

- `0.3.2`（2026-12-23）：`数据面板` 改为 DSH 官方 `conversation.view` 注册的原生标签，真实位于 `对话 / 轨迹` 同一 tablist 与同一水平行；首屏 132 DOM 节点、按需展开详情，消除 0.3.1 的 23.2 ms / 476 节点回退。
- `0.3.1`（2026-12-23，版本号已回正）：交互式只读数据面板与 9 文件 SHA-256 审计；曾误标为 `0.4.0`（未发布 npm、无对应 tag），通过普通提交统一回正为 `0.3.1`，不改写历史。
- `0.3.0`（2026-12-22）：`profile` 数据契约、`validate --baseline` 漂移门禁、`quality-bench` 质量评测与轻量数据面板。
- 以上版本的完整说明见 [`dsh-plugin/CHANGELOG.md`](dsh-plugin/CHANGELOG.md)；根 CHANGELOG 此前未逐版补录，此处补齐索引。

### DSH Plugin 0.2.7（`dsh-scidata-plugin`，不改变 Python 核心版本与行为）

- **“反馈意见”默认提交渠道改为 GitHub**：`DEFAULT_FEEDBACK_CHANNEL` 由 `local` 改为 `github`。点击“提交并跳转 GitHub”后，Host 侧 `FeedbackService` 生成包含反馈类型、标题、详情与插件版本（`0.2.7`）的预填 GitHub Issue 链接（无需 token、不发网络请求），客户端在新标签页真实打开 `github.com`；未登录时 GitHub 会先引导登录再回到预填页面，用户在 GitHub 页面点 “Submit new issue” 完成提交。弹窗被拦截时回执中保留醒目的“在 GitHub 打开 Issue”按钮与可点击链接，不伪造提交成功
- 反馈入口位置不变（仍在插件详情页启用开关旁、同一行 16px）；按钮 `title`/`aria-label`、表单副标题、提交去向、隐私提示与提交按钮文案均明确写明“提交后跳转 GitHub 提交 Issue”，英文同步；`local` / `webhook` 仍可通过 `feedback.channel` 配置
- `scidata_feedback` 工具与 `/scidata-feedback` 命令描述同步默认 `github` 口径；`locale/zh.json`、`locale/en.json`、`package.json` 描述同步；版本 `0.2.6` → `0.2.7`
- README（根与 `dsh-plugin/`）、CHANGELOG、三张反馈截图重拍（白底 2560×1600）；TS 用例 179 → **182**（feedback 86 → 87：默认渠道无需 token/网络/落盘；client 25 → 27：真实 `window.open` 调用与弹窗被拦截/抛错兜底）
- `pnpm run check`（182 TS 用例）、`pnpm pack` 隔离安装与真实 DSH Web + Chrome headless/CDP UAT（受信任点击提交 → 新标签页打开 GitHub 预填 Issue，`~/.dsh/scidata-feedback` 未新增文件）通过；Python 核心与 74 个 Python 测试未变

### DSH Plugin 0.2.6（`dsh-scidata-plugin`，不改变 Python 核心版本与行为）

- 依赖与工程维护版本：合并 Dependabot 升级 `typescript` 5.9.3 → 7.1.2、`jsdom` 26.1.0 → 31.3.0、`@types/node` 22.15.3 → 26.6.12（均为开发/测试依赖）与 5 个 GitHub Actions 大版本；`pnpm run check` 179/179 通过，Python 核心与 74 个 Python 测试未变
- `.github/dependabot.yml` 为 npm 依赖新增 `semver-major` 忽略规则：未来不兼容的大版本不再自动开 PR，需人工评估后手动升级（minor / patch 与安全更新不受影响）
- 版本号 `0.2.5` → `0.2.6`；README / CHANGELOG / 截图同步重拍

### DSH Plugin 0.2.5（`dsh-scidata-plugin`，不改变 Python 核心版本与行为）

- 反馈入口从页面右下角的 `shell.overlay` 浮窗移到**插件详情页的启用开关旁边**（`plugins.detail.actions` 槽位，与开关同一行、间距 16px），并加 `subject` 过滤只在 `dsh-scidata-plugin` 自己的页面渲染；窄屏自动收成图标按钮，不溢出视口
- README、locale 元数据与三张反馈截图重拍；TS 用例 178 → 179（新增“只在自己的 bundle / row / item 上渲染”用例）

### DSH Plugin 0.2.4（`dsh-scidata-plugin`，不改变 Python 核心版本与行为）

- 新增全应用常驻的“反馈意见 / Feedback”按钮（`shell.overlay` 根槽位，固定在页面右下角，欢迎页/空会话页/对话页均可见）、应用内表单、`/scidata-feedback` 命令与 `scidata_feedback` 工具；通过 `useSessions` 选择会话并在无会话时提交才按需创建空白会话；表单经 DSH 远程命令通道调用 Host 侧 `FeedbackService` 真实提交，不是占位入口
- 三种反馈渠道：`local` 默认保存本机 JSON 收件箱（`~/.dsh/scidata-feedback`，`0700` 目录/`0600` 文件、`wx` 不覆盖）；`webhook` 真实 HTTP POST，支持可选 Bearer 令牌、超时/取消、禁止重定向、错误响应摘要有界清洗；`github` 返回预填 Issue 链接并由 UI 明确提示尚未提交，需用户手动完成
- 严格校验 `feedback` 嵌套配置（`channel` / `directory` / `endpoint` / `tokenEnv` / `repository` / `labels` / `timeoutMs`）与三端一致的输入规范化/长度限制；新增 `src/version.ts`、`src/feedback/feedbackService.ts`、`src/feedback/feedbackTools.ts`、`client.js`、`tests/feedback.test.ts`、`tests/client.test.ts`
- 客户端 UI 覆盖中英文字典、字数计数、校验/错误/成功/禁用状态、焦点管理、Escape 关闭、“再写一条”与 GitHub 完成提示；样式仅用 `--dsw-alias-*` 主题 token，无硬编码颜色
- 元数据与打包：`dsh.client`、`exports["./client"]`、`files`、`sideEffects`、locale/icon 更新；版本 `0.2.0` → `0.2.4`；TS 测试 4 个文件 178 个用例（反馈 86、客户端 24、runner 21、SciData 工具 47）
- 修复真实 DSH 页面联调发现的问题：`conversation.composer.dock` 在欢迎页不渲染导致按钮不可见（迁移至 `shell.overlay`）、客户端未注入父服务 `remote` 导致提交失败、联系方式标签重复显示选填提示；Windows + Chrome headless 真实页面验证欢迎页可见、打开表单、提交与 JSON 落盘
- 修复 Webhook 在读错误响应体期间超时/取消被误分类、客户端/服务端输入规范化不一致、GitHub repository 异常形态与 labels 部分写入、无全局 `fetch` 时 local/GitHub 被阻断等问题；README/CHANGELOG 同步

### DSH Plugin 0.2.0（`dsh-scidata-plugin`，不改变 Python 核心版本与行为）

- 严格 `Config`（Standard Schema）校验与 `apply()` 同源校验：`projectRoot`/`pythonPath`/`timeoutMs`/`maxOutputBytes`，拒绝未知键与越界值
- 每流有界输出捕获（`maxOutputBytes` / `SCIDATA_MAX_OUTPUT_BYTES`，默认 32 KiB，保留头尾）；`summary.json` 读取上限 5 MiB；渲染摘要超 16K 字符时安全截断
- 取消/超时/卸载清理升级：POSIX 进程组 `SIGTERM`/`SIGKILL`、Windows 首次终止即 `taskkill /T /F`（父进程仍存活时清理整棵进程树，taskkill 失败回退直接子进程），2 秒宽限 + 1 秒硬停止兜底；修复后代进程持有管道导致永久挂起、Windows 孙进程在宽限期间孤儿化存活、abort 与 spawn 同步竞态时 AbortError 被误报为 spawnError、POSIX 上 Node 转发 signal 的 AbortError 事件抢先 settle 使进程组清理被跳过的问题，并新增真实进程树超时/abort 集成测试
- `validate` 真实校验失败仅在有 schema/quality 判定行且无 traceback 时映射为 `VALIDATION_FAILED`，内部崩溃保持 `NON_ZERO_EXIT`；新增 `ARTIFACT_MISSING`、`INVALID_MAX_OUTPUT_BYTES`、`INVALID_PROJECT_ROOT` 等明确错误
- `scidata_run` 使用 `yaml@2.9.1` 解析并编辑派生配置（支持 flow 根映射、`...` 后注释/空行，以及按 PyYAML 语义接受的重复键；覆盖前先删除所有同名键确保覆盖值最后生效；非法 YAML/非 mapping 提前报 `INVALID_CONFIG`）；`outlierMethod` 覆盖会清除 `outlier_chain` 确保生效；有界输出按 UTF-8 码点边界截断，不再产生 U+FFFD
- 新增 `locale/en.json`、`locale/zh.json`、`icon.svg`、`CHANGELOG.md`、`tsconfig.test.json`，完善 `exports`/`files`/`publishConfig`/`sideEffects`/`peerDependenciesMeta`，类型检查覆盖源码与测试
- TS 测试扩充到 68 个用例；README 同步配置、错误码、安全边界、打包发布与验证记录

## [1.0.4] - 2026-12-24

只读审计与模块边界的架构版本。**默认清洗语义零改动**：`summary.json` / `manifest.json` / `cleaned.csv` 口径与 1.0.3 一致（只有 `manifest.version` 从 `1.0.3` 变为 `1.0.4`），`python src/run_batch.py --config configs/demo.yaml` 输出仍为“填充缺失 1 个，截断异常 1 个 / 样本数 30”。依赖仍仅 `pandas` / `numpy` / `PyYAML`。

### Added

- `scidata_pipeline.audit` 模块：`AUDIT_SCHEMA = "scidata-audit/v1"`、`build_audit`、`load_audit_files`、`format_audit_text`、`audit_gates`。把清洗汇总、运行 manifest、契约与 `validate --baseline` 报告汇总为一份**只读**审计文档（`readonly: true`），字段包含 `rows`、`cleaning`、`columns`、`gates`、`drift`、`fingerprint`、`input`、`contract`、`runtime`、`git` 与按列分组的 `summary.groups`（标识列 / 唯一值）。
- 新 CLI 子命令 `scidata audit`（别名 `audit`）：`--summary` / `--manifest` / `--validation` / `--contract` 至少传一个，支持 `--json` 与 `--output <path>`；同时提供 `python -m scidata_pipeline audit`。审计只读取已有产物，不写回、不改数据。
- `scidata_pipeline.validation.build_validation_report`：把原先在 `cli.py` 内部的校验报告构建逻辑拆为独立模块，`cli._build_validation_report` 保留为兼容别名。
- `bench/quality/` 新增可复现的审计样例：`demo-audit.json`、`demo-summary.json`、`validation-demo.json`、`demo-run-manifest.json`、`contract-demo.yaml`，以及 `tests/test_audit.py`。

### Changed

- 版本号 `1.0.3` → `1.0.4`（`__init__.__version__`、`pyproject.toml`、`CITATION.cff`、文档与测试断言）；旧 tag `v1.0.0`–`v1.0.3` 与旧入口不变。
- 测试从 87 例增加到 **96 例**（新增 `tests/test_audit.py` 9 例，覆盖审计 schema、门禁聚合、分组、文本输出、CLI 入口与只读约束）。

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
