# dsh-scidata-plugin

SciData-Pipeline 的 DSH 只读审计插件，提供内嵌纯视频数据面板与悬浮审计窗。
仅识别当前对话真实数据，支持单列表倒序展示及派生结果确认删除。
原始输入只读保护，只审计不改数。

![0.3.13 已发布真实界面：系统级独立悬浮窗（1800×1200，深色，12 卡 / 6 KPI / 66 项逐项详情默认打开）](assets/screenshot-13-floating-window.png)

![0.3.13 已发布真实界面：数据面板多视频播放页（深色，满幅 16:9，四边窄羽化融入背景）](assets/screenshot-15-dashboard-video.png)

![0.3.13 已发布真实界面：浅色主题悬浮窗与逐项详情浏览器](assets/screenshot-14-floating-light.png)

![0.3.13 已发布真实界面：浅色主题数据面板视频页（满幅 16:9，四边窄羽化融入白底）](assets/screenshot-16-dashboard-video-light.png)

![0.3.13 已发布真实界面：底部任务面板展开叠加，视频区位置与尺寸不变](assets/screenshot-21-task-overlay.png)

![0.3.13 已发布真实界面：逐项详情浏览器关闭后点击恢复胶囊完整恢复](assets/screenshot-20-inspector-reopened.png)

## 0.3.40：生态化连接与开放接口（当前版本，2027-01-02；Python 核心 1.1.0）

- **Python API（`scidata-api/v1`，Python 核心 1.1.0）**：新增 `src/scidata_pipeline/api.py`，顶层导出 `scidata_pipeline.audit` / `profile` / `validate` / `run` / `rules_snapshot`，可直接在 Jupyter Notebook 或独立脚本中调用，无需 DSH 界面。支持 `PipelineConfig` / 映射配置 / YAML 路径及内存 `DataFrame`；返回可 `json.dumps` 的结构化字典（`schema="scidata-api/v1"`，含 `summary`、`audit`、`gates`、`manifest` / `fingerprint`、`rules` / `cleaning_rules`、`input`、`paths` / `artifacts`）。默认严格只读：`profile` / `validate` / `audit` 不写文件；只有显式传配置调用 `run(config, ...)` 才执行清洗，并拒绝把输出写回输入文件的配置，运行前后校验原始输入 SHA-256（`rawUnchanged` / `sha256Before` / `sha256After`）；`validate` 的 `baseline` 同时支持 `contract.yaml` 路径与 `profile()["contract"]` 内联契约；底层 `pipeline.run` 与旧符号保持兼容。新增 `examples/api_quickstart.py`、`examples/notebook_quickstart.ipynb` 与重写的 `docs/api.md`。
- **科研数据格式可选扩展**：在 CSV / JSONL / JSON / Parquet 之外新增 HDF5（`.h5` / `.hdf5`，h5py）与 NetCDF（`.nc` / `.nc4` / `.netcdf`，xarray + netCDF4）；重型依赖只在 extras（`pip install 'scidata-pipeline[hdf5]'` / `[netcdf]` / `[science]`），默认依赖仍仅 pandas / numpy / PyYAML，不污染默认安装与 npm 主包。缺依赖时抛出带安装命令的 `ImportError`，CLI 打印清晰可操作提示并以退出码 1 优雅降级；`io.py` 对 HDF5 支持优先 `data` 数据集、compound / 2D 矩阵 / 多个等长 1D 列集合，对 NetCDF 保留坐标与列顺序，表格写出可还原列名。
- **DSH 生态接口（`scidata-audit-card/v1` / `scidata-ecosystem/v1`）**：新增 `src/scidata/execution.ts`（抽出 demo / run / validate 共享执行适配，`tools.ts` 变薄）、`src/scidata/audit-card.ts`（纯数据、零 UI/DOM 依赖的 `buildAuditCard` / `formatAuditCardMarkdown`，`readonly: true`、`badges`、`metrics`、`sections.{source,gates,cleaning,drift,evidence,versions,runtime}`、`markdown`、`snapshot`，版本字段如实取快照，旧产物不伪造版本）、`src/scidata/ecosystem.ts`（冻结服务 `createScidataEcosystemService`：`auditSnapshot` / `auditCard` / `auditCardFromSnapshot` / `formatAuditText` / `formatAuditCardMarkdown` / `demo` / `run` / `validate`）；`ScidataPluginBundle` 增 `ecosystem`（别名 `api`），`index.ts` 在支持 `ctx.provide` 的 Cordis 上下文经 `ctx.effect` 注册/释放 `scidata` 服务（无 `provide` 的测试上下文兼容）；`/scidata-audit [snapshot|text|card]` 新增 `card` 模式输出 `scidata-audit-card/v1` JSON 文本。现有 4 个工具（`scidata_demo` / `scidata_run` / `scidata_validate` / `scidata_feedback`）、只读审计与确认后才清洗不变；新增 `docs/ECOSYSTEM_API.md` 并更新 `docs/ARCHITECTURE.md`。
- **保持不变**：壁纸/视频层与规则面板/审计解耦、内嵌纯视频面板与独立悬浮窗、15 段外置视频清单/字节/数量/SHA-256 与启动后台静默多连接 Range 分片下载/断点续传/静默自愈、首视频优先边下边播、满幅清晰/四边平滑渐隐/无空隙/播完随机瞬时切换、缓存提示无体积数字、媒体与缓存设置、只读审计、确认后才清洗、原始文件只读、36 行 `raw.csv`、派生单删/批量删/清理全部派生、滚动不回顶、图表无缩放控件与底拖线、基线一步复验、复制/导出、Star/反馈按钮、会话隔离与 Python 核心 1.1.0 全部保留；npm 主包仍 40 文件 / 0 个 `.mp4` / 无新增运行依赖。
- **验证与真机回归**：Python 全量 `unittest` **118 项通过**（含 extras 真实 HDF5/NetCDF 往返），`ruff check .` 全通过、`mypy src` 通过、`coverage` **89%**（≥85%）、`python -m build` 生成 sdist/wheel 并独立安装验证 `scidata-pipeline 1.1.0` / `scidata-api/v1` / extras 元数据，`examples/api_quickstart.py` 与 Notebook 代码单元真实执行且 `examples/sample_raw.csv` SHA-256 不变；DSH 插件 `npm run check` 通过（**14 文件 / 387 tests**，新增 `tests/ecosystem.test.ts` 6 项：真实 `bench/quality` 1.1.0 产物卡片构建、诚实空态、`/scidata-audit card`、bundle 服务与 validate 复用、直接服务构造、Cordis `ctx.provide` 生命周期），`npm run audit -- --check` **23/23**（`bench/audit-0.3.40.json`），`bench/dashboard-data-0.3.40.json` 继承 0.3.39 seed 更新 `pluginVersion` / `pythonVersion` / `live.version` 为 0.3.40 / 1.1.0，`bench/quality` 审计产物由 Python 1.1.0 重新生成（manifest/audit `version=1.1.0`，demo 30 行语义一致）。隔离 DSH CLI 0.4.0-rc.2 真机（Chrome CDP 1440×900@1.5）：数据面板复用 15/15 校验缓存 **418 ms** 首帧 `playing`（`dashboard-01.mp4`、1920×1080、`readyState=4`、`object-fit: contain`、`transition: 0s`、`provision=""`、无 cleaner/按钮），`ended` 随机瞬切 `dashboard-11.mp4`（1920×1080、`readyState=4`），0 异常/0 控制台错误/0 失败请求；悬浮窗 `v0.3.40` 16/16 检查全 true：12 卡 / 6 KPI（36/36、核心 1.1.0）/ 36 行 `raw.csv`（SHA-256 `53149449…` 全程不变）、媒体设置初始 15/15 且并发 4/不限速/补充默认源、改并发 6/限速 512 KB/s/替代默认源+本地 Range 镜像后持久化、暂停/继续、清理缓存二次确认（0/15、设置与原始/清洗状态零变化）、限速 0 后经本地 Range 镜像 **4,499 ms** 重新缓存 15/15（182 次 Range 请求，15 文件 SHA-256 与源一致）、刷新后设置持久化、真实 confirm 保留 36/36 行（`filled 4 / clipped 2 / missingCells 4`、门禁 `CROSS_DATASET`、原始 SHA 前后一致）、一步基线后同一 run 只读复验 `PASS`（未重新清洗/原始未改动）、复制只读审计摘要含 `插件 v0.3.40` / `Python 核心 1.1.0` / 缺失 4 格 / 异常截断 2 处 / 门禁 PASS / 指纹、清理全部派生二次确认后 derived 0 / raw 1 / lastRun null / 基线仍 applicable、`.cl-body` 滚动 260 经 SSE 与刷新保持 260、图表菜单含 PNG/CSV 且无缩放/滑块/滚动容器；0 异常/0 控制台错误/0 失败请求。真实生态卡片验证：`bundle.ecosystem.auditCard()` 输出 `schema=scidata-audit-card/v1`、`readonly=true`、`available=true`、rows 30、gates PASS、`versions.pythonCore=1.1.0`、`versions.plugin=0.3.40`、`markdown` 可复用，见 `tmp/uat-0340/ecosystem-card-live.json`。真实截图：`tmp/uat-0340/shots-panel/panel-playing-0340.png`、`panel-newclip-playing-0340.png`、`tmp/uat-0340/shots-floating/floating-initial-0340.png`、`floating-media-settings-0340.png`、`floating-media-paused-0340.png`、`floating-media-cleared-0340.png`、`floating-media-recached-0340.png`、`floating-media-persisted-0340.png`、`floating-confirmed-0340.png`、`floating-baseline-pass-0340.png`、`floating-copy-summary-0340.png`、`floating-derived-cleared-0340.png`、`floating-scroll-after-refresh-0340.png`、`floating-chart-menu-0340.png`。

## 0.3.39：架构彻底解耦 + 媒体/缓存设置收口（历史版本，已发布 npm 0.3.39，2027-01-02）

- **模块边界与框架化（方向 D）**：新增 `media/settings.ts`（`scidata-media-settings/v1`、并发 1–16、限速 0–102400 KB/s、镜像源 ≤16 个 http(s) 地址、严格 patch 校验与 `MediaSettingsError`、串行原子持久化与坏文件容错）、`media/rate-limit.ts`（`TokenBucketRateLimiter`，支持 `AbortSignal` 唤醒与即时调速）、`media/service.ts`（`MediaService` 统一装配设置存储、媒体层与 `AsyncLifecycleScope`，对外提供 status/list/playable/resolve/streamRange/start/ensure/retry/settingsView/updateSettings/setBackgroundPaused/clearCache/close）；`core/errors.ts` 新增 `MEDIA_ERROR_CODES`（`INVALID_MEDIA_SETTINGS` / `MEDIA_UNAVAILABLE` / `MEDIA_SETTINGS_UNSUPPORTED`）；`server/media-routes.ts` 全部 `/media/*`、`/api/media*`、`/api/media/settings`、`/api/media/cache/clear` 经由 `MediaService`，`server.ts` 统一 `CodedError` 错误信封；新增纯 UI 模型 `ui/media-settings.ts`（无 DOM、无 media/server 依赖）；从 `app.ts` 抽出纯模块 `exports/readonly-audit.ts`（只读审计摘要/Markdown/JSON 导出）；`docs/ARCHITECTURE.md` 补充 0.3.39 模块表、依赖方向、错误码、配置/生命周期与方向 D 拆分清单。
- **媒体与缓存设置收口**：标题栏新增「媒体与缓存」设置入口（齿轮按钮 `data-act="media-settings"`），弹窗支持：暂停/继续后台缓存、并发数（1–16）、后台限速（KB/s，0 不限速）、镜像源策略（补充默认源 / 替代默认源，失败回退默认源）与镜像源地址（每行一个，支持 `{name}` 模板，也支持 `SCIDATA_MEDIA_MIRRORS` 环境变量）、清理本地缓存（弹窗内二次确认，只删除插件托管的缓存视频/断点/缓存清单，不删除设置、原始数据或派生结果）；所有修改即时生效并原子持久化到 `media-settings.json`；限速令牌桶对下载/流式读写即时生效，暂停/取消可打断等待；清理后保持空闲与 0 缓存，不会被后台轮询自动回填，点击「开始后台缓存」或显式重试后才重新下载；播放画面、缓存提示与设置弹窗均不显示文件大小/总容量/内存数值（只显示已缓存数量与状态）。壁纸/视频层、规则面板、只读审计保持解耦。
- **保持不变**：15 段外置视频清单/字节/数量/SHA-256、启动后台静默多连接 Range 分片下载、断点续传与失败静默自愈、首视频优先边下边播、播完随机瞬时切换、满幅清晰/四边平滑渐隐/无空隙、缓存提示无体积数字、内嵌纯视频面板与独立悬浮窗、只读审计、确认后才清洗、原始文件只读、36 行 `raw.csv`、派生单删/批量删/清理全部派生、滚动不回顶、图表无缩放控件与底拖线、基线一步复验、复制/导出、Star/反馈按钮、Python 核心 1.0.4 全部保留；npm 主包仍 0 个 `.mp4`、无新增运行依赖。
- **验证与真机回归**：`npm run check` 通过（**13 文件 / 380 tests**，新增 `tests/media-settings.test.ts` 8 项：设置 schema/持久化/坏文件容错/环境变量镜像、令牌桶唤醒/abort/即时调速、镜像回退顺序、媒体层暂停/恢复/镜像热切换/清理后保持空闲与显式重试、真实回环 HTTP 设置与缓存清理端到端、纯 UI 模型无体积数字；`tests/floating.test.ts` 新增设置弹窗入口/并发/限速/镜像/暂停/清理确认/取消/Escape/零状态变动集成测试；`tests/architecture.test.ts` 新增 `ui/media-settings.ts`、`exports/readonly-audit.ts` 纯模块边界与文档关键词约束）；`npm run audit -- --check` **23/23**（`bench/audit-0.3.39.json`）；`bench/dashboard-data-0.3.39.json` 继承 0.3.38 seed 仅更新 `pluginVersion`；`client.js` **120,305 B**。隔离 DSH CLI 0.4.0-rc.2 真机（Chrome CDP 1440×900@1.5，Python 核心 1.0.4 未改）：数据面板复用 15/15 校验缓存 **424 ms** 首帧 `playing`（`dashboard-01.mp4`、1920×1080、`readyState=4`、`object-fit: contain`、`transition: 0s`、`provision=""`、无 cleaner/按钮），`ended` 随机瞬切 `dashboard-03.mp4`（1920×1080、`readyState=4`），0 异常/0 控制台错误/0 失败请求；悬浮窗 `v0.3.39`：12 卡 / 6 KPI / 36 行 `raw.csv`（SHA-256 `53149449…` 全程不变）/ 原始只读保护，设置弹窗初始 15/15 且并发 4/不限速/补充默认源；改并发 6、限速 512 KB/s、镜像策略替换并配置本地 Range 镜像地址后即时写入并持久化；暂停后显示「已暂停后台缓存 · 已缓存 15/15」且恢复后继续；清理弹窗二次确认/取消保留 15 段、确认后仅清托管缓存（0/15、设置与原始/清洗状态零变化）；限速改 0 后点击「开始后台缓存」经本地 Range 镜像 **4,652 ms** 重新缓存 15/15（182 次 Range 请求，15 文件 SHA-256 与源一致），刷新页面后设置仍为并发 6/不限速/替代默认源+镜像地址；关闭设置后真实 confirm 保留 36/36 行（`filled 4 / clipped 2 / missingCells 4`、门禁 `CROSS_DATASET`、原始 SHA 前后一致），一步基线后同一 run 只读复验 `PASS`（未重新清洗、原始未改动），复制只读审计摘要含 `插件 v0.3.39` / `Python 核心 1.0.4`，清理全部派生二次确认后 derived 0 / raw 1 / lastRun null / 基线仍 applicable，`.cl-body` 滚动 260 经 SSE 与刷新保持 260，图表菜单含 PNG/CSV 且无缩放/滑块/滚动容器；0 异常/0 控制台错误/0 失败请求。真实截图：`tmp/uat-0339/shots-floating/floating-media-settings-0339.png`、`floating-media-paused-0339.png`、`floating-media-cleared-0339.png`、`floating-media-recached-0339.png`、`floating-confirmed-0339.png`、`floating-baseline-pass-0339.png`、`floating-chart-menu-0339.png`，数据面板 `tmp/uat-0339/shots-panel/panel-playing-0339.png`、`panel-newclip-playing-0339.png`。

## 0.3.38：操作流程简化（历史版本，已发布 npm 0.3.38，2027-01-01）

- **基线/门禁一步化**：合并为单个主按钮「设为当前数据基线并复验」，按原始文件独立保存基线并立即只读复验，直接给出 PASS/FAIL，不重新清洗、不修改原始文件；CROSS_DATASET / 需重建 baseline / NO_BASELINE / STALE_BASELINE 提供直白提示与就地按钮；每个原始输入文件独立维护基线，切换文件不串基线。复验结果同步写入 `trace.json` 与快照，刷新/重启不回退到 CROSS_DATASET。
- **状态与参数去重、同步**：左侧「最近一次确认结果」压缩为可点击简洁摘要，点击定位右侧总判定详情，不再重复 KPI；滑块与数字输入共用数据源、范围与步进，实时同步规则摘要、预览与差异；修复滑块 `0.1` 与摘要/结果 `1.5` 不一致的竞态；有未确认修改时显示具体差异（如 `IQR 系数 k：1.5 → 0.1`、填充策略变化）并提供「恢复上次已确认规则」（仅恢复草稿，不自动清洗）；目标列勾选项标注每列动作（`value：数值化+填充+IQR截断` / MAD / Z-score / 分位，随方法更新；`cost_ms：仅数值化/填充统计、不截断`）。修复 DSH 空会话启动时默认 `cost_ms` / `sim_id,step` 被清空，导致绑定数据后 `cost_ms` 误显示「未纳入清洗」的问题。
- **派生与数据切换顺手**：当前对话派生结果默认折叠，头部显示数量，按需展开；保留单删、批量删与二次确认；新增「清理全部派生（保留原始）」快捷操作，仅清理当前对话派生文件/记录，服务端原始输入保护（`RAW_INPUT_PROTECTED`）仍保留；切到历史或派生文件时提供「回到当前最新原始输入」；删除后给出轻量提示/回退并保持当前选择有效；搜索、筛选、时间排序与 latest/raw/derived/批次徽标保留。
- **导出/复制简化**：新增一键「复制只读审计摘要」（含当前数据源、规则、保留/缺失/异常、门禁/基线状态、SHA-256 指纹、Python 核心/插件版本）与「导出只读审计报告（Markdown / JSON）」，带成功提示；图表卡片保留 PNG/CSV 导出并收进卡片下拉菜单，不长期占用按钮位置；不添加缩放控件或底部滑动条。
- **保持不变**：内嵌纯视频数据面板、独立悬浮窗、15 段外置视频清单/哈希与启动后台多连接缓存/失败静默自愈/首视频边下边播、满幅清晰/四边渐隐/随机瞬切、缓存提示无体积数字、壁纸层与规则面板解耦、只读审计、确认后才清洗、36 行 `raw.csv`、原始只读保护、滚动不回顶、Python 核心 1.0.4 全部保留；未加入「智能推荐/自动改数」。
- **验证与真机回归**：`npm run check` 通过（**12 文件 / TS 370/370**，新增 9 项覆盖规则纯函数、一步基线 PASS/FAIL 只读复验与 trace 同步、跨原始文件基线隔离、`clearAllDerived` 原始保护、空启动列保留、HTTP 路由端到端，以及前端一步复验/参数同步与竞态/差异恢复/派生折叠清理/复制导出/图表菜单）；`npm run audit -- --check` **23/23**（`bench/audit-0.3.38.json`）；`bench/dashboard-data-0.3.38.json` 继承 0.3.37 seed 仅更新 `pluginVersion`；`client.js` **118,902 B**；无新增运行依赖（仍仅 `yaml@2.9.1`）。隔离 DSH CLI 0.4.0-rc.2 真机（Chrome CDP 1440×900@1.5，Python 核心 1.0.4 未改）：数据面板复用 15/15 校验缓存 **762 ms** 首帧 `playing`（`dashboard-01.mp4`、1920×1080、`readyState=4`、`object-fit: contain`、`transition: 0s`、`provision=""`、无 cleaner/按钮），`ended` 随机瞬切 `dashboard-12.mp4`（3840×2160、`readyState=4`），0 异常/0 控制台错误/0 失败请求；悬浮窗 `v0.3.38`：12 卡 / 6 KPI / 36 行 `raw.csv`（SHA-256 `53149449…` 全程不变）/ 原始输入只读保护；真实 confirm 保留 36/36 行（`filled 4 / clipped 2 / missingCells 4`、门禁 `CROSS_DATASET`、原始 SHA 前后一致），一步基线后同一 run 只读复验 PASS 且未重新清洗/未改动原始文件；点击摘要定位右侧「总判定 overall」；滑块 `0.1` 同步数字框/摘要/差异并恢复 `1.5`，未确认差异列具体变化，目标列标签 `value：数值化+填充+MAD截断`（随方法更新）/ `cost_ms：仅数值化/填充统计、不截断`；复制摘要与导出 MD/JSON 内容、成功 toast 全部通过；派生折叠（2 个默认折叠）、回到当前最新原始输入、清理全部派生二次确认（derived 0 / raw 1 / history 0 / lastRun null / 基线仍 applicable / 原始文件存在且 SHA 不变 / 状态栏提示），`.cl-body` 滚动 260 经 SSE 与 `/api/refresh` 保持 260；图表菜单默认隐藏、打开含 PNG/CSV 且导出 CSV 自动关闭；0 异常/0 控制台错误/0 失败请求。

## 0.3.37：插件详情页新增「点个 Star / Star on GitHub」入口按钮（历史版本，已发布 npm 0.3.37）

- **只新增一个入口按钮**：在插件详情页顶部 `plugins.detail.actions` 槽位「反馈意见 / Feedback」按钮的右侧紧邻新增 `a.dsh-sf-toggle.dsh-sf-star` 链接按钮，文案「点个 Star / Star on GitHub」（英文环境 `Star on GitHub / 点个 Star`）；`href="https://github.com/wwweeerrr123/scidata-pipeline"`、`target="_blank"`、`rel="noopener noreferrer"`，点击后在新标签页打开仓库页面；无障碍标签/标题仅说明「在 GitHub 打开 SciData-Pipeline 仓库（新标签页）」，不显示任何统计数字或诱导性文案。
- **样式与反馈按钮一致**：复用 `.dsh-sf-toggle` 的 12px/600 字体、8px 圆角、边框/透明背景/主题色、hover 与 focus-visible 状态、16px 图标；补充 `text-decoration: none` 与 `min-height: 36px` 使锚点按钮与宿主中的反馈按钮同高对齐（真机实测两者同为 `y=260 / h=36`，根容器 inline-flex 间距 8px）；仍只在 `isOwnSubject` 为自有插件详情时渲染，非自有 subject 保持静默。
- **其余全部保持不变**：壁纸/视频层、外置媒体清单/哈希/缓存与多连接并发/失败静默自愈、满幅 16:9 与四边渐隐、随机瞬时切换、缓存提示无体积数字、只读审计、确认后才清洗、原始输入只读、36 行 `raw.csv`、派生单删/批量删、悬浮窗滚动不回顶、图表无缩放/底拖线、Python 核心 1.0.4 全部未改；README 顶部 3 行精简介绍与原有 6 张预览图未改。
- **验证与真机回归**：`npm run check` 通过（**12 文件 / TS 361/361**；`tests/client.test.ts` 新增 Star 链接顺序/文案/href/target/rel/aria/同款样式 class/无数字断言，并在非自有 subject 用例同步断言 Star 链接隐藏）；`npm run audit -- --check` **23/23**（`bench/audit-0.3.37.json`）；`bench/dashboard-data-0.3.37.json` 继承 0.3.36 seed 仅更新 `pluginVersion`；`client.js` **118,902 B**；无新增运行依赖（仍仅 `yaml@2.9.1`）。隔离 DSH CLI 0.4.0-rc.2 真机（Chrome CDP 1440×900@1.5）：打开真实插件详情页，顶部「反馈意见 / Feedback」右侧紧邻显示「点个 Star / Star on GitHub」，两按钮均为 `h=36`、`font-size: 12px / weight 600`、`border-radius: 8px`、同边框/透明背景/主题色且无数字；真实鼠标点击后新标签页 target 为 `https://github.com/wwweeerrr123/scidata-pipeline`，原页面保持 `http://127.0.0.1:52371/`，0 异常 / 0 控制台错误 / 0 失败请求；反馈弹窗仍可正常打开与关闭。回归数据面板（隔离 home 复用 15/15 校验缓存）：**263 ms** 首帧 `playing`（`dashboard-01.mp4`、1920×1080、`readyState=4`、`object-fit: contain`、`transition: 0s`、`provision=""`、无 cleaner/按钮），`ended` 随机瞬切 `dashboard-01.mp4 → dashboard-05.mp4 → dashboard-01.mp4 → dashboard-10.mp4`（最后 3840×2160、`readyState=4`、`playing`、`transition: 0s`），0 异常 / 0 控制台错误 / 0 失败请求；悬浮窗 `v0.3.37`：12 卡 / 6 KPI（36/36、核心 1.0.4）/ 46 项详情 / 36 行 `raw.csv` 只读 / `videos=0` / 图表缩放控件、滑块、滚动容器均 0 / PNG+CSV 导出 10 个 / `overflowNodes=0`，`.cl-body` 滚动 `0→260` 经 SSE draft 重绘与 `/api/refresh` 保持 260，0 异常 / 0 控制台错误。

## 0.3.36：框架性、模块化与架构解耦（历史版本，已发布 npm 0.3.36）

- **只做结构重构，外部行为不变**：新增 `src/core/{contracts,errors,config,lifecycle}.ts` 统一跨层契约（`JsonRecord`/`Result`/`HealthReport`/`Disposable`/`ModuleDescriptor`）、统一错误码与 `CodedError` 基类（`ScidataToolError` / `FeedbackError` / `CleaningError` 保留原 `name`/`code`/`status`/`statusCode`/消息）、统一环境列表/布尔配置与同步/异步生命周期作用域（`SyncLifecycleScope` 逆序/幂等/异常后仍清理其余项；`AsyncLifecycleScope` 并发共享清理/逆序/`AggregateError`）；`feature.ts` 改用生命周期作用域并在 `finally` 清空注册表。
- **模块边界拆分**：`floating/media/cache.ts`（1,993→1,583 行）拆出 `contract.ts`（入口/层接口/选项）、`config.ts`（默认参数/镜像 env 解析）、`failure.ts`（错误归类/回退 URL/退避）、`partial.ts`（分片进度/断点 sidecar/哈希/原子写）、`legacy.ts`（本地目录兼容层），`media/index.ts` 与测试导入面保持兼容；`floating/server.ts`（1,145→928 行）拆出 `server/http.ts`、`server/media-routes.ts`、`server/sse.ts`，路由路径/状态码/响应头/错误文案/关闭顺序不变；`floating/app.ts`（4,594→3,253 行）拆出纯 UI 模块 `ui/{types,format,chart-model,charts,model,scroll}.ts`，`app.ts` 作为 DOM 控制器并重导出全部既有导出；`floating/host.ts` 拆出零依赖 `host/paths.ts` 并保留重导出。
- **解耦与依赖方向**：`src/core` 不反向依赖业务模块；`src/floating/media` 只依赖 media/core，不导入 cleaning/审计/UI/服务端/宿主；`src/wallpaper` 保持独立视频层，不接触 `/api/cleaning` 等清洗内部状态；纯 UI 模块不访问 DOM 全局且不反向导入 `app.ts`；`server/*` 助手模块不依赖 cleaning/host/UI。
- **文档与测试**：新增 `docs/ARCHITECTURE.md`（模块职责/依赖方向/错误码/配置/生命周期/拆分清单）；新增 `tests/core.test.ts` 与 `tests/architecture.test.ts`（源码 import 图无环、各层边界、纯 UI 无 DOM、宿主路径零依赖、壁纸隔离、文档存在性）。
- **验证与真机回归**：`npm run check` 通过（**12 文件 / TS 360/360**；`npm run audit -- --check` **23/23**，`bench/audit-0.3.36.json`；`bench/dashboard-data-0.3.36.json` 继承 0.3.35 seed 仅更新 `pluginVersion`；`client.js` 117,828 B；无新增运行依赖，仍仅 `yaml@2.9.1`）；隔离 DSH CLI 0.4.0-rc.2 真机页面（Python 核心 1.0.4 未改）：复用 15/15 缓存打开「数据面板」**643 ms** 首帧 `playing`（`shell=page 1153×652 / video 1153×649 / objectFit=contain / transition=0s / cleanerCount=0 / buttons=[] / provision=""`），`ended` 随机瞬切 `dashboard-01.mp4 → dashboard-09.mp4`（2560×1440、`readyState=4`、`transition=0s`），0 异常/0 控制台错误/0 失败请求；另一隔离 home 清空媒体并用本地 Range origin 重新下载 15/15（`source=download`），页面 **578 ms** 首帧 `playing` 并随机切换 `dashboard-01 → dashboard-10`（3840×2160），0 异常/0 控制台错误/0 失败请求。悬浮窗 `v0.3.36`：12 卡 / 6 KPI（36/36、核心 1.0.4）/ 36 行 `raw.csv` 只读 / `videos=0` / 图表缩放、滑块、滚动容器均 0 / 导出 10 个按钮 / `overflowNodes=0`；`.cl-body` 滚动到 260 经 SSE 重绘与 `/api/refresh` 均保持 260，0 异常/0 控制台错误。15 段视频清单/字节/SHA-256、满幅清晰、四边渐隐、随机瞬时切换、缓存提示无体积数字、只读审计、确认后才清洗、原始输入保护、Python 核心 1.0.4 等全部保持不变。

## 0.3.35：壁纸视频失败静默自愈 + 不打断播放 + 可配置多源回退（历史版本，已发布 npm 0.3.35）

- **根因（对应「部分视频待缓存 · 点击重试 / 断网或无法连接资源服务器：dashboard-11.mp4（This operation was aborted）」）**：`src/floating/media/cache.ts` 原先把 `fetch` 的超时/中止 `AbortError` 直接包装成网络错误（`断网或无法连接资源服务器：<name>（This operation was aborted）`），`isNetworkFailure()` 又把 AbortError/TimeoutError 判为 offline；`downloadParallelRange` 任一并发分片失败即中止同片其余分片，单个资产失败会 reject 整个 `run()`，把整个媒体层置为 `offline/error` 并停止后续资产下载；客户端 `video-layer.js` 在已有可播视频且 `phaseFailed` 时仍显示中央「部分视频待缓存 · 点击重试」卡片，并在 offline/error 时停止轮询。
- **后台静默自愈（不弹窗打断、不拖垮其他视频）**：`downloadAttempt`/`downloadSingleStream` 归一错误名称，超时显示 `下载超时`、非超时中止显示 `下载中断`（带「自动重试」提示，不再暴露 `This operation was aborted`），仅真正网络失败才判 offline；`run()` 对每个资产独立 `try/catch`，单资产失败只记失败记录并继续下一个资产，按指数退避（±20% 抖动，默认上限 30s）后台静默重试，断点续传保留已收字节与哈希；`refreshFailureState()` 只要存在已校验或可流式播放的资产就保持 `phase=downloading / offline=false / error=null / errorCode=null`，并新增 `retrying`、`pendingCount` 状态；`retry()` 清失败记录、重置自适应参数并立即重跑。失败分片在 `downloadChunkWithRetry` 内逐次指数退避重试，连续失败自适应降低并发（≥2 次减半）与分片（≥3 次减半，下限 16 KiB，`rechunkProgress()` 回读已落盘进度重建分片网格并保留续传字节）；默认参数调整为 `maxAttempts=4`、`requestTimeoutMs=60000`、`idleTimeoutMs=90000`、`downloadConcurrency=4`、`chunkSizeBytes=4MiB`。
- **可配置多源/镜像/回退**：`MediaLayerOptions` 新增 `mirrorBaseUrls`、`maxRetryDelayMs`、`assetRetryBaseMs`；`urlsForAsset()` 合并主 URL、`fallbackUrls` 与 `mirrorBaseUrls`（支持 `{name}` 模板或 base 后拼 `/<name>`），探针和分片按失败次数/尝试轮换源；`server.ts` 读取环境变量 `SCIDATA_MEDIA_MIRRORS` / `SCIDATA_MEDIA_MIRROR_BASES`（逗号/空白/分号分隔，仅接受 `http(s)://`），不硬编码第三方镜像。
- **不打断正在播放的壁纸**：`src/wallpaper/video-layer.js` 新增 `playableRef`；只要已加载可播播放列表（`urls.length > 0`）或仍持有可播 `videoSrc`，即使状态为 `offline/error/retrying` 也强制隐藏 `.dsh-sd-video-provision` 中央卡片与重试按钮，已缓存视频继续播放且 `ended` 后随机瞬时切换；轮询不再因 offline/error 停止，持续发现后台自愈后的新片段并自动恢复 15/15；仅当没有任何可播放视频时才显示不侵入的提示和重试。
- **保持不变**：15 段外置视频清单/字节/SHA-256 与 Release 资源不变，npm 主包仍 0 个 `.mp4`；清晰完整满幅 16:9、四边平滑渐隐、无空隙、播完随机瞬时切换、缓存提示无体积数字、壁纸/视频层与规则面板/审计/派生列表解耦；DSH 启动后台静默下载、多连接分片并发、首视频优先边下边播、只读审计、确认后才清洗、原始文件只读、36 行 `raw.csv`、派生单删/批量删、悬浮窗滚动不回顶、图表无缩放与底拖线、Python 核心 1.0.4 均未回退。
- **真机失败注入 UAT（DSH CLI 0.4.0-rc.2 隔离 home，Python 核心 1.0.4 未改，Chrome CDP 1440×900@1.5）**：隔离测试 fixture 仅将 15 段真实 MP4 的清单 URL 指向本地 Range origin（字节/SHA/数量不变），对 `dashboard-11.mp4` 注入持续约 60 秒的 206+部分响应后 `ECONNRESET` 中止：打开真实 DSH「数据面板」后 **381 ms** 首帧 `playing`（`phase=downloading / offline=false / error=null / retrying=true / readyCount=14 / videoCount=14 / dashboard-01.mp4 / 1920×1080 / readyState=4 / objectFit=contain / transition=0s / provision=""`，页面与截图无「部分视频待缓存 / 断网 / 网络不可用 / 无法连接本地媒体服务 / 视频尚未缓存」）；持续失败阶段 origin 记录 `clip11Failures=33`，静默重试后 `partialBytes` 由 `917,504` 增至 `1,310,720`（保留续传），页面始终保持 `playing`、`provision=""`、无卡片；放开 origin 后无需用户点击，**6,525 ms** 触发 `/allow`、**8,437 ms** 自动恢复 `phase=ready / readyCount=15 / videoCount=15`；`ended` 随机瞬切 `dashboard-01.mp4 → dashboard-13.mp4`（3840×2160、`readyState=4`、`playing`、`transition=0s`）；全程 0 页面异常 / 0 控制台错误 / 0 失败请求。真实截图与报告：`tmp/uat-0335/shots-panel/embedded-0335-partial-failure-playing.png`、`embedded-0335-silent-retry-playing.png`、`embedded-0335-final.png`、`embedded-0335-newclip-playing.png`、`embedded-0335.json`。
- **悬浮窗回归（`tmp/uat-0335/shots-floating/floating-0335.json`）**：`v0.3.35`、12 卡、6 KPI（保留行数 36/36、Python 核心 1.0.4）、`raw.csv` 36 行、46 项详情、`videos=0`、`chartZoomButtons=0`、`chartRangeInputs=0`、`chartScrollContainers=0`、PNG/CSV 导出按钮 10 个、`overflowNodes=0`；左侧 `.cl-body` 用户滚动 `scrollTop=0→260` 经 SSE draft 重绘与 `/api/refresh` 均保持 260；0 异常/0 控制台错误。
- **验证与复现**：`npm run check` 通过（10 文件、TS **344/344**；`tests/media-layer.test.ts` 21 项含新增 5 项 0.3.35 测试覆盖 AbortError 归一与隔离、后台失败自愈、分片缩放后整片 SHA 校验、Range 分片中途 abort 静默续传、可配置镜像回退；`tests/client.test.ts` 48 项更新为有可播视频时 offline/失败均不弹中央卡片并持续轮询自愈）；`npm run audit -- --check` **23/23**（`bench/audit-0.3.35.json`）；`bench/dashboard-data-0.3.35.json` 继承 0.3.34 seed 仅更新 `pluginVersion`；`client.js` 117,828 B；无新增运行依赖（仍仅 `yaml@2.9.1`）；本地 `npm pack` 40 文件 / 0 个 `.mp4`（最终发布包统计以 `bench/package-stats-0.3.35.json` 为准）。

## 0.3.34：DSH 启动自动后台预暖 + 多连接 Range 分片并发下载与断点续传（历史版本，已发布 npm 0.3.34）

- **DSH 启动即自动后台缓存**：`src/index.ts` 在真实 Cordis 插件初始化完成后延迟约 1.2s 静默触发 `startBackgroundMediaPrewarm()`（测试与 `SCIDATA_BACKGROUND_MEDIA=0/false` 不触发）；`src/floating/host.ts` 以 `--media-prewarm --low-priority --parent-pid <dshPid>` 启动 detached 运行时，复用同一 parent 的已运行服务，不弹窗、不显示任何文件大小/总容量/MB 数字、不阻塞 DSH 启动与聊天；`src/floating/server.ts` listen 后约 25ms 自动启动独立媒体层，低优先级运行（`PRIORITY_BELOW_NORMAL`），`parentPid` watchdog 每 1500ms 检测 DSH 父进程退出后关闭运行时并落盘断点，下次启动自动续传；`shutdownActiveFloatingRuntime` 先取消预热。打开数据面板仍优先使用已校验缓存，缓存未完成时走既有首视频优先 + HTTP Range 流式边下边播，后台缓存继续。
- **多连接分片并发下载**：`src/floating/media/cache.ts` / `contract.ts` 新增 `downloadConcurrency`（默认 4，clamp 1..16）与 `chunkSizeBytes`（默认 4 MiB）；下载探针校验 HTTP 206 与 `Content-Range`，不支持 Range 或返回 200 时自动降级单连接整包流式下载；每个分片独立 Range 请求，支持分片内断线续传（从已写字节继续 Range）、失败重试/URL 轮换/超时、坏分片回读 SHA-256 校验并丢弃重取；`.name.partial.json` sidecar（schema `scidata-wallpaper-partial/v1`）记录分片完成哈希与活动进度，`close()` 中止请求并落盘断点，下次启动校验 sidecar 与 `.partial` 续传；整文件 SHA-256 校验通过后原子落盘。保留多源/回退 URL 扩展能力，不硬编码第三方镜像；15 段视频字节、数量、清晰度、SHA-256 与清单 `1.1.0` 原样不变，npm 主包仍 0 个 `.mp4`。
- **真机 UAT（DSH CLI 0.4.0-rc.2 隔离 home，Python 核心 1.0.4 未改，15 个真实 MP4 字节/SHA-256 与清单一致）**：
  - 自动静默预暖 + 退出暂停 + 续传（`tmp/dsh-home-0334`，本地限速 Range origin `127.0.0.1:51994`）：启动 DSH 未打开任何面板，约 1.2s 后自动出现 `scidata-floating/server.json`（version `0.3.34`，parentPid 为 DSH 进程），server 命令行含 `--media-prewarm --low-priority --parent-pid`；`/api/media/status` 为 `phase=downloading / streaming=true / streamingName=dashboard-01.mp4 / downloadMode=parallel-range / rangeSupported=true / concurrency=4 / chunkSizeBytes=4194304`，origin 收到 Range 分片请求；强杀 DSH 父进程后约 2s 内 server 退出、`server.json` 移除、`dashboard-04` 的 `.partial`（1,310,720 B）与 sidecar 保留；重启同一 home 后 origin 第一条请求即 `dashboard-04.mp4 Range bytes=1310720-3637357` 从断点续传，随后 `dashboard-05` 起 4 连接并发分片，状态 ready 数继续增长，无弹窗/无体积提示。
  - 面板优先用缓存 + 后台继续 + 随机瞬切（主 UAT home 下载进行中 ready 12/15）：真实 Chrome 打开 DSH「数据面板」797ms 首帧 `playing`（`phase=downloading / readyCount=12 / videoCount=12 / dashboard-01.mp4 / 1920×1080 / readyState=4 / firstFrame=ready / objectFit=contain / transition=0s`，无 cleaner/无按钮/无 fallback）；后台继续缓存至 15/15（readyAtMs 13,520）；`ended` 随机瞬切 `dashboard-01.mp4 → dashboard-09.mp4`（2560×1440、`readyState=4`、`transition=0s`、`playing`）；0 异常/0 控制台错误/0 失败请求。
  - 冷缓存首视频流式（隔离 home `tmp/dsh-home-0334-stream`，origin 每连接 64 KiB/s）：DSH 启动后台预热把 `dashboard-01.mp4` 下载至 streaming 状态（readyCount 0、partial≈1,441,792 B）；真实 DSH 页面打开面板 662ms 即 `playing`（`phase=downloading / readyCount=0 / streaming=true / videoCount=1 / dashboard-01.mp4 / 1920×1080 / readyState=4 / firstFrame=ready / hasFallback=false / objectFit=contain / transition=0s`）；单片段 `ended` 平滑重播当前片，0 异常/0 控制台错误/0 失败请求。
  - 悬浮窗回归（`tmp/uat-0334/shots-floating/floating-0334.json`）：`v0.3.34`、12 卡、6 KPI（保留行数 36/36、核心 1.0.4）、`raw.csv` 36 行、46 项详情、`videos=0`、`chartZoomButtons=0`、`chartRangeInputs=0`、`chartScrollContainers=0`、PNG/CSV 导出按钮 10 个、`overflowNodes=0`；左侧 `.cl-body` 用户滚动 `scrollTop=0→260` 后经 SSE draft 重绘与 `/api/refresh` 均保持 260；0 异常/0 控制台错误。
- **真实速度对比与 GitHub 实网说明（`bench/speed-comparison-0.3.34.json`）**：本机直连 GitHub Release 实网探测 DNS 正常、curl HEAD 返回 200 且 `Accept-Ranges: bytes`，但 Node fetch 直连 `github.com` release 报 `ECONNRESET`，curl 默认 DNS 全量 GET 60s 超时 0 字节，指定可用 IP `20.200.245.247` 全量 GET 24.6s 后连接被重置 0 字节，`raw.githubusercontent.com` Range 15s 超时，因此无法取得可信的 GitHub 实网前后吞吐，不伪造网络数字。改用真实 0.3.33 与 0.3.34 运行时对同一本地限速 Range origin（每连接 1 MiB/s，15 段真实 MP4 字节不变）确定性对比：0.3.33 单连接全量 GET：首片就绪 4,494ms、前两片 32,469ms、最大并发 1、请求 2 次；0.3.34 4 连接 4 MiB 分片：首片就绪 4,178ms（**1.08×**；`dashboard-01.mp4` 仅 4.42 MB = 2 个分片，95% 字节在首个 4 MiB 分片）、前两片 12,724ms（**2.55×**，`dashboard-02.mp4` 28 MB 拆为 7 个分片，实测同一毫秒 4 个 Range 并发启动）、最大并发 4、请求 10 次（`rangeSupported=true / downloadMode=parallel-range / concurrency=4 / chunkSizeBytes=4194304`）。首片提升有限与分片粒度有关，多分片大文件收益明显，原始数据如实记录。
- **验证与复现**：`npm run check` 通过（10 文件、TS **339/339**；`tests/media-layer.test.ts` 新增 6 项 0.3.34 测试覆盖多连接 Range 分片/断线续传/坏分片重取/不支持 Range 降级/断点 sidecar/并发参数；`tests/floating.test.ts` 断言 `--media-prewarm --low-priority --parent-pid` 与 host 预暖生命周期）；`npm run audit -- --check` **23/23**（`bench/audit-0.3.34.json`）；`bench/dashboard-data-0.3.34.json` 继承 0.3.33 seed 仅更新 `pluginVersion`；`client.js` 117,280 B；无新增运行依赖（仍仅 `yaml@2.9.1`）；本地 `npm pack` 40 文件 / 0 个 `.mp4`（最终发布包统计以 `bench/package-stats-0.3.34.json` 为准）。原始 UAT 探针与截图见 `tmp/uat-0334/`（`shots-panel/`、`shots-stream/`、`shots-floating/`）与 `bench/speed-comparison-0.3.34.json`。

## 0.3.33：修复本地媒体服务误报离线（服务自动重启/重连 + 部分缓存卡片 + 首视频流式/后台缓存/随机切换回归）（历史版本，已发布 npm 0.3.33）

- **根因**：原生悬浮窗退出（托盘退出 / 关闭窗口）会调用 `NotifyServerShutdown()` → `POST /api/shutdown`，把与内嵌「数据面板」共享的 detached 回环媒体服务停掉；内嵌客户端只有一个固定 `baseUrlRef`，单次 `/api/media` 失败即把状态置为粘滞 `offline` 并停止轮询，`handleRetry` 只向旧 baseUrl 发送 `POST /api/media/retry`，从不经 host 的 `open(sessionId)` 重启或重新发现服务；且已有可播片段时标题仍固定显示「网络不可用 · 视频尚未缓存」，于是出现「视频明明在播却报服务不可用 / 尚未缓存」。
- **修复**：删除 `floating/window/SciDataFloatingWindow.cs` 的 `NotifyServerShutdown` 与 `/api/shutdown` 调用，回环服务生命周期归插件 host（卸载 / 显式 close 仍会停止）；`src/wallpaper/video-layer.js` 新增 `serviceDown`、`adoptOpenedBase()`、`recoverLocalService()`、`scheduleRecovery()`：首次 `/api/media` 失败重试 2 次（间隔 420ms），managed/provisioning 模式进入检查并通过 host `open(sessionId)` 重启/发现服务，成功后 adopt 新 baseUrl 并刷新播放列表；轮询连续 3 次失败不再粘滞 offline，而是转入检查 + 指数退避恢复（500/800ms 递增，上限 10s）；`handleRetry` 先向当前 baseUrl 重试，失败则经 host open 重启/重新发现服务再 adopt；`refreshPlaylistForBase` 与轮询都接入自愈；`src/wallpaper/media-client.js` 首探超时 8000→15000ms 保护慢机全量 SHA-256 校验；`src/client/client.template.js` 新增中英文 6 组文案。恢复期间显示「正在恢复本地媒体服务… / 已缓存的视频会继续播放。」；有可播片段且离线时显示「部分视频待缓存 · 点击重试」；本地服务真失败但仍有可播片段时显示「本地媒体服务暂时不可用 · 点击重试」；仅当没有任何可播片段时才显示「网络不可用 · 视频尚未缓存」。
- **保持不变**：15 段外置视频清单/字节/SHA-256 与 GitHub Release 资源未改，npm 主包仍 0 个 `.mp4`；缓存提示仍为无任何 MB/KB/GB/B 体积数字的底部紧凑卡片；满幅 16:9、四边渐隐、首帧占位、HTTP Range 流式边下边播、后台静默缓存、仅当前片段就绪时 `ended` 平滑重播、15/15 后随机瞬时切换（无转场）保持不变；壁纸/视频层与规则面板、数据审计、派生列表继续解耦；只读审计、确认后才清洗、原始文件只读、36 行 `raw.csv` 自动绑定、派生单删/批量删与确认、图表无缩放控件与底拖线、悬浮窗滚动不回顶、Python 核心 1.0.4 均未回退。
- **真机验证（DSH 0.4.0-rc.2 隔离 home + 真实回环页面，Chrome CDP 1440×900@1.5）**：0.3.33 修复后停止本地媒体服务，客户端 watchdog 自动经 host open 拉起新服务（新端口/新 pid，version `0.3.33`），约 314 ms 捕获到 `checking` +「正在恢复本地媒体服务… / 已缓存的视频会继续播放。」卡片且 7 段缓存继续播放，约 800 ms 后 `phase=downloading`、`videoCount=7`、新 baseUrl `playing`、卡片消失，0 异常/0 控制台错误（仅旧端口 3 次预期连接拒绝）。离线部分缓存 UAT（7 段已校验缓存 + 不可达 origin）：`phase=offline / playing / 1920×1080 / videoCount=7`，卡片「部分视频待缓存 · 点击重试 / 断网或无法连接资源服务器：dashboard-08.mp4（fetch failed） / 重试下载」，不含「视频尚未缓存」或「无法连接本地媒体服务」；`POST /api/shutdown` 200 后视频继续播放，点击「重试下载」经 host 重启服务（新 pid 18884 / 端口 57227）并恢复部分缓存卡片，全过程 0 禁止文案命中、0 异常/0 控制台错误。慢速 origin 全流程回归：冷缓存 2822 ms 显示 `正在缓存壁纸视频 0% / 0/15 个视频`（330×70、无 MB）；首视频 4068 ms `playing`（`phase=downloading / readyCount=0 / streaming=true / videoCount=1 / 1920×1080 / readyState=4 / firstFrame=ready / 无 fallback`）；5236 ms `readyCount=2` 后台静默缓存；28663 ms 15/15 `ready`；`ended` 随机瞬切 `dashboard-12.mp4 → dashboard-14.mp4`（3840×2160、`readyState=4`、`transition=0s`、`playing`）；0 异常/0 控制台错误/0 失败请求。悬浮窗回归：`v0.3.33`、12 卡 / 6 KPI / 36 行 `raw.csv` / 46 项详情、图表 5 个 chart shell 仅 PNG/CSV 共 10 个导出按钮、`chartZoomButtons=0`、`chartRangeInputs=0`、`chartScrollContainers=0`、`videos=0`、`overflowNodes=0`；左侧 `.cl-body` `scrollTop=0 → 260` 经 SSE draft 重绘与 `/api/refresh` 均保持 260，0 异常/0 控制台错误。
- **验证与复现**：`npm run check` 通过（10 文件、TS **333/333**；`tests/client.test.ts` 新增轮询自愈、点击重试经 host 新 base 恢复、首次瞬断重试 3 项 0.3.33 测试，离线部分缓存文案断言无「视频尚未缓存」；`tests/floating.test.ts` 断言 C# 不再含 `NotifyServerShutdown` / `/api/shutdown`）；`npm run audit -- --check` **23/23**（`bench/audit-0.3.33.json`）；`bench/dashboard-data-0.3.33.json` 继承 0.3.32 seed 仅更新 `pluginVersion`；`client.js` 117,280 B；无新增运行依赖（仍仅 `yaml@2.9.1`）；本地 `npm pack` 40 文件 / 0 个 `.mp4`（最终发布包统计以 `bench/package-stats-0.3.33.json` 为准）。原始探针与截图见 `tmp/uat-0333-repro/`、`tmp/uat-0333/`（`shots-fixed/`、`shots-offline/`、`shots-slow/`、`shots-floating/`）。

## 0.3.32：首视频优先 + 边下边播（不等 15 段全部缓存，后台静默缓存与观感不变）（历史版本，已发布 npm 0.3.32）

- **首视频优先 + HTTP Range / 流式回环边下边播**：媒体层改为优先下载 `manifest.items[0]`（`dashboard-01.mp4`，4,421,495 B，faststart MP4），下载中把 `.dashboard-01.mp4.partial` 作为 `streaming: true` 条目暴露；`/api/media` 立即返回该 1 条可播流（其余 14 段仅在 SHA-256 校验通过后进入播放列表）；`/media/dashboard-01.mp4` 支持 `Range`（206/Content-Range/416）与 `HEAD`，响应声明完整总字节数，服务端 async generator 按已落盘字节分块输出并在 Range 超出已下载前缀时等待下载器推进（背压/断连销毁）。首视频可播时其余 14 段在后台静默顺序下载/校验，播放列表随 `readyCount` 增长而扩展；仅当前一段就绪时 `ended` 平滑重播当前段，不报错/不切到未就绪 URL；全部 15/15 校验完成后保持播完随机瞬时切换（无转场）。客户端新增首帧占位：首次 `playing` 前保留 fallback 并隐藏视频层，`playing` 后移除 fallback/占位，视频满幅/四边渐隐/`object-fit: contain`/`transition: 0s` 不变；缓存提示沿用 0.3.31 底部紧凑卡片（无任何体积数字），首帧后自动隐藏，断网/失败仍显示紧凑重试卡片。
- **保持不变**：15 段视频清单/字节数/SHA-256 与 GitHub Release 资源未改（manifest version `1.1.0`，总计 729,311,640 B），npm 主包仍不含 `.mp4`；壁纸/视频层与规则面板、数据审计、派生列表保持解耦；只读审计、确认后才清洗、原始文件只读、36 行 `raw.csv` 自动绑定、派生单删/批量删与确认、图表卡片无缩放控件与底部拖线、悬浮窗滚动不回顶、Python 核心 1.0.4 均未回退。
- **真机验证（DSH CLI 0.4.0-rc.2，隔离 home `tmp/dsh-home-0332` 与真实回环页面，Chrome CDP 1440×900@1.5；视频字节与 SHA-256 均与清单一致）**：本机真实 GitHub Release 链路在首片仅下载 31,717 B 后停滞超 30s（未完成首片），因此隔离测试 fixture 仅将清单 URL 指向本地慢速 origin（`127.0.0.1:51990`，首片先延迟 1.25s 后以限速流式发送；其余片段后台高速发送，真实 15 段本地缓存文件字节/SHA-256 不变），由真实 DSH 页面/真实插件服务完成确定性 UAT。冷缓存结果：**776 ms** 显示干净紧凑卡片「正在缓存壁纸视频 0% / 0/15 个视频」（`330×70`，无 MB/KB/GB/B、无全屏灰蒙遮罩）；**2,039 ms** 首视频 `playing`（另一次无延迟首帧实测 **761 ms**），此时 `/api/media/status` 为 `phase=downloading / ready=false / readyCount=0 / streaming=true / streamingName=dashboard-01.mp4`，页面 `data-video-count=1`、`firstFrame=ready`、无 fallback、无提示卡、`1920×1080`、`readyState=3`、`object-fit=contain`、`transition=0s`；**4,067 ms** `readyCount=2` 时仍在播放 `dashboard-01.mp4` 且无提示卡，后台缓存期间播放列表由 1 → 2 → … → 7 增长并平滑切到已就绪片段；**26,591 ms** 15/15 `ready` 后 `ended` 随机瞬切 `dashboard-11.mp4 → dashboard-07.mp4 → dashboard-13.mp4`（3840×2160、`readyState=4`、`transition=0s`、`playing`）；全程 0 页面异常/0 控制台错误/0 失败请求。真实悬浮窗回归：`v0.3.32`、12 卡 / 6 KPI / 36 行 `raw.csv`、图表缩放控件 0、`scrollTop=260` 经 SSE 重绘/轮询/只读刷新保持、切回原始输入归 0，0 异常/0 控制台错误。
- **验证与复现**：`npm run check` 通过（10 文件、TS **330/330**；新增 media-layer 首片优先/流式 Range/后台验证、server `/media` 206/416、client 首帧占位/后台隐藏卡片/单片段 `ended` 重播/离线保留已就绪片段重试卡测试）；`npm run audit -- --check` **23/23**（`bench/audit-0.3.32.json`）；`client.js` 107,187 B；无新增运行依赖（仍仅 `yaml@2.9.1`）；`bench/dashboard-data-0.3.32.json` 继承 0.3.31 seed 仅更新 `pluginVersion`。原始探针/截图见 `tmp/uat-0332/`（`shots-slow-run1`、`shots-slow-run2`、`shots/`、`shots-floating/`）。

## 0.3.31：精简壁纸视频缓存提示界面（去体积数字 + 底部紧凑卡片，按需缓存/播放与全部旧功能不变）（历史版本，已发布 npm 0.3.31）

- **只改缓存/加载提示界面**：删除缓存提示中的壁纸文件名、已下载/总大小、内存/磁盘占用等所有 `MB / KB / GB / B` 体积数字（移除 `formatWallpaperBytes`）；提示从全屏居中大卡片改为视频区域底部居中的紧凑小卡片（`width: min(330px, 100%)`、`bottom: clamp(48px, 7vh, 72px)`、圆角 12px、76% 背景、无 `backdrop-filter`、无全屏遮罩），下载时标题显示「正在缓存壁纸视频 N%」，下方只保留细进度条与「已就绪/总数 个视频」计数，不再显示文件名/大小明细；校验阶段显示「校验 SHA-256 完整性」，离线/失败仍保留原有提示与「重试下载」按钮。
- **保持不变**：15 段外置视频清单/哈希/Release 资源、按需下载缓存与 SHA-256 校验/重试逻辑、壁纸/视频层与规则面板和审计解耦、满幅 16:9 与四边渐隐、播完随机瞬时切换（无转场）、只读审计、确认后才清洗、原始文件只读、36 行 `raw.csv` 自动绑定、派生单删/批量删与确认、图表卡片无缩放控件与底部拖线、悬浮窗滚动不回顶、Python 核心 1.0.4 均未改动。
- **真机验证（DSH CLI 0.4.0-rc.2，隔离环境 `tmp/dsh-home-0331`）**：14/15 预置缓存首次打开真实「数据面板」触发下载提示：`正在缓存壁纸视频 72% · 14/15 个视频`，文本无任何体积数字；卡片 330×70 CSS px、底边距视频区底 63px、无全屏遮罩/无 `backdrop-filter`、与底部任务面板零重叠，0 异常/控制台错误；恢复 15/15 缓存后页签点击至 `ready + playing` 1,751 ms，15 段、视频 `1153×649`、`object-fit: contain`、`transition: 0s`、`cleanerCount=0`、0 按钮，`ended` 随机瞬切 `dashboard-01.mp4 → dashboard-13.mp4`（3840×2160、`readyState=4`、`playing`、`transition: 0s`）。真实悬浮窗 `v0.3.31` 12 卡 / 6 KPI / 36 行 `raw.csv`，`scrollTop=260` 经 SSE 重绘、4.7s 轮询、只读刷新均保持 260，切回原始输入归 0，图表缩放控件 0。真实截图：`tmp/uat-0331/shots/embedded-0331-prompt-compact.png`、`embedded-0331-ready.png`、`embedded-0331-newclip-playing.png`、`floating-0331-top.png`、`floating-0331-scroll-after-sse.png`、`floating-0331-back-to-raw.png`。
- **验证与复现**：`npm run check` 通过（10 文件、TS **326/326**；`client.test.ts` 新增无体积数字/紧凑卡片断言）；`npm run audit -- --check` **23/23**；`client.js` 101,477 B；无新增运行依赖（仍仅 `yaml@2.9.1`）；Python 核心 1.0.4 未改；`bench/dashboard-data-0.3.31.json` 继承 0.3.30 seed 仅更新 `pluginVersion`。

## 0.3.30：加入 8 段新壁纸视频（15 段外置资源包 v1.1.0 + 按需下载缓存，观感与旧功能不变）（历史版本，已发布 npm 0.3.30）

- **保留现有全部 7 段视频，再加入本次提供的 8 段新视频**：旧片 `dashboard-01..07.mp4`（72,215,143 B）继续走既有 GitHub Release `media-v1.0.0`（7 个 mp4 + 同 tag raw 回退）原样保留；新片 `dashboard-08..15.mp4`（8 段合计 657,096,497 B）原样外置到新 GitHub Release [`media-v1.1.0`](https://github.com/wwweeerrr123/scidata-pipeline/releases/tag/media-v1.1.0)（8 个 mp4 + `media-manifest.json`）。视频总数 15 段、总计 729,311,640 B；npm 主包仍不包含任何 `.mp4`（实测 40 文件、0 个 mp4、约 8.34 MB），没有把大视频塞回主包。
- **清单/哈希/缓存校验同步更新**：新增 `scripts/media-clips.json`（schema `scidata-wallpaper-media-clips/v1`，`manifestVersion=1.1.0`，`releaseTag=media-v1.1.0`，逐段记录 15 段文件名、字节数、SHA-256、Release 标签及 7 段旧片 raw 回退），`scripts/build-media-manifest.mjs` 改为 lock 驱动并 `--check` 校验本地源文件哈希；重新生成 `floating/media-manifest.json`（schema `scidata-wallpaper-media/v1`、version `1.1.0`、`totalBytes=729,311,640`、15 items）。`src/wallpaper/media-client.js` 静态播放列表扩到 `dashboard-01..15.mp4`，`client.js` 重新生成（101,996 B）。前端/后端资源层、`video-layer.js` 满幅 16:9、四边渐隐、播完随机瞬时切换、可见性暂停、离线/失败重试提示逻辑保持解耦不变。
- **保持不变**：壁纸/视频层与清洗规则面板、数据审计、派生列表解耦；只读审计、确认后才清洗、原始文件只读、36 行 `raw.csv` 自动绑定、派生单删/批量删与确认、图表卡片无缩放控件与底部拖线、双面板同步、滚动不回顶、Python 核心 1.0.4 均未改动；原有 6 张预览图与 `screenshots.json` 未改。
- **真机验证（DSH CLI 0.4.0-rc.2，隔离环境 `tmp/dsh-home-0330`，Python 核心 1.0.4 未改）**：新增 8 段新片已逐个在真实 Chrome 中加载探测（`bench/media-expansion-0.3.30.json`：全部可播放，Chrome 解码尺寸/时长已记录，含 3840×2160 4K 片源）。真实隔离 DSH 安装 `0.3.30` tarball 后，内嵌「数据面板」15 段就绪（`data-video-count=15`、`phase=ready`、`videoState=playing`、`1153×649`、`object-fit: contain`、`transition: 0s`、`cleanerCount=0`、0 按钮）；为验证升级下载路径，使用 12 段已校验缓存（旧 7 段 + 5 段新片按 Release 同字节预置），其余 3 段新片 `dashboard-09/10/15.mp4`（47,228,591 B）由运行时从 `media-v1.1.0` 真实在线下载（进度 94%→100%，`12/15 → 15/15`）并逐个通过 SHA-256 校验（本地复核 15/15 缓存哈希全部匹配）；`ended` 随机瞬切 `dashboard-01.mp4 → dashboard-05.mp4 → dashboard-12.mp4`（新片，3840×2160，`readyState=4`、`playing`、`transition=0s`），0 异常/0 控制台错误/0 失败请求。重启 DSH 后重新打开数据面板为本地缓存命中：页签点击到播放就绪 1,783 ms（最终 tarball 复测；前一次 1,596 ms；包含 729,311,640 B 全量 SHA-256 复核），`cacheHit=true`、`source=cache`、15/15、播放正常。
- **验证与复现**：`npm run check` 通过（TS **325/325**、10 文件，含 `media-layer.test.ts` 8 项：15 段 manifest/lock/Release URL/哈希校验与 7→15 升级缓存复用；`client.test.ts` 15 段静态列表与随机切换；`node --check client.js`）；`npm run audit -- --check` **23/23**（含 `bench/media-expansion-0.3.30.json`、`floating/media-manifest.json`）；`bench/dashboard-data-0.3.30.json` 继承 0.3.29 seed 仅更新 `pluginVersion`；新 8 段 Chrome 探测/抽帧证据在 `tmp/uat-0330/`，真实截图 `tmp/uat-0330/shots/embedded-0330-downloading.png`、`embedded-0330-progress.png`、`embedded-0330-ready.png`、`embedded-0330-newclip-playing.png`、`embedded-0330-cachehit.png`，原始探针 JSON `tmp/uat-0330/shots/embedded-0330.json`、`tmp/uat-0330/shots/cachehit-0330.json`。

## 0.3.29：插件介绍精简为 2～3 行 + 预览图直排（历史版本，已发布 npm 0.3.29）

- **版本顺延**：`package.json` / `src/version.ts` / 前端样式与悬浮窗 fallback / 运行时接口版本统一升至 **0.3.29**；`bench/dashboard-data-0.3.29.json` 继承 0.3.28 seed 仅更新 `pluginVersion`。
- **插件介绍只保留 2～3 行核心文案**：中文简介统一为「SciData-Pipeline 的 DSH 只读审计插件：内嵌纯视频数据面板+悬浮审计窗，仅识别当前对话真实数据，单列表倒序展示，派生结果确认删除、原始输入只读保护。」（84 字符，卡片 3 行内）；英文简介等价精简为「Read-only SciData-Pipeline DSH plugin: video-only embedded panel + floating audit window. Only current-chat data; newest-first list, confirm-delete derived, read-only raw inputs.」（178 字符）。`README.md` 顶部仅保留 3 行精简介绍，下方直接接原有 6 张预览图，不再放冗长说明；`package.json.description`、`locale/zh.json`、`locale/en.json` 与社区条目 `description.zh/en` 同步更新。
- **保持不变**：只读审计、确认后才清洗、原始输入只读保护、36 行 `raw.csv` 自动绑定、派生单删/批量删与确认弹窗、内嵌纯视频/悬浮窗规则面板+审计详情、图表卡片无缩放控件与底部拖线、双面板同步、Python 核心 1.0.4 均未改动；原有 6 张预览图片、`screenshots.json` 与 7 段外置视频未改。
- **验证**：`npm run check` 通过（TS **324/324**、10 文件；`market.test.ts` 断言中英文简介、README 3 行排版与核心口径）；`npm run audit -- --check` **22/22**；真实打包与社区条目同步记录见 `publish/release-0.3.29-receipt.md` 与 `bench/package-stats-0.3.29.json`。

## 0.3.28：视频外置按需缓存 + 悬浮窗滚动位置保护 + 壁纸/视频层解耦（历史版本，已发布 npm 0.3.28）

- **7 段视频原样外置（npm 主包减重约 89.6%）**：`floating/media/dashboard-01..07.mp4`（72,215,143 B，字节/清晰度/数量完全不变）不再打进 npm 主包，改为独立资源包 GitHub Release [`media-v1.0.0`](https://github.com/wwweeerrr123/scidata-pipeline/releases/tag/media-v1.0.0)（7 个 mp4 资产 + `media-manifest.json`；同 tag raw 回退 URL）。`floating/media-manifest.json`（schema `scidata-wallpaper-media/v1`）记录每段字节数与 SHA-256；`package.json#files` 仅保留 `floating/media-manifest.json`、`floating/window`、`floating/sdk`。npm pack 从 0.3.27 的 80,514,905 B / 46 文件降到约 8.34 MB / 40 文件（精确字节/哈希见 `bench/package-stats-0.3.28.json`）。
- **首次打开自动下载缓存 + 完整性校验 + 离线重试兜底**：新增独立后端媒体层 `src/floating/media/{contract,cache,index}.ts`（`createMediaLayer` / ManagedMediaLayer / `prepareMediaCache`）：managed 模式按 manifest 顺序下载，HTTP Range `.partial` 续传，主/回退 URL 轮换重试，逐文件进度与总进度，SHA-256 校验后原子 rename 到 `<stateDir>/media`；缓存命中时始终重新校验哈希后直接本地播放。server 新增 `GET /api/media`（首次打开触发下载）、`GET /api/media/status`、`POST /api/media/retry`、`/media/<name>`（只服务已校验缓存），`/api/health` 暴露 `mediaReady/mediaPhase/mediaStatus`；host 仅把 3 KB manifest 复制到 runtime，绝不删除/覆盖 `<stateDir>/media` 已有缓存。前端 `src/wallpaper/{media-client.js,video-layer.js}` 首次冷缓存显示「正在缓存壁纸视频 N% · 文件/已下载/总数/进度条」，离线/失败显示「网络不可用 · 视频尚未缓存」+「重试下载」，ready 后切回与 0.3.27 完全相同的纯视频 DOM/播放/随机瞬时切换观感（满幅 16:9、`object-fit: contain`、四边羽化、`transition: 0s`、正常播放时 0 按钮）。
- **修复悬浮窗左侧规则/数据列表滚动被自动拉回顶部**：`src/floating/app.ts` 新增 `captureScrollMemory` / `restoreScrollMemory` / `replaceHtmlPreservingScroll`：`renderCleaner()`（含 loading 分支与 SSE `hello` / `cleaning`、轮询、状态刷新、错误重绘）统一保留 `[data-role="scroll"]`、`.cl-body`、`.insp-detail`、`.insp-list`、`.modal-card` 的 `scrollTop/scrollLeft`，仅用户显式切换数据源成功后调用 `scrollCleanerToTop()` 回顶；其他手动刷新、局部交互不改变用户当前位置。
- **壁纸/视频层解耦与模块边界**：前端将壁纸资源协议与展示播放控制器拆到 `src/wallpaper/media-client.js`（`/api/media` 协议、状态解析、随机选集、无清洗/审计依赖）和 `src/wallpaper/video-layer.js`（纯视频 CSS 自注入 `ensureWallpaperStyles`、播放/随机切换/可见性暂停/进度与离线重试卡片）；`src/client/client.template.js` 只负责 DSH 插件壳/反馈/挂载，`scripts/build-client.mjs` 将模板 + 壁纸模块拼成根 `client.js`（`--check` 校验一致性）。后端媒体层与 cleaning/audit/chart 完全分离，规则/图表/派生列表升级默认不触碰壁纸/视频层。保留热重载兼容：旧 `#dsh-sd-styles` 会自动刷新为当前壁纸样式，避免旧 `.dsh-sd-cleaner` 规则覆盖视频。
- **保持不变**：内嵌「数据面板」纯视频（7 段原视频、数量/内容/清晰度/满幅/边缘渐隐/播完随机瞬时切换不变）、独立悬浮窗规则面板 + 审计卡片 + 逐项详情 + 视频；只读审计、确认后才清洗、原始文件只读且 SHA 不变、36 行 `raw.csv` 自动绑定、派生单删/批量删与确认保护、图表卡片无缩放控件与底部拖线、双面板同步、Python 核心 1.0.4 未改；旧功能不回退。
- **真机验证（DSH CLI 0.4.0-rc.1 隔离环境 `tmp/dsh-home-0328`，Python 核心 1.0.4 未改）**：`npm run check` 通过（TS **324/324**、10 文件；新增 `media-layer.test.ts` 7 项、client 3 项与悬浮窗滚动保持测试）。冷缓存首次打开真实 DSH 数据面板：`downloading` 弹窗从 0% → 已校验 7/7 段，GitHub Release `media-v1.0.0` 真实下载 72,215,143 B 后逐个 SHA-256 校验并写入 `<stateDir>/media`，7 个缓存文件哈希与源文件全部一致；再次打开为缓存命中（`readyAtMs=5ms`）、`playing=true`、`videoCount=7`、`shell=page 1153×652`、`video 1153×649`、`object-fit: contain`、`cleanerCount=0`、0 按钮/0 异常/0 控制台错误，`ended` 随机瞬切 `dashboard-01.mp4 → dashboard-07.mp4`（`transition=0s`）。真实 Chrome 独立资源层离线 harness：`offline` 显示「网络不可用 · 视频尚未缓存」+ 唯一「重试下载」按钮 → 点击 → 进度 33% → ready 播放 7 段（`allButtons=0`）。真实 1200×800@1.5 悬浮窗页面：左侧 `.cl-body` 滚动至 `scrollTop=260` 后，外部 SSE draft 触发 cleaner 完整重绘（DOM 节点已替换 `sameNode=false`）、4.7s 自动轮询、只读刷新后仍为 `260`；显式切换派生数据源后按设计归 `0`，切回 `raw.csv` 仍保持只读 36 行审计；`v0.3.28`、12 卡 / 6 KPI、0 页面异常/控制台错误。真实截图：`tmp/uat-0328/shots/embedded-0328-cold-downloading.png`、`embedded-0328-cold-progress.png`、`embedded-0328-cold-ready.png`、`embedded-0328-after-ended-switch.png`、`embedded-0328-offline-retry.png`、`embedded-0328-retry-progress.png`、`embedded-0328-retry-ready.png`、`floating-0328-scrolled-before.png`、`floating-0328-scroll-after-sse.png`、`floating-0328-scroll-after-poll.png`。
- **验证与复现**：`npm run check`（`build-client --check` + `build-media-manifest --check` + `node --check client.js` + 三套 tsc + build + vitest **324/324**）、`npm run audit -- --check`（22/22，含 manifest）、`node scripts/build-client.mjs --check`；媒体 manifest 校验 7/7 SHA-256，`bench/dashboard-data-0.3.28.json` 继承 0.3.27 seed 仅更新 `pluginVersion`，`bench/package-stats-0.3.28.json` 记录真实 pack/registry 统计，原始 UAT 探针 JSON 见 `tmp/uat-0328/shots/embedded-cold-0328.json`、`floating-probe-0328.json`、`offline-retry-0328.json`。

## 0.3.27：删除图表卡片缩放控件与横向滚动条 + 卡片居中排版（历史版本，已发布 npm 0.3.27）

- **只改图表卡片交互控件样式**：全部图表卡片（扇形图、列×质量树状图、数值列分布·圆圈图、样本序列·折线图、离线合成基准折线图）的「− / 100% / ＋」缩放控件组（`.chart-zoom-group` / `.chart-zoom-read` / `data-chart-act="zoom-*"`）及其 `chartZoom` / `chartDragged` / `applyChartZoom()` / `chartPan` 拖拽逻辑已删除；`.chart-viewport` 从 `overflow:auto` 横向滚动容器改为 `display:flex; align-items:center; justify-content:center; overflow:hidden` 居中容器，移除 `.chart-zoom-inner` 固定宽度，新增 `.chart-canvas` 居中包装。**PNG / CSV** 导出按钮与图表原有内容全部保留；无缩放控件、无横向滚动条。
- **卡片排版重排**：保留图表 shell 13–14px 内边距；扇形图 `.dn-wrap` 纵向居中（环形图在上、图例在下），`.dn-ledger` 最大宽 220px 居中；折线图 `.ln-grid2` 改为 `repeat(2, minmax(0,1fr))`、`.ln-head` / `.ln-note` 可换行、`.ln-block{min-width:0}` 消除右列裁切；首行 cells / treemap / bubble 卡片用 `.chart-card-fill` / `.chart-card-main` 纵向居中内容，避免 143px 窄卡片溢出与底部大空洞。实测所有图表 `centerDelta=0`，无重叠、无截断、无滚动条。
- **保持不变**：内嵌「数据面板」纯视频 7 段（`dashboard-01..07.mp4`，数量/内容/清晰度/满幅/边缘渐隐/播完随机瞬时切换不变；真实隔离 DSH 实测 `playing=true`、`1153×649`、`cleanerCount=0`）；独立悬浮窗规则面板 + 审计卡片 + 逐项详情 + 视频；只读审计、确认后才清洗、原始文件只读、36 行 `raw.csv` 自动绑定、默认规则与对话同源；Python 核心 1.0.4 未改；旧功能与 demo 输出（30 样本、填充 1、截断 1）不回退。
- **真机验证与截图**：隔离 DSH 0.4.0-rc.1 真实页面同一会话状态副本，Chrome CDP 前后探针（`tmp/uat-0327/chart-probe-before.json` vs `chart-probe-after2.json`，归档 `bench/chart-controls-0.3.27.json`）：修复前 0.3.26 有 7 组缩放控件 / 21 个缩放按钮、`cells` 横向溢出 `193>143`、`series` 右列 `rightGap=-42.1`；修复后 0.3.27 `zoomGroupCount=0` / `zoomBtnCount=0`、可见按钮仅 `PNG/CSV`×7、`overflowNodes=[]`、`hScrollCharts=[]`、7 个图表 `centerDelta=0`，treemap/bubble/series/benchmark 无横向或纵向滚动。截图 `tmp/uat-0327/shots/floating-0327-before-{top,charts,series}.png`（0.3.26）与 `floating-0327-after2-{top,charts,series,bench}.png`（0.3.27）。
- **验证与复现**：`npm run check` 通过（TS **313/313**、9 文件，含 `node --check client.js`、三套 tsc、build）；`audit --check` 21/21；`bench/package-stats-0.3.27.json` 为真实 pack 统计；`bench/dashboard-data-0.3.27.json` 继承 0.3.26 seed 仅更新插件版本；无新增运行时依赖（仍仅 `yaml@2.9.1`）；Python 核心 1.0.4 未改、7 段 MP4 72,215,143 B 未改。
## 0.3.26：包体/性能优化 + 基线闭环与多批次管理 + 交互与规则面板打磨（历史版本，已发布 npm 0.3.26）

- **包体与性能（图片/视频观感不变）**：`lib/floating-server.js` 开启 minify **477,493 → 250,395 B（-47.6%）**、`lib/floating-app.css` minify **92,244 → 88,981 B（-3.5%，含新增样式）**、`lib/index.js` 170,896 → 170,896 B（未变）、`lib/` 合计 **877,733 → 685,660 B（-21.9%）**；npm pack **80,521,947 → 80,510,443 B**、unpacked **82,413,041 → 82,237,314 B**。卡片按需渲染（首屏可见卡同步、其余 6 张 `IntersectionObserver` 骨架替换，无 IO 回退全量），真实 Chrome 1200×800 冷加载 DOM **1429 → 1233（-13.7%）**，滚到底 12 卡完整懒占位 0；`client.js` 缓存 `/api/media` 30s/版本，并用 `IntersectionObserver` + `pagehide/pageshow/freeze/resume` 在页面隐藏/离屏时暂停视频解码、恢复可见继续，7 段视频数量/内容/清晰度/满幅/边缘渐隐/随机瞬时切换未改。
- **基线闭环与多批次管理**：每个原始输入按路径+SHA 独立关联 `baselineSaved/baselineCreatedAt`；首次确认清洗后提示「首次确认清洗已完成（保留 36 行），保存当前数据基线并复验即可得到 PASS/FAIL」，一键按钮「保存当前基线并复验」保存后自动按当前规则重跑门禁，避免长期停在 `CROSS_DATASET`；派生结果按 `runId`/`batch+day` 分组折叠/展开（标签含批次号/日期/预设名），保留单删、顶部全选派生批量删与确认弹窗，弹窗显示影响范围（文件数/批次/行数/字节/是否含当前选中/是否含最新），原始输入只读受保护绝不误删。
- **交互与规则面板**：预设支持保存、重命名（内置不可改、重名 409）、删除、导入/导出 JSON（schema `scidata-cleaning-presets-export/v1`，逐条校验、同名更新/新增/跳过计数）、切换预览与恢复默认；`iqrK/madK/zscoreK/percentileLow/High` 为滑杆+数值同步，空值/非数值/分位数冲突实时报错并禁用确认；未保存/未确认修改切换数据源弹确认防误操作；确认清洗支持加载中/成功/失败/可取消（`/api/cleaning/cancel`，取消清理未完成 run）；数据源列表支持搜索、筛选 chips（全部/原始/派生）、排序（时间/文件名/行数）、派生批次折叠、空筛选态清除；图表支持缩放 75%–250%、拖拽平移、导出 PNG/CSV；右侧详情支持搜索、类型筛选、排序、↑↓/Enter/Esc/`/` 快捷键与 KPI/图表/列画像/详情联动高亮；全局 toast/徽标反馈；保留派生卡片无行内「选中」框与 `.col-metrics` 列画像两行不重叠布局；空态/加载态/错误态重试友好。
- **保持不变**：只读审计、确认后才清洗、原始文件只读且 SHA 前后一致、36 行 `raw.csv` 自动绑定（跳过派生 cleaned）、内嵌「数据面板」纯视频、系统悬浮窗规则面板 + 12 卡/6 KPI/逐项详情/视频、默认规则与对话同源、Python 核心 1.0.4 未改，旧功能与 demo 输出（30 样本、填充 1、截断 1）不回退。
- **真机验证**：`npm run check` 通过（TS **313/313**、9 文件，含 build/三套 tsc/client check）、`npm run audit -- --check` 21/21。隔离 DSH 0.4.0-rc.1（`tmp/dsh-home-0326`）打开真实「数据面板」：内嵌纯视频 7 段 `playing`、1153×649、`cleanerCount=0`；真实回环页 UAT（`tmp/uat-0326/shots/uat-report.json`）验证 36 行 raw 自动绑定、筛选/搜索/排序/折叠、预设保存/重命名/导出/导入/恢复及冲突校验、未保存切换确认、确认清洗 `CROSS_DATASET` → 保存基线并复验 **PASS 3/3、漂移 4/4、告警 0、原始 SHA 不变**、派生批次/删除影响范围/全选 5/5、图表缩放/导出按钮、详情快捷键/搜索/筛选/排序、布局截断 0/重叠 0；有效序列口径 `32/36 有效 · 缺失 2 · 异常候选 2`（32 = 36 − 2 − 2，全表缺失 4 格=value 2+cost_ms 2）在 KPI/折线/详情一致。截图 `tmp/uat-0326/shots/floating-0326-raw36.png`、`floating-0326-baseline-pass.png`、`dsh-0326-embedded.png` 等；真实前后对比见 `bench/interaction-0.3.26.json`、`bench/package-stats-0.3.26.json`（冷加载 755→749 ms、DOM 1429→1233、GC 后堆 1,213,284→1,260,812 B 如实记录）。
## 0.3.24：修复派生卡片选中框 + 列画像重叠 + 兼容 DSH 0.4.0-rc.1（历史版本，已发布 npm 0.3.24）

- **派生结果卡片移除「选中」勾选框**：左侧「当前对话数据」列表中派生结果卡片右侧、「删除」按钮上方的「选中」勾选框（`<label class="cl-derived-check">` / `input[data-clean-field="derived-check"]`）及 `.cl-derived-check` 样式、事件分支全部删除；派生行仅保留「删除」按钮。顶部「全选派生 → 删除所选（N）」批量工具栏、批量删除二次确认、单条删除确认、原始输入保护（UI 无删除入口 + API 403 `RAW_INPUT_PROTECTED`）保持不变，布局整齐对齐。
- **列画像卡片窄窗不重叠/不截断**：`liveColsRows()` 将缺失率与 PSI 两个 `.col-metric` 收入 `.col-metrics` 容器；`.colrows` 启用 `container-type:inline-size`（`colprofile`），宽屏保持 5 列单行网格，容器 ≤560px 时 `.colrow` 自动两行排布：第一行 dot / 列名 / 类型 / 36 行徽标，第二行 `.col-metrics` 占满整行两列等宽指标；`.col-metric u` 最小宽度 42px、`white-space:nowrap`，mini-bar 最小宽度 8px，并移除 ≤980px/≤720px 的旧 `.colrow` 覆盖与 `.col-flags{display:none}`。1200×800 默认窗口下 `.colrow` `clientWidth=scrollWidth=282`、`.col-metrics=268`、每个 `.col-metric=129`，`value` 与 `cost_ms` 行完整显示「缺失 5.56%」「PSI —」「36 行」，无数字/文字重叠或截断；1800×1200 宽屏保持单行布局且无溢出。
- **兼容 DSH 0.4.x**：`engines.dsh` 与 `peerDependencies["@deepseek-ai/dsh-tools"]` 从 `>=0.2.0 <0.4.0` 放宽为 `>=0.2.0 <0.5.0`（`@deepseek-ai/cordis` 仍 `~4.2.1`，运行时依赖仍仅 `yaml@2.9.1`）。本机 DSH `0.4.0-rc.1` 隔离环境实测可加载 `dsh-scidata-plugin@0.3.24`，内嵌纯视频与悬浮窗均正常（`dshmarket@1.73.10` 的 0.4 插件兼容警告与本插件无关）。
- **保持不变**：只读审计、确认后才清洗、原始文件只读且 SHA 前后一致、36 行 `raw.csv` 自动绑定并跳过派生 cleaned 输出、内嵌「数据面板」纯视频（清晰完整、边缘平滑渐隐、无空隙、7 段播完随机瞬时切换、无规则面板/按钮/清洗请求）、系统悬浮窗左侧规则面板 + 右侧只读审计卡片/逐项详情/视频、默认规则与对话同源、保存/重建基线零清洗、Python 核心 1.0.4 未改，旧入口、旧 tag、demo 输出（30 样本、填充 1、截断 1）与既有功能不回退。
- **验证（DSH CLI 0.4.0-rc.1 隔离实测，Python 核心 1.0.4 未改）**：TS **306/306**（9 文件；`floating.test.ts` 覆盖派生行无勾选框/保留删除与顶部全选、列画像 `.col-metrics` 结构）；`npm run check` / `npm run typecheck` / `node --check client.js` / `npm run build` / `audit --check` 21/21 / `sync-dashboard --check` 通过。真实回环 UAT `tmp/uat-0324/results-real.json`（7 组断言、page errors 0、截断 0）：隔离会话 5 文件（2 原始/3 派生）自动绑定 `raw.csv` 36 行（跳过派生、排除会话前 `old.csv`）；派生行无「选中」框（`derivedCheckboxCount=0`）且只保留删除按钮；单删 `cleaned-b.csv` 取消保留/确认删除，顶部「全选派生」只勾选 2 个派生、`删除所选（2）` 确认后删除，原始 SHA 不变且零清洗；切 `raw-extra.csv` 只读刷新 6 行、切派生只读提示（零清洗）；保存托管基线（零清洗）后确认 `clean-20261229023323-5960c1`（36→36、填充 4、截断 2、gates PASS、drift 4/4、原始 SHA 不变、新派生输出进入列表且无勾选框）；1200×800 列画像 4 行/8 指标零溢出/零重叠/零截断（5.56% / 36 行），1800×1200 单行无溢出；门禁/底部基线/确认按钮布局与无截断断言通过。真实隔离 DSH Web UAT `tmp/uat-0324/results-dsh.json`（3 组断言、main/float errors 0）：内嵌纯视频 `shell=page 280,76 1153×652` / `fit=video 280,78 1153×649`、7 段、`transition=0s`、cleaner=0/buttons=0/cleaningRequests=[]；真实 DSH 会话账本 `session-4e4953a95209b568925dce45.json`；DSH 悬浮窗 `v0.3.24` 自动绑定真实工作区 36 行 `raw.csv`（跳过 3 个 240 行派生文件，单列表 4 文件=1 原始/3 派生，零 demo、零清洗 run），派生行仅删除无勾选框、1200×800 列画像无重叠/截断。真实对比：`bench/interaction-0.3.24.json` 冷导航 39 ms（0.3.23 54 ms）、DOM 1359（0.3.23 1223，如实记录）、12 卡/44 项/6 KPI/charts 不变、0 错误、列画像 overflow/overlap 均 false；`bench/results-load-0.3.24.json`（0.3.23 已发布包 vs 0.3.24 构建，21 次交错）import 52.65→52.18 ms、create 3.41→3.34 ms、import 堆增量 3,294,544→3,276,464 B、RSS 6,119,424→6,144,000 B、导出 74/工具 4 不变；`bench/package-stats-0.3.24.json` 真实本地 pack 统计（文件数/字节/tarball 哈希以 JSON 为准）。
## 0.3.23：移除默认 demo + 统一当前对话数据列表 + 派生结果确认删除 + 门禁/基线布局修复（历史版本，已发布 npm 0.3.23）

- **不再回退内置 demo**：`cleaning.ts` / `sourceAudit.ts` 新增空态源与 `buildEmptyReadonlyView`；当前对话没有任何真实 CSV / JSONL / NDJSON / Parquet 产出时，不再回退/绑定 `examples/sample_raw.csv`（30 行 demo），也不跨对话或全局扫描。接口返回 `source.kind="empty"`、`sourceLabel="当前对话暂无数据"`、`live.empty=true`、`rows=0`、`columns=[]`、`series=null`、四门禁 `EMPTY`、`audit.files=[]`，确认清洗返回 HTTP 409 `INPUT_UNAVAILABLE`；前端显示「当前对话暂无产出数据」空态横幅/空卡与规则面板空态提示，确认/基线按钮禁用，空态快照不合并任何 demo 卡片或序列。
- **统一「当前对话数据」单列表**：移除 0.3.22 的「当下最新数据 / 本对话历史数据」二级拆分、范围选择框和原始/派生分组，合并为一个按时间倒序的列表（`[data-role="cleaner-conversation-history"]` / `.cl-src-row`），摘要为「当前对话数据 N 个（原始 R / 派生 D）· 按时间倒序 · 默认最新原始输入」；每项显示文件名、格式、行数、相对时间、相对路径、最新/历史、原始输入/派生结果与已选择/受保护徽标；默认选中最新原始输入并标「最新」，点击最新原始项发送 `latest`，点击其他文件仅发送该路径；切换选择只刷新只读审计与列识别、零自动清洗。
- **派生结果单条/批量删除 + 确认保护**：会话文件账本升级 `scidata-session-files/v2`（兼容读取 v1 并迁移，清理过期的 `selectedPath`）；派生结果/已清洗历史每项显示「删除」按钮与复选框，「全选派生」只选择派生结果，原始输入行没有复选框/删除按钮并标注「原始输入 · 受保护」；单删与勾选批量删均先弹确认框列出待删文件名，可取消，未确认不删除任何文件；新增 `deleteDerivedResults()` 与 `POST /api/cleaning/derived/delete`：原始输入路径返回 HTTP 403 `RAW_INPUT_PROTECTED`、不存在返回 HTTP 404 `DELETE_TARGET_NOT_FOUND`，删除派生文件时同步清理对应 `cleaning-runs/<run-id>` 目录、历史 run、账本记录与相关托管基线；原始输入只读，删除前后 SHA-256 不变。
- **门禁/基线布局修复**：门禁区使用 `.gates-layout` 网格约束，`CROSS_DATASET` / 需重建 baseline 等状态文字完整显示、不挤压截断、不重叠；左侧规则面板底部固定区（`[data-role="cleaner-footer"]`）重新排布，基线状态与「重建/保存当前基线」按钮位于确认操作上方并在面板左下角内部，`sticky` 底部操作区始终不溢出规则面板。
- **保持不变**：DSH 顶部内嵌「数据面板」保持纯视频全宽（清晰完整、四边平滑渐隐、7 段随机瞬时切换、无规则面板/按钮/清洗请求）；独立悬浮窗保留左侧规则面板 + 右侧只读审计 12 卡 / 6 KPI / 逐项详情 / 视频；默认清洗规则与对话同源、仅点「确认并清洗」或对话明确调用才清洗、重建/保存当前基线零清洗；Python 核心 1.0.4 未改，旧功能与 demo 输出（30 样本/填充 1/截断 1）不回退。
- **验证（DSH CLI 0.3.0-rc.5，Python 核心 1.0.4 未改）**：TS **306/306**（9 文件；`cleaning.test.ts` 30 项、`floating.test.ts` 51 项，新增空态无 demo、单列表、派生单删/批量删/原始 403/404、run 目录删除、HTTP 删除刷新快照、v1→v2 账本迁移）；`npm run typecheck`、`node --check client.js`、`npm run build`、`audit --check`、`sync-dashboard --check` 通过。真实回环 UAT `tmp/uat-0323/results-real.json`（7 组断言、page errors 0、可见文案截断 0）：隔离会话 A 初始单列表 5 文件（2 原始/3 派生，按时间倒序，排除会话前 `old.csv`）自动绑定 `raw.csv` 10 行并跳过更新的派生 `cleaned.csv`，原始行受保护、派生行可勾选/删除；点选 `raw-extra.csv` 只读刷新 6 行且旧 9999 消失、点选派生 `cleaned.csv` 只读提示（均零清洗）；单删 `cleaned-b.csv` 先取消保留再确认删除，批量勾选 `cleaned-a.csv` + `cleaned.csv` 确认后删除（全选只覆盖派生），原始 SHA 不变且零清洗；`POST /api/cleaning/derived/delete` 原始返回 403 `RAW_INPUT_PROTECTED`、未知路径 404 `DELETE_TARGET_NOT_FOUND`；保存托管基线（零清洗）后确认生成 `clean-20261228102805-409565`（10→10、填充 2、截断 1、gates PASS、drift 4/4、原始 SHA 不变、派生输出带删除按钮进入单列表）；门禁/底部基线按钮布局与无截断断言通过。空对话 UAT `tmp/uat-0323/empty/results-empty.json`（2 组断言、page errors 0）：`source.kind=empty`、rows 0、columns []、series null、gates 全 EMPTY、audit.files []、confirm 409 `INPUT_UNAVAILABLE`，UI 仅空态横幅/空卡、0 KPI/0 详情项、确认与基线按钮禁用且无 demo 文案泄漏。真实隔离 DSH Web UAT `tmp/uat-0323/results-dsh.json`（3 组断言、main/float errors 0）：内嵌纯视频几何 `shell=page 280,76 1153×652` / `fit=video 280,78 1153×649`、objectFit `contain`、7 段、`ended` 瞬时切换 `transition=0s`、cleaner=0/buttons=0/cleaningRequests=[]；真实 DSH 会话 `session-3a5a5436-6395-4928-a69f-5957b22280d0` 账本 v2（`session-4e4953a95209b568925dce45.json`）；DSH 悬浮窗 `v0.3.23` 自动绑定真实工作区既有 36 行 `raw.csv`（跳过 4 个派生 `cleaned` 文件，单列表 5 文件=1 原始/4 派生，零 demo、零清洗 run），派生行点选只读、回最新原始零清洗，无截断、门禁/底部布局通过。真实对比：`bench/interaction-0.3.23.json` 冷导航 54 ms（0.3.22 为 41 ms，如实记录）、DOM 1223（0.3.22 1229）、12 卡/44 项/6 KPI/charts 不变、0 错误；`bench/results-load-0.3.23.json`（0.3.22 已发布包 vs 0.3.23 构建，21 次交错）import 50.56→62.41 ms（如实记录）、create 3.86→3.93 ms、import 堆增量 3,306,440→3,279,936 B、RSS 增量 6,144,000→6,168,576 B、导出 74/工具 4 不变；`bench/package-stats-0.3.23.json` 真实本地 pack 统计（文件数/字节/tarball 哈希以 JSON 为准）；无新增运行时依赖（仍仅 `yaml@2.9.1`）。截图 `tmp/uat-0323/shots/`（`floating-list.png`、`floating-raw-extra.png`、`floating-derived-selected.png`、`floating-delete-dialog.png`、`floating-batch-delete-dialog.png`、`floating-after-batch-delete.png`、`floating-baseline-saved.png`、`floating-confirmed.png`、`floating-empty.png`、`embedded-video-only.png`、`embedded-video-after-switch.png`、`floating-dsh-list.png`、`floating-dsh-derived-selected.png`）。
## 0.3.22：当前对话数据源隔离 + 移除粘贴 CSV + 最新/历史分类选择（历史版本，已发布 npm 0.3.22）

- **按当前对话 / 会话隔离数据源**：`command.ts` 从 DSH `CommandInvocation` 提取 `agent.session.id` / `header.createdAt` / `cwd`，经 `host.ts` → `server.ts` 透传 `CleaningManager`；会话文件账本写入插件 `stateDir/session-files/session-<sha>.json`，只识别当前会话创建窗口内本会话工作区产出的 CSV/JSONL/NDJSON/Parquet，排除窗口前预存文件与其他会话文件，不跨对话或全局乱扫；`latest` 只跟随最新原始输入并跳过 `cleaned` 等派生输出；`getState()` 按当前 sessionId 过滤 `lastRun`/`history`，防止切会话时旧会话结果串入。
- **移除「粘贴 CSV 内容」**：删除前端粘贴入口/文案；`POST /api/cleaning/bind` 对 `kind=pasted/csv` 返回 HTTP 410 `PASTE_CSV_REMOVED`；保留范围选择 `latest` / `history` 与本对话历史路径覆盖（非本会话账本路径 403 `SOURCE_OUT_OF_SCOPE`）。
- **选择框与历史分类**：左侧规则面板新增「当前对话隔离」提示（本对话文件总数与原始/派生数量）、「当下最新数据 / 本对话历史数据」选择框、当下最新说明块，以及历史视图按「原始输入」「派生结果（已清洗）」分组的可点选列表（文件名、格式、行数、时间、相对路径、最新/历史、原始/派生、已选择徽标）；「回到当下最新数据」可一键恢复 latest；切换数据源只刷新只读审计与列识别，不触发 Python/清洗，仍需调规则点「确认并清洗」或对话明确调用；选中派生文件给出建议改绑原始输入的只读提示。
- **保持不变**：DSH 顶部内嵌「数据面板」为纯视频全宽（清晰完整、四边平滑渐隐、7 段随机瞬时切换）；独立悬浮窗保留左侧规则面板 + 右侧只读审计卡片/逐项详情/视频；默认规则与对话同源、确认后才清洗、原始文件只读、重建/保存当前基线（零清洗）、KPI 完整文案、有效序列口径、规则来源提示均保持；Python 核心 1.0.4 未改，demo 输出（30 样本/填充 1/截断 1）不回退。
- **验证（DSH CLI 0.3.0-rc.5，Python 核心 1.0.4 未改）**：TS **300/300**（9 文件；`cleaning.test.ts` 26 项含 0.3.22 会话隔离/原始优先/历史分组/越界 403/粘贴 410/跨会话状态过滤，`floating.test.ts` 49 项含移除粘贴与历史分组 UI）；三套 `tsc --noEmit`、`node --check client.js`、`audit --check` 21/21、`sync-dashboard --check` 通过。真实回环 UAT `tmp/uat-0322/results-real.json`（6 组断言、page errors 0）：会话 A 初始自动绑定 `raw.csv` 10 行（跳过更晚 `cleaned.csv`、排除 `old.csv`；3 文件=2 原始/1 派生），切历史看到原始 2/派生 1 分组；选 `raw-extra.csv` 只读 6 行、选 `cleaned.csv` 只读提示派生（零清洗）；回到 latest 后显式保存托管基线（零清洗）并确认 `clean-20261228071253-0627ae`（10→10、填充 2、截断 1、gates PASS、drift 4/4、原始 SHA 不变、新派生输出进入历史）；会话 B 仅识别 `raw-b.csv` 4 行且 `lastRun=null/history=0`，paste 410、跨会话/预存旧路径 403；切回 A 恢复 `raw.csv` 10 行与 PASS run（仍仅 1 次运行），原始 SHA 全不变。真实隔离 DSH Web UAT `tmp/uat-0322/results-dsh.json`（5 组断言、main/float errors 0）：内嵌纯视频几何 `280,76 1153×652` / `280,78 1153×649`、objectFit contain、7 段、`transition=0s`、cleaner=0/buttons=0/cleaningRequests=[]；真实 DSH session id `session-3a5a5436-6395-4928-a69f-5957b22280d0` 透传；DSH 悬浮窗 `v0.3.22` 自动绑定 `raw-dsh.csv` 12 行（跳过派生 `cleaned-dsh.csv`），历史 2 原始/5 派生，显式保存基线后确认 `clean-20261228071449-ff638e`（12→12、填充 2、截断 1、PASS、drift 4/4、原始 SHA 不变、8 文件=2 原始/6 派生）。真实对比：`bench/interaction-0.3.22.json` 冷导航 41 ms、DOM 1229、12 卡/45 项/6 KPI/charts 不变、0 错误；`bench/results-load-0.3.22.json`（0.3.21 已发布包 vs 0.3.22 构建，21 次交错）import 43.76→56.07 ms（如实记录）、create 3.83→3.68 ms、堆增量 3,321,784→3,267,792 B、RSS 6,131,712→6,193,152 B、导出 74/工具 4；`bench/package-stats-0.3.22.json` 46 文件、约 80.4 MB；无新增运行时依赖（仍仅 `yaml@2.9.1`）。截图 `tmp/uat-0322/shots/`（`floating-latest.png`、`floating-history.png`、`floating-history-selected.png`、`floating-history-derived.png`、`floating-confirmed.png`、`floating-session-b.png`、`embedded-video-only.png`、`embedded-video-after-switch.png`、`floating-dsh-latest.png`、`floating-dsh-history.png`、`floating-dsh-confirmed.png`）。
## 0.3.21：基线闭环 + 文案不截断 + 有效序列口径统一（历史版本，已发布 npm 0.3.21）

- **基线闭环（显式重建/保存当前基线）**：`sourceAudit.ts` 增加 `managed/createdAt/inputSha256/contractSha256/stale` 与路径+SHA 匹配（同路径输入变化标 `STALE_BASELINE`）；`cleaning.ts` 持久化托管基线（最多 64 条）并新增只读 `rebuildBaseline()`：只调用 Python 核心 1.0.4 `profile`，所有派生 contract/配置写入插件 `stateDir/baselines/<stem>-<sha12>/`，原始输入/配置/仓库只读且 SHA-256+字节数前后校验；`server.ts` 新增 `POST /api/cleaning/baseline`（不执行 clean）。左侧规则面板与质量门禁卡均提供「重建/保存当前基线」按钮；重建后状态为待清洗/PENDING，点「确认并清洗」后才用托管基线执行 `validate --baseline` 并给出真实 PASS/FAIL；`trace.json` 记录 baseline 快照，旧无基线 run 不被新基线误变 PASS。
- **`--` / `?` 缺失标记口径对齐（不改 Python 核心）**：Python 核心 1.0.4 的 pandas 默认 NA 不识别 `--`/`?`，而插件只读审计/清洗数值推断按缺失处理。`rebuildBaseline()` 与 `confirm()/validate` 在插件 run/baseline 派生目录写入只读派生 CSV 副本（仅将 `--`/`?` 规范化为空），原始 `raw.csv` 与 `configs/demo.yaml` 不改；`trace.validationInput` 与 baseline `inputNormalization` 可追溯。真实 raw.csv（36 行，`cost_ms` 含 `--`）重建基线后确认门禁：`schema OK / quality OK / drift OK (4/4, max PSI 0) / overall PASS`，重复确认结果一致（同基线 contract SHA 与校验输入 SHA），不再长期停在 `CROSS_DATASET` 或误报 FAIL。
- **KPI / 卡片文案完整可读**：取消 KPI、卡片标题/副标、脚注/提示行、离线基准标题、门禁标签与规则提示的 ellipsis/line-clamp，全部允许换行；门禁 KPI 完整显示「待校验 / 待清洗 / 基线已过期 / 跨数据集 / 基线已保存 / PASS / FAIL」，基线状态在门禁卡与左侧规则面板同步展示；真实 UAT 可见文案截断扫描 0 处。
- **有效序列口径统一**：只读与清洗后视图均使用全索引缺失/异常候选：`validCount=32`（36 行 − 缺失 2 − 异常候选 2），折线图头 `32/36 有效 · 缺失 2 · 异常候选 2`，图注列出缺失 `#6 S02·step 3`、`#20 S07·step 2` 与异常候选 `#13 S05·step 1 = 9999`、`#30 S10·step 3 = -500`；逐项详情显示 `32 有效 / 36 行`、公式 `32 / 36（= 36 行 − 缺失 2 − 异常候选 2）` 与全表缺失 4 格（value 2 + cost_ms 2），全部图表/详情/卡片与 raw.csv 36 行一致，无 `sample_raw.csv · 30 行` 残留。
- **规则来源提示纠偏**：自动绑定 raw/file/pasted 源时底部显示「内置默认规则 · 自动派生配置」，仅内置 demo 源显示 `configs/demo.yaml`；auto 绑定 raw.csv 36 行时整个页面不再出现误导性的 `configs/demo.yaml`。
- **验证（DSH CLI 0.3.0-rc.5，Python 核心 1.0.4 未改）**：TS **295/295**（9 文件；`cleaning.test.ts` 新增 0.3.21 基线重建/持久化/HTTP endpoint/过期/`--` 规范化/32 有效多索引测试；`floating.test.ts` 更新 36 行 fixture 并新增 ready/pass/stale/规则来源/不截断测试）；三套 `tsc --noEmit`、`node --check client.js`、`audit --check` 21/21、`sync-dashboard --check` 通过。真实隔离 DSH Web UAT `tmp/uat-0321/results-dsh.json`（main/float errors 0）：内嵌纯视频几何 `280,76 1153×652`、fit/video `280,78 1153×649`、cleaner=0/buttons=0/cleaningRequests=[]、7 段、`transition=0s`；DSH 悬浮窗 `v0.3.21` 自动绑定 `raw.csv` 36 行（`history=0`、初始 cross-dataset），保存托管基线 `raw-53149449c7d5/contract.yaml`（`lastRun:null`，零清洗），确认 `clean-20261228024317-87e05a`（36→36、填充 4、截断 2、输入 SHA 不变、validation ok、drift 4/4、gates PASS）。独立回环真实 UI UAT `tmp/uat-0321/results-real.json`：确认 `clean-20261228024010-9f373b` 与复现 `clean-20261228024015-7ee50c` 同基线 contract SHA 均 PASS，KPI/详情/规则来源断言与截断扫描全过。截图 `tmp/uat-0321/floating-real-before.png`、`floating-real-baseline-saved.png`、`floating-real-confirmed.png`、`floating-real-gate-detail.png`、`floating-dsh-baseline-saved.png`、`floating-dsh-auto-raw-confirmed.png`、`embedded-video-only.png`、`embedded-video-after-switch.png`。真实对比：`bench/interaction-0.3.21.json` 冷导航 48 ms、DOM 1435、12 卡/66 项/6 KPI/charts 不变、0 错误；`bench/results-load-0.3.21.json` import 40.31→52.69 ms（如实记录）、create 3.46→3.37 ms、堆增量 3,316,048→3,297,160 B、RSS 6,139,904→6,184,960 B、导出 74/工具 4；`bench/package-stats-0.3.21.json` 真实 pack 统计（46 文件、约 80.4 MB）；无新增运行时依赖（仍仅 `yaml@2.9.1`）。只读审计、确认后才清洗、内嵌纯视频、悬浮窗规则面板+审计卡片/详情/视频、手动绑定/粘贴 CSV 覆盖、Python 核心 1.0.4、旧入口/旧 tag/demo 输出（30 样本/填充 1/截断 1）均不回退。
## 0.3.20：原始输入优先 + 切源全量同步 + 跨数据集门禁（历史版本，已发布 npm 0.3.20）

- **原始输入优先，跳过派生输出**：自动发现最新工作区/会话数据时识别并跳过 `cleaned*.csv`、`*_cleaned.csv`、`cleaning-runs/`、`cleaned/` 等已清洗产物，按 mtime 选择最新原始 CSV/JSONL/NDJSON/Parquet；真实 `scidata-pipeline\out\sim-cleanup-20261227\raw.csv` 优先于更新时间的 `cleaned.csv`。手动绑定派生文件时明确显示「派生输出（已清洗）」与改绑提示；仅存在派生文件时回退同源 demo 并说明跳过项。
- **切换数据源后全部同步**：新增只读源审计视图 `sourceAudit.ts`，非 demo 源首帧及切换后用真实输入重建 `live`（未清洗 pending：缺失 4 格、异常候选 2 处，fill/clip 为 0）、`series`（动态主/辅列、缺失/异常索引、真实 source 与 36 行）、`audit` 溯源与 `provenance`；KPI、折线图、树状图、扇形图、饼图、逐项详情（47→45 项随状态刷新）全部切换到当前输入，无 `sample_raw.csv · 30 行`、旧 30 行详情残留；确认后只复用与当前输入路径及 SHA-256 匹配的 run。
- **跨数据集门禁不误报 FAIL**：contract baseline 的 `source` 与当前输入不一致时不传 `--baseline` 硬比 demo；保留 schema/quality 实际结果，drift/overall 标为 `CROSS_DATASET`（或 `NO_BASELINE`），KPI 显示「跨数据集 · 需重建 baseline · 不误报 FAIL」，`drift.baselineApplicable=false / needsRebuild=true`，`trace.baseline` 记录判定与原因；demo 源仍走原 demo baseline PASS。确认清洗后列画像按 manifest `value_columns/cost_column` 与当前数值列识别类型（`cost_ms` 为 numeric），并用填充计数回填缺失率（`value`、`cost_ms` 各 5.56%）。
- **真实 UAT（Python 核心 1.0.4 未改）**：隔离 DSH Web `tmp/uat-0320/results-dsh.json`（main/float errors 0）：内嵌「数据面板」纯视频不变（shell/main/page `280,76 1153×652`、fit/video `280,78 1153×649`、cleaner=0/buttons=0/cleaningRequests=[]、7 段视频、`transition=0s`）；DSH 悬浮窗 `v0.3.20` 自动绑定 `raw.csv` 36 行（`source.kind=auto`、`derived=false`、`available=['value','cost_ms']`、`history=0`、打开零清洗、提示已跳过 cleaned），UI 点击确认生成 `clean-20261228005856-2cc4f3`（36→36 行、填充 4、截断 2、输入 SHA 前后一致、`trace.baseline.status='cross-dataset'`、gates `schema OK / quality OK / drift CROSS_DATASET / overall CROSS_DATASET`）。独立回环真实 UI UAT `tmp/uat-0320/results-real.json` 再次验证（run `clean-20261228010648-940eb2`，缺失率 2.78%，chart/inspector 无旧 demo 30 行残留）。截图 `tmp/uat-0320/floating-real-raw-before.png`、`floating-real-raw-confirmed.png`、`floating-dsh-auto-raw.png`、`floating-dsh-auto-raw-confirmed.png`、`embedded-video-only.png`、`embedded-video-after-switch.png`。
- **测试与真实对比**：TS **288/288**（9 文件；`cleaning.test.ts` 新增 0.3.20 三组：派生跳过/只读视图/手动派生标签/确认跨数据集不继承旧 run、仅派生回退提示、server 首帧 raw 36 行 5 行预览且 GET state 自动切 latest.jsonl 全量同步；`floating.test.ts` +4：pending 36 行全卡同步无 sample_raw 残留、confirmed 跨数据集门禁 info、Parquet 无 series 不显示 demo 折线）；Python **96/96**（未改）；三套 `tsc --noEmit`、`node --check client.js`、`audit --check` 21/21、`sync-dashboard --check` 通过。浮窗交互 `bench/interaction-0.3.20.json`（Chrome headless/CDP 7 轮中位、1200×800@1.5、真实 0.3.20 回环服务）：冷导航 45 ms、DOM 1426 不变、12 卡 / 66 项 / 6 KPI / charts 不变、筛选 0.8 / 固定 2.3 / 搜索 0.3 / 排序 0.8 / 主题 0 / 离线基准折叠 1.5 / 键盘 9.7 / 恢复详情 4.4 ms（节点变化 0、关闭/恢复均 true）/ `POST /api/refresh` 7.2 ms、0 错误。加载/内存 `bench/results-load-0.3.20.json`（21 个新 Node 进程交错 A/B，0.3.19 已发布包 vs 0.3.20 构建）：import **52.17 → 50.98 ms**、create **3.36 → 3.34 ms**、import 堆增量 **3,303,040 → 3,297,184 B**、RSS 增量 **6,123,520 → 6,148,096 B**、导出 74 / 工具 4 不变。包体 `bench/package-stats-0.3.20.json` 记录真实 pack 统计；无新增运行时依赖（仍仅 `yaml@2.9.1`）；只读原则、内嵌纯视频、悬浮窗规则面板+审计卡片/详情、手动绑定/粘贴 CSV 覆盖、Python 核心 1.0.4、旧入口/旧 tag 与 demo 输出（30 样本、填充 1、截断 1）均不回退。

## 0.3.19：修复「自动绑定最新产出数据」回退 demo（历史版本，已发布 npm 0.3.19）

- **根因**：0.3.18 的 `discoverLatestWorkspaceData` 在会话工作区位于 `scidata-pipeline` 仓库父目录时，把整个 `projectRoot`（`scidata-pipeline`）子树跳过，同时排除 `tmp`；真实最新产出位于 `scidata-pipeline\out\sim-cleanup-20261227\cleaned.csv`，因此自动发现无候选并回退 `examples/sample_raw.csv`（30 行 demo）。此外自动扫描原本接受任意 `.json`，会把 `dsh-plugin/package.json` 等清单误当数据。
- **修复（只改自动发现/自动切换链路）**：不再跳过整个 `projectRoot` 子树；在仓库内仅排除 bundled fixture/examples/source 目录（`examples`、`scidata-demo`、`tests`、`bench`、`fixtures`、`configs`、`src`、`scripts`、`docs` 等），保留 `out`/`outputs`/`exports`/`results` 等产出目录；自动发现只接受表格数据后缀 `.csv/.jsonl/.ndjson/.parquet`，绝不把 `package.json`/`tsconfig.json`/`summary.json` 等 `.json` 当数据（手动路径绑定仍支持 `.json`）。按实际 mtime 选择最新非空产出；只有确实没有任何产出时才回退同源 demo。
- **新产出自动识别并切换**：新增只读 `rescanAutoSource()`：无手动覆盖时重新扫描工作区，若最新文件新增/更新/消失则只读重载元数据、列/数值列、行数与草稿并持久化，**不执行任何清洗**；`GET /api/cleaning/state`、`POST /api/refresh`、同工作区重新打开（`POST /api/cleaning/workspace`）都会触发；悬浮窗页面可见时每 4s 做一次元数据轮询自动切换。手动路径绑定或粘贴 CSV 覆盖期间（`sourceOverride`）自动扫描完全跳过，手动覆盖优先不被切换。
- **确认门控语义不变且清洗当前最新数据**：点击「确认并清洗」时先重扫自动源，再按当前 `sourceOverride ?? autoSource ?? default` 只读加载并清洗；若新产出恰在点击前出现且面板提交了旧列规则，自动回退到已按新数据规范化草稿，绝不继续清洗旧 demo/旧文件。`trace.json` 的 `source.kind` 为 `auto`，记录实际 `input.path` 与 SHA-256 前后一致；原始文件只读不变；仍只有显式确认或对话明确调用才清洗。
- **真实隔离 DSH Web UAT（最终构建，main/float errors 0）**：在 `DSH_HOME=tmp/dsh-home-0319`（工作区 `Deepseek_2`，`projectRoot=...\scidata-pipeline`，UAT 前清空 `scidata-floating` 状态）实测：打开悬浮窗即自动绑定真实最新产出 `scidata-pipeline\out\sim-cleanup-20261227\cleaned.csv`（`source.kind=auto`、`auto=true`、`format=csv`、36 行、列 `sim_id,step,value,cost_ms`、可用数值列 `value,cost_ms`、`history=0`、`lastRun=null`、打开零清洗），界面显示「自动绑定最新产出（cleaned.csv）」；点击「确认并清洗」生成 `clean-20261227125039-80fec8`（36 行 → 36 行、输入/配置 SHA-256 前后一致、`trace.source.kind=auto`、`trace.input.unchanged=true`），截图 `tmp/uat-0319/floating-dsh-auto-cleaned.png`、`floating-dsh-auto-cleaned-confirmed.png`。内嵌「数据面板」纯视频不变：`shell=main=page: 280,76 1153×652`、`fit=video: 280,78 1153×649`、`cleanerCount=0`、`buttons=0`、`cleaningRequests=[]`、7 段视频播放并瞬时切换（`transition=0s`），截图 `tmp/uat-0319/embedded-video-only.png`、`embedded-video-after-switch.png`。独立悬浮窗工作区实测新增产出后 4s 内自动从旧文件切到新文件（`source.kind=auto`、列识别更新），确认清洗的是切换后的最新文件（见 `tmp/uat-0319/results-auto-switch.json`）。
- **测试与真实对比**：TS **282/282**（9 文件；`cleaning.test.ts` 新增 4 项：仓库内 `out/` 自动绑定+排除更新 fixture/`package.json`+新增/原地更新切换+手动覆盖+确认、点击确认前新产出自动跟随并用新列规则、无产出才回退 demo、GET state/POST refresh 自动切换不触发清洗）；Python **96/96**（代码未改）；三套 `tsc --noEmit`、`node --check client.js`、`audit --check` **21/21**、`sync-dashboard --check` 通过。浮窗交互（`bench/interaction-0.3.19.json`，Chrome headless/CDP 7 轮中位、1200×800@1.5、真实 0.3.19 回环服务）：冷导航 46 → 63 ms（同机波动，如实记录）、DOM **1426 不变**、12 卡 / 66 项 / 6 KPI / charts 不变、筛选 1.2 / 固定 3.3 / 搜索 0.5 / 排序 1.1 / 主题 0.1 / 离线基准折叠 1.6 / 键盘 13.2 / 恢复详情 6.9 ms（节点变化 0、关闭/恢复均 true）/ `POST /api/refresh` 11.5 ms、0 错误。加载/内存（`bench/results-load-0.3.19.json`，21 个新 Node 进程交错 A/B，0.3.18 已发布包 vs 0.3.19 构建）：import **77.44 → 75.60 ms**、create **4.67 → 4.82 ms**、import 堆增量 **3,314,048 → 3,291,008 B**、RSS 增量 **6,144,000 → 6,217,728 B**、导出 74 / 工具 4 不变。包体（`bench/package-stats-0.3.19.json`）：**46 文件、约 80.4 MB**（精确字节见 JSON）；无新增运行时依赖（仍仅 `yaml@2.9.1`）；Python 核心 1.0.4、只读审计/不自动改数、内嵌纯视频、悬浮窗规则面板+审计卡片+详情、手动绑定/粘贴 CSV 覆盖与旧入口/旧 tag/demo 输出均不回退。

## 0.3.18：明确区分两个数据面板职责（历史版本，已发布 npm 0.3.18）

- **DSH 顶部内嵌「数据面板」恢复纯视频展示**：移除内嵌 `EmbeddedCleaningPanel` 及其 `.dsh-sd-cleaner` CSS/数据源控件/清洗 API 调用，`.dsh-sd-dashboard-shell[data-panel-mode="video-only"]` 只包含 `.dsh-sd-dashboard-main → .dsh-sd-video-page`，规则面板不再挤占或把视频推到一边；0.3.11/0.3.12/0.3.13 已认可的清晰完整 16:9 满幅视频、四边窄羽化融入背景、无大空隙/脏边/光斑/硬框、7 段视频播完自动随机瞬时切换（`transition: 0s`）、0.3.7 底部任务面板叠加几何锁全部保留，`STYLES_VERSION='0.3.18'`。
- **系统级独立悬浮窗保留完整审计 + 清洗规则功能**：左侧「数据清洗规则面板」（目标列、缺失值填充策略/参数、异常值方法/参数、预置选择/保存/删除、恢复默认、明确「确认并清洗」）、右侧只读审计卡片/逐项详情/只读快照与视频背景完整保留；默认规则仍与对话调用同源（`configs/demo.yaml` + Python 核心 1.0.4 defaults），仍只有打开面板、调节规则并点击「确认并清洗」或对话明确调用才执行清洗，普通对话面板未确认不清洗，原始文件只读不改、结果/历史/`trace.json` 可追溯。
- **悬浮窗默认自动绑定当前工作区/会话最新产出的 CSV/JSONL/Parquet 数据**：新增只读元数据扫描 `discoverLatestWorkspaceData`（有界深度/条目上限；跳过 VCS/依赖/构建/临时目录、插件派生 `cleaning-sources`/`cleaning-runs`/stateDir、以及会话工作区中嵌套的仓库源码/fixture/examples 目录；保留 `outputs`/`exports`/`results` 等产出目录，按 mtime 选最新非空文件），`CleaningManager` 新增 `autoSource` 与 `source.kind='auto'`（`auto:true`、`format`）；无产出文件时回退同源 demo 默认源；支持手动绑定 CSV / JSONL / NDJSON / JSON / Parquet 路径或粘贴 CSV 覆盖（`source.kind='file'|'pasted'`），「恢复自动/默认源」清除手动覆盖后重新按最新产出→同源默认解析。
- **多格式只读列识别与确认清洗**：CSV 沿用只读表头/数值列识别；JSONL/NDJSON/JSON 由 TS 只读解析列、数值列与行数；Parquet 由只读 Python 元数据检查（`pyarrow.parquet.ParquetFile` schema/行数/首批样本，不写文件、不执行清洗；未安装 `pyarrow` 时返回可操作 `readError`/`sourceHint`，确认返回 `409 SOURCE_UNREADABLE`，不崩溃），`pyarrow` 为可选依赖（Python 核心 1.0.4 原有 extra）；绑定/打开仅只读审计识别列，不自动清洗；用户点击「确认并清洗」后 Python 核心 1.0.4 `clean` + `validate --baseline` 读取所选 CSV/JSONL/Parquet，派生输出写入 `stateDir/cleaning-runs/<runId>/`，清洗前后输入/配置 SHA-256 校验一致，`trace.json` 记录 `source`（含 `auto/format`）与 `configBeforeSha256`。
- **真实隔离 DSH Web UAT（最终构建，main/float errors 0）**：内嵌「数据面板」`shell=main=page: 280,76 1153×652`、`fit=video: 280,78 1153×649`、`shellChildren=['dsh-sd-dashboard-main']`、`cleanerCount=0`、`buttons=0`、`cleaningRequests=[]`、`data-video-count=7`、`videoState=playing`、`objectFit=contain`；`ended` 后随机瞬时切到 `dashboard-07.mp4`、`transitionDuration=0s`；截图 `tmp/uat-0318/embedded-video-only.png`、`embedded-video-after-switch.png`。DSH 启动的悬浮窗真实页 `v0.3.18`、左侧数据源 `sample_raw.csv` 同源默认（30 行 / `value,cost_ms`）、12 卡 / 6 KPI / 66 项详情 / 2 折线图、默认详情浏览器打开，截图 `tmp/uat-0318/floating-dsh-default.png`。独立悬浮窗真实工作区 `tmp/uat-workspace-0318`（`outputs/older.csv`、`records.jsonl`、`latest.parquet`）自动绑定最新 `latest.parquet`（`source.kind=auto`、`format=parquet`、4 行、列 `sim_id,step,amount,latency`、可用数值列 `amount,latency`、打开零清洗）；UI 点击「确认并清洗」生成 `clean-20261227110823-fb5893`（4 行 → 4 行、填充 1、截断 1、输入 SHA 不变、`trace.source.kind=auto`、`trace.input.unchanged=true`），截图 `floating-auto-parquet.png`、`floating-auto-parquet-confirmed.png`；另实测手动绑定 `outputs/records.jsonl` 成功识别并在显式确认后清洗（4 行 → 4 行、填充 1、截断 1、`trace.source.kind=file`），Python 核心 1.0.4 未改。
- **测试与真实对比**：TS **278/278**（9 文件；`cleaning.test.ts` 新增自动选择最新输出/JSONL 列识别/仓库 fixture 排除、Parquet 只读检查、缺 pyarrow 可操作提示 3 项；`client.test.ts` 改为内嵌纯视频/无清洗面板/无清洗请求断言）；Python **96/96**；三套 `tsc --noEmit`、`node --check client.js`、`audit --check` **21/21**、`sync-dashboard --check` 通过。浮窗交互（`bench/interaction-0.3.18.json`，Chrome headless/CDP 7 轮中位、1200×800@1.5、真实 0.3.18 最终回环服务）：冷导航 **52 → 46 ms**、DOM **1426 不变**、12 卡 / 66 项 / 6 KPI / charts（donut 1、treemap 4、line 2、bubble 1、cmp 6）不变、筛选 0.9 / 固定 2.5 / 搜索 0.4 / 排序 0.8 / 主题 0.1 / 离线基准折叠 1.7 / 键盘 9.9 / 恢复详情 5.3 ms（节点变化 0、关闭/恢复均 true）/ `POST /api/refresh` 5.7 ms、0 错误。加载/内存（`bench/results-load-0.3.18.json`，21 个新 Node 进程交错 A/B，0.3.16 包 vs 0.3.18 最终构建）：import **42.01 → 53.51 ms**（同机波动，如实记录）、create **3.56 → 3.65 ms**、import 堆增量 **3,313,544 → 3,264,752 B**、RSS 增量 **6,225,920 → 6,176,768 B**、导出 74 / 工具 4 不变。包体（`bench/package-stats-0.3.18.json`，本地 pack 统计）：**46 文件、约 80.4 MB（本地 pack 实测，详见 `bench/package-stats-0.3.18.json`）**（uncompressed 约 81.9 MB；PNG 7,741,467 B；JS 约 470.7 KB；lib 约 465.1 KB；client 80,765 B），无新增运行时依赖（仍仅 `yaml@2.9.1`）；Python 核心 1.0.4、只读复述/审计/不自动改数、旧入口/旧 tag、demo 输出（填充缺失 1、截断异常 1、样本数 30）与既有视频/悬浮窗/详情/任务面板叠加功能不回退。

## 0.3.15：双面板同步「数据清洗规则面板」（历史版本，已发布 npm 0.3.15）

- **版本顺延说明**：用户本轮表述“升级到 0.3.14”，但 npm `dsh-scidata-plugin@0.3.14` 上一轮已经发布占用，按版本顺延规则本轮实际发布 **0.3.15**。
- **两个面板左侧都新增「数据清洗规则面板」**：DSH 顶部「数据面板」内嵌页左侧 + 系统级独立悬浮窗面板左侧均新增同一套只读交互规则控件：规则预置选择/命名保存/删除、目标列多选（`value` / `cost_ms`）、缺失值填充策略（`median` / `mean` / `ffill` / `bfill` / `constant` + 常数填充值）、异常值处理方法（`iqr` + `iqrK`、`mad` + `madK`、`zscore` + `zscoreK`、`percentile` + `percentileLow/High`）、恢复默认与主按钮「确认并清洗」。
- **默认规则与对话调用同源一致**：内置默认规则直接取自 `configs/demo.yaml`（对话 `scidata_demo` / `scidata_run` 默认配置），缺失项按 Python 核心 1.0.4 `PipelineConfig` 默认补齐并记录配置 SHA-256；两侧面板都从同一 detached loopback 服务读取同一 `defaults/defaultsSource/availableColumns/presets/draft/lastRun`，不存在两套默认值。
- **保存与跨面板复用**：用户可将当前规则命名保存为自定义预置（同名更新、可删除、内置默认不可删），预置持久化在 `stateDir/cleaning-state.json`；内嵌面板与独立悬浮窗打开/刷新即读取同一份预置，SSE `cleaning` 事件 + 轮询让两侧规则草稿与确认结果保持同步。
- **只有明确点击「确认并清洗」才执行清洗**：打开面板、加载默认规则/列/预置/历史、修改草稿均只读，不触发清洗；仅 `POST /api/cleaning/confirm` 才调用既有 Python 核心 1.0.4 CLI（`python -m scidata_pipeline clean --config <派生 config>`，随后 `validate` 生成质量门禁报告）。原始样本 CSV 与原始配置只读取并做清洗前后 SHA-256 比对（不一致即报错中止，不改原始文件）；派生 cleaned.csv / summary / manifest / validation / trace.json 写入独立 `cleaning-runs/<runId>/` 目录并保留 20 条历史，trace 记录 `triggeredBy: "explicit-confirm"`、规则快照、输入/配置哈希、产物路径，可复现可追溯。
- **结果刷新**：确认成功后悬浮窗的只读快照切到已确认清洗派生审计结果并广播 `update` + `cleaning`，内嵌面板与悬浮窗同步刷新；悬浮窗手动刷新优先重读上次已确认 run 产物，无确认 run 才回退原始只读 baseline audit；重启服务只恢复上次已确认 run 的派生结果，不会自动清洗。
- **其余全部不变**：只读复述/审计/验证/可视化定位、普通对话不显式调用不自动清洗、不隐式修改原始文件、Python 核心 1.0.4（Python 代码未改）、旧入口/旧 tag、demo 输出（填充缺失 1、截断异常 1、样本数 30）、视频展示与底部任务面板叠加几何锁、右侧逐项详情浏览器、系统悬浮窗拖动/缩放/停靠/置顶/最大化/折叠/记忆/关闭主窗仍运行等能力均保持。

## 0.3.16：修复内嵌数据面板样式/视频与规则面板数据源绑定（历史版本，已发布 npm 0.3.16）

- **内嵌「数据面板」恢复可视化与视频背景**：真实 DSH 热更新会保留旧 `<style id="dsh-sd-styles">`，0.3.15 的 `ensureStyles()` 只在 id 不存在时注入，导致新增的 `dashboard-shell/main/cleaner` CSS 缺失、内嵌页退化为裸文本且视频背景样式丢失（独立悬浮窗独立加载 CSS 所以正常）。`STYLES_VERSION` 改为 `0.3.16`，旧 style 存在时比对 `data-version` 与内容并刷新；`.dsh-sd-cleaner` 补 `box-sizing: border-box; min-height: 0`。内嵌页恢复“左侧规则面板 + 视频背景 + 右侧数据卡片/详情”，视频保持清晰完整、四边窄羽化、无明显空隙、播完随机瞬时切换，任务面板叠加时视频剖面大小/位置不变。
- **修复规则面板数据源/列识别与绑定**：真实 DSH 插件进程 `projectRoot` 是 profile 目录（无 `configs/demo.yaml` / `examples/sample_raw.csv`），导致列/行数读取为空并误报“未发现可用数值列 / 数据不可用”。新增共享 `projectRoot` 解析器（`src/scidata/projectRoot.ts`）接入工具、悬浮窗 host/command/server，按会话 workspace 定位真实仓库；`CleaningManager` 新增 `workspaceDir`/`setWorkspace` 与 `sourceOverride`：支持同源默认 demo 源、当前 CSV 路径（只读校验）、粘贴 CSV（写入 `<stateDir>/cleaning-sources/pasted-*.csv` 派生副本，不改原始文件），绑定后自动识别数值列并规范化草稿；缺文件/无表头/无数值列时给出可操作 `sourceHint`。内嵌面板与独立悬浮窗均新增数据源区（文件名/行数、路径输入+绑定、粘贴 CSV、恢复默认源）。
- **只读与显式确认不变**：新增 `POST /api/cleaning/source` 与 `/api/cleaning/workspace` 仅做只读绑定，不调用 Python、不清洗；仍只有打开面板、调节规则并点击「确认并清洗」才执行 Python 核心 1.0.4 `clean` + `validate`；普通对话未显式调用或面板未确认不清洗，原始输入/配置只读且清洗前后 SHA-256 校验，结果/历史/`trace.json`（额外记录 `source` 与 `configBeforeSha256`）可追溯；Python 核心 1.0.4、只读原则、旧入口/旧 tag、demo 输出（填充缺失 1、截断异常 1、样本数 30）与既有面板/悬浮窗/视频/详情功能不回退。
- **真实验证**：隔离 DSH Web 全流程 UAT 通过（main/float 0 errors）：内嵌默认源 30 行 / `value,cost_ms`；路径绑定 `saved-new.csv` 识别 `amount,latency` / 3 行且未清洗；粘贴 CSV 绑定派生副本 3 行 / `value,cost_ms` 且未清洗；内嵌确认 `constant 7 + percentile 5–95`（30 行/填充 1/截断 4/PASS），悬浮窗确认 `ffill + zscore k=3`（30 行/填充 1/截断 1/PASS），两侧 SSE 同步、输入 SHA 前后一致。TS **275/275**（9 文件）、Python **96/96**、三套 `tsc --noEmit`、`node --check client.js`、`audit --check` 21/21、`sync-dashboard --check` 通过。真实对比：`bench/interaction-0.3.16.json` 冷导航 53→52 ms、DOM 1416→1426（+10 数据源控件）、12 卡/66 项/6 KPI/charts 不变、0 错误；`bench/results-load-0.3.16.json`（21 进程交错 A/B）import 43.75→43.80 ms、create 3.63→3.39 ms、import 堆增量 3,255,912→3,317,592 B、RSS 增量 6,184,960→6,332,416 B，导出 74/工具 4 不变；`bench/package-stats-0.3.16.json` 46 文件、tarball 约 80.4 MB（精确字节见 `bench/package-stats-0.3.16.json` 与发布回执），无新增依赖（仍仅 `yaml@2.9.1`）。真实截图见 `tmp/uat-cleaning-0316/`（`embedded-01-default.png`、`embedded-02-bound-path.png`、`embedded-03-confirmed.png`、`embedded-04-synced-after-floating-confirm.png`、`floating-01-synced-from-embedded.png`、`floating-02-pasted-bound.png`、`floating-03-confirmed.png`）。

## 0.3.14：插件市场展示页与卡片优化（历史版本，已发布 npm 0.3.14）

- **简介精简为两三行**：`package.json` description、`locale/en.json` 与 `locale/zh.json` 的 `meta.description`、社区市场条目 `description.en/zh` 统一改为核心定位简介（中文约 2 行、英文约 3 行）：只读审计插件，按显式配置清洗并校验 CSV，提供可复现摘要、质量/漂移门禁、实时数据面板与系统级悬浮窗；只复述、审计、验证与可视化，不自动改数；Python 核心 1.0.4。不再在简介里堆叠历史版本细节（历史细节保留在下方各版本章节与 CHANGELOG）。
- **简介下展示代表性截图**：之前 `screenshots.json` 声明了 17 张图片，超过社区市场 `probe-screenshots.mjs` 的 1–8 张上限被判定为无效声明并回退到 README 抽取，且 dsh-market 客户端最多展示 6 张；0.3.14 改为 6 张此前 0.3.13 已发布的代表性真实截图（顺序：真实原生悬浮窗、深色数据面板视频页、浅色悬浮窗、浅色数据面板视频页、底部任务面板叠加、逐项详情恢复）。README 顶部在简介后直接展示同一组 6 张截图。
- **元数据与原则**：版本号 `0.3.14`（`package.json`、`src/version.ts`、`lib/floating-app.js` 等），运行时依赖仍仅 `yaml@2.9.1`；只读复述/审计/验证/可视化定位、不自动改数、Python 核心 1.0.4（Python 代码未改）、旧入口/旧 tag/demo 输出（填充缺失 1、截断异常 1、样本数 30）、现有界面与交互全部不变。
- **真实对比与验证（0.3.13 → 0.3.14，无功能代码变更）**：`bench/interaction-0.3.14.json` 冷导航中位 60→47 ms（浮窗 JS/CSS 未改，同机波动）、DOM 1340 不变、12 卡 / 66 项 / 6 KPI / 图表（donut 1、treemap 4、line 2、bubble 1、cmp 6）不变、筛选 0.9 / 固定 2.5 / 搜索 0.3 / 排序 0.7 / 主题 0.1 / 离线基准折叠 1.4 / 键盘 9.8 / 恢复详情 4.5（节点变化 0，关闭/恢复均 true）/ refresh 8.8 ms、0 错误；`bench/results-load-0.3.14.json`（15 进程交错 A/B，0.3.13 registry 包 vs 0.3.14 包）：import 43.01→43.11 ms、create 3.60→3.64 ms、import 堆增量 3,261,720→3,271,256 B、import RSS 增量 6,447,104→6,299,648 B，导出 74 / 工具 4 不变；`bench/package-stats-0.3.14.json`：**46 文件约 80.4 MB**（uncompressed 约 81.7 MB；PNG 7,741,467 B；JS 359,197 B；lib 280,078 B；client 79,119 B；精确字节见 `bench/package-stats-0.3.14.json`），无新增依赖。TS **260/260**（8 文件，新增 `tests/market.test.ts` 3 项）、Python **96/96**、三套 `tsc --noEmit`、`node --check client.js`、`audit --check` **21/21**、`sync-dashboard --check` 通过；真实页面截图（dsh-market 卡片/详情）与回执见发布记录。

## 0.3.13：数据面板多视频播放列表（历史版本，已发布 npm 0.3.13）

- **素材替换**：删除 `floating/media/dashboard-loop.mp4`；新增 7 段由用户提供源视频转码的 1920×1080 H.264 High（yuv420p、无音轨、faststart）随包视频：`dashboard-01.mp4` 4,421,495 B / 20.000s / 30fps、`dashboard-02.mp4` 28,057,621 B / 56.917s / 24fps、`dashboard-03.mp4` 5,358,867 B / 18.067s / 30fps、`dashboard-04.mp4` 3,637,358 B / 20.033s / 30fps、`dashboard-05.mp4` 9,775,622 B / 29.800s / 30fps、`dashboard-06.mp4` 7,952,567 B / 19.800s / 30fps、`dashboard-07.mp4` 13,011,613 B / 35.500s / 30fps，合计 **72,215,143 B**；每段 SHA-256 记录在 `bench/video-0.3.13.json`。转码使用 `libx264 -preset slow -crf 25 -tune animation -profile:v high -pix_fmt yuv420p -an -movflags +faststart` + `scale=1920:1080:flags=lanczos,setsar=1`（`33333.mp4` 保留源 24fps，其余 30fps）；`dashboard-02.mp4` 重新 remux 移除了 tmcd 数据轨。
- **多视频随机切换（只改播放逻辑）**：`client.js` 初始播放 `dashboard-01.mp4`（带静态 7 段兜底列表，同时异步 `GET /api/media` 刷新权威列表，2.5s 超时且失败不影响播放）；`<video>` 移除 `loop`，`onEnded` 调用 `pickDashboardNextVideo` 从存活列表排除当前与失败项后随机选一段并 `load()/play()`，只剩一段时从头重播；`onError` 标记失败并跳到下一段可用视频；全部失败才进入 0.3.5 的纯 CSS 降级背景（3 orbs + grid，无按钮）；未添加任何 CSS 过渡/动画，切换为瞬时。`data-video-count` 输出当前列表数量（7）。
- **服务端**：`host.ts` 改为传 `--media-dir`；`server.ts` 新增 `mediaDir`/白名单 `.mp4` 枚举与 `/api/media`（`{ok, version, count, media:[{name,url,bytes}]}`）、静态 `/media/<name>.mp4`（Range 206 / HEAD / CORS / 416 / 目录穿越 404）、旧 `/media/dashboard.mp4` 别名指向首个内置视频（或显式 legacy `mediaFile`），`/api/health` 增加 `mediaCount` 与 `mediaAvailable`；仍只读，无写入/改数路径。
- **隔离 DSH Web 0.3.13 真实验证（DSH 0.3.0-rc.5 web :3082，`DSH_HOME=tmp/dsh-home-036`，Chrome headless CDP，最终 66 项构建）**：桌面 1440×900@1.5 视频 UAT **38/38**：`mountMs=45`、`videoReadyMs=1137`、初始 `dashboard-01.mp4`、`data-video-count=7`、`loop=false`、`transitionDuration=0s`、`buttons=0`、`objectFit=contain`，单层四边 linear-gradient mask 羽化 **16.952px**，stage `280,76 1153×652`、fit/video `280,78 1153×649`（左右 0 / 上下 2px，与 0.3.12 一致），`/api/media` 返回 7 个文件，health `version=0.3.13 / mediaAvailable=true / mediaCount=7`；真实把当前视频 seek 到 `duration−0.25` 播到结束后观察到**自动随机切换**（01→06，`switchWaitMs=630ms`，`state=playing`、`readyState=4`、`videos=1`、四矩形不变、无过渡）；深色 **21/21**（`rgb(21,21,23)`）、浅色 **21/21**（`rgb(255,255,255)`）、移动端 390×844@2 **21/21**（stage `0,76 383×596`、fit/video `0,266 383×215`、羽化 10px、无横向溢出），三套均含 `playlistCountSeven/initialClip01/noLoop/noCssTransition`。
- **任务面板叠加几何不变**：展开后 `viewArea` 高度 `652→512`、`composerSeat` `172→312`、`taskPanel` `36→176`，page/stage/fit/video 四矩形全部不变，`elementFromPoint` 命中任务面板；媒体目录临时移走（404）→ `state=fallback`、无 video/stage、3 orbs + grid、`buttons=0`、health `mediaAvailable=false / mediaCount=0 / mediaStatus=404`，恢复目录后 `mediaAvailable=true / mediaCount=7`。
- **真实桌面 DSH（Electron 44.11.5，真实 profile）真机验证（最终 66 项构建）**：部署最终 0.3.13 构建到 `C:\Users\admin\.dsh\profiles\desktop\node_modules\dsh-scidata-plugin` 并启动 DeepSeek Harness，主窗 PID 3844（hwnd 1641640，物理 `309,149 1941×1243`@150%）；回环服务 PID 7796 / port 57951（health `version=0.3.13`，启动参数含 `--media-dir`）+ 原生浮窗 PID 15688（hwnd 855654，1800×1200@150%，`firstPaintMs=788`、`navToReadyMs=782.88`）；真实深色「数据面板」最终截图 `final-main-initial.png`（首段 dashboard-01 紫底蓝发 Q 版角色）与 `final-01-video-page.png`（播完后自动切到深蓝星空蓝发少女与鲸鱼片段）均为清晰满幅、边缘窄羽化融入纯深色底、无大空隙/脏边/光斑/硬框/按钮；浮窗最终截图 `final-float-initial.png` 与 `final-04-reopened-float.png` 显示 v0.3.13 / 6 KPI / 12 卡 / 双折线图 / **66 项详情默认打开并固定**；真实浮窗点击右上角 × 后 `hidden=true` 且窗口不可见，再点 DSH 顶部「数据面板」标签 → hwnd 855654 恢复 `hidden=false`、1800×1200 完整面板与 66 项详情（`final-04-reopened-float.png`）；真实主窗最小化瞬间采样 `mainIconic=True / floatingIconic=False / floatingWindowVisible=True` 且 1800×1200 PrintWindow 截图（`final-05-main-minimized-float.png`）；真实底部任务面板展开叠加截图（`final-06-task-overlay.png`）显示任务面板覆盖在上层、视频区域位置与尺寸不变。
- **既有功能回归**：隔离原生 WebView2（CDP 9333）详情浏览器 **12/12**（66/66 项、12 卡、DOM 1360、关闭/恢复保留固定项）、浅色 **6/6**；最终真实桌面浮窗为 v0.3.13、66/66 项、12 卡、双折线图；离线合成基准独立标注不回退。
- **真实对比（0.3.12 → 0.3.13，无合成）**：浮窗交互（`bench/interaction-0.3.13.json`，Chrome headless/CDP 7 轮中位、1200×800@1.5、真实 0.3.13 回环服务）：冷导航 → 12 卡 **39 → 60 ms**（浮窗 UI/JS 未改；最终审计项 60→66 使详情项 +6、CDP DOM 1298→1340 / 原生 DOM 1298→1360；测试时桌面有全屏游戏约占满 CPU，7 轮样本 294/74/62/53/52/60/52 ms，中位 60 ms，较 0.3.12 同机 39 ms 为实测负向，已最小化后台窗口后复测并如实记录）、**DOM 1340（CDP）/ 1360（原生）**、12 卡 / **66 项** / 6 KPI / charts（donut 1、treemap 4、line 2、bubble 1、cmp 6）不变；筛选 1.4 ms、固定 3.2 ms、搜索 0.4 ms、排序 1.1 ms、主题 0.1 ms、离线基准折叠 1.7 ms、键盘 13.2 ms、恢复详情 7.5 ms、`POST /api/refresh` 10.8 ms、0 错误。加载/内存（`bench/results-load-0.3.13.json`，同路径依赖、交错 A/B、15 个新 Node 进程中位，0.3.12 registry 包 vs 0.3.13 provisional 包）：import **55.69 → 57.14 ms**、create **4.34 → 4.40 ms**、import 堆增量 **3,239,792 → 3,247,624 B**（+7,832 B）、import RSS 增量 **7,999,488 → 8,802,304 B**（+802,816 B / +10.04%）；导出 74 / 工具 4 不变。包体（`bench/package-stats-0.3.13.json`）：**46 文件、约 80.4 MB**（精确字节见 JSON；其中 7 段 mp4 合计 **72,215,143 B**，全部 PNG 资产 **7,741,467 B**，无新增依赖，运行时仍仅 `yaml@2.9.1`）。
- **测试与边界**：TS **257/257**（7 文件；client 36、floating 38）、Python **96/96**、三套 `tsc --noEmit` 全绿、`node --check client.js`、`audit --check` **21/21**、`sync-dashboard --check` 通过；`bench/video-0.3.13.json`、`interaction-0.3.13.json`、`results-load-0.3.13.json`、`package-stats-0.3.13.json`、`audit-0.3.13.json`、`dashboard-data-0.3.13.json` 全部为真实产物；demo 输出不变（填充缺失 1、截断异常 1、样本数 30）。Python 核心保持 **1.0.4**，默认清洗语义、旧入口/旧 tag 不变；只读审计、不自动改数；0.3.4–0.3.12 的浮窗、详情浏览器、恢复与既有交互不回退。合并 main 后立即发布 npm 0.3.13 并同步 awesome-dsh-plugin#25119 / 社区索引。

![0.3.13 系统级独立悬浮窗真实原生截图（Win32 PrintWindow，1800×1200@150%）：真实桌面 DSH 0.3.13 拉起，v0.3.13，12 卡 / 6 KPI / 66 项，双折线图完整，逐项详情浏览器默认打开并固定](assets/screenshot-13-floating-window.png)

![0.3.13 真实 WebView2 浅色主题：66 项详情浏览器打开、固定项保留，页脚 Python 1.0.4 / 插件 0.3.13](assets/screenshot-14-floating-light.png)

![0.3.13 隔离 DSH Web 深色「数据面板」视频页：新播放列表首段 dashboard-01 清晰 16:9 满幅铺满舞台，仅最外缘窄羽化融入深色面板背景，无大空隙/硬框/光斑/按钮](assets/screenshot-15-dashboard-video.png)

![0.3.13 浅色主题 DSH 数据面板视频页：新播放列表视频满幅清晰（1153×649，左右 0px、上下各 2px），四边 16.952px 窄羽化渐隐到白底](assets/screenshot-16-dashboard-video-light.png)

![0.3.13 移动端 390×844@2 数据面板视频页：新播放列表视频 383×215 满宽居中（左右 0px），四边 10px 窄羽化渐隐到背景，无横向溢出](assets/screenshot-17-dashboard-video-mobile.png)

![0.3.13 视频缺失时的纯 CSS 优雅降级背景（隔离 profile 媒体移走 / 404：无 video、无 stage，3 orbs + grid，无按钮）](assets/screenshot-18-dashboard-video-fallback.png)

![0.3.13 逐项详情浏览器关闭后：右侧边缘「逐项详情 66」竖排恢复胶囊（真实 WebView2 指针点击 × 后）](assets/screenshot-19-inspector-closed.png)

![0.3.13 点击右侧恢复胶囊后逐项详情浏览器完整恢复，固定项与详情逐字保留](assets/screenshot-20-inspector-reopened.png)

![0.3.13 底部任务面板展开叠加：视频区位置/尺寸/剖面不变（page/stage 280,76 1153×652，fit/video 280,78 1153×649），任务面板在上层显示](assets/screenshot-21-task-overlay.png)


## 0.3.12：数据面板视频满幅铺满面板主区域（历史版本，已发布 npm 0.3.12）

- **根因**：0.3.11 的单层视频 + 四边线性羽化方向正确，但 `.dsh-sd-video-fit` 仍是 `width: min(90cqw, 160cqh); height: min(90cqh, 50.625cqw)`（`@supports not (width: 1cqw)` 回退为 `inset: 5%; width: 90%; height: 90%`），相当于在舞台四周固定留出 5% 空白；1440×900 实测 stage `280,76 1153×652`，fit/video 仅 `338,110 1038×584`（左右各空约 58px、上下各空约 34px），真实桌面截图看起来像一个小框悬在面板中间。**修复（只改这个适配盒尺寸与对应测试）**：`.dsh-sd-video-fit` 改为 `width: min(100cqw, 177.778cqh); height: min(100cqh, 56.25cqw); max-width: 100%; max-height: 100%; aspect-ratio: 16 / 9`；无容器查询回退改为 `inset: 0; margin: auto; transform: none; width: 100%; height: 100%`。其余视频 CSS/逻辑（单层 `<video>`、`object-fit: contain`、两条 `linear-gradient` + `mask-composite: intersect`、羽化 18px/clamp(10px, 2.6cqmin, 24px)、主题 token 背景、无 ambient/暗角/光斑/硬框/圆角/按钮、仅视频缺失时渲染 fallback、0.3.7 layout-lock）全部不动。
- **隔离 DSH Web 0.3.12 真实验证（DSH 0.3.0-rc.5 web :3082，`DSH_HOME=tmp/dsh-home-036`，Chrome headless CDP）**：桌面 1440×900@1.5 浅色 `mountMs=67`、`videoReadyMs=226`、`state=playing`、`videos=1`、`buttons=0`、`objectFit=contain`；stage `280,76 1153×652`，**fit=video `280,78 1153×649`**——左右空隙 **0px**、上下各 2px，宽度占满 **100%**、高度 **99.54%**（0.3.11 为 1038×584，宽 90.0% / 高 89.6%），16:9 比例 `1.7778` 不变；`pageBg=bodyBg=rgb(255,255,255)`，computed mask 两条 linear-gradient、羽化 **16.952px**、`maskComposite=intersect, intersect`，`fallbackPresent=false / orbCount=0 / gridPresent=false`，**26/26 检查 true**（新增 `fullBleedFit`）。深色 **17/17**（`rgb(21,21,23)`、fit `280,78 1153×649`、gap x0/y2、羽化 16.952px）；浅色 **17/17**（`rgb(255,255,255)`、同几何）；移动端 390×844@2 **17/17**（stage `0,76 383×596`，fit/video `0,266 383×215`，左右 **0px**、宽度 100%（0.3.11 为 345px、左右各 19px），竖屏完整 16:9 上下留白 191px 属完整不裁切必然，羽化 **10px**、无横向溢出）。
- **任务面板叠加几何不变**：展开后 `viewArea` 高度 `652→512`、`composerSeat` `172→312`、`taskPanel` `36→176`，而 page/stage/fit/video 四矩形仍为 `280,76 1153×652` 与 `280,78 1153×649`，`elementFromPoint(854,600)` 命中 `SPAN.DXuOLW_progress`（任务面板叠加在上层）。媒体临时移走（404）→ `state=fallback`、无 video/stage、`fallbackPresent=true`、`orbs=3`、`grid=true`、`buttons=0`、health `version=0.3.12 / mediaAvailable=false / mediaStatus=404`，测试后恢复。
- **真实桌面 DSH（Electron 44.11.5，真实 profile）真机验证**：部署 0.3.12 构建到 `C:\Users\admin\.dsh\profiles\desktop\node_modules\dsh-scidata-plugin` 并重启 DeepSeek Harness，主窗 PID 31852（hwnd 3736928，物理 `309,149 1941×1243`@150%）；点击顶部「数据面板」物理坐标 `(990,290)` → 回环服务 PID 17220 / port 58613（health `version=0.3.12 / mediaAvailable=true`）+ 原生窗 PID 29588（hwnd 1181030，1800×1200@150%，`firstPaintMs=292`、`navToReadyMs=288.63`）；真实 1941×1243 截图为满幅清晰视频，紧贴顶部标签栏下方与侧边栏右侧，左右 0 大空隙、仅最外缘窄羽化融入纯深色底，无宽黑边/灰晕/暗角/放大光斑/双层框、无按钮；浮窗 v0.3.12 6 KPI / 12 卡 / 双折线图 / **60 项逐项详情打开并固定**（snapshot 含完整 sample series）；最小化主窗后浮窗仍可见存活（`mainIconic=True / floatingWindowVisible=True / floatingProcessAlive=True / hidden=False`），随后恢复主窗。
- **既有功能回归（代码未改）**：隔离原生 WebView2（CDP 9333）详情浏览器默认显示、× 关闭 → 「逐项详情 60」恢复胶囊 → 重开保留 pinned 与详情 **12/12**；浅色 **6/6**；v0.3.12 截图均来自真实 60 项数据。
- **真实对比（0.3.11 → 0.3.12，无合成）**：浮窗交互（`bench/interaction-0.3.12.json`，Chrome headless/CDP 7 轮中位、1200×800@1.5、真实 0.3.12 回环服务）：冷导航 → 12 卡 **44 → 39 ms**、**DOM 1298 不变**、12 卡 / 60 项 / 6 KPI / charts（donut 1、treemap 4、line 2、bubble 1、cmp 6）不变；筛选 0.8 ms、固定 2.4 ms、搜索 0.4 ms、排序 0.6 ms、主题 0.1 ms、离线基准折叠 1.4 ms、键盘 8.7 ms、恢复详情 3.5 ms、`POST /api/refresh` 7.9 ms、0 错误（浮窗 JS/DOM 未改，毫秒级为同机波动）。加载/内存（`bench/results-load-0.3.12.json`，同路径依赖、交错 A/B、15 个新 Node 进程中位，0.3.11 最终 registry 包 vs 0.3.12 包）：import **49.30 → 48.92 ms**（−0.38 ms）、create **3.41 → 3.29 ms**（−0.12 ms）、import 堆增量 **3,247,616 → 3,242,744 B**（−4,872 B / −4.8 KiB）、import RSS 增量 **6,070,272 → 6,090,752 B**（+20,480 B / +0.34%）；导出 74 / 工具 4 不变。包体（`bench/package-stats-0.3.12.json`）：**40 文件、约 11.33 MB**（精确字节见 JSON；全部 PNG 资产合计 **8,151,532 B**（含 9 张 0.3.12 真实截图，已无损压缩），0.3.11 为 7,899,662 B；无新增依赖，仍仅 `yaml@2.9.1`）。
- **测试与边界**：TS **255/255**（7 文件；client 34、floating 38，新增 `width: min(100cqw, 177.778cqh)` / `height: min(100cqh, 56.25cqw)` / fallback 100% 与旧 90%/5%/90cqw 排除断言）、Python **96/96**、三套 `tsc --noEmit` 全绿、`node --check client.js`、`audit --check` **15/15**、`sync-dashboard --check` 通过；`bench/video-0.3.12.json`、`interaction-0.3.12.json`、`results-load-0.3.12.json`、`package-stats-0.3.12.json`、`audit-0.3.12.json`、`dashboard-data-0.3.12.json` 全部为真实产物。Python 核心保持 **1.0.4**、默认清洗语义与旧入口/旧 tag/demo 输出（填充缺失 1、截断异常 1、样本数 30）不变；只读审计、不自动改数；0.3.4–0.3.11 的浮窗、详情浏览器、恢复与既有交互不回退。合并 main 后立即发布 npm 0.3.12 并同步 awesome-dsh-plugin#25119 / 社区索引。

![0.3.12 系统级独立悬浮窗真实原生截图（Win32 PrintWindow，1800×1200@150%）：真实桌面 DSH 0.3.12 拉起，v0.3.12，12 卡 / 6 KPI / 60 项，双折线图完整，逐项详情浏览器默认打开并固定](assets/screenshot-13-floating-window.png)

![0.3.12 真实 WebView2 浅色主题：60 项详情浏览器打开、固定项保留，页脚 Python 1.0.4 / 插件 0.3.12](assets/screenshot-14-floating-light.png)

![0.3.12 真实桌面 DeepSeek Harness（Electron 44.11.5）「数据面板」截图（Win32 PrintWindow 1941×1243@150%）：单层清晰 16:9 视频满幅铺满舞台，左右 0 空隙、紧贴标签栏与侧边栏，仅最外缘窄羽化融入深色面板背景，无大片黑/灰空隙、无宽晕边、暗角、放大光斑、硬框、双层框、无按钮](assets/screenshot-15-dashboard-video.png)

![0.3.12 浅色主题 DSH 数据面板视频页（pageBg=bodyBg=rgb(255,255,255)，清晰视频 1153×649 满幅，左右 0px、上下各 2px，四边 16.952px 窄羽化渐隐到白底）](assets/screenshot-16-dashboard-video-light.png)

![0.3.12 移动端 390×844@2 数据面板视频页：白底面板，清晰视频 383×215 满宽居中（左右 0px），四边 10px 窄羽化渐隐到背景，无横向溢出](assets/screenshot-17-dashboard-video-mobile.png)

![0.3.12 视频缺失时的纯 CSS 优雅降级背景（隔离 profile 媒体移走 / 404：无 video、无 stage，3 orbs + grid，无按钮）](assets/screenshot-18-dashboard-video-fallback.png)

![0.3.12 逐项详情浏览器关闭后：右侧边缘「逐项详情 60」竖排恢复胶囊（真实 WebView2 指针点击 × 后）](assets/screenshot-19-inspector-closed.png)

![0.3.12 点击右侧恢复胶囊后逐项详情浏览器完整恢复，固定项与详情逐字保留](assets/screenshot-20-inspector-reopened.png)

![0.3.12 底部任务面板展开叠加：视频区位置/尺寸/剖面不变（page/stage 280,76 1153×652，fit/video 280,78 1153×649），任务面板在上层显示](assets/screenshot-21-task-overlay.png)


## 0.3.11：数据面板视频边缘羽化收窄到最外缘（历史版本，已发布 npm 0.3.11）

- **只改「数据面板」视频边缘过渡范围**：0.3.10 的单层清晰 16:9 视频 + 四边 linear-gradient 渐隐方向正确，但羽化宽度 `42px` / `clamp(20px, 6.5cqmin, 64px)` 偏宽（1440×900 实测 42.38px、移动端 24.895px），四周形成过宽的黑/白/灰晕边，清晰画面被挤小。0.3.11 只收窄这一个参数：`.dsh-sd-video-fit` 的 `--dsh-sd-video-feather` 改为 `18px`，`@supports (width: 1cqw)` 下改为 `clamp(10px, 2.6cqmin, 24px)`；其余视频 CSS/逻辑（单层 `<video>`、`object-fit: contain`、两条 `linear-gradient` + `mask-composite: intersect`、主题 token 背景、无 ambient/暗角/光斑/硬框/按钮、仅视频缺失时渲染 fallback、0.3.7 layout-lock）全部不动。
- **隔离 DSH Web 0.3.11 真实验证（DSH 0.3.0-rc.5 web :3082，`DSH_HOME=tmp/dsh-home-036`，Chrome headless CDP）**：桌面 1440×900@1.5 浅色 `mountMs=64`、`videoReadyMs=858`、`state=playing`、`videos=1`、`buttons=0`、`objectFit=contain`；page=stage `280,76 1153×652`，fit=video `338,110 1038×584`，`pageBg=bodyBg=rgb(255,255,255)`，computed mask 两条 linear-gradient（羽化 **16.952px**，0.3.10 为 42.38px）、`maskComposite=intersect, intersect`，`fallbackPresent=false / orbCount=0 / gridPresent=false`，**25/25 检查 true**（新增 `narrowEdgeFeather`）。深色主题 `mountMs=10 / videoReadyMs=177`、`rgb(21,21,23)`、羽化 16.952px、**16/16**；浅色 `11/177`、`rgb(255,255,255)`、16.952px、**16/16**；移动端 390×844@2 `2/2`、page/stage `0,76 383×596`、fit/video `19,277 345×194`、羽化 **10px**、无横向溢出、**16/16**。
- **任务面板叠加几何不变**：展开后 `viewArea` 高度 `652→512`、`composerSeat` `172→312`、`taskPanel` `36→176`，而 page/stage/fit/video 四矩形仍为 `280,76 1153×652` 与 `338,110 1038×584`，`elementFromPoint(854,600)` 命中 `SPAN.DXuOLW_progress`（任务面板叠加在上层）。媒体临时移走（404）→ `state=fallback`、无 video/stage、`fallbackPresent=true`、`orbs=3`、`grid=true`、`buttons=0`、health `version=0.3.11 / mediaAvailable=false / mediaStatus=404`，测试后恢复。
- **真实桌面 DSH（Electron 44.11.5，真实 profile）真机验证**：部署 0.3.11 最终构建并重启 DeepSeek Harness，点击顶部「数据面板」→ 回环服务 pid 22712 / port 54319（health `version=0.3.11 / mediaAvailable=true`）+ 原生窗 pid 31556（hwnd 4195566，1800×1200@150%，`firstPaintMs=192`、`navToReadyMs=187.87`）；真实 1941×1243 数据面板截图（Win32 PrintWindow）为单层清晰 16:9 视频，仅最外缘窄羽化融入纯深色底，无宽黑边/暗角/灰白晕边/放大光斑/双层框、无按钮；真实浮窗为 v0.3.11，6 KPI / 12 卡 / 双折线图 / **60 项逐项详情浏览器打开并固定**（snapshot 含完整 sample series）。最小化 DSH 主窗后浮窗仍可见存活（`mainIconic=True / floatingProcessAlive=True / hidden=False`），随后恢复主窗。
- **既有功能回归（代码未改）**：隔离原生 WebView2（CDP 9333）详情浏览器默认显示、× 关闭 → 「逐项详情 60」恢复胶囊 → 重开保留 pinned 与详情 **12/12**；浅色 **6/6**；v0.3.11 截图为最终 60 项数据。
- **真实对比（0.3.10 → 0.3.11，无合成）**：浮窗交互（`bench/interaction-0.3.11.json`，Chrome headless/CDP 7 轮中位、1200×800@1.5、真实 0.3.11 回环服务）：冷导航 → 12 卡 **45 → 44 ms**、**DOM 1298 不变**、12 卡 / 60 项 / 6 KPI / charts（donut 1、treemap 4、line 2、bubble 1、cmp 6）不变；筛选 1.1→1.1、固定 2.5→2.5、搜索 0.5→0.3、排序 0.7→0.6、主题 0.1→0.0、基准折叠 1.6→1.7、键盘 9.3→9.5、恢复详情 4.6→4.1、`POST /api/refresh` 5.7→6.4 ms（±1 ms 级同机波动，浮窗 JS/DOM 未改）、0 错误。加载/内存（`bench/results-load-0.3.11.json`，同路径依赖、交错 A/B、15 个新 Node 进程中位，0.3.10 最终包 vs 0.3.11 包）：import **45.05 → 45.25 ms**（+0.20 ms）、create **3.66 → 3.64 ms**（−0.02 ms）、import 堆增量 **3,243,944 → 3,228,760 B**（−15,184 B / −14.8 KiB）、import RSS 增量 **6,225,920 → 6,283,264 B**（+57,344 B / +0.92%）；导出 74 / 工具 4 不变。包体（`bench/package-stats-0.3.11.json`）：**40 文件、约 11.1 MB**（精确字节见 JSON；全部 PNG 资产合计 7,899,662 B（含 9 张 0.3.11 真实截图，已无损压缩），较 0.3.10 的 8,536,609 B 更小；无新增依赖，仍仅 `yaml@2.9.1`）。
- **测试与边界**：TS **255/255**（7 文件；client 34、floating 38，新增 `--dsh-sd-video-feather: 18px` / `clamp(10px, 2.6cqmin, 24px)` 与旧值排除断言）、Python **96/96**、三套 `tsc --noEmit` 全绿、`node --check client.js`、`audit --check` **15/15**、`sync-dashboard --check` 通过；`bench/video-0.3.11.json`、`interaction-0.3.11.json`、`results-load-0.3.11.json`、`package-stats-0.3.11.json`、`audit-0.3.11.json`、`dashboard-data-0.3.11.json` 全部为真实产物。Python 核心保持 **1.0.4**、默认清洗语义与旧入口/旧 tag/demo 输出（填充缺失 1、截断异常 1、样本数 30）不变；只读审计、不自动改数；0.3.4–0.3.10 的浮窗、详情浏览器、恢复与既有交互不回退。合并 main 后立即发布 npm 0.3.11 并同步 awesome-dsh-plugin#25119 / 社区索引。

![0.3.11 系统级独立悬浮窗真实原生截图（Win32 PrintWindow，1800×1200@150%）：真实桌面 DSH 0.3.11 拉起，v0.3.11，12 卡 / 6 KPI / 60 项，双折线图完整，逐项详情浏览器默认打开并固定](assets/screenshot-13-floating-window.png)

![0.3.11 真实 WebView2 浅色主题：60 项详情浏览器打开、固定项保留，页脚 Python 1.0.4 / 插件 0.3.11](assets/screenshot-14-floating-light.png)

![0.3.11 真实桌面 DeepSeek Harness（Electron 44.11.5）「数据面板」截图（Win32 PrintWindow 1941×1243@150%）：单层清晰 16:9 视频，仅最外缘窄羽化融入深色面板背景，无宽黑边/暗角/灰白晕边/放大光斑/硬边/双层框、无按钮](assets/screenshot-15-dashboard-video.png)

![0.3.11 浅色主题 DSH 数据面板视频页（pageBg=bodyBg=rgb(255,255,255)，清晰视频 1038×584 居中，四边 16.952px 窄羽化渐隐到白底）](assets/screenshot-16-dashboard-video-light.png)

![0.3.11 移动端 390×844@2 数据面板视频页：白底面板，清晰视频 345×194 居中，四边 10px 窄羽化渐隐到背景，无横向溢出](assets/screenshot-17-dashboard-video-mobile.png)

![0.3.11 视频缺失时的纯 CSS 优雅降级背景（隔离 profile 媒体移走 / 404：无 video、无 stage，3 orbs + grid，无按钮）](assets/screenshot-18-dashboard-video-fallback.png)

![0.3.11 逐项详情浏览器关闭后：右侧边缘「逐项详情 60」竖排恢复胶囊（真实 WebView2 指针点击 × 后）](assets/screenshot-19-inspector-closed.png)

![0.3.11 点击右侧恢复胶囊后逐项详情浏览器完整恢复，固定项与详情逐字保留](assets/screenshot-20-inspector-reopened.png)

![0.3.11 底部任务面板展开叠加：视频区位置/尺寸/剖面不变（page 280,76 1153×652，fit/video 338,110 1038×584），任务面板在上层显示](assets/screenshot-21-task-overlay.png)

## 0.3.10：数据面板视频单层四边渐隐修复（历史版本，已发布 npm 0.3.10）

- **根因（0.3.10 真机 UAT 定位到两层问题）**：① 0.3.9 的 `.dsh-sd-video-page` 背景是 `color-mix(in srgb, black 88%, var(--dsw-alias-bg-base, Canvas))`，浅色主题下仍是深炭色（`rgb(31,31,31)` 级别），所以白底页面里视频四周有一圈很重的黑框；同时还有第二个同源放大模糊的 `video.dsh-sd-video-ambient`、`.dsh-sd-video-stage::after` 径向/纵向暗角、前景 `radial-gradient` 椭圆羽化和 37.8px 圆角 `.dsh-sd-video-fit`，叠出双层框与右上角放大模糊光斑。② 即使前景视频正常播放，`DashboardVideoView` 仍**始终**在舞台后面渲染 `.dsh-sd-video-fallback`（3 个模糊 orb + 40px 网格），它从视频渐隐边缘透出来：浅色下是淡彩底，深色下就是明显的网格与光斑——这是 0.3.9 仍显得脏、有暗角/光斑的另一半根因。
- **修复（只动「数据面板」视频外观与对应测试）**：① `.dsh-sd-video-page` 背景改为 `var(--dsw-alias-bg-base, Canvas)`，与 DSH 主题面板底色完全一致（浅色 `rgb(255,255,255)`、深色 `rgb(21,21,23)`）；② 删除 `.dsh-sd-video-ambient` 的 CSS 与 `<video>` 节点、删除 `.dsh-sd-video-stage::after` 暗角层、删除 `radial-gradient` 前景 mask、`filter: blur(...)` 与圆角前景框；③ 舞台全幅透明无边框无阴影，单一清晰 16:9 `<video>` 居中 `object-fit: contain`；④ 四条边用两条 `linear-gradient` 线性羽化遮罩（`to right` / `to bottom`：`transparent 0 → black feather → black calc(100% - feather) → transparent 100%`，`-webkit-mask-composite: source-in` / `mask-composite: intersect`，`mask-repeat: no-repeat`），`feather = 42px`（支持容器单位时 `clamp(20px, 6.5cqmin, 64px)`，1440×900 下 42.38px、移动端 24.895px），边缘干净渐隐到面板背景色；⑤ `.dsh-sd-video-fallback` 改为 `videoSrc ? null : ...`，只在视频缺失（命令失败 / 404 / 解码失败）时渲染，清晰视频存在时页面只有单层内容；⑥ 0.3.7 的 layout-lock 完全保留，底部任务面板展开时视频区尺寸/位置/剖面不变。其余功能代码（浮窗、详情浏览器、标签联动、登录/URL 逻辑、降级逻辑）未动。
- **隔离 DSH Web 0.3.10 真实验证（DSH 0.3.0-rc.5 web :3082，`DSH_HOME=tmp/dsh-home-036`，Chrome headless CDP）**：桌面 1440×900@1.5 浅色点「数据面板」→ `mountMs=67`、`videoReadyMs=530`、`state=playing`、`readyState=4`、`objectFit=contain`、`videos=1`、`buttons=0`；page = stage `280,76 1153×652`，fit = video `338,110 1038×584`（精确 16:9，radius 0、无边框/阴影/背景），`pageBg = bodyBg = var(--dsw-alias-bg-base) = rgb(255,255,255)`，computed mask 为两条 linear-gradient（羽化 42.38px）、`mask-composite: intersect`，`fallbackPresent=false / orbCount=0 / gridPresent=false`，**24/24 检查 true**。深色主题（真实 UI 切换「外观→深色」）`mountMs=9`、`videoReadyMs=183`、`pageBg=bodyBg=token=rgb(21,21,23)`、15/15；浅色 `mountMs=12`、`videoReadyMs=187`、15/15；移动端 390×844@2 `mountMs=1`、`videoReadyMs=2`，page/stage `0,76 383×596`、fit/video `19,277 345×194`、羽化 24.895px、无横向溢出、15/15。任务面板展开：`viewArea` 高度 `652→512`、`composerSeat` `172→312`、`taskPanel` `36→176`，而 page/stage/fit/video 四个矩形全部保持 `280,76 1153×652` / `338,110 1038×584` 不变，`elementFromPoint(854,600)` 命中任务面板进度条。媒体临时移走（隔离 profile mp4 改名，404）→ `state=fallback`、`hasVideo=false`、`stagePresent=false`、`fallbackPresent=true`、`orbs=3`、`grid=true`、`buttons=0`、health `version=0.3.10 / mediaAvailable=false / mediaStatus=404`，测试后恢复。
- **真实桌面 DSH（Electron 44.11.5，真实 profile）真机验证**：部署 0.3.10 本地构建到真实 profile 并重启 DeepSeek Harness，点击顶部「数据面板」→ host 启动 0.3.10 回环服务 pid 5732 / port 52498（health `version=0.3.10 / mediaAvailable=true`）与原生窗 pid 17228（hwnd 3539956，1800×1200@150%，`firstPaintMs=201`、`navToReadyMs=194.83`）；真实深色「数据面板」截图（Win32 PrintWindow 1941×1243）为单层清晰 16:9 视频、四边平滑渐隐进纯深色面板底，无黑框/暗角/网格/光斑/放大模糊色块/硬双层框、无任何按钮；真实浮窗截图 v0.3.10，12 卡 / 6 KPI / 60 项详情浏览器打开并固定「行保留 / 丢弃」。最小化 DSH 主窗后浮窗仍可见存活（`mainIconic=True / floatingVisible=True / pid alive=True / hidden=False`），随后恢复主窗。
- **既有功能回归（未改代码）**：隔离 0.3.10 原生 WebView2（CDP 9333）详情浏览器默认显示、× 关闭 → 「逐项详情 60」恢复胶囊 → 重开保留 pinned 与详情，**12/12**；浅色 **6/6**；v0.3.10 原生窗截图 1800×1200。
- **真实性能 / 内存 / 包体对比（0.3.9 → 0.3.10，无合成）**：浮窗交互（`bench/interaction-0.3.10.json`，Chrome headless/CDP 7 轮中位、1200×800@1.5、真实 0.3.10 回环服务，测量时最小化真实窗与隔离窗）：冷导航 → 12 卡 **45 ms**（0.3.9 同脚本中位 44 ms，+1 ms 属同机波动，浮窗代码未改）、**DOM 1298 不变**、12 卡 / 60 项 / 6 KPI / charts 不变、筛选 1.1 ms、固定 2.5 ms、搜索 0.5 ms、排序 0.7 ms、主题 0.1 ms、键盘 9.3 ms、恢复详情 4.6 ms、`POST /api/refresh` 5.7 ms、0 错误。加载/内存（`bench/results-load-0.3.10.json`，同路径依赖、交错 A/B、15 个新 Node 进程中位，0.3.9 最终包 vs 0.3.10 包）：import **47.05 → 46.96 ms**（−0.09 ms）、create **3.85 → 3.75 ms**（−0.10 ms）、import 堆增量 **3,260,680 → 3,246,288 B**（−14.4 KB）、import RSS 增量 **6,213,632 → 6,230,016 B**（+16.4 KB / +0.26%）；导出 74 / 工具 4 不变。包体（`bench/package-stats-0.3.10.json`）：**40 文件、约 11.68 MB**（精确字节见 JSON；重拍 9 张 0.3.10 真实截图后 PNG 8,536,609 B，无新增运行时依赖，仍仅 `yaml@2.9.1`）；`lib/index.js` 150,949 B、`floating-server.js` 41,733 B、`floating-app.js` 81,319 B、`floating-app.css` 66,814 B、`client.js` 71,526 B。
- **测试与边界**：TS **255/255**（7 个文件；client 34、floating 38，含新增「播放时无 fallback 背景」断言）、Python **96/96**、三套 `tsc --noEmit` 全绿、`node --check client.js`、`audit --check` **15/15**、`sync-dashboard --check` 通过；`bench/video-0.3.10.json`、`bench/interaction-0.3.10.json`、`bench/results-load-0.3.10.json`、`bench/package-stats-0.3.10.json`、`bench/audit-0.3.10.json`、`bench/dashboard-data-0.3.10.json` 全部为真实产物。Python 核心保持 **1.0.4**、默认清洗语义与旧入口/旧 tag/demo 输出（填充缺失 1、截断异常 1、样本数 30）不变；只读审计、不自动改数；0.3.4–0.3.9 的浮窗、详情浏览器、恢复与既有交互不回退。合并 main 后立即发布 npm 0.3.10 并同步 awesome-dsh-plugin#25119 / 社区索引。

## 0.3.9：修复清晰前景视频回退为模糊色块（历史版本，已发布 npm 0.3.9）

- **根因（真实桌面 DSH 已复现）**：在真实 DeepSeek Harness 桌面（Electron 44.11.5，真实 profile `C:\Users\admin\.dsh\profiles\desktop`）里，0.3.8 数据面板只剩 fallback 的 3 个模糊光球 + 网格，DOM 里根本没有 `<video>`（`tmp/uat-039/rootcause-before-fallback.png`）。`floating/window/SciDataFloatingWindow.cs` 原先使用会话级全局 mutex `Local\SciDataFloatingWindowHost_SingleInstance`；同机隔离测试 profile 残留的 0.3.8 原生窗（pid 13372）持有该锁时，真实 profile 新启动的原生窗进程立即以退出码 0 静默退出、不写 `window-state.json` 也不写日志，host 等待窗口状态超时后返回 `ok:false`；`client.js` 的 `if (ok && status.url)` 因 `ok:false` 丢弃了已拿到的健康回环地址，于是退回模糊 3-orbs 背景。0.3.8 的前景 `mask-image` 与渲染在真实桌面并无问题（锁释放后 0.3.8 真实桌面已可见清晰前景）。
- **修复一：原生窗单实例锁按配置状态目录隔离**：`InstanceKey(parsed.StatePath)` 对规范化后的状态文件路径做 32 位 FNV-1a 哈希，mutex 名改为 `Local\SciDataFloatingWindowHost_<hash8>`；桌面 profile 与隔离 web profile、不同用户/测试目录互不阻塞，同一配置仍保持单实例。C# 5 兼容；两处 profile 均实测重新编译成功（新源码哈希 `9de9488c…10e60f`，隔离 0.54 s）。真实桌面 0.3.9 窗口 pid 28712 与隔离 0.3.9 窗口 pid 29988 **同时存活**；真实 host 还按严格版本匹配自动停掉旧 0.3.8 回环服务 pid 10984，启动 0.3.9 服务 pid 16804 / port 64844（`window-state` firstPaintMs=265、navToReadyMs=260.54）。
- **修复二：只要回环服务有 URL 就持续显示清晰前景视频**：`client.js` 在 `/scidata-floating open` 结果解析后改为 `if (status.url)`（不再要求 `ok`），即使原生窗启动超时/未确认也照常渲染清晰前景 + ambient 全幅模糊底，不再降级为模糊色块；真正媒体缺失（404）仍按原逻辑优雅降级为 3 orbs + grid。0.3.8 的视频 CSS（同源 132% cover `blur(52px) saturate(1.22) contrast(1.06) brightness(.58)` 氛围底、前景 `object-fit:contain` + 径向羽化 mask、无硬框/无阴影/无灰条、`layout-lock` 固定几何）**逐字未改**。其余功能代码未动（仅版本号与测试/元数据更新）。
- **真实 DSH Web 视频 UAT（隔离 `DSH_HOME=tmp/dsh-home-036`，DSH 0.3.0-rc.5 web :3082，Chrome headless CDP，0.3.9 构建）**：桌面 1440×900@1.5（当前配置为浅色）点「数据面板」→ `mountMs=61`、`videoReadyMs=1147`（随宿主机负载波动）、`state=playing`、`readyState=4`、`objectFit=contain`、`videos=2`、`buttons=0`；page = stage `280,76 1153×652`（全幅、stage radius 0 / shadow none / bg none），ambient `65,-46 1583×895` 覆盖整页，fit = video `338,110 1038×584`（16:9、radius 37.8px、bg none / shadow none），computed mask 为径向渐变（`radial-gradient(50% 50%, rgb(0,0,0) 0%, rgb(0,0,0) 58%, color(srgb 0 0 0 / 0.86) 72%, color(srgb 0 0 0 / 0.42) 88%, rgba(0,0,0,0) 100%)`）；**21/21 检查 true**（新增 `taskExpanded`）。任务面板展开：viewArea 高度 `652→512`、composerSeat `172→312`、taskPanel `176px`，page/stage/fit/video 矩形全部不变，`elementFromPoint(854,600)` 命中任务面板进度条；浅色 `mountMs=8`、`videoReadyMs=178`；移动端 390×844@2 `mountMs=2`、`videoReadyMs=3`，page `0,76 383×596`、fit `19,277 345×194`（radius 24px，居中无溢出）；媒体临时移走（隔离 profile 内 mp4 改名）→ `state=fallback`、`hasVideo=false`、`ambient=false`、`orbs=3`、`grid=true`、`buttons=0`、health `version=0.3.9 / mediaAvailable=false / mediaStatus=404`，测试后已恢复。
- **真实桌面 DSH（Electron 44.11.5）+ 原生 WebView2 回归（0.3.9 构建部署到真实 profile 并重启验证）**：重启后打开此前会话的「数据面板」标签，深色主题下清晰前景视频完整显示、全幅模糊氛围底 + 径向羽化边缘自然、无硬框/灰条/双层矩形；真实 host 自动停旧 0.3.8 服务并启动 0.3.9 服务 + 原生窗（pid 28712，hwnd 166266834，1800×1200@150%，`window-state` `firstPaintMs=265`），同时隔离 0.3.9 原生窗（pid 29988，hwnd 72090880）仍在运行，证明按 profile 隔离生效。隔离 WebView2（CDP 9333）回归：详情浏览器默认显示、12 卡 / 6 KPI / 60 项 / 1318 DOM、真实指针 × → 右侧「逐项详情 60」恢复胶囊 → 点击重开逐字保留 pinned「指标分布 · cost_ms」与 258 字符详情、`i` 键、旧 prefs `inspectorOpen:false` 重载仍打开，**12/12**；浅色 **6/6**；v0.3.9 原生窗 PrintWindow 1800×1200 真实截图。
- **真实性能 / 内存 / 包体对比（0.3.8 → 0.3.9，无合成）**：浮窗交互（`bench/interaction-0.3.9.json`，Chrome headless/CDP 7 轮中位、1200×800@1.5、真实 0.3.9 回环服务 :57882，测量时最小化真实桌面窗与隔离窗）：冷导航 → 12 卡 **44 ms**（0.3.8 为 43 ms，+1 ms 属同机波动；首轮在真实桌面窗/双 WebView2 可见时测到 57 ms，已最小化后用同口径重测 44 ms）、**DOM 1298 不变**、12 卡 / 60 项 / 6 KPI / charts 不变（donut 1、treemap 4、line 2、bubble 1、cmp 6）、筛选 1.0 ms、固定 2.8 ms、搜索 0.4 ms、排序 0.6 ms、主题 0.1 ms、键盘 9.3 ms、恢复详情 4.6 ms、离线基准折叠 1.4 ms、`POST /api/refresh` 7.6 ms、0 错误。加载/内存（`bench/results-load-0.3.9.json`，同路径依赖、交错 A/B、15 个新 Node 进程中位，0.3.8 最终包 vs 0.3.9 包）：import **46.86 → 45.08 ms**（−1.78 ms / −3.8%）、create **3.72 → 3.49 ms**（−0.23 ms）、import 堆增量 **3,240,384 → 3,243,936 B**（+3.5 KB）、import RSS 增量 **6,254,592 → 6,176,768 B**（−77.8 KB）；导出 74 / 工具 4 不变。包体（`bench/package-stats-0.3.9.json`）：**40 文件、约 10.68 MB**（精确字节见 JSON；重拍 9 张 0.3.9 真实截图后 PNG 7,505,663 B，仍无新增运行时依赖，仅 `yaml@2.9.1`）；`lib/index.js` 150,898 B、`floating-server.js` 41,683 B、`floating-app.js` 81,317 B、`floating-app.css` 66,814 B、`client.js` 72,339 B。
- **测试与边界**：TS **255/255**（7 个文件；client 34、floating 38，含新增 0.3.9 URL+ok:false 保清晰视频与按 profile 单实例锁断言）、Python **96/96**、三套 `tsc --noEmit` 全绿、`node --check client.js`、`audit --check` **15/15**、`sync-dashboard --check` 通过；`bench/video-0.3.9.json`、`bench/interaction-0.3.9.json`、`bench/results-load-0.3.9.json`、`bench/package-stats-0.3.9.json`、`bench/audit-0.3.9.json`、`bench/dashboard-data-0.3.9.json` 全部为真实产物。Python 核心保持 **1.0.4**、默认清洗语义与旧入口/旧 tag/demo 输出（填充缺失 1、截断异常 1、样本数 30）不变；只读审计、不自动改数；0.3.4–0.3.8 的浮窗、详情浏览器与既有交互不回退。合并 main 后立即发布 npm 0.3.9 并同步 awesome-dsh-plugin#25119 / 社区索引。

## 0.3.8：数据面板视频全幅融合重做（历史版本，已发布 npm 0.3.8）

- **视频外观：全幅同源模糊氛围底 + 清晰前景径向羽化融合**：`client.js` 视频 CSS 重做，其余功能代码不动。`.dsh-sd-video-page` padding 归零、背景为暗色 `color-mix(in srgb, black 88%, bg-base)`；`.dsh-sd-video-stage` 全幅铺满、`border-radius:0`、`background:transparent`、`box-shadow:none`（不再有暗色圆角舞台/镜头框）；`video.dsh-sd-video-ambient` 为同一视频的 `aria-hidden` 副本，`inset:-16%`、132% 宽高、`object-fit:cover`、`filter: blur(52px) saturate(1.22) contrast(1.06) brightness(.58)`、`opacity:1`、`transform:scale(1.04)`，放大铺满整面板作无缝氛围底；`stage::after` 仅保留径向（中心透明 → 边缘 `black 58%`）+ 纵向（`black 26%` → 透明 → `black 38%`）柔和暗角；前景 `.dsh-sd-video-fit` 居中 `min(90cqw,160cqh) × min(90cqh,50.625cqw)`（精确 16:9、无背景、无阴影、无描边、`overflow:visible`、radius `clamp(24px,4.2vmin,56px)`），`video.dsh-sd-video` 保持 `object-fit:contain` 且 `-webkit-mask-image` / `mask-image` 为 `radial-gradient(ellipse 50% 50% at 50% 50%, black 0%, black 58%, color-mix(in srgb, black 86%, transparent) 72%, color-mix(in srgb, black 42%, transparent) 88%, transparent 100%)`，让清晰视频边缘自然融进同源模糊底，无接缝/无灰条/无脏色块/无双层矩形。仍无任何按钮，缺失媒体仍走 3 orbs + grid 纯 CSS 降级，`visibilitychange` 暂停/恢复主视频与 ambient，`prefers-reduced-motion` 下关闭 ambient 缩放并降低滤镜亮度。
- **真实 DSH 视频 UAT（隔离 `DSH_HOME`，DSH 0.3.0-rc.5 web，Chrome headless CDP）**：桌面 1440×900@1.5 点「数据面板」→ `mountMs=76`、`videoReadyMs=238`（0.3.7 为 65/380，均为真实观测、随宿主机负载波动）、`playing`、`readyState=4`；page = stage = `280,76 1153×652`（全幅铺满，stage radius 0 / shadow none / bg none）；ambient `65,-46 1583×895` 覆盖整个 page；fit = video `338,110 1038×584`（16:9、radius 37.8px、fit bg none / shadow none）；computed `videoMask` 含 radial-gradient；`buttons=0`、`videos=2`；**20/20 检查 true**（含 `ambientCoversPage`、`foregroundFeatherMask`、`noHardFitBorder`、`noStageFrame`、`fullBleedStage`、`containFit`、`ambientCover`、`ambientBlurred`、`pageIsFixed`、`hasLayoutLock`）。任务面板展开：viewArea 高度 `652→512`、composerSeat `172→312`、taskPanel 176px，而 page `280,76 1153×652`、stage、fit/video `338,110 1038×584` **全部不变**，`elementFromPoint(854,600)` 命中任务面板内部进度条（page/stage/fit/video 固定 + `taskOverlayPointer` 全 true）。浅色主题 `mountMs=10`、`videoReadyMs=186`，fit/video 同尺寸 `338,110 1038×584`；移动端 390×844@2 `mountMs=2`、`videoReadyMs=2`，page `0,76 383×596`、fit `19,277 345×194`（radius 24px，完整居中）、无横向溢出；媒体临时移走 → 404 → `state=fallback`、`hasVideo=false`、`ambient=false`、`orbs=3`、`grid=true`、`buttons=0`、health `version=0.3.8 / mediaStatus=404`。真实原生 WebView2（CDP 9333，0.3.8 浮窗 UI 未改）复测：默认显示详情浏览器、12 卡 / 6 KPI / 60 项 / 1318 DOM、真实指针点 × → 右侧「逐项详情 60」恢复胶囊 → 点击重开并逐字保留 pinned「指标分布 · cost_ms」与 258 字符详情、`i` 键切换、旧 prefs `inspectorOpen:false` 重载仍打开，**12/12**；浅色 **6/6**；Win32 DPI-aware PrintWindow 真实截图 1800×1200（v0.3.8 / Python 1.0.4）。
- **真实性能 / 内存 / 包体对比（0.3.7 → 0.3.8，无合成）**：浮窗交互（Chrome headless/CDP 7 轮中位、1200×800@1.5、真实 0.3.8 回环服务，`bench/interaction-0.3.8.json`）：冷导航 → 12 卡 **43 ms**（0.3.7 42 ms，+1 ms 属同机波动，不据此声称提速或倒退）、**DOM 1298 不变**、12 卡 / 60 项 / 6 KPI 与 charts 不变、筛选 0.9 ms、固定 2.2 ms、搜索 0.3 ms、排序 0.7 ms、键盘 9.6 ms、恢复详情 4.5 ms、`POST /api/refresh` 6.0 ms、0 错误。加载/内存（同目录依赖、交错 A/B、15 个新 Node 进程中位，0.3.7 最终发布包 vs 0.3.8 包，`bench/results-load-0.3.8.json`）：import **43.31 → 43.62 ms**（+0.31 ms / +0.7%）、create **3.55 → 3.61 ms**（+0.06 ms）、import 堆增量 **3,249,032 → 3,239,736 B**（−9.1 KB）、import RSS 增量 **6,000,640 → 6,041,600 B**（+40.0 KB / +0.7%，属分配波动）；导出 74 / 工具 4 不变。包体（`bench/package-stats-0.3.8.json`）：**40 文件、约 10.32 MB**（精确字节见 JSON；0.3.7 为 10,959,907 B，重拍/压缩 9 张真实截图使 PNG 由 7,795,097 B 降到 7,153,110 B；无新增运行时依赖，仍仅 `yaml@2.9.1`）；`lib/index.js` 150,858 B、`floating-server.js` 41,643 B、`floating-app.js` 81,317 B、`floating-app.css` 66,814 B、`client.js` 71,636 B。
- **测试与边界**：TS **254/254**（7 个文件；client 33、floating 38）、Python **96/96**（32.9 s）、三套 `tsc --noEmit` 全绿、`node --check client.js`、`audit --check` **15/15**、`sync-dashboard --check` 通过；`bench/video-0.3.8.json`、`bench/interaction-0.3.8.json`、`bench/results-load-0.3.8.json`、`bench/package-stats-0.3.8.json`、`bench/audit-0.3.8.json`、`bench/dashboard-data-0.3.8.json` 全部为真实产物。Python 核心保持 **1.0.4**、默认清洗语义与旧入口/旧 tag/demo 输出（填充缺失 1、截断异常 1、样本数 30）不变；只读审计、不自动改数；0.3.4–0.3.7 的浮窗、详情浏览器与既有交互不回退。合并 main 后立即发布 npm 0.3.8 并同步 awesome-dsh-plugin#25119 / 社区索引。

![0.3.8 系统级独立悬浮窗真实原生截图（Win32 PrintWindow，1800×1200@150%）：v0.3.8，12 卡 / 6 KPI / 60 项，双折线图完整，逐项详情浏览器默认打开并固定「指标分布 · cost_ms」](assets/screenshot-13-floating-window.png)

![0.3.8 真实 WebView2 浅色主题：body rgb(238,241,247)，详情浏览器打开、60 项、固定项保留](assets/screenshot-14-floating-light.png)

![0.3.8 数据面板标签页真实 DSH 截图（1440×900）：全幅同源视频放大模糊 + 压暗氛围底，清晰 16:9 视频 1038×584 圆角居中并以径向羽化遮罩融进背景，无硬边框/无双层矩形/无灰糊双边，无任何按钮](assets/screenshot-15-dashboard-video.png)

![0.3.8 浅色主题 DSH 数据面板视频页（真实 UI 切换外观→浅色，全幅融合观感一致）](assets/screenshot-16-dashboard-video-light.png)

![0.3.8 移动端 390×844@2 数据面板视频页：全幅模糊氛围底铺满 383×596，清晰视频 345×194 圆角居中并羽化融入背景](assets/screenshot-17-dashboard-video-mobile.png)

![0.3.8 视频缺失时的纯 CSS 优雅降级背景（媒体临时移走 / 404，无 video 元素，无按钮）](assets/screenshot-18-dashboard-video-fallback.png)

![0.3.8 逐项详情浏览器关闭后：右侧边缘「逐项详情 60」竖排恢复胶囊（真实 WebView2 指针点击 × 后）](assets/screenshot-19-inspector-closed.png)

![0.3.8 点击右侧恢复胶囊后逐项详情浏览器完整恢复，固定项「指标分布 · cost_ms」与详情逐字保留](assets/screenshot-20-inspector-reopened.png)

![0.3.8 底部任务面板展开叠加：视频区位置/尺寸/剖面不变（page 280,76 1153×652，fit/video 338,110 1038×584），任务面板在上层显示](assets/screenshot-21-task-overlay.png)

## 0.3.7：视频外观重做 + 视频区固定 + 真实界面详情浏览器修复（历史版本，已发布 npm 0.3.7）

- **视频外观：中性暗色圆角镜头框 + 同源模糊环境层**：`client.js` 删除 0.3.6 的彩色 radial 光晕、彩色羽化 `::after` 与前景视频 mask；改为 `page > (fallback orbs/grid) + .dsh-sd-video-stage > video.dsh-sd-video-ambient + .dsh-sd-video-fit > video.dsh-sd-video`。stage 为中性暗色圆角（`color-mix(in srgb, black 84%, bg-base)`、radius `clamp(20px,2.6vmin,34px)`），`::after` 只保留平滑中性暗角渐变（左右 `black 42%` 在 6%/94% 处淡出 + 径向 `black 40%` + 纵向 `black 14%→34%`）；ambient 是同一视频的 `aria-hidden` 副本（`inset:-18%`、136% 宽高、`object-fit: cover`、`filter: blur(48px) saturate(.9) brightness(.56)`、`opacity:.82`），形成同源柔光背景；前景 `<video>` 改为 `object-fit: contain`（无 mask，radius `clamp(12px,2vmin,24px)` + 柔和阴影 + 1px 白 14% 描边），16:9 完整显示不裁切。仍无任何按钮（实测 `buttons=0`），缺失媒体仍走原 3 orbs + grid 纯 CSS 降级（`ambient=false`）；`prefers-reduced-motion` 下 ambient 降为 `opacity .68 / blur(48px) saturate(.86) brightness(.46)`，`visibilitychange` 同时暂停/恢复主视频与 ambient。真实截图里旧版左右彩色脏边/糊边消失。
- **固定视频区尺寸与位置（任务面板展开不缩小/不变形/不改剖面）**：`DashboardVideoView` 增加 `pageRef` 与 layout-lock `useEffect`：从 `page.parentElement` 向上找第一个 `display!=='contents'` 且有宽度的祖先（真实 DSH 为 `.an3WzG_viewArea`），测 `getBoundingClientRect()` 后给 page 写内联 `position:fixed; left/top/width/height; minHeight:0; boxSizing:border-box; zIndex:0` 与 `data-layout-lock="${w}x${h}"`；`window.resize` 强制重算，`ResizeObserver` 仅在 left/top/width 变化时重算、忽略高度变化。真实 DSH 1440×900@1.5 UAT：任务面板展开后 page `280,76 1153×652`、stage `296,92 1121×620`、fit/video `306,92 1102×620` **全部不变**，而 viewArea 高度 `652→512`、composerSeat `172→312`、任务面板 176px；`elementFromPoint(854,600)` 命中任务面板内部的 `SPAN.DXuOLW_progress`，证明任务面板叠加在视频区之上；18/18 检查通过。浅色主题同样锁定 `1153×652`（`mountMs=9`、`videoReadyMs=175`）；移动端 390×844@2：page `0,76 383×596`（fixed，lock `383x596`）、stage `10,86 363×576`（radius 20px）、视频 `10,272 363×204`（radius 12px，完整显示，上下由 ambient 暗色柔光填充）、`mountMs=1`、`videoReadyMs=1`；媒体临时移走 → `state=fallback`、`hasVideo=false`、`ambient=false`、`orbs=3`、`grid=true`、`buttons=0`、page 仍 fixed `1153×652`、`health.mediaStatus=404`。
- **修复右侧「逐项详情浏览器」真实界面不显示（根因 + 旧运行时自动替换）**：真正的根因是用户真实 DSH profile 中仍运行旧的 0.3.6 回环服务/原生窗，而 `openFloatingWindow` 只校验 `health.ok` 便复用旧运行时，导致真实原生窗继续加载旧 JS（旧版默认关闭详情或状态不同）；隔离环境新起服务所以回执截图有、真实页面没有。`src/floating/host.ts` 新增 `serverVersionMatches(servedVersion,currentVersion)`（非空且严格相等）；`ensureFloatingServer` 仅在版本完全匹配时复用，否则 `stopStaleFloatingRuntime`：kill 旧窗口 pid tree（≤1.2 s）→ `POST /api/shutdown`（失败则 kill）→ 等待 ≤2.2 s 强制清理 → 旧 pid 已死时删除旧 `server.json`/`window-state.json`/`show.request` → 启动 0.3.7 新服务与原生窗。`src/floating/app.ts` 的 `loadPrefs()` 不再读取持久化的 `inspectorOpen`、`savePrefs()` 不再写它：即使旧 prefs 带 `inspectorOpen:false`，启动/恢复也默认打开详情浏览器；关闭 × 后右侧出现「逐项详情 60」恢复胶囊，点击或按 `i` 重新打开并保留固定项/筛选/搜索。真实验证：手动起旧 0.3.6 服务（pid 21120 / port 56395）+ 旧原生窗（pid 22460，截图显示 v0.3.6）后重启 0.3.7 DSH web，再点「数据面板」→ 旧 server/window 均退出，新 `server.json={pid:9692,port:52625,version:0.3.7}`、新窗口 pid 15200，health `version=0.3.7, mediaAvailable=true`；后续在最终新窗上复测详情浏览器通过。
- **真实原生 WebView2 UAT（CDP 9333 真实指针/键盘，最终 0.3.7 完整数据 60 项）**：1200×800@1.5 原生窗（1190×790）：初始 `.win` 无 `is-inspector-closed`、`#sd-inspector` `display:flex`、`aria-hidden=false`、rect `x854 y42 336×722`、**12 卡 / 6 KPI / 60 项 / 1318 DOM**（含详情内容），关闭按钮 28×28、`aria-expanded=true`、`aria-controls=sd-inspector`；真实指针点未固定项 `指标分布 · cost_ms` 固定，详情 258 字符；再真实点击头部 × → `is-inspector-closed=true`、inspector `display:none`、`aria-hidden=true`、DOM 1324、右侧出现 `.insp-reopen`（30×124、文本「逐项详情 60」、`aria-label=展开逐项详情浏览器`、content `padding-right:36px`）；再真实指针点击恢复胶囊 → inspector `display:flex`、`aria-hidden=false`、胶囊移除、DOM 回到 **1318**、固定项 `指标分布 · cost_ms` 与 258 字符详情逐字保留（脚本含 CDP 等待的点击-恢复总耗时 425 ms）；`i` 键关闭/恢复通过；写入旧 prefs `inspectorOpen:false` 后 `Page.reload` 仍默认打开详情；**12/12 检查全 true**。浅色主题（真实切换 body `rgb(238,241,247)`）→ inspector 可见 → × 关闭出现恢复胶囊 → 点击恢复保留 pinned `指标分布 · cost_ms` → 恢复深色；**6/6 检查全 true**。Win32 DPI-aware `PrintWindow` 真实截图 1800×1200@150%：12 卡 / 6 KPI / 60 项详情打开、双折线图完整、pinned `指标分布 · cost_ms`、版本 v0.3.7 / Python 1.0.4；旧的 0.3.3 回退 seed 已被移除（曾因 `dashboard-data-0.3.7.json` 缺失触发 `build-floating.mjs` 静默回退，现 `bench/dashboard-data-0.3.7.json` 已包含 30 行 `sample_raw.csv` 序列：缺失 #6、异常 #13、双折线图、60 项、DOM 1298 与 0.3.6 一致）。
- **真实 DSH Web 视频 UAT（隔离 `DSH_HOME`，DSH 0.3.0-rc.5 web，Chrome headless CDP）**：桌面 1440×900@1.5 点「数据面板」→ `mountMs=65`、`videoReadyMs=380`（多次运行 59–65 / 380–693，随宿主机负载波动）、`playing`、`readyState=4`、`objectFit=contain`、`videoMask=none`、`buttons=0`、`videos=2`、`pagePosition=fixed`、`layoutLock=1153x652`、stage radius 23.4px / fit radius 18px、ambient `blur(48px) saturate(0.9) brightness(0.56)`；同一次点击经真实 host 拉起/复用 0.3.7 原生浮窗；任务面板展开叠加 18/18 检查通过；浅色 9/175、移动端 1/1、缺失降级 404 全部通过；停掉 DSH web 1.6 s 后浮窗与回环服务仍存活（server pid 12380 / window pid 13048、health `0.3.7, mediaAvailable=true`），重启 DSH web 后再点标签复用同一 server/window（pid、port 60536 不变，`browserTabMounted=true`）。
- **真实性能 / 内存 / 包体对比（0.3.6 → 0.3.7，无合成）**：浮窗交互（Chrome headless/CDP 7 轮中位、1200×800@1.5、真实 0.3.7 回环服务，详见 `bench/interaction-0.3.7.json`）：冷导航 → 12 卡 **42 ms**（0.3.6 同脚本为 178 ms，−136 ms / −76.4%，同机多轮环境负载有波动，仅记录真实观测），**DOM 1298 不变**、12 卡 / 60 项 / 6 KPI 不变（2 张实时双折线图 + 折叠离线基准内 2 张；`donut 1`、`treemap 4`、`bubble 1`、`cmp 6`），筛选 1 ms、固定 2.5 ms、排序 0.7 ms、搜索 0.3 ms、键盘 9 ms、恢复详情 4.1 ms、离线基准折叠 1.7 ms、`POST /api/refresh` 7.9 ms、0 错误。加载/内存（同目录依赖、交错 A/B、15 个新 Node 进程中位，0.3.6 发布包 vs 0.3.7 包，`bench/results-load-0.3.7.json`）：import **38.21 → 38.03 ms**（−0.18 ms / −0.5%）、create **3.29 → 3.31 ms**（+0.02 ms）、import 堆增量 **3,230,296 → 3,206,792 B**（−23.5 KB）、import RSS 增量 **6,098,944 → 6,062,080 B**（−36.9 KB）；导出 74 / 工具 4 不变。包体（`bench/package-stats-0.3.7.json`）：**40 文件、约 10.96 MB（精确 10,959,907 B）**（0.3.6 为 39 文件 / 10,395,392 B；新增 `assets/screenshot-21-task-overlay.png` 并重拍 0.3.7 真实截图，无新增运行时依赖，仅 `yaml@2.9.1`）；`lib/index.js` 150,850 B、`floating-server.js` 41,635 B、`floating-app.js` 81,317 B、`floating-app.css` 66,814 B、`client.js` 71,458 B。
- **测试与验证**：TS **254/254**（7 个文件；client 33、floating 38）、Python **96/96**（32.0 s）、三套 `tsc --noEmit` 全绿、`node --check client.js` 通过、`audit --check` **15/15**、`sync-dashboard --check` 通过；`bench/video-0.3.7.json`、`bench/interaction-0.3.7.json`、`bench/results-load-0.3.7.json`、`bench/package-stats-0.3.7.json`、`bench/audit-0.3.7.json`、`bench/dashboard-data-0.3.7.json` 全部为真实产物。Python 核心保持 **1.0.4**、默认清洗语义与旧入口/旧 tag/demo 输出（填充缺失 1、截断异常 1、样本数 30）不变；只读审计、不自动改数。合并 main 后立即发布 npm 0.3.7 并同步 awesome-dsh-plugin#25119 / 社区索引。

![0.3.7 系统级独立悬浮窗真实原生截图（Win32 PrintWindow，1800×1200@150%）：v0.3.7，12 卡 / 6 KPI / 60 项，双折线图完整，逐项详情浏览器默认打开并固定「指标分布 · cost_ms」](assets/screenshot-13-floating-window.png)

![0.3.7 真实 WebView2 浅色主题：body rgb(238,241,247)，详情浏览器打开、60 项、固定项保留](assets/screenshot-14-floating-light.png)

![0.3.7 数据面板标签页真实 DSH 截图（1440×900）：中性暗色圆角镜头框 + 同源放大模糊环境层 + 平滑暗角渐变，16:9 视频完整显示，无任何按钮](assets/screenshot-15-dashboard-video.png)

![0.3.7 浅色主题 DSH 数据面板视频页（真实 UI 切换外观→浅色）](assets/screenshot-16-dashboard-video-light.png)

![0.3.7 移动端 390×844@2 数据面板视频页：视频 363×204 完整显示在 363×576 圆角舞台内，上下为同源柔光](assets/screenshot-17-dashboard-video-mobile.png)

![0.3.7 视频缺失时的纯 CSS 优雅降级背景（媒体临时移走 / 404，无 video 元素，无按钮）](assets/screenshot-18-dashboard-video-fallback.png)

![0.3.7 逐项详情浏览器关闭后：右侧边缘「逐项详情 60」竖排恢复胶囊（真实 WebView2 指针点击 × 后）](assets/screenshot-19-inspector-closed.png)

![0.3.7 点击右侧恢复胶囊后逐项详情浏览器完整恢复，固定项「指标分布 · cost_ms」与详情逐字保留](assets/screenshot-20-inspector-reopened.png)

![0.3.7 底部任务面板展开叠加：视频区位置/尺寸/剖面不变（page 280,76 1153×652），任务面板在上层显示](assets/screenshot-21-task-overlay.png)

## 0.3.6：视频完整显示与羽化圆角 + 逐项详情浏览器可恢复（历史版本，已发布 npm 0.3.6）

- **背景视频完整显示、边缘柔和羽化、展示区域圆角**：`client.js` 不再用 `object-fit: cover` 裁切视频，改为 `page > (fallback orbs/grid) + .dsh-sd-video-stage > .dsh-sd-video-fit > video.dsh-sd-video`。`.dsh-sd-video-stage` 为 `container-type: size` 的圆角舞台（实测 25.2px、`overflow: hidden`、`::before` `filter: blur(38px)` 暖彩/蓝绿径向光晕 + 外发光/内描边），`.dsh-sd-video-fit` 用 `min(100cqw, 177.7778cqh) × min(100cqh, 56.25cqw)` + `16/9` 精确居中保持 16:9（实测 1153×649、radius 19.8px、`::after` 径向透明→彩边羽化叠层 + 内阴影），`<video>` 使用 `object-fit: contain` 与 `mask-image: radial-gradient(ellipse 100% 100% at 50% 50%, black 82%, transparent 100%)` 柔化视频边缘；保留 `@supports not (width: 1cqw)` 回退与 `prefers-reduced-motion`。视频仍静音自动播放/循环/无任何按钮（实测 `buttons=0`），缺失时仍走原 3 orbs + grid 优雅降级（不渲染 stage）。**被否决的方案**：第一版在 `.fit::after` 用 `backdrop-filter: blur(13px)` + mask，真实 headless Chrome 截图显示整个视频糊成一团，遂删除并改用舞台模糊光晕 + 视频径向 mask + 径向羽化叠层重做，复测主体清晰、四角圆润。
- **修复右侧「逐项详情浏览器」× 关闭后无法恢复**：原 `.win.is-inspector-closed .inspector { display: none }` 把整个 aside 连同头部 × 隐藏且无入口。`app.ts` 新增 `chevronLeft` 图标与 `renderInspectorReopen()`——仅在 `state.inspectorOpen === false` 时动态创建右侧垂直居中的 `.insp-reopen` 胶囊/竖排 tab（30×125、`writing-mode: vertical-rl`、文字「逐项详情」+ 数量 badge `60`、hover/focus 加宽到 38px），关闭时 `.content` 右侧预留 36px，打开时移除该按钮（首屏 DOM 保持 **1298** 不增加）；`toggleInspector()` 统一保存偏好、切换 class、同步 `#sd-inspector aria-hidden` 与焦点；头部 × 带 `aria-expanded`/`aria-controls` 与「i 收起/展开」提示，支持 `i`/`I` 键盘切换。关闭后固定项/筛选/搜索状态仍保留在 state 中，重开即完整恢复。
- **真实 DSH Web UAT（隔离 `DSH_HOME`，DSH 0.3.0-rc.5 web，Chrome headless CDP，最终 0.3.6 tarball）**：桌面 1440×900@1.5 点「数据面板」→ `mountMs=62`、`videoReadyMs=394`、`playing`，`pageRect={x:280,y:76,w:1193,h:692}`、stage `{x:300,y:96,w:1153,h:652}`（radius 25.2px、blur 38px）、fit/video `1153×649`（aspect 1.778、radius 19.8px），`objectFit=contain`、mask 径向 82%、9/9 `layoutChecks=true`（不裁切/16:9/在舞台内/圆角/羽化遮罩/模糊光晕/羽化叠层）、播放推进 2.46→3.16 s、`buttons=0`、旧 0.3.3 DOM 全 0；同一次点击拉起真实 0.3.6 原生浮窗（pid 25540 / hwnd 919756 / 1800×1200 @ (380,164) / `firstPaintMs=2231` / media Range `206 bytes 0-1023/2764407` / `health.version=0.3.6, mediaAvailable=true`）；浅色主题（真实 UI 切浅色，body `rgb(255,255,255)`）`mountMs=9`、`videoReadyMs=172`；移动端 390×844@2 视频完整居中 `383×215`（上下柔和舞台渐变，`mountMs=2`、`videoReadyMs=2`、`playing`、`buttons=0`）；媒体文件临时移走后 `fallback`、`hasVideo=false`、`orbs=3`、`grid=true`、`health.mediaStatus=404`；`WM_CLOSE` 托盘隐藏→再次点击「数据面板」标签恢复（`hidden:true→false`、同 pid 25540、`show.request` token 变化）；切换「对话」卸载→切回重挂仍 `playing`；console/page/network error 全 0（详见 `bench/video-0.3.6.json`）。
- **详情浏览器关闭 → 恢复真实 UAT**：1200×800@1.5 对真实 0.3.6 回环服务，初始 12 卡 / 60 项 / 6 KPI / **1298 DOM**；固定「列 · cost_ms」（386 字符详情）→ 点头部 × → `is-inspector-closed=true`、inspector `display:none`、`aria-hidden=true`、DOM 1313、右侧出现 `.insp-reopen`（30×125、文本「逐项详情 60」、`aria-label=展开逐项详情浏览器`、`content padding-right:36px`）；点击恢复 tab **5.9 ms** 后 inspector `display:flex`、`aria-hidden=false`、`.insp-reopen` 移除、DOM 1307、固定项 `column:cost_ms` 与 386 字符详情逐字一致、焦点回到头部按钮；`i` 键关闭/恢复与浅色主题（`rgb(238,241,247)`）关闭/恢复均通过，`statePreserved=true`、0 错误（详见 `bench/video-0.3.6.json` 的 `inspectorRecovery` 与 `bench/interaction-0.3.6.json`）。
- **真实性能 / 内存 / 包体对比（0.3.5 → 0.3.6）**：浮窗交互（Chrome headless/CDP **7 轮**中位、1200×800@1.5、真实 0.3.6 回环服务）：冷导航 → 12 卡 **178 ms**（0.3.5 为 181 ms，−3 ms / −1.7%，属同机波动，不据此单独宣称提速），DOM **1298 不变**，仍为 12 卡 / 60 项 / 6 KPI（donut 3、treemap 4、line 4、bubble 2、cmp 6），筛选/固定/排序/主题亚毫秒，搜索 0.2 ms、恢复 tab 点击 **4.6 ms**、`POST /api/refresh` **5.3 ms**、0 错误。加载/内存（同目录依赖、交错 A/B、15 个新 Node 进程中位，0.3.5 发布包 vs 0.3.6 包）：import **42.68 → 42.84 ms**（+0.16 ms / +0.4%）、create **3.63 → 3.62 ms**、import 堆增量 **3.101 → 3.079 MB**、import RSS 增量 **5.836 → 5.816 MB**；导出数 74、工具数 4 不变。包体（`bench/package-stats-0.3.6.json`）：**39 文件、约 10.40 MB**（0.3.5 为 37 文件 / 8,761,655 B；增量来自 2 张新增详情恢复真实截图 1.38 MB 与重拍视频页/浮窗截图，仍无新增运行时依赖，仅 `yaml@2.9.1`）；`lib/`：index 148,924 B、floating-server 41,236 B、floating-app.js 81,416 B、floating-app.css 66,814 B。
- **测试与验证**：TS **253/253**（7 个文件；client 33、floating 37）、Python **96/96**、三套 `tsc --noEmit` 全绿、`node --check client.js` 通过、`audit --check` **15/15**、`sync-dashboard --check` 通过；`package_stats.py`、`audit.mjs`、`sync-dashboard.mjs` 已适配 0.3.6。Python 核心保持 **1.0.4**、默认清洗语义与旧入口/旧 tag/demo 输出（填充缺失 1、截断异常 1、样本数 30）不变；只读审计、不自动改数。合并 main 后立即发布 npm 0.3.6 并同步 awesome-dsh-plugin#25119 / PR #26505。


## 0.3.5：数据面板视频页 + 恢复修复 + 清理旧内嵌面板（历史版本，已发布 npm 0.3.5）

- **「数据面板」标签页 = 全屏循环视频页**：`conversation.view`（`scidata-dashboard`, order 20）在 `client.js` 中改为 `DashboardVideoView`：`<video class="dsh-sd-video">` 指向本插件回环服务的 `/media/dashboard.mp4`，`autoPlay` / `loop` / `muted` / `playsInline` / `controls=false` / `preload=auto` / `tabIndex=-1`，`object-fit: cover` 铺满会话内容区；页面内**没有任何按钮/链接/输入控件**（真实 UAT `buttons=0`）。内置视频来自用户提供的 `C:\Users\admin\Desktop\chibi-girl-cozy-blue-bedroom.mp4`，原样复制为 `floating/media/dashboard-loop.mp4`（2,764,407 B，SHA-256 `ac8dd813…58361`，H.264 1920×1080、11.233 s、仅视频轨道）。视频缺失/解码失败时优雅降级为纯 CSS 动态背景（3 orbs + 网格，无 `<video>`，`data-video-state="fallback"`）；`visibilitychange` 隐藏时暂停解码、可见时恢复。
- **点击/打开标签直接唤起或恢复独立悬浮窗**：`DashboardVideoView` 挂载时经会话命令 `/scidata-floating open`（`SCIDATA_FLOATING_RESULT`）解析真实回环地址作为视频源，并同时请求 host 打开/恢复浮窗；在捕获阶段监听 `[data-conversation-tabs] [role="tab"]` 的 `click`/`pointerdown`（含对已激活标签的再次点击，650 ms 节流 + in-flight 防重），每次点击「数据面板」都经 host `openFloatingWindow` 打开或写 `show.request` 从托盘恢复。切换标签会卸载/重挂视频页但不关闭浮窗；切回「数据面板」仍回到 `playing`。
- **修复「× 关闭后无法恢复」**：原生窗 `SciDataFloatingWindow.cs` 在 `WndProc` 拦截 `WM_CLOSE`（应用内 ×、Alt+F4、外部 `PostMessage`）→ `HideToTray()`：`hidden=true`、窗口隐藏但进程存活、首次托盘气泡提示；托盘图标提供右键菜单「打开数据面板 / 退出数据面板」，左键/双击恢复。`window-state.json` 与 `status` 增加 `hidden`；`host.openFloatingWindow` 发现窗口 hidden 时写 `show.request` token 并轮询至 `hidden!==true`；原生窗 220 ms 定时器发现 token 变化即 `ShowWindow(SW_RESTORE)` + 置顶 + 前台 + 持久化状态。真实日志：`WM_CLOSE -> hide to tray` → `hide-to-tray` → `show flag changed token=…` → `restore-from-tray reason=show-request`。
- **修复「叉掉整个数据面板后再次点击顶部「数据面板」标签无法重开」**：再次点击标签会重新调用 `/scidata-floating open`：窗口 hidden → 托盘恢复；窗口/服务进程不在 → host 重新 spawn 回环服务与原生窗；视频页重新挂载并播放。真实 UAT：`hidden:true→false`、pid 24316 不变、切走再切回 `videoState=playing`、无空白卡死。
- **回环媒体路由**：`src/floating/server.ts` 新增 `OPTIONS 204` 与 `/media/dashboard.mp4`、`/media/dashboard-loop.mp4`（只读流式 `video/mp4`、`accept-ranges: bytes`、`cache-control: public,max-age=3600`、CORS `*`、`cross-origin-resource-policy: cross-origin`，支持 `GET/HEAD/Range 206`、后缀范围、`416`、缺失文件 JSON 404）；`/api/health` 增加 `mediaAvailable`；host 启动参数新增 `--media <path>`。
- **清理 0.3.3 旧内嵌面板与旧逻辑**：移除内嵌 `DASHBOARD_DATA`、旧 `DashboardWindow`/`Section`/`View`、旧 `.dsh-sd-*` CSS、旧 locale 与 `plugins.detail.section` 内联摘要；真实 DSH DOM 中旧 `.dsh-sd-layer`/`#dsh-scidata-dashboard-panel`/`.dsh-sd-section`/`.dsh-sd-kpi`/`button.dsh-sd-open` 计数均为 0。`client.js` 65,924 B（0.3.4 为 217,067 B）。
- **保留 0.3.4 悬浮窗全部能力**：独立于 DSH 的回环 Node 服务 + 原生 WebView2 窗（C# 5 编译、单实例、DWM 圆角、按屏 DPI）、整屏任意位置拖动、8 向缩放、停靠、最大化/还原、折叠为标题栏、置顶、记忆位置/尺寸/主题、关闭/最小化 DSH 主窗后仍显示运行；12 卡 12 列多色面板、环形图/树状图/圆圈图/折线图/堆叠条/时间轴、60 项详情浏览器（悬停预览/点击固定/筛选/排序/搜索/键盘；状态点改由 CSS `li::before` 绘制，DOM −60 节点）、深色/浅色主题、SSE 实时只读审计与离线合成基准独立折叠卡全部保留。
- **真实 UAT（隔离 `DSH_HOME`，DSH 0.3.0-rc.5 web，Chrome headless CDP）**：桌面 1440×900@1.5 点「数据面板」→ `mountMs=71`、`videoReadyMs=235`、`pageRect=videoRect={x:280,y:76,w:1153,h:652}`、`objectFit=cover`、`state=playing`、`1920×1080`、`readyState=4`、播放推进 2.16→2.87 s、`buttons=0`、旧 DOM=0；同一次点击拉起真实原生浮窗（pid 24316 / hwnd 1901966 / 1800×1200 / firstPaint 2278 ms / 媒体 Range `206 bytes 0-1023/2764407` / `health.version=0.3.5 mediaAvailable=true`）；浅色主题真实切换后 `mountMs=8`、`videoReadyMs=173`；移动端 390×844@2 经「更多会话视图」溢出菜单进入视频页 `383×596`、`mountMs=1`、`videoReadyMs=2`、`playing`、`buttons=0`；媒体文件临时移走 → `health.mediaAvailable=false`、`mediaStatus=404`、`state=fallback`、`hasVideo=false`、`orbs=3`、`grid=true`；`WM_CLOSE` → `hidden=true, visible=false, alive=true`；再次点击标签 → `show.request` token 变化、`restored=true`、`hidden=false`、pid 不变；切换「对话」再切回 → 视频页重挂 `playing`；console/page/network error 全 0。截图见下方真实界面截图（`assets/screenshot-13`–`18`）。
- **真实性能 / 内存 / 包体（全部为真实运行，无合成）**：插件 vs Python CLI **9/9 一致**，本轮热调用均值 **986.42 ms vs 964.84 ms**（+21.58 ms，+2.24%；与 0.3.4 的 +2.27% 相对开销一致，绝对耗时受本机负载影响上移，不声称提速），冷启动均值 1,509.80 ms；加载/内存（同目录依赖解析，7 个新进程中位）：0.3.4 → 0.3.5 import **39.61 → 40.35 ms**、create **3.30 → 3.47 ms**、import 堆增量 **3.093 → 3.087 MB**、RSS 增量 **10.457 → 10.281 MB**（同机多次运行 ±3–5 ms 波动）；浮窗交互（Chrome headless/CDP 5 轮对真实回环服务）：冷导航 **181 ms**、**1298 DOM / 12 卡 / 60 项 / 6 KPI**、搜索 0.5 ms、`POST /api/refresh` **25.7 ms**、0 错误；首轮实测 1342 DOM（较 0.3.4 的 1315 多 27 节点 / +2.1%，负向项）已重做：详情列表状态点由 CSS `li::before` 绘制（每项省 1 个 DOM 节点），重测 1298 DOM（−17 节点 / −1.3%，同表面 0.3.4 → 0.3.5）；真实原生窗（1800×1200@150%）：firstPaint **2,253 ms**、工作集 窗口 **46.9 MB** / 服务 **54.2 MB** / 6 个 WebView2 进程 **454.2 MB**、`SciDataFloatingWindow.exe` 27,136 B、SDK DLL 947,280 B、bundle 41,236 / 79,931 / 65,229 B；最终 tarball **37 文件、约 8.76 MB**（精确字节见 `bench/package-stats-0.3.5.json`；0.3.4 3.72 MB / 36 文件，增量来自必需视频 2.76 MB 与 4 张新真实截图 3.18 MB，移除 4 张旧 0.3.3 内嵌面板截图 0.88 MB，`client.js` 减少 151 KB）；运行时依赖仍只有 `yaml@2.9.1`。
- **测试与验证**：TS **252/252**（7 个文件；client 33、floating 36）、Python **96/96**、三套 `tsc --noEmit` 全绿、`csc.exe` 编译原生窗通过、`audit --check` **15/15**、`sync-dashboard --check` 通过；`bench/video-0.3.5.json` 记录视频页 UAT 全量字段，`bench/results-0.3.5.json`、`results-load-0.3.5.json`、`interaction-0.3.5.json`、`floating-0.3.5.json`、`package-stats-0.3.5.json`、`audit-0.3.5.json` 全部为真实产物。Python 核心保持 1.0.4 与 demo 输出（填充缺失 1、截断异常 1、样本数 30）。合并 main 后立即发布 npm 0.3.5 并同步 awesome-dsh-plugin#25119 / PR #26505 口径。

## 0.3.4：系统级独立悬浮窗与 dsh-context 级多色数据面板（历史版本，已发布 npm 0.3.4）

- **系统级独立悬浮窗**：`src/floating/` 新增 `types.ts`（`scidata-floating/v1` 快照校验/合并）、`template.ts`、`server.ts`（`/`、`/app.js`、`/app.css`、`/api/health|snapshot|refresh|reload|shutdown`、`/api/events` SSE，状态写 `server.json`，仅 127.0.0.1）、`host.ts`（`floatingPaths`、`ensureFloatingServer`、`ensureFloatingWindowExe`、`openFloatingWindow`、`closeFloatingWindow`、`refreshFloatingWindow`、`getFloatingStatus`、`parseFloatingCommand`，零顶层 Node 内建 import，宿主侧动态 import 不增加普通启动开销）、`command.ts`（`scidata-floating open|status|refresh|close`，`recordInput:false`，结果前缀 `SCIDATA_FLOATING_RESULT`）、`app.ts` + `app.css`（独立前端）。原生窗 `floating/window/SciDataFloatingWindow.cs`（C# 5）+ `floating/sdk/` 三枚 WebView2 DLL（1.0.4443.33，附 LICENSE/NOTICE）：无边框、Dwm 圆角、`GetDpiForWindow` 每屏 DPI（实测 dpr 1.5）、`WS_EX_TOPMOST` 置顶、`WM_NCHITTEST` 边缘缩放、标题栏拖拽、停靠（左/右/上/下半屏、铺满、居中）、最大化/还原、折叠为标题栏、最小化、关闭；`window-state.json` 无 BOM 记忆位置/尺寸/置顶/折叠/主题与 `firstPaintMs`。
- **与 DSH 标签联动**：`client.js` 的 `DashboardWindow` 在会话态新增「系统浮窗」按钮（`data-act="system-float"`，`aria-label="系统浮窗"`），点击调用会话命令 `/scidata-floating open` 并在头部显示成功/失败状态胶囊（4.2s 自动清除）；未连接会话时不渲染该按钮，保持原 DOM 预算。标签内仍是只读面板，浮窗共享同一 `scidata-audit/v1` 快照与离线基准数据。
- **外观对标并超越 dsh-context**：12 卡 12 列响应式网格（`span-12/6/4`），首屏顺序为 6 个紧凑只读审计 KPI（保留行数 30/30、真实缺失填充 1 格 / 3.33%、异常截断 1 处、质量门禁 PASS 3/3、漂移校验 4/4、运行指纹 `7b69cf34…`）→ 单元格构成环形图（120 格：正常 118 / 填充 1 / 截断 1 + 图例 + 堆叠条）→ 列×质量树状图（4 组 120 格，按列类型着色）→ 数值列分布圆圈图（均值±σ 气泡 + min–max 须线）→ 样本序列双折线（`value`：渐变面积 + 缺失/异常标记 + 极值标签；`cost_ms`：均值±σ 阴影带 + 均值阈值线带底衬 + 末值/极值标签）→ 行保留与缺失修复（环形图 + 填充/截断分段条）→ 列画像（4 列）→ 质量门禁与漂移校验 → 运行时间轴 · 清洗阶段（只读阶段，非耗时）→ 性能与包体 → 对比 · 基线与版本（6 行真实对比）→ 审计溯源 · Provenance（13/13）→ 离线合成基准（默认折叠，展开后有 PSI 与准确率折线图，独立徽标与免责声明）。逐项详情浏览器 60 项，支持悬停预览、点击固定（首屏自动固定「行保留 / 丢弃」）、Esc 取消、类型筛选（全部/清洗/门禁/列画像/漂移/性能/指纹/审计文件/离线基准）、排序（类型/名称/状态）、搜索「/」、↑↓ 选择、Enter 固定；标题栏支持置顶、停靠菜单、折叠、最小化、最大化/还原、深/浅色主题切换；SSE 事件驱动，隐藏或折叠时暂停；深色 13 色 hue 提亮 + 三阶文本对比强化，浅色主题同构。
- **指标语义不变**：实时首屏只显示当前数据只读审计指标，不出现离线基准准确率；清洗恢复准确率 58.1% / 异常 F1 0.938 / 漂移 F1 1.0 只在折叠的「离线合成基准评测 · Benchmark（注入错误 · synthetic/offline）」中展示并标注口径。
- **架构与数据流**：Python 核心保持 `1.0.4`（不改默认清洗语义，demo 输出仍为填充缺失 1、截断异常 1、样本数 30）；`scripts/build-floating.mjs` 产出 `lib/floating-server.js`、`lib/floating-app.js`、`lib/floating-app.css`；`scripts/sample-series.mjs` 从真实只读输入 `examples/sample_raw.csv` 解析逐行原始值写入 `bench/dashboard-data-0.3.4.json` 的 `series`（缺失保留 `null`、异常保留原值，截断阈值只来自实时审计快照，前端不改数），`scripts/sync-dashboard.mjs` 新增该序列、`performance.floating`（原生窗/进程/包体实测）与跨表面对比（标签页 vs 浮窗不计算误导性百分比，标「新表面」）；`scripts/audit.mjs` 13 个真实文件 SHA-256 核对；`bench/floating-0.3.4.json` 记录原生窗实测。
- **真实性能 / 包体 / 内存（0.3.4 实测，全部为真实运行，无合成）**：插件 vs 直接 Python CLI **9/9 一致**，热调用均值 **622.87 ms vs 609.05 ms**（+13.82 ms，+2.27%），冷启动均值 **987.49 ms**；加载/内存对照 0.3.3 包（7 runs 中位）：import **52.31 → 50.94 ms**（−1.37 ms），create **3.36 → 3.44 ms**（+0.08 ms），import 堆增量 **2.893 → 3.037 MB**（+0.144 MB，**如实记录为小幅回退**），RSS 增量 **5.547 → 5.844 MB**（+0.297 MB）；浮窗实测（Chrome headless/CDP 5 轮，1200×800@1.5 对真实回环服务）：冷导航 → 12 卡绘制 **185 ms**（暖启动页面内交互均 <1 ms），**1342 DOM 节点 / 12 卡 / 58 项 / 6 KPI**，筛选、固定、排序、主题切换均在 0 ms 量级（`performance.now()` 亚毫秒），搜索 0.2 ms，`POST /api/refresh` 回环往返 **27.6 ms**，0 控制台错误；与 0.3.3 标签页（16.5 ms / 316 节点）属**不同表面**，面板对比卡标「新表面」而不伪造百分比。真实 WebView2 原生窗（Win32 1800×1200 @150%）：导航 → 页面就绪 **2,338 ms**（`navToReadyMs` 2,339.09，`window.log` 三次启动均 2,292–2,338 ms），工作集 窗口 47 MB / detached Node 服务 54.1 MB / 6 个 WebView2 进程合计 455.2 MB，`SciDataFloatingWindow.exe` 23,040 B，WebView2 SDK DLL 947,280 B，浮窗 bundle `floating-server.js` 36,745 B / `floating-app.js` 79,947 B / `floating-app.css` 64,853 B。
- **真实 UAT 结论**：独立窗在真实桌面可见、无边框 + 圆角、可在整屏任意位置移动/缩放/停靠/最大化/折叠/最小化、关闭重开后恢复 `window-state.json` 记录的位置与尺寸；DSH 主窗最小化后仍显示运行；关闭标签/DSH 面板后由 detached server + 原生窗继续运行。**如实说明环境限制**：本机工具派生窗口在 DSH 前台无法获得 `WS_EX_TOPMOST` 覆盖（`exStyle=0x50000`、`SetWindowPos(HWND_TOPMOST)` 返回 True 但被宿主/Harness 窗口管理层压制），属该机窗口管理约束、非代码缺陷；按 `restore`/前台后可见。
- **测试与打包**：TS **257/257**（client 40、floating 34 等 7 个文件）、Python **96/96**、`tsc -p tsconfig.json` / `tsconfig.floating.json` / `tsconfig.test.json` 全部通过，`node scripts/audit.mjs --check`（13/13）与 `node scripts/sync-dashboard.mjs --check` 通过；tarball 约 **3.72 MB / 36 文件**（`bench/package-stats-0.3.4.json`；0.3.3 为 2,012,198 B / 24 文件，增量来自 3 枚 WebView2 DLL 947 KB + 浮窗 bundle ~181 KB + 2 张新截图 1.38 MB（其余为 lib/index.js 与 client.js 增长））；运行时依赖仍只有 `yaml@2.9.1`。npm 0.3.4 与 awesome-dsh-plugin 条目（PR #26062）在合并 main 后立即发布/更新。

## 0.3.3：实时只读数据面板外观重做与架构升级（历史版本）

- **入口位置不变，仍是原生标签行**：沿用 `0.3.2` 已用真实 UAT 证明的 `conversation.view` 注册（`scidata-dashboard`，`order: 20`）。DSH 0.3.0-rc.5 实测 tablist 为 `对话 / 轨迹 / 数据面板`，三者同父、同为 `y=40`、`height=35`、中心 `y=58`；旧 header utility 入口不存在。宿主只提供“对话/轨迹”两个内置标签，因此截图不会出现另一宿主中的“上下文/编队”，但所在行与官方扩展机制一致。
- **第一眼即完整实时界面**：`0.3.2` 的“摘要 → 再点打开完整面板”引导页已移除；点开 `数据面板` 标签后首屏直接是完整只读概览——5 个 KPI（保留行数 30/30、真实缺失率 3.33% = 1/30、插补填充 1、异常截断 1、契约/漂移门禁 PASS）、环形图 30/30 + 图例、5 段清洗时间轴、4 条列画像分段条、列统计与分组（`sim_id` / `step` 标识列、`unique_sim_id = 10`）、运行指纹 `sha256:7b69cf34…` 与只读声明，离线基准 / 性能 / 审计三张卡以紧凑标题卡呈现并可展开。
- **指标语义严格区分**：首屏实时 KPI 只展示当前数据的只读审计值，不出现离线基准的“缺失修复准确率”。清洗恢复准确率 58.1%、异常 F1 0.938、漂移 F1 1.0 收进独立的**离线合成基准评测 / Benchmark（synthetic / offline）**折叠卡，带“离线 · synthetic / offline”橙色徽标与免责 banner，明确写明“不是当前运行数据的指标，也不代表面板会自动改数”。
- **外观与交互**：深色主题为默认观感、浅色主题同步适配（全部颜色来自 DSH 主题 token、`color-mix` 与 `currentColor`，无字面量颜色，支持 `prefers-reduced-motion`）。保持拖动、左/右/底部停靠（带“松手停靠到左侧”虚线提示）、8 向 resize、最大化/还原、折叠、90%–120% 缩放、卡片/KPI 筛选、悬停 tooltip、Tab 焦点环、Alt+M / Alt+C / Alt+± / Alt+0、Escape 关闭并恢复焦点、390×844 移动端全屏与本地偏好持久化。窄容器下头部使用容器查询自动换为两行（标题行 + 控件行），左侧停靠 620px 与移动端 390px 均不溢出。
- **架构分层**：客户端拆为 ① 事件/状态适配层（读取 `scidata-audit/v1` 实时快照，按需监听、面板不可见或折叠时暂停、节流/防抖刷新，`live` / `stale` / `error` 状态机）；② 渲染层（KPI、环形图、时间轴、分段条、列画像、折叠列表由纯 view-model 辅助函数生成）；③ 缓存与生命周期层（per-mount controller、快照缓存、observer/listener 在卸载或关闭时释放）。`src/scidata/audit.ts` 在 TypeScript 侧镜像 Python 的 `scidata-audit/v1` 结构并做字段校验。
- **Python 核心 1.0.4（只读审计架构，不改默认清洗）**：新增 `scidata_pipeline.audit`（`AUDIT_SCHEMA = "scidata-audit/v1"`、`build_audit` / `load_audit_files` / `format_audit_text` / `audit_gates`、分组 `summary.groups`），`build_validation_report` 拆至 `scidata_pipeline.validation`（保留 `cli._build_validation_report` 别名），新增 `scidata audit` 子命令；`run_batch.py --config configs/demo.yaml` 仍输出“填充缺失 1 个，截断异常 1 个 / 样本数 30”，旧入口与旧 tag（`v1.0.0`–`v1.0.3`）不变。
- **真实性能与 DOM（Chrome headless/CDP，1440×1080，DSH 0.3.0-rc.5 隔离 home，11 轮中位数）**：`0.3.3` 打开 **16.5 ms / 316 DOM 节点**（暖启动 16.15 ms，主线程任务 14.97 ms，其中样式 ≈3.2 ms、布局 ≈1.9 ms）；相对 `0.3.0` 为 **8.3 ms / 335 节点**（+8.2 ms，节点 −19 / −5.67%），相对 `0.3.1` 为 **23.2 ms / 476 节点**（−6.7 ms / −28.88%，节点 −160 / −33.61%），相对 `0.3.2` 为 **8.4 ms / 132 节点**（+8.1 ms，节点 +184）。如实说明：`0.3.3` 把完整界面在首屏一次渲染出来（4 张展开卡 + 3 张紧凑卡），因此比 `0.3.2` 的“只画摘要、其余按需展开”必然更重，但相对 `0.3.0` 节点更少、相对 `0.3.1` 的回退已大幅收回；七卡全展开为 595 节点，收起恢复 316，不是把内容藏起来还留在 DOM。原生标签切换 22.5 ms（`0.3.2` 22.4 ms），宿主“对话→轨迹”切换 131.4 ms（`0.3.2` 162.5 ms）。
- **交互与刷新实测**：筛选切换 31.0 ms / 267 节点（`0.3.2` 30.7 ms / 103 节点；`0.3.3` 筛选“离线基准”会展开该卡，节点更多属预期）；拖动为 7 轮稳态移动中位 31.8 ms、CDP `TaskDuration` 9.46 ms；resize（+40×30 再恢复）7 轮中位 32.0 ms、`TaskDuration` 5.33 ms；最大化 26.1 ms；实时刷新点击 61 ms 后回到 `live · 已刷新 · HH:MM:SS`。注意 `0.3.3` 的拖动/resize 是双 rAF 帧时间（无头软件栅格下量化到 ≈16.7 ms 帧）并另记主线程任务时间，与 `0.3.2` 的单次测量口径不同，**不直接宣称更快或更慢**；曾试做的 transform 拖拽方案因探针测量无任务时间收益（3.5–4.4 ms 对同量级 left/top）已回退，不做无收益改动。
- **真实数据与一致性**：插件 vs 直接 Python CLI **9/9 一致**，热调用均值 **630.75 ms vs 618.21 ms**（+12.54 ms，+2.03%），冷启动均值 **993.88 ms**；加载/内存对照冻结的 0.3.2 包（15 runs 中位）：import **57.29 → 55.43 ms**，create **3.48 → 3.53 ms**，import 堆增量 **2.844 → 2.888 MB**，RSS 增量 **5.586 → 5.664 MB**（小幅波动，如实记录在 `results-load-0.3.3.json`）；TS 与 Python 只读审计输出 **17 个字段完全一致**（`audit-parity-0.3.3.json`）。离线合成质量基准继续沿用未改清洗语义的冻结结果：整体准确率 **85.85%**、异常 F1 **0.938**、漂移 F1 **1.0**、核心/CLI 与插件/CLI 均 **5/5**。
- **包体**：`0.3.2 → 0.3.3` tarball **1,841,818 B → 约 2.01 MB**（约 +9%），仍为 24 个文件；最终精确字节以 `bench/package-stats-0.3.3.json` 为准；增量来自 `client.js` **165,168 → 206,173 B**（+41,005 B，新面板 UI/样式/适配层）与核心 `lib/index.js` **92,202 → 104,014 B**（+11,812 B，审计/校验模块），PNG 12 张 **1,784,863 → 1,935,924 B**（重制 4 张 0.3.3 截图）。运行时依赖仍只有 `yaml@2.9.1`。
- **原始证据与发布状态**：见 `BENCHMARKS.md`、`bench/results-0.3.3.json`、`results-load-0.3.3.json`、`interaction-0.3.3.json`、`audit-parity-0.3.3.json`、`audit-0.3.3.json`、`package-stats-0.3.3.json` 与最终真实 UAT 截图。npm/社区本轮不发布，tarball 仅作隔离安装与后续交接。

> 0.3.3 历史面板截图（旧内嵌面板、旧 `screenshot-9`–`12`）已随 0.3.5 清理旧内嵌面板一并移除；当前界面见上方 0.3.5 真实截图。

## 0.3.2：原生标签入口与轻量渐进披露（历史版本）

## 0.3.1：交互式只读数据面板与审计（历史版本，版本号已回正）

- **入口位置**：数据面板入口注册到 DSH 官方扩展点 `conversation.session.header.utilities`（`@deepseek-ai/dsh-client-ui-conversation`），在真实 DSH 0.3.0-rc.4 会话页中与“会话面板”同一行、在其右侧、位于 `对话 / 轨迹` tabs 正上方（实测 header 文本顺序：审查想法的前提与风险 / research-team / 会话面板 / 数据面板 / 对话 / 轨迹）。**为什么不能直接塞进 tabs 行**：DSH 0.3.0-rc.4 的 tabs 行由会话视图注册表（`conversation.view`）驱动，只接受视图 tab，不支持悬浮工具按钮；且当前版本实际只有“对话/轨迹”两个 tab（没有“上下文”tab）。因此使用最接近且官方支持的 header utilities 扩展点，不修改/破坏宿主 DOM。
- **交互能力**（`client.js`，无新增运行时依赖）：拖拽移动、拖到左/右/底部边缘吸附停靠、工具栏停靠切换（浮窗/左侧/右侧/底部）、8 向 resize、最大化/还原（按钮、双击标题栏、Alt+M）、折叠/展开（Alt+C）、内容缩放 90%–120%（Alt+±/0）、卡片筛选（全部/清洗/质量/漂移/性能/审计 + KPI 快捷筛选 + 方向键）、悬停/聚焦 tooltip、Tab 焦点环、Esc 关闭并把焦点恢复到入口、`localStorage` 记忆窗口位置/尺寸/缩放/筛选、移动端（≤720px）强制全屏且隐藏 resize/停靠控件、浅色/深色主题 token、reduced-motion 支持；窗口为 `role="dialog" aria-modal="false"`，不阻塞会话。
- **只读与审计**：面板仍是只读复述/审计/验证/可视化层——不改数据、无黑盒/LLM 推断、清洗只由显式配置驱动；新增 Audit 卡展示 `scripts/audit.mjs` 核对的 9 个真实输入文件 SHA-256（质量评测、契约、校验输出、manifest、0.3.1 基准/加载/交互、版本声明、package.json），支持复制指纹，并提供只读声明。`client.js` 数据仍由 `scripts/sync-dashboard.mjs` 从真实 JSON 同步，不手写假数据。
- **真实评测与对比**（口径见 [`BENCHMARKS.md`](BENCHMARKS.md)，原始数据 `bench/results-0.3.1.json` / `results-load-0.3.1.json` / `interaction-0.3.1.json` / `audit-0.3.1.json`）：
  - 插件 vs 直接调 Python CLI **9/9 样本一致**（`ok`/退出码/`summary.json`/`cleaned.csv` SHA-256）；插件热调用均值 **740.79 ms** vs CLI **739.92 ms**（+0.87 ms，约 +0.12%）；冷启动均值 **1225.41 ms**。
  - 加载/内存（7 runs 中位）：0.3.0 → 0.3.1 import **41.38 → 42.04 ms**、create **3.24 → 3.21 ms**、import 堆增量 **2.989 → 2.984 MB**、RSS 增量 **7.111 → 7.205 MB**；`lib/index.js` 维持 92,202 B（核心未改）。
  - 真实浏览器交互（Chrome headless/CDP，1440×1080）：0.3.0 详情页 modal 打开中位 **8.0 ms / 335 DOM 节点**；0.3.1 浮窗从详情摘要打开 **23.2 ms / 476 DOM 节点**（顶部入口打开单独测得 **20.3 ms**），筛选切换 **16.7 ms**、拖动响应 **13.8 ms**、resize 响应 **6.1 ms**。0.3.1 为新增交互控件与 9 行审计增加了约 141 个节点和约 14 ms 打开耗时（未优于 0.3.0 的只读 modal），这是明确记录的权衡，未用假数据掩盖。
  - 质量评测沿用冻结的 0.3.0 P0 结果（Python 核心未改，seed 20261222）：整体准确率 **85.85%**，核心 vs CLI **5/5**、插件 vs CLI **5/5**；`bench/quality/results-0.3.0.json` 未改动。
- **测试**：TS **210/210** 通过（client 36、feedback 87、scidataTools 50、framework 16、pythonRunner 21）；Python 回归 **87/87**；`pnpm run audit`（9/9）与 `node scripts/sync-dashboard.mjs --check` 通过。
- **验证记录与发布状态**：见下文“验证记录 → 0.3.1（历史）”；`0.3.1` 曾准备 `dsh-plugin/dist/dsh-scidata-plugin-0.3.1.tgz` 与发布交接，npm 与 awesome-dsh-plugin 未发布、未更新。

## 它能干什么

装进 DSH 之后，你对着会话说一句「把 demo 跑一遍」或者「用这个配置清洗一下」就够了，不用自己写 pandas：

1. **读原始日志**（CSV）：`sample_raw.csv` 这种仿真 / 实验记录。
2. **清洗**：缺失值按中位数或均值补上，离群值按 `iqr` / `mad` / `zscore` / `percentile` 截断到边界内。
3. **出结果**：写一份 `cleaned.csv`，一份 `summary.json`（样本数、均值、标准差、最小 / 最大值、耗时 p50 与总计、清洗口径与截断个数）。
4. **跑之前先验配置**：schema 过不了就直接失败，不会先跑半小时再告诉你 YAML 写错了。

![装上之后 DSH 里多出四个工具：scidata_demo、scidata_run、scidata_validate、scidata_feedback](assets/screenshot-1-tools.png)

### ① 一句话跑通演示

![在会话里调用 scidata_demo，终端里打印四步进度与产物路径](assets/screenshot-2-demo.png)

### ② 同一条管线换口径重跑

想对比 IQR 和 MAD 的差别，不用改配置文件——调用时带上 `outlierMethod: "mad"`、`chunksize: 10` 就行，插件在配置旁边写一份临时 YAML 交给 Python，跑完删掉，源文件一个字节不动。

![scidata_run 覆盖 outlierMethod 与 chunksize 后的边界、截断数与均值变化](assets/screenshot-3-override.png)

### ③ 看清楚到底改了哪几个格子

![sample_raw.csv 与 cleaned.csv 并排对比，空值被补、9999.0 被截断](assets/screenshot-4-diff.png)

> 图 2–4 的界面与数字来自本机 2026-12-21 的真实运行结果（DSH `0.3.0-rc.4`、Python `3.13.16`、pandas `3.1.2`；`0.2.4` 时重新实测：`scidata_demo` 521 ms、`scidata_run` 517 ms、`scidata_validate` 389 ms、`scidata_feedback` 3 ms，图里的数字都能在当次 `summary.json` / 收件箱记录里对上）。`0.2.8` 重新生成了图 1（耗时改为 0.2.8 基准实测的 432 / 411 / 352 ms，feedback 为本地渠道 3 ms）与图 8，把图 2–4 的窗口徽章统一重绘为 `v0.2.8`（界面与数据未改动），并重拍了图 5–7。`0.2.4` 在此基础上新增了 `scidata_feedback` 工具与“反馈意见 / Feedback”按钮；`0.2.5` 把该按钮从页面右下角的浮窗挪到**插件详情页的启用开关旁边**（见下文）；`0.2.6` 是依赖与工程维护版本，界面与行为不变；`0.2.7` 把反馈的**默认提交渠道改为 GitHub**——点提交后生成预填好类型、标题、详情与插件版本的 GitHub Issue 并在新标签页打开 `github.com`，无需任何令牌（`local` / `webhook` 仍可配置）；`0.2.8` 是**框架化与占用优化版本**——模块边界清晰、工具/命令/服务/反馈渠道可插拔注册，构建改为 esbuild 单文件产物，并用真实基准评测了插件 vs 直接调 Python CLI 的一致性与开销（见下文 [0.2.8：可扩展框架与占用优化](#028可扩展框架与占用优化) 与 [`BENCHMARKS.md`](BENCHMARKS.md)）；`0.3.0` 是 **P0 数据质量与数据面板版本**——接入 `profile` 数据契约、`validate --baseline` 漂移门禁与 `quality-bench` 真实评测，并新增插件详情页内联摘要与完整卡片式数据面板（对应 0.3.0–0.3.3 历史阶段；0.3.5 已清理旧内嵌面板并改为视频页 + 独立悬浮窗，见上方 0.3.5 章节）。

**什么时候用得上**：仿真跑完想快速看一眼数据质量；清洗口径要跟同事对齐、需要有据可查的 summary；批量跑实验前先验配置。
**不适合**：想要图形界面点点点，或者数据源不是 CSV + YAML 的场景。

安装（DSH 0.2.x / 0.3.x）：

```bash
dsh plugin --profile web add dsh-scidata-plugin
```

装完把插件行的 `projectRoot` 指到 scidata-pipeline 仓库根、`pythonPath` 指到装了 `pandas` / `numpy` / `PyYAML` 的解释器即可，细节见下面的[配置项](#配置项)。

## 定位与实现

> **定位：TypeScript 包装 + 调用现有 Python CLI；外加一个有真实后端的应用内反馈入口。**
>
> - `scidata_demo` / `scidata_run` / `scidata_validate` 只做三件事：用 `defineTool` 声明参数/输出 schema；在 `execute` 里用异步 `child_process.spawn` 调用现有 Python CLI；转发取消信号、设置超时、捕获有界 `stdout`/`stderr`、映射退出码，并在卸载时清理子进程。清洗、统计、校验规则仍全部由 Python 实现，**没有把清洗逻辑重写成 TypeScript，也没有修改 Python 核心代码或旧入口**。
> - `0.2.5` 起，**“反馈意见 / Feedback”** 入口挪到了**插件详情页的启用开关旁边**（与开关同一行、紧邻开关，打开插件页即可看到；`0.2.4` 是页面右下角的常驻浮窗）。同时保留 `/scidata-feedback` 命令和 `scidata_feedback` 工具。点击按钮打开可访问的应用内模态对话框，通过 DSH 客户端命令通道提交到 Host 侧真实服务：**`0.2.7` 起默认走 GitHub 渠道**——生成含反馈类型、标题、详情与插件版本的预填 GitHub Issue 并在新标签页真实打开 `github.com`（无 token 也能用；未登录时先跳登录页，登录后回到预填页面），由用户在 GitHub 页面点 “Submit new issue” 完成提交；也可配置为写入本机 JSON 收件箱或 Webhook 真实 POST。**不是只弹一个假提示或 `mailto:` 占位链接。**

## 0.2.8：可扩展框架与占用优化（历史版本）

`0.2.8` 在不改变四个工具参数/输出、反馈行为与界面的前提下，把源码整理成三层可扩展结构，并改用 esbuild 构建单文件产物。

### 模块边界与注册机制

| 模块 | 职责 |
| --- | --- |
| `src/core/registry.ts` | 泛型 `Registry<T>`：`register(id, item)` 返回幂等 disposer，拒绝空 id 与重复 id；`require` / `get` / `has` / `ids` / `list` / `entries` / `size` / `registerAll`（原子注册，失败逆序回滚）/ `clear`。工具、命令、服务、反馈渠道都注册在各自的 `Registry` 上。 |
| `src/core/feature.ts` | `defineConfigSection`、`defineFeature`、`createPluginRuntime({ id, features })`。每个特性声明自己的配置分区（`keys` + `parse`）与 `setup(ctx)` 贡献（`tools` / `commands` / `services` / `disposers`）；运行时启动即校验特性 id 与配置 key 唯一；`parseConfig` 拒绝未知 key 并聚合各分区 issues；`create` 按特性顺序装配，`dispose` 逆序清理且幂等。 |
| `src/scidata/*`（`scidataFeature`） | `config.ts`（默认值、环境变量、`ScidataToolError`）、`paths.ts`（词法 + realpath 边界校验）、`cli.ts`（`SciDataCli`：`demo` / `run` / `validate`、派生 YAML、**能力三态缓存**）、`output.ts`（严格输出 schema、失败映射、渲染）、`tools.ts`（3 个 SciData 工具与 `scidataFeature`）。 |
| `src/feedback/*`（`feedbackFeature`） | `model.ts`（输入校验/规范化、回执与错误类型、GitHub Issue URL）、`channels.ts`（`FeedbackChannelAdapter` 接口 + `FeedbackChannelRegistry` + 内置 `local` / `webhook` / `github` 适配器）、`service.ts`（`FeedbackService`：配置解析、渠道校验、提交、在途请求计数与清理）、`tools.ts`（`scidata_feedback` 工具、`/scidata-feedback` 命令、`feedbackFeature`）。 |
| `src/plugin.ts` | 统一装配：`createScidataRuntime`、`createScidataBundle(options)`、`parseScidataPluginConfig`，并统一再导出全部框架 API 与旧公开符号。 |
| `src/index.ts` | 仅保留 `name` / `inject` / `Config` / `apply`：解析配置 → `createScidataBundle` → 用 `ctx.effect` 注册 4 个工具、`/scidata-feedback` 命令与卸载清理。 |
| `src/runtime/pythonRunner.ts` | 与 0.2.7 完全相同（异步 spawn、有界输出、取消/超时、进程树清理）。 |

**能力缓存（`SciDataCli`）**：对 `package` / `demo` / `run` / `clean` / `validate` 各自维护 `unknown | supported | unsupported` 三态。只有「CLI 明确返回 invalid choice 或模块缺失」才缓存为 `unsupported`；spawn 错误、超时、真实业务失败不缓存，下一次调用仍会重新探测。`v1.0.3` 没有 `run` 子命令，因此 `scidata_run` 在进程内首次调用仍会经历一次 `run → clean` 回退，之后直接走 `clean`；`validate` 的回退路径复用首次探测到的 `stderr`。`yaml` 仅在需要派生配置时通过 `await import('yaml')` 懒加载。

### 扩展方式

**追加自定义反馈渠道**：实现 `FeedbackChannelAdapter` 并通过 `channels` 注入，配置校验会自动接受新渠道 id（`feedback.channel` 的可选值 = 内置三渠道 + 追加渠道）：

```ts
import { createScidataBundle, type FeedbackChannelAdapter } from 'dsh-scidata-plugin'

const consoleChannel: FeedbackChannelAdapter = {
  id: 'console',
  deliver(submission) {
    console.log(submission.id, submission.title)
    return {
      ok: true,
      id: submission.id,
      createdAt: submission.createdAt,
      channel: 'console',
      status: 'submitted',
      message: 'Feedback accepted by console channel.',
    }
  },
}

const bundle = createScidataBundle({
  feedback: { channel: 'console' },
  channels: [consoleChannel],
})
```

`local` / `webhook` / `github` 本身就是同一接口的适配器（`createLocalChannelAdapter`、`WebhookChannelAdapter`、`createGithubChannelAdapter`，默认由 `createDefaultChannelRegistry()` 注册），自定义渠道的 `validateConfig` / `pendingCount` / `dispose` 会被 `FeedbackService` 统一调用。

**追加自定义特性（工具/命令/服务/配置分区）**：`createScidataBundle({ features: [...] })` 会把额外特性排在 `scidataFeature` 与 `feedbackFeature` 之后装配；特性可读取自己的配置分区、`options` 与前面特性注册的服务（`runner`、`cli`、`feedback`）：

```ts
import { createScidataBundle, defineConfigSection, defineFeature } from 'dsh-scidata-plugin'

const auditSection = defineConfigSection<{ enabled: boolean }>({
  keys: ['audit'],
  parse(source) {
    const raw = (source.audit ?? {}) as { enabled?: unknown }
    if (raw.enabled !== undefined && typeof raw.enabled !== 'boolean') {
      return { ok: false, issues: ['audit.enabled must be a boolean'] }
    }
    return { ok: true, value: { enabled: raw.enabled === true } }
  },
})

const auditFeature = defineFeature({
  id: 'audit',
  config: auditSection,
  setup(ctx) {
    if (!ctx.config.enabled) return
    // ctx.service('cli') / ctx.service('runner') / ctx.service('feedback') 可用
    return { disposers: [() => {/* 插件卸载时逆序清理 */}] }
  },
})

const bundle = createScidataBundle({ features: [auditFeature] })
```

额外特性贡献的 `tools` / `commands` 会随 `bundle.tools` / `bundle.commands` 一起注册与注销；配置里的 `audit` 键会被 `Config` 与 `apply()` 的严格校验接受（未知 key 仍被拒绝）；特性 id 或配置 key 重复会在 `createScidataRuntime` 阶段直接报错。`src/index.ts` 仍是唯一被 DSH 加载的入口，`apply()` 的注册顺序与清理语义与 0.2.7 完全一致（见 `tests/framework.test.ts` 与既有 `tests/scidataTools.test.ts`）。

### 真实评测（插件 vs 直接调 Python CLI 基线；0.2.7 → 0.2.8）

![0.2.8 框架结构与真实评测总览：模块边界、可插拔渠道、测试/产物/加载/耗时数据](assets/screenshot-8-framework-bench.png)

完整口径、样本与原始数据见 [`BENCHMARKS.md`](BENCHMARKS.md)（原始 JSON 在 `bench/results-0.2.7.json`、`bench/results-0.2.8.json`、`bench/results-load.json`）。要点：

- **一致性 9 / 9 样本**（W1 `scidata_demo`、W2–W6 `scidata_run` 含 `chunksize`/`outlierMethod` 覆盖与 4000 行合成数据、W7–W9 `scidata_validate` 正常/ schema 失败 / 质量失败）：`ok`、`exitCode`、结构化 `summary.json`（排除含绝对路径与时间戳的 `manifest`）深度相等，`cleaned.csv` SHA-256 相同。两侧各自持有隔离的 Python 包拷贝与工作区，override 样本的基线由 PyYAML 独立派生配置。
- **运行时开销**：热调用均值 403.7 ms（插件）vs 391.7 ms（Python CLI 基线），包装层平均 **+12.0 ms（约 +3.1%）**；`scidata_run` 类样本（W2–W6）均值 **429.6 ms vs 0.2.7 的 779.6 ms（−44.9%）**——0.2.7 每次 `scidata_run` 都要先跑一次必然失败的 `run` 再跑 `clean`，0.2.8 进程内首次探测后走缓存直接 `clean`，产物与基线逐字节一致。
- **加载与内存**（新 Node 进程 9 次中位数）：`import` 74.12 → **38.07 ms（−48.6%）**，import 后堆增量 5.16 → **2.96 MB（−42.6%）**，RSS 增量 8.91 → **5.98 MB（−32.9%）**。
- **体积与文件**：`lib/` 12 文件 128 KB → **1 文件 90,190 B**；8 张截图 256 色量化后合计 **1,053,571 B**（原 7 张 2,905,039 B，−63.7%）；npm 包 29 → 20 个文件，tarball 约 2.87 MB → 约 1.08 MB（−62.5%）；运行时依赖仍只有 `yaml@2.9.1`（改为按需加载）。
- **测试**：Vitest 5 文件 **198 通过**（新增 `tests/framework.test.ts` 16 例）；Python 核心回归 74 通过（核心未改）。

## 提供的工具

| 工具 | 参数（DSH `ParameterSchemaSpec`） | 行为 |
| --- | --- | --- |
| `scidata_demo` | 可选 `configPath`（默认 `configs/demo.yaml`）、可选 `workdir` | 优先 `python -m scidata_pipeline demo`；包或子命令不可用时回退 `python src/run_batch.py --config <configPath>` |
| `scidata_run` | 必填 `configPath`；可选 `chunksize`（正整数）、`outlierMethod`（`iqr` / `mad` / `zscore` / `percentile`）、`workdir` | 优先 `python -m scidata_pipeline run --config <configPath>`；`v1.0.3` 没有 `run` 子命令时回退到 `clean --config`；Python 包不可导入时回退到 `src/run_batch.py --config` |
| `scidata_validate` | 必填 `configPath`；可选 `workdir` | `python -m scidata_pipeline validate --config <configPath>`；包或子命令不可用时显式降级为“配置与输入文件存在性检查” |
| `scidata_feedback` | 必填 `category`（`bug` / `idea` / `question` / `other`）、`title`、`details`；可选 `contact` | 校验并规范化反馈，按 `feedback.channel` 返回预填 GitHub Issue URL（`github`，默认，无需 token）、写入本机收件箱（`local`）或 POST 到 Webhook（`webhook`） |

SciData 三个工具的行为细节：

- `scidata_demo` 只有在解析后的 `configPath` realpath 等于默认 `configs/demo.yaml` 时才走原生 `demo`；显式传入其他配置时走旧入口，因为原生 `demo` 不接受 `--config`。
- `scidata_run` 提供 `chunksize` 或 `outlierMethod` 时，用 `yaml`（运行时依赖 `yaml@2.9.1`）解析源配置并直接编辑文档，再在源配置同目录生成权限 `0600`、名字为 `.dsh-scidata-<pid>-<随机>.yaml` 的临时派生 YAML：设置 `chunksize`、`outlier_method`，并在设置 `outlier_method` 时设置 `outlier_chain: []`（Python 中 `outlier_chain` 优先于 `outlier_method`，必须清空覆盖才生效）。该方式保留原有注释与 `...` 文档结束标记，也支持 flow 根映射（`{a: 1}`）以及 `...` 后还有注释/空行的合法源文件；对 PyYAML 会接受的重复键，先删除所有同名旧键再写入覆盖值；源 YAML 语法非法或顶层不是 mapping 时，在启动 Python 前抛 `INVALID_CONFIG`。源配置不修改；正常返回、抛错和 abort 时都在 `finally` 中删除临时文件，进程被强杀时可能残留。
- `scidata_validate` 的降级路径只读取顶层 `input:` 标量并检查配置文件与输入文件是否存在且为普通文件，stdout 带 `[validate:fallback]`，`summary` 为 `{kind:'validate',mode:'fallback',valid:true,inputPath}`，**没有执行 schema / 质量规则**。原生 `validate` 仅当退出码为 1、stdout 含独立成行的 `[validate] schema: OK|FAIL` 或 `[validate] quality: OK|FAIL` 判定，且 stdout/stderr 均不含 Python traceback 时映射为 `VALIDATION_FAILED`；只有 `[validate]` banner/前缀或内部异常 traceback 仍为 `NON_ZERO_EXIT`。
- 三个 SciData 工具的成功和“子进程失败”结果都使用同一个严格对象 schema（`additionalProperties: false`）：`{ ok, exitCode, summary, cleanedPath, summaryPath, stdout, stderr, error }`。`error` 成功时为 `null`，失败时为 `{ code, message }`；`summary` 是读取到的 `summary.json`（`validate` 为固定摘要，失败为 `null`）；`stdout`/`stderr` 分别有界捕获（默认每流 32 KiB，见下文 `maxOutputBytes`）。`output.render` 把规范对象渲染为一个 `text` 内容块；内嵌 `summary` 文本超过 16K 字符时保留头尾并标注截断，完整 JSON 仍保存在 `summaryPath` 和规范输出对象中。
- 参数校验、路径校验等**调用前/周边错误**以 `ToolArgsError`（DSH `INVALID_ARGS`）或 `ScidataToolError` 抛出；调用方主动取消抛出 `AbortError`，不伪装成 `ok:false`。

## 反馈入口：按钮、命令和工具

### 用户看到的入口

- **紧邻开关的按钮**：在插件详情页的 `plugins.detail.actions` 槽位注册 `scidata-feedback`（`order: 10`），位置在该插件行自身的启用开关与卸载按钮之前，也就是开关**旁边**，与开关同一行；按钮可见文案随语言为“反馈意见 / Feedback”或“Feedback / 反馈意见”，`title` / `aria-label` 为“打开 SciData 反馈表单（提交后跳转 GitHub 提交 Issue）”（英文 `Open the SciData feedback form (submits via a prefilled GitHub issue)`），并带 `aria-haspopup="dialog"`、`aria-expanded`、`aria-controls`，尺寸与样式贴合插件页控件（28px 高、小圆角、透明底，hover/near 状态用主题 token）。为免在别人的插件页出现本插件按钮，渲染前会按槽位 `subject` 过滤：`bundle` 比对包名 `dsh-scidata-plugin`，`row` 比对模块名/行 id，`item` 比对条目 id，不匹配则不渲染。用户不需要先知道斜杠命令，也不需要回到对话页。
- **会话选择与无会话兜底**：根槽位通过标准 `useSessions` Hook 读取 `SessionListState`，优先选择 `retainedBy.mainView > 0` 的当前会话；若没有主视图标记，则取列表中最新的普通会话（跳过 subagent/side 会话）。仅当提交时仍没有任何可提交会话，才调用 `ctx.sessions.create()` 创建一个空白会话再经 `/scidata-feedback` 提交；只是渲染按钮或打开表单不会提前创建会话。若创建失败/返回空，表单显示本地化错误且不调用命令服务。
- **应用内表单**：点击按钮打开可访问的模态对话框（`role="dialog"`、`aria-modal="true"`，遮罩+面板，不依赖浏览器 `alert`/`confirm`）。包含类别下拉、标题、详细描述、可选联系方式、实时字数计数、当前提交去向与隐私提示、提交/取消/关闭、“再写一条”。副标题写明“提交后会打开预填好的 GitHub Issue 页面”；提交去向在默认配置下显示“GitHub 预填 Issue（提交后跳转 github.com）”，隐私提示写明会生成预填好的 GitHub Issue（含类别、标题、详情与插件版本）并在新标签页打开 `github.com`、不会自动发布、无需任何登录令牌、仍需在 GitHub 页面点 “Submit new issue” 完成提交；主按钮为“提交并跳转 GitHub”。提交中禁用提交按钮并防止重复提交（按钮显示“正在生成 GitHub Issue…”），但允许关闭对话框让请求在后台继续；重新打开可看到结果。支持 Escape、遮罩点击关闭、Tab 焦点循环，关闭后焦点回到触发按钮，成功结果出现时焦点移到结果区；有校验错误、提交错误和成功状态（`role="alert"` / `role="status"`）。样式只使用主题 token，并适配窄屏、触摸目标与 `prefers-reduced-motion`。
- **真实提交链路**：客户端打开时先通过 `remote.commands.execute(sessionId, '/scidata-feedback ui:info', [])` 获取真实渠道；提交时调用 `remote.commands.execute(sessionId, '/scidata-feedback ui:b64:<base64url JSON>', [])`，使用带版本号的 JSON 信封传递结构化结果/错误。Host 命令调用 `FeedbackService.submit()`，与 `scidata_feedback` 工具共享同一套校验、渠道和错误映射。UI 不会在命令失败时假装成功，也不会自动把错误降级成别的渠道。
- **GitHub 默认渠道的跳转流程（0.2.7）**：Host 返回 `{channel:'github', status:'ready', id, createdAt, repository, labels, plugin}` 的结构化回执（不含正文与 URL）；客户端用服务端返回并再次校验的仓库/标签/版本元数据 + 当前草稿在本地重建预填链接（`https://github.com/<owner>/<repo>/issues/new?title=…&body=…`，`title` 为 `[类别] 标题`，`body` 含详情、反馈编号、类别、`**Submitted from:** DSH · dsh-scidata-plugin 0.2.7`、创建时间与可选联系方式），随后调用 `window.open(href, '_blank')` 在新标签页打开，并立即把返回窗口的 `opener` 置为 `null`（防止新页面脚本回连）。这次打开发生在表单提交的点击手势之后，真实浏览器会放行；若 `window.open` 被拦截（返回 `null`）或抛错，回执不会谎称已打开，而是提示“浏览器阻止了自动打开新标签页”，并保留醒目的主按钮“在 GitHub 打开 Issue”（`<a href=… target="_blank" rel="noopener noreferrer">`）与可点击的预填链接。整个链路**不需要 token、不发网络请求、不写本机收件箱**；未登录 GitHub 时浏览器会先落在 GitHub 登录页，登录后回到预填的 `issues/new` 页面。**插件不会自动创建 Issue，最终仍由用户在 GitHub 页面点击 “Submit new issue”。**
- **隐私边界（重要）**：命令设置 `recordInput: false` 只阻止 DSH 把命令参数写入 `command/run` 事件；DSH 仍会记录命令返回的 `command/done.text`。因此本插件的命令回执被刻意设计为**不含反馈标题、正文、联系方式或预填 GitHub URL**：普通回执只有短状态与编号；UI 命令返回不含正文的结构化元数据，由客户端用当前草稿在本地重建 GitHub 预填链接。`local`/`webhook` 也不在命令结果中回传绝对路径或响应体。`scidata_feedback` **工具**按设计向模型返回规范结果（GitHub 渠道含预填 URL），调用方应将其视为包含反馈正文的数据，勿写入共享日志或公开分享。注意：默认的 GitHub 渠道下，浏览器打开的新标签页 URL 本身就包含预填的标题与正文（会出现在浏览器历史与 GitHub 的请求中）。
- **三种渠道的可见结果**：
  - `github`（默认）：Host 返回 `status: 'ready'`；客户端重建并打开预填 Issue 链接，回执标题为“已生成 GitHub Issue，请在 GitHub 页面提交 / GitHub issue ready — submit it on GitHub”；自动打开成功提示“已在新标签页打开预填好的 GitHub Issue。反馈还没发出去：请在 GitHub 页面检查内容并点击 ‘Submit new issue’ 完成提交；如果没看到新标签页，请点下方‘在 GitHub 打开 Issue’按钮”，被拦截时提示“浏览器阻止了自动打开新标签页”；主按钮“在 GitHub 打开 Issue”，并显示可追溯的反馈编号。旧版 Host 返回的纯文本回执仍按安全链接展示（不自动打开）。
  - `local`（需显式配置 `feedback.channel: local`）：显示已保存回执和反馈编号，明确说明“已保存到本机，尚未发送给维护者”；不会在会话命令日志里显示绝对路径。
  - `webhook`（需显式配置 `feedback.channel: webhook` + `endpoint`）：显示 HTTP 成功状态（2xx）与状态码；失败显示结构化错误，保留草稿可重试。
- 样式只用 DSH 主题变量 `--dsw-alias-*`（及 `color-mix`），不使用硬编码颜色；不导入任何 Harness Client 包，只用 DSH 注入的 `react`。
- 客户端只通过 `dsh.client` 清单在 Web 平台加载（`immediately: true`）；`inject` 精确声明实际依赖的包：`@deepseek-ai/dsh-api-remotes`（`remote`）、`@deepseek-ai/dsh-api-session-controller`（`sessions`）、`@deepseek-ai/dsh-client-locale`（`locale`）、`@deepseek-ai/dsh-client-ui-commands`（远程命令）、`@deepseek-ai/dsh-client-ui-layout`（`slots` 槽位系统）。运行期 Cordis 注入 `slots`、`locale`、`remote`、`remote.commands`、`sessions`（`remote` 与 `remote.commands` 都要声明，否则访问 `ctx.remote.commands` 会被 Cordis 拒绝，这是真实 DSH 联调中修过的问题）。
- 如果宿主没有 `commands` 服务，三个 SciData 工具仍能注册；`/scidata-feedback` 与按钮所依赖的命令链路不可用。UI 会提示“反馈命令当前不可用，请确认 dsh-scidata-plugin 已加载并重启 DSH”，而不会产生假成功。

### 实际界面（0.2.8 本机实拍）

打开“插件”页并点进本插件，页头那一行的启用开关右边就是“反馈意见 / Feedback”，点开是默认走 GitHub 的表单，提交后在新标签页打开预填好的 GitHub Issue，并给出回执、反馈编号与“在 GitHub 打开 Issue”按钮：

![插件详情页页头：反馈按钮在启用开关右边（实测按钮 rect [1174,86,155,30]，开关 [1122,91,36,20]，同一行、间隔 16px，视口 1418×982）](assets/screenshot-5-feedback-button.png)

![点开后的表单：类别 / 标题 / 详细描述 / 联系方式（可选），带字数计数；提交去向写明“GitHub 预填 Issue（提交后跳转 github.com）”，主按钮为“提交并跳转 GitHub”](assets/screenshot-6-feedback-dialog.png)

![提交后的回执：写明“已生成 GitHub Issue，请在 GitHub 页面提交”与“已在新标签页打开预填好的 GitHub Issue”，给出预填链接、反馈编号和“在 GitHub 打开 Issue”主按钮](assets/screenshot-7-feedback-receipt.png)

> 这三张由隔离 `DSH_HOME`（全新目录安装 `dsh-scidata-plugin-0.2.8.tgz`）+ Chromium UAT 的真实截屏合成（白底排版，截屏内容未改动）：插件详情页页头显示 `v0.2.8`，按钮 `display:flex; visibility:visible; pointer-events:auto`，边界 `[1174, 86, 155, 30]`，同一容器里启用开关 `[1122, 91, 36, 20]`（同一行，按钮在开关右侧 16px），中心 `elementFromPoint` 命中自身，同一页只有 1 个 `.dsh-sf-root`；对话框 `[369, 224, 680, 535]`，提交去向为“GitHub 预填 Issue（默认；提交后跳转 github.com）”，提交按钮“提交并跳转 GitHub”。用 CDP `Input.dispatchMouseEvent` 受信任点击提交后，Host 返回 `channel: 'github'` 的结构化回执，客户端重建 `https://github.com/wwweeerrr123/scidata-pipeline/issues/new?...` 并真实打开了一个新标签页（CDP `Target.targetInfoChanged` 捕获到 `openerId` 为 DSH 页面的新 page target；未登录的 headless Chrome 落在 GitHub 登录页，`return_to` 解码后正是该预填链接，含 `title=[idea] 插件页开关旁反馈入口实测 0.2.8`、`**Submitted from:** DSH · dsh-scidata-plugin 0.2.8`、`**Feedback ID:** 6be92a50-c780-4991-9419-271b043ec24d` 等字段）；回执显示“已生成 GitHub Issue，请在 GitHub 页面提交”、“已在新标签页打开预填好的 GitHub Issue…”、反馈编号 `6be92a50-c780-4991-9419-271b043ec24d`、预填链接以及“再写一条 / 在 GitHub 打开 Issue / 关闭反馈表单”三个操作（“在 GitHub 打开 Issue”为 `<a target="_blank" rel="noopener noreferrer">` 主按钮）。`~/.dsh/scidata-feedback` 与 `DSH_HOME` 下对应目录在提交前后均为 0 个文件（默认渠道不落盘）。390×844 移动端实测：按钮自动收成 `[340, 135, 30, 28]` 的图标按钮（文字改为仅对读屏可见的标签），仍在开关 `[288, 139, 36, 20]` 右侧 16px、不溢出视口，打开后的模态 `[8, 139, 374, 565]` 不溢出；浅色主题下按钮背景 `rgba(0,0,0,0)`、边框 `rgba(0,0,0,0.1)`、页面底色 `rgb(255,255,255)`。Chrome 控制台无 error/warning/exception。

### 输入约束（三端一致）

| 字段 | 规则 |
| --- | --- |
| `category` | 必填，`bug` / `idea` / `question` / `other` |
| `title` | 必填；规范化为单行（去除零宽/双向文本格式控制符，其余控制字符转空格、折叠空白、trim）后 **3–120 个 UTF-16 代码单元** |
| `details` | 必填；统一换行、去除零宽/双向文本格式控制符、C0/C1 控制字符（保留 `\n`/`\t`）、trim 后 **5–8000 个 UTF-16 代码单元** |
| `contact` | 可选；单行规范化（同样去除双向格式控制符）后 ≤200 个 UTF-16 代码单元；空串按未提供处理 |
| 完整命令参数 | `b64:<base64url UTF-8 JSON>` 或 JSON 对象文本；≤32 KiB |

### 反馈渠道配置（`feedback` 嵌套对象）

这些字段放在插件行 `config.feedback` 下（与 Python 的顶层 `timeoutMs` 分开；`feedback.timeoutMs` 只用于 Webhook）。配置错误分两类报错：插件顶层/`feedback` 的字段形状、未知键、错误类型、越界值等由 `Config` Standard Schema 与 `apply()` 中的 `parseScidataPluginConfig` 拒绝，报 `INVALID_CONFIG`；形状合法后在 `resolveFeedbackConfig` 才发现的渠道约束（如 `webhook` 缺少 `endpoint`、`tokenEnv` 指向未设置的环境变量）报 `INVALID_FEEDBACK_CONFIG`。

| 字段 | 默认值 | 说明 |
| --- | --- | --- |
| `channel` | `github` | `github`（默认：生成预填 Issue 并在新标签页打开 `github.com` 由用户提交，无需 token）、`local`（本机 JSON 收件箱）或 `webhook` |
| `directory` | `~/.dsh/scidata-feedback` | `local` 收件箱目录；支持 `~` / `~/...` / `~\...`；相对路径按 DSH 进程 cwd 解析为绝对路径。首次写入时 `mkdir(recursive, mode: 0700)`，文件以 `wx` + `0600` 创建；这两个 mode 只在 POSIX 生效，Windows 使用该目录从父目录继承的 ACL（不声称已验证更严格的 ACL）。 |
| `endpoint` | 无（`webhook` 必填） | `http://` 或 `https://` URL；不能内嵌用户名/密码；推荐 HTTPS，避免反馈正文与可选令牌明文传输。禁用重定向（`redirect: 'error'`）。 |
| `tokenEnv` | 无 | 环境变量名（字母/数字/下划线，不以数字开头）。配置时必须已在环境中设为非空，且去除首尾空白后只能包含可见 ASCII 字符（`!`–`~`，不允许空白/控制字符/非 ASCII）；发送 `Authorization: Bearer <token>`。非法令牌在请求发出前返回 `FEEDBACK_AUTH_INVALID`，错误消息不回显令牌；令牌只从环境变量读取，不写入反馈文件或回执，Webhook 错误文本/响应摘要会脱敏，存在令牌时不保留底层 fetch 异常 `cause`。 |
| `repository` | `wwweeerrr123/scidata-pipeline` | GitHub `owner/repo`：owner 仅字母/数字/连字符（不以连字符开头/结尾），repo 仅字母/数字/`.`/`_`/`-`，显式拒绝 `.`、`..` 及单点段，避免 URL 规范化改写仓库路径。用于 `github` 渠道生成 `https://github.com/<owner>/<repo>/issues/new`。 |
| `labels` | `[]` | 最多 10 个标签，每项 1–50 字符，不能含逗号/换行/控制字符。 |
| `timeoutMs` | `10000` | Webhook 请求超时（100–60000 整数毫秒）；同时受调用方 `AbortSignal` 取消。 |

各渠道实现要点：

- **github（默认）**：不发送任何网络请求、不需要 token 或 `fetch`、不写本机文件；`status: 'ready'`，返回预填 `title`（`[类别] 标题`）、`body`（详情 + 反馈编号 + 类别 + `**Submitted from:** DSH · dsh-scidata-plugin 0.2.7` + 创建时间 + 可选联系方式）与 `labels` 的 Issue 链接 `https://github.com/<owner>/<repo>/issues/new`（默认仓库 `wwweeerrr123/scidata-pipeline`）。Web 客户端提交成功后在新标签页打开该链接（用户未登录 GitHub 时先引导登录，再回到预填页面），由用户在 GitHub 页面确认并点击 “Submit new issue”。URL 超过 8000 字符返回 `FEEDBACK_URL_TOO_LONG`，请缩短内容或改用 local/webhook。
- **local（需显式配置 `channel: local`）**：写入一个完整 JSON 记录（`id`、`createdAt`、`category`、`title`、`details`、可选 `contact`、`plugin: { name: 'dsh-scidata-plugin', version: '0.2.7' }`）。收件箱目录不预先创建；写入失败返回 `FEEDBACK_STORAGE_FAILED`（附目录和原因）。成功回执 `status: 'saved'`、`path` 为实际文件绝对路径（工具输出保留 `path`；命令/UI 回执不包含它）。本机路径是本地磁盘文件，不会自动上传到 GitHub/npm；需要人工查看、归档或另行分享。
- **webhook（需显式配置 `channel: webhook` + `endpoint`）**：`POST` JSON，请求头 `Accept: application/json`、`Content-Type: application/json; charset=utf-8`、`User-Agent: dsh-scidata-plugin/0.2.7`，可选 `Authorization: Bearer ...`。2xx 视为 `submitted`（不要求响应体格式），取消/丢弃响应体；非 2xx 返回 `FEEDBACK_WEBHOOK_FAILED`，带 HTTP 状态码，并先清洗控制字符，再对配置令牌及 URL 编码形式脱敏，最多读取 4096 字节响应体、摘要最多保留 500 个 UTF-16 代码单元；若读取错误响应体期间超时或调用方 abort，则分别返回 `FEEDBACK_TIMEOUT` 或抛 `AbortError`。网络失败/意外 abort 为 `FEEDBACK_WEBHOOK_FAILED`；调用方 abort 传播 `AbortError`。插件卸载时 `FeedbackService.dispose()` 会取消所有在途 Webhook 请求并拒绝后续提交。Host 需 Node.js 18+ 的全局 `fetch`（仅 webhook 使用；local/github 不需要网络或 fetch）。

反馈错误码：`INVALID_FEEDBACK`、`INVALID_CONFIG`、`INVALID_FEEDBACK_CONFIG`、`INVALID_FEEDBACK_PAYLOAD`、`FEEDBACK_STORAGE_FAILED`、`FEEDBACK_WEBHOOK_FAILED`、`FEEDBACK_TIMEOUT`、`FEEDBACK_AUTH_MISSING`、`FEEDBACK_AUTH_INVALID`、`FEEDBACK_URL_TOO_LONG`。`scidata_feedback` 工具把已知错误映射为 `ok:false` 的结构化对象，意外错误映射为 `FEEDBACK_FAILED`；取消继续抛 `AbortError`。反馈功能不需要 Python。

## 目录结构

```text
dsh-plugin/
├── package.json
├── tsconfig.json             # 源码类型检查（noEmit）
├── tsconfig.test.json        # 源码 + 测试一起做类型检查（noEmit）
├── cordis.patch.yml
├── client.js                 # Web 客户端模块：Feedback 按钮/表单、header 入口、可拖动/停靠数据面板、只读审计卡
├── pnpm-lock.yaml            # 固定构建/测试依赖
├── pnpm-workspace.yaml       # pnpm 11：hoisted linker + 允许 esbuild 安装脚本
├── scripts/
│   ├── build.mjs             # esbuild 构建：src/index.ts -> lib/index.js（单文件 ESM）
│   ├── sync-dashboard.mjs    # 从真实评测/基准/包体/指纹/交互/审计 JSON 同步 client.js 的 DASHBOARD_DATA（--check 校验）
│   ├── audit.mjs             # 生成/校验 9 个真实产物的 SHA-256 审计清单（--write / --check，只读）
│   └── package_stats.py      # 用标准库 tarfile 统计 tarball 体积/文件数/分类字节
├── bench/                    # 评测脚本与原始结果（不进入 npm 包）
│   ├── bench.mjs             # 插件 vs 直接调 Python CLI：9 样本一致性与耗时
│   ├── quality-plugin.mjs    # P0 清洗评测的插件 vs CLI 一致性
│   ├── load-probe.mjs        # 新进程 import / createScidataBundle 探针
│   ├── load-compare.mjs      # 加载/内存对比（0.3.0 vs 0.3.1）
│   ├── package-stats-*.json  # 0.2.8 / 0.3.0 / 0.3.1 tarball 真实统计
│   ├── dashboard-data-0.3.1.json # 面板同步数据快照（0.3.0 快照保留）
│   ├── interaction-0.3.1.json # 真实浏览器交互对比（0.3.0 → 0.3.1）
│   ├── audit-0.3.1.json      # 9 个产物 SHA-256 审计清单
│   └── results-*.json        # 原始结果
├── locale/
│   ├── en.json               # DSH 插件列表展示标题/描述（0.3.1 更新）
│   └── zh.json
├── icon.svg                  # DSH 插件列表图标（36×36，原创 SVG）
├── assets/                   # 12 张白底截图（256 色量化 PNG；9–12 为 0.3.1 交互面板/入口/移动端/浅色）
├── screenshots.json          # 插件市场截图清单（0.3.5 更新为 1–8 + 13–18：浮窗/浅色/视频页/浅色视频页/移动端/降级）
├── CHANGELOG.md
├── BENCHMARKS.md             # 0.3.0 质量评测 + 0.3.1 插件 vs CLI / 加载 / 交互 / 包体口径与数据
├── LICENSE
├── src/
│   ├── index.ts              # name / inject / Config / apply 与再导出
│   ├── plugin.ts             # createScidataRuntime / createScidataBundle / 配置校验 / 公共导出
│   ├── version.ts            # 插件名、版本 0.3.1、仓库常量
│   ├── core/
│   │   ├── registry.ts       # 泛型 Registry<T>（注册/查询/原子 registerAll/逆序清理）
│   │   └── feature.ts        # defineConfigSection / defineFeature / createPluginRuntime
│   ├── scidata/
│   │   ├── config.ts         # 默认值、环境变量、ScidataToolError
│   │   ├── paths.ts          # projectRoot / workdir / configPath / baselinePath 词法 + realpath 校验
│   │   ├── cli.ts            # SciDataCli：demo/run/validate、baseline 转发、派生 YAML、能力三态缓存
│   │   ├── output.ts         # 严格输出 schema、失败映射、drift verdict 解析、渲染
│   │   └── tools.ts          # 3 个 SciData 工具 + scidataFeature（含 validate baselinePath）
│   ├── feedback/
│   │   ├── model.ts          # 输入规范化/校验、回执与错误类型、GitHub Issue URL
│   │   ├── channels.ts       # FeedbackChannelAdapter + 内置 local/webhook/github 适配器
│   │   ├── service.ts        # FeedbackService：配置解析、渠道校验、提交、清理
│   │   └── tools.ts          # scidata_feedback 工具、/scidata-feedback 命令、feedbackFeature
│   └── runtime/pythonRunner.ts # 异步 spawn、有界输出、取消/超时/进程树清理/注册表（0.2.7 原样）
├── tests/
│   ├── framework.test.ts     # 0.2.8：Registry / 运行时组合 / 能力缓存 / 自定义渠道与特性
│   ├── client.test.ts        # jsdom + React 测试 UI 交互与命令调用
│   ├── feedback.test.ts      # 校验、local 收件箱、webhook、github、命令/工具
│   ├── pythonRunner.test.ts
│   └── scidataTools.test.ts
└── README.md
```

`lib/` 是 `scripts/build.mjs`（esbuild）生成的**单文件**产物 `lib/index.js`（约 90 KB，ESM；仅外部化 `@deepseek-ai/dsh-tools`，`yaml` 保留动态 `import()`，不再生成 `.d.ts`），由 `prepare` 在安装/打包时构建，已在 `.gitignore` 中忽略。npm 包的 `files` 字段只发布 `lib`、`client.js`、`cordis.patch.yml`、`locale/*.json`、`icon.svg`、`assets/screenshot-*.png`、`screenshots.json`、`README.md`、`CHANGELOG.md`、`BENCHMARKS.md`、`LICENSE`；`src/`、`tests/`、`scripts/`、`bench/`、`tsconfig*` 与 `node_modules/` 不进入发布包。

## 环境与兼容范围

- Node.js：纯 ESM（`module: esnext`，`moduleResolution: bundler`）。本机 0.3.0 构建/测试用 Node.js `v22.23.2`（CI 的 `dsh-plugin-ts` job 用 Node 24）；构建脚本 `scripts/build.mjs` 使用 devDependency `esbuild@0.28.2`（`target: node20`），Webhook 渠道运行需要全局 `fetch`（Node.js 18+）。
- pnpm：`11.28.5`（`pnpm-lock.yaml` 的 lockfile 版本 9.0）。
- 运行时依赖：`yaml@2.9.1`（派生配置解析/编辑/序列化，随 npm 包安装；0.2.8 起通过动态 `import('yaml')` 仅在需要覆盖 `chunksize` / `outlierMethod` 时加载，首次加载前不占用启动与内存）。`client.js` 不打包 React，由 DSH 客户端模块加载器注入 `react`。
- Python：`3.9–3.13`，并已安装 SciData-Pipeline 依赖（`pandas` / `numpy` / `PyYAML`），或运行环境可导入 `scidata_pipeline` / 可执行仓库的 `src/run_batch.py`。反馈功能不需要 Python。
- 发布元数据：`engines.dsh: ">=0.2.0 <0.5.0"`；`peerDependencies`: `@deepseek-ai/cordis: "~4.2.1"`、`@deepseek-ai/dsh-tools: ">=0.2.0 <0.5.0"`，并由 `peerDependenciesMeta` 标为可选（DSH 运行时从安装作用域为 profile 插件解析这些包；独立测试环境用 devDependencies）。**在 DSH 之外直接用裸 Node.js `import()` 解包产物时，需要自行提供 `@deepseek-ai/dsh-tools` 等 peer（等价于 DSH 运行时注入）；本插件不是脱离 DSH 的独立 CLI 库。** 本机实际构建/测试版本：`@deepseek-ai/dsh-tools@0.3.0-rc.5`、`@deepseek-ai/cordis@4.2.1`、`@deepseek-ai/dsh-commands@0.3.0-rc.5`；DSH CLI `0.4.0-rc.1` 已在隔离环境真实加载并通过 UAT（0.3.3–0.3.23 使用 `0.3.0-rc.5` 基线）。**0.4.x 仅在 `0.4.0-rc.1` 实跑；其他版本未逐一实跑。**
- 展示元数据：`locale/en.json`、`locale/zh.json` 的 `meta.title` / `meta.description` 已包含反馈入口说明；`icon.svg` 为 36×36、无脚本/外链/文本的原创图标。`sideEffects: ["./client.js"]` 确保客户端模块产物不被错误摇树；`publishConfig` 指定 `registry.npmjs.org`、`access: public`。
- npm 上已发布版本以 registry 为准：`0.1.0`、`0.2.0`、`0.2.4`、`0.2.5`、`0.2.6`、`0.2.7`、`0.2.8`（后续 `0.3.0`、`0.3.1`、`0.3.2` 已按排期发布，实际 latest 以 `npm view dsh-scidata-plugin version dist-tags --json` 为准）；`0.3.3` 本轮按两天延迟约定不发布 npm/社区（发布结果以 `npm view dsh-scidata-plugin version dist-tags --json` 为准）。0.2.8 起包内不再包含 `.d.ts` 声明文件（`types` 字段已移除），TypeScript 调用方请直接使用 `src/*.ts` 或导出的运行时 API。

## 安装与构建

在仓库根目录执行：

```bash
# 1) 准备 Python 侧（任选其一：可编辑安装，或保证 PYTHONPATH 包含 src/）
python -m pip install -e .
# 只使用旧入口时，能导入 pandas/PyYAML/numpy 并执行 src/run_batch.py 即可

# 2) 安装依赖、检查、构建、测试 TS 插件
cd dsh-plugin
pnpm install --frozen-lockfile
pnpm run typecheck     # tsc 源码 noEmit + tsc 测试（含 src），不产出文件
pnpm run build         # node scripts/build.mjs（esbuild）-> lib/index.js
pnpm test              # vitest run（5 个文件 205 个用例）
pnpm run check         # node --check client.js + 类型检查 + 构建 + 测试

# 3) （可选）复现评测：插件 vs 直接调 Python CLI、0.3.0 加载与内存
node bench/bench.mjs --label 0.3.0 --python <python.exe> --pydeps "<PyYAML/pandas 依赖目录>" --json bench/results-0.3.0.json
node bench/load-compare.mjs --a <0.2.8>/lib/index.js --b ./lib/index.js --out bench/results-load-0.3.0.json
```

构建后主要产物（单文件，约 90 KB）：

```text
lib/index.js
```

> 0.2.7 及以前为 `tsc` 多文件输出（`lib/index.js`、`lib/version.js`、`lib/feedback/*.js`、`lib/tools/*.js`、`lib/runtime/*.js`、`lib/types/*.d.ts`，12 个文件 128 KB）；0.2.8 起改为 esbuild 单文件打包，`tsconfig.json` / `tsconfig.test.json` 只用于 `noEmit` 类型检查，不再发布声明文件。

### 打包与发布（维护者）

```bash
# 在 dsh-plugin 目录；产物 tgz 可放到已被忽略的 dist/ 便于检查
pnpm pack --pack-destination dist
tar -tzf dist/dsh-scidata-plugin-0.3.0.tgz   # 核对包内容（不含 src/tests/scripts/bench）
# Windows PowerShell 可用: tar.exe -tzf dist\dsh-scidata-plugin-0.3.0.tgz

# 具备 npm 账号权限时（publishConfig 已指定 npmjs 与 public）
pnpm whoami
pnpm publish --access public
```

`prepublishOnly` 会在发布前执行 `node --check client.js`、源码/测试类型检查和 Vitest；`prepare` 负责构建 `lib/`。若账号启用 2FA，请按终端/浏览器提示完成 OTP 批准，不要绕过。发布后核对：

```bash
npm view dsh-scidata-plugin version dist-tags.latest dist.tarball
```

## 配置项

插件行的 `config`（`src/plugin.ts` 中的 `ScidataPluginConfig`；由 `scidataFeature` 与 `feedbackFeature` 的配置分区聚合校验）和环境变量，优先级为 `config` > 环境变量 > 默认值：

| 顶层配置项 | 环境变量 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `projectRoot` | `SCIDATA_PROJECT_ROOT` | `process.cwd()` | SciData 安全边界及默认配置/旧入口的基准目录。**在 DSH 里运行建议显式设为 scidata-pipeline 仓库根的绝对路径**，因为 DSH 进程的 cwd 不一定是本仓库。会 realpath 解析，必须是已存在目录。 |
| `pythonPath` | `SCIDATA_PYTHON` | `python`（PATH 查找） | SciData 调用的 Python 可执行文件；建议需要固定环境时填绝对路径。去除首尾空白，空白字符串被拒绝。 |
| `timeoutMs` | `SCIDATA_TIMEOUT_MS` | `60000`（60 秒） | 单次 SciData Python 子进程调用的超时毫秒数，`1` 到 `2147483647` 的整数。回退路径中每次子进程调用各自受此超时约束。**不控制 Webhook；Webhook 用 `feedback.timeoutMs`。** |
| `maxOutputBytes` | `SCIDATA_MAX_OUTPUT_BYTES` | `32768`（32 KiB，每个流） | SciData 子进程 `stdout` 与 `stderr` 各自的捕获上限，`1024`–`4194304` 的整数；超限保留开头与滚动尾部并标注省略字节数。 |
| `feedback` | —（无环境变量） | `{}` | 反馈嵌套配置对象，字段见“反馈渠道配置”。只允许 `channel` / `directory` / `endpoint` / `tokenEnv` / `repository` / `labels` / `timeoutMs`。 |

`Config`（Standard Schema）与 `apply()` 都调用 `parseScidataPluginConfig` 做严格校验：顶层只允许上面 5 个键（`feedback` 内再严格校验），未知键、错误类型、非整数或越界会在插件激活阶段报配置错误，不会被静默忽略。`ScidataToolOptions`（`createScidataBundle` 的扁平选项）供编程调用/测试注入 `env`、`runner`、`feedbackService`、`fetch`、`channels`（追加自定义反馈渠道，同时扩展 `feedback.channel` 合法取值）与 `features`（追加自定义特性，可声明额外配置键、工具、命令、服务与清理函数）；未知配置键仍会被拒绝。`feedback.tokenEnv` 指向的令牌环境变量由 DSH 启动环境提供。

示例：在本地副本的 `cordis.patch.yml` 中为插件行补充配置（仓库自带的最小 patch 不含 config，使用默认值）：

```yaml
- insert:
    - id: scidata
      name: dsh-scidata-plugin
      config:
        projectRoot: /absolute/path/to/scidata-pipeline
        pythonPath: /absolute/path/to/python
        timeoutMs: 60000
        maxOutputBytes: 32768
        feedback:
          channel: local
          directory: ~/.dsh/scidata-feedback
```

GitHub 预填 Issue 示例（**这是 `0.2.7` 起的默认渠道**；不写 `feedback.channel` 即为 `github`，默认仓库 `wwweeerrr123/scidata-pipeline`、无标签）：

```yaml
        feedback:
          channel: github
          repository: wwweeerrr123/scidata-pipeline
          labels: [feedback, dsh-plugin]
```

Local 本机收件箱示例（需显式配置 `channel: local` 才会写入本机）：

```yaml
        feedback:
          channel: local
          directory: ~/.dsh/scidata-feedback
```

Webhook 示例：

```yaml
        feedback:
          channel: webhook
          endpoint: https://feedback.example.org/scidata
          tokenEnv: SCIDATA_FEEDBACK_TOKEN   # 该环境变量必须在启动 DSH 前设为非空
          timeoutMs: 10000
```

子进程继承 DSH 进程的环境变量，并在最上层设置 `PYTHONIOENCODING=utf-8`、`PYTHONUTF8=1`；`PYTHONPATH` 等需由启动 DSH 的环境提供。`request.env` 中的同名变量可覆盖这两个 UTF-8 默认值。

## 本地 patch 加载与验证

`cordis.patch.yml` 是顶层 YAML 数组，通过包名 `dsh-scidata-plugin` 插入 `id: scidata` 插件行。要真正激活插件，包含该包名的包必须能从所使用的 DSH profile 解析到；只有 patch 文件而没有安装/链接该包时，`--dump-config` 可以合成配置，但启动加载会找不到实现。

1. 先完成上面的 `pnpm install --frozen-lockfile && pnpm run build`，确认 `dsh-plugin/lib/index.js` 与 `dsh-plugin/client.js` 存在。
2. 把本地目录安装/链接到你要用的 DSH profile（二选一，按你的 DSH 版本提供的入口操作）：
   - DSH Desktop 的 **Plugins / 插件管理 → Add plugin** 选择本地的 `dsh-plugin` 目录（或通过 DSH 的 `plugin_manager` `install_bundle`，目标为 `dsh-plugin` 的绝对路径）。这种方式会安装并选择 bundle，之后通常不再需要手动传 `--patch`。
   - CLI 可用时，用 `dsh plugin --profile <你的profile> add <dsh-plugin 的绝对或相对路径>` 将包加入该 profile（本机 `0.3.0-rc.4` 支持在该命令前加 `--profile`；请以 `dsh plugin --help` 为准）。若安装后 bundle 未被该 profile 选中，再叠加本插件的 patch：

     ```bash
     cd /path/to/scidata-pipeline
     dsh --profile <你的profile> --patch ./dsh-plugin/cordis.patch.yml --dump-config
     dsh --profile <你的profile> --patch ./dsh-plugin/cordis.patch.yml
     ```

     如果 profile 已经启用本 bundle，不要再重复传同一个 `--patch`，否则可能重复插入 `scidata` 行。请使用你自己可写的 profile；本仓库不修改任何真实用户 profile。
3. 不启动模型或界面、只静态检查 patch 是否被 DSH 组合器识别：

   ```bash
   dsh --profile <你的profile> --patch ./dsh-plugin/cordis.patch.yml --dump-config
   # 等价写法示例：dsh --patch ./dsh-plugin/cordis.patch.yml（具体 profile 约束见下）
   ```

   在 DSH CLI `0.3.0-rc.4` 上，本机执行退出码为 `0`，输出包含：

   ```yaml
   # == dsh-scidata-plugin
   - id: scidata
     name: dsh-scidata-plugin
   ```

   `--dump-config` 只验证 patch YAML 与 profile 组合，不加载 JS 包、也不执行工具。
4. **不污染真实 profile 的隔离启动验证（本机实际做法）**：

   ```powershell
   $env:DSH_HOME = Join-Path $env:TEMP ("dsh-scidata-verify-" + [guid]::NewGuid().ToString('N'))
   dsh plugin --profile web add C:\path\to\scidata-pipeline\dsh-plugin
   dsh --profile web --dump-config | Select-String "dsh-scidata-plugin"
   dsh --profile web --no-open --host 127.0.0.1 --port 0
   ```

   实际结果（`0.2.8` 复跑，全新隔离 `DSH_HOME`）：`dsh plugin --profile web add <dsh-scidata-plugin-0.2.8.tgz>` 退出 0，安装 `dsh-scidata-plugin 0.2.8`；`--dump-config` 合成配置包含 `- id: scidata` / `name: dsh-scidata-plugin`；Web 服务启动并打印带 token 的 `dsh web: http://127.0.0.1:<port>/?token=...`；真实 Chrome（headless + CDP）打开后，“插件”页进入 SciData Pipeline 详情页显示 `v0.2.8`、开关旁按钮可见、点击打开模态表单、填写后用受信任点击提交，默认 GitHub 渠道在新标签页真实打开预填好的 `issues/new` 链接（详见下方验证记录）。历史联调中还修复过客户端 Cordis 注入缺少 `remote`（只写 `remote.commands` 会报 `cannot get property "remote" without inject`）以及 `0.2.4` 浮窗需要 `useSessions` 选择会话的问题。
5. 如果 `dsh --patch ... --dump-config` 不带 `--profile` 报 `error: --profile <name> is required`，或 `--profile desktop` 提示由 Electron 独占管理，这是 DSH 的 profile 约束，不是 patch 错误。请按实际 DSH 版本帮助选择可用 profile。

安装后打开 DSH“插件”页并点进 SciData Pipeline，页头那一行的启用开关右边就是“反馈意见 / Feedback”按钮（只在 `dsh-scidata-plugin` 自己的详情页出现）；点击后的表单经由 `/scidata-feedback` 命令提交，默认渠道是 GitHub：提交后生成预填 Issue 并在新标签页打开 `github.com` 由你确认提交。模型可调用 `scidata_feedback` 工具（与 UI 同一服务，同样默认返回预填 GitHub Issue 链接）。真实模型工具调用需要宿主具备可用模型凭据；本机隔离环境无模型凭据，改用编译后 `lib/index.js` + 真实子进程/本地文件/HTTP 服务器的端到端脚本验证。

## 工具参数与返回示例

SciData 参数名使用 DSH 工具调用时的 camelCase 字段：

`scidata_demo`（全部可选）：

```json
{}
```

`scidata_demo`（显式配置 + 工作目录）：

```json
{"configPath": "configs/demo.yaml", "workdir": "."}
```

`scidata_run`（必填 `configPath`，可覆盖 `chunksize` / `outlierMethod`）：

```json
{
  "configPath": "configs/demo.yaml",
  "chunksize": 10,
  "outlierMethod": "mad",
  "workdir": "."
}
```

`scidata_validate`：

```json
{"configPath": "configs/demo.yaml", "workdir": "."}
```

`scidata_feedback`：

```json
{
  "category": "bug",
  "title": "scidata_run 覆盖 chunksize 后没有分块",
  "details": "使用 configs/demo.yaml 并将 chunksize 设为 10，summary 中 chunked 仍为 false。",
  "contact": "github-handle (optional)"
}
```

路径解析规则：`workdir` 相对 `projectRoot`（必须是已存在目录）；显式 `configPath` 相对 `workdir`（必须是已存在普通文件）；默认 `configPath` 相对 `projectRoot`。词法路径与 realpath 都必须位于 `projectRoot` 内。

SciData 成功返回（节选真实字段，`summary` 来自生成的 `summary.json`）：

```json
{
  "ok": true,
  "exitCode": 0,
  "summary": {"samples": 30, "cleaning": {"filled_total": 1, "clip": {"value": {"clipped": 1}}}},
  "cleanedPath": "/abs/work/scidata-demo/cleaned.csv",
  "summaryPath": "/abs/work/scidata-demo/summary.json",
  "stdout": "...填充缺失 1 个, 截断异常 1 个, 样本数 30...\n",
  "stderr": "",
  "error": null
}
```

SciData 子进程级失败返回（非零退出、超时、找不到 Python、`SPAWN_EPERM` 等映射为结构化 `ok:false`）：

```json
{
  "ok": false,
  "exitCode": 1,
  "summary": null,
  "cleanedPath": null,
  "summaryPath": null,
  "stdout": "",
  "stderr": "[error] ...",
  "error": {"code": "NON_ZERO_EXIT", "message": "SciData CLI exited with code 1; see stderr for details."}
}
```

取消（`exec.signal` abort）不会包装成 `ok:false`，而是在终止子进程（或硬停止兜底）后抛出 `AbortError`（保留调用方的 `signal.reason` 作为 cause/异常），由 DSH 按取消语义处理。

`scidata_feedback` 规范输出（全部字段必有、`additionalProperties: false`；下面按 `0.2.7` 的默认渠道 `github` 展示）：

```json
{
  "ok": true,
  "id": "1a5b...uuid",
  "createdAt": "2026-12-21T13:00:00.000Z",
  "channel": "github",
  "status": "ready",
  "message": "Feedback prepared (id 1a5b...). Open this prefilled GitHub issue to submit it:\nhttps://github.com/wwweeerrr123/scidata-pipeline/issues/new?title=...",
  "path": null,
  "url": "https://github.com/wwweeerrr123/scidata-pipeline/issues/new?title=...&body=...",
  "statusCode": null,
  "error": null
}
```

显式配置 `channel: local` 时返回 `channel: "local"`、`status: "saved"`、`path` 为本机 JSON 文件绝对路径、`url: null`；Webhook 成功时 `channel: "webhook"`、`status: "submitted"`、`statusCode: 201`、`path: null`、`url: null`；GitHub 渠道 `status: "ready"`、`url` 为预填链接、`path: null`、`statusCode: null`。失败时 `ok:false`、`status:"failed"`、`error:{code,message}`（Webhook 还可能有 `statusCode`）。`output.render` 把该对象渲染为一个 `text` 内容块。

## 错误码与常见错误（SciData）

子进程级失败以 `ok:false` + `error.code` 返回：

| `error.code` / 现象 | 含义与处理 |
| --- | --- |
| `SPAWN_EPERM` | `spawn ... EPERM`：宿主、沙箱或 OS 策略禁止创建 Python 子进程（Windows 上常见于受限令牌/杀软/沙箱）。不是数据或配置错误。检查 DSH 的沙箱/进程创建权限，或在允许子进程的环境运行，并确认 `pythonPath` 指向可执行文件。 |
| `CLI_NOT_FOUND` | `spawn ... ENOENT`（Python 找不到）或 `src/run_batch.py` 不存在：安装 Python 并 `pip install -e .`，或设置 `pythonPath` / `SCIDATA_PYTHON`；Windows 上注意 Microsoft Store 的 `python` 占位别名。 |
| `TIMEOUT` | 子进程超过 `timeoutMs`（默认 60 秒）被终止：POSIX 先 `SIGTERM`（进程组），宽限 2 秒后 `SIGKILL`；Windows 首次即 `taskkill /T /F` 终止进程树（宽限期后仍存活再重试），再由 1 秒硬停止兜底。调大 `timeoutMs` / `SCIDATA_TIMEOUT_MS` 或减小数据/分块规模；`stdout`/`stderr` 保留已捕获部分。 |
| `NON_ZERO_EXIT` | Python CLI 真实失败（配置/输入/运行错误等），`exitCode`（或信号终止时为 `null`）与 `stderr` 保留。`validate` 仅在打印 schema/quality 判定行且无 traceback 的退出码 1 场景映射为 `VALIDATION_FAILED`，内部崩溃仍为此码。 |
| `SPAWN_FAILED` | 其他 spawn errno（如 `EACCES`、`E2BIG`）或同步抛出；查看 message 中的 errno。 |
| `INVALID_CLI_OUTPUT` | CLI 退出 0，但未打印预期的 `[4/4] 结果已保存: <cleaned> | <summary>` 行，无法定位产物（可能 CLI 输出格式改变或 `python` 指向了别的命令）。 |
| `ARTIFACT_MISSING` | CLI 成功，但报告的 `cleanedPath` 不存在或不是普通文件；返回中尽可能带回 `cleanedPath`/`summaryPath`。 |
| `SUMMARY_READ_FAILED` | CLI 成功，但 `summary.json` 不存在、不是普通文件、不是合法 JSON，或超过 5 MiB 读取上限。 |
| `PATH_OUTSIDE_ROOT` | `workdir` 或 `configPath` 的词法路径或 realpath 落在 `projectRoot` 外（`..`、越界绝对路径、符号链接/junction 逃逸）。把 `projectRoot` 设为仓库根，或改用边界内路径。 |
| `VALIDATION_FAILED` | ① 原生 `validate` 退出 1，stdout 含独立成行的 schema/quality 判定，且 stdout/stderr 无 Python traceback；② 降级路径配置不可读、缺少顶层 `input` 或输入文件不存在。查看 stdout/stderr 区分 `[validate:fallback]`。 |
| `CONFIG_NOT_FOUND` / `INVALID_CONFIG` / `INVALID_WORKDIR` | 配置不存在/不是普通文件；覆盖时源 YAML 语法非法或顶层不是 mapping；或 workdir 不存在/不是目录/为空。 |
| `INVALID_TIMEOUT` / `INVALID_MAX_OUTPUT_BYTES` / `INVALID_PROJECT_ROOT` | 插件配置或环境变量取值非法（非整数、越界、空路径等）；启动 Python 前拒绝。 |
| `INVALID_CHUNKSIZE` / `ToolArgsError(INVALID_ARGS)` | 工具参数非法（`chunksize` 必须为正整数、`outlierMethod` 必须为枚举值、必填缺失/类型错误由 `defineTool` 校验）；启动 Python 前拒绝。 |
| `OVERRIDE_CONFIG_FAILED` | 无法在配置同目录创建临时派生 YAML（权限/只读目录）。 |
| `Error: PythonRunner has been disposed` / `AbortError` | 卸载后不再接受新调用 / 调用方主动取消；属于生命周期或取消语义。 |

说明：`PATH_OUTSIDE_ROOT`、`CONFIG_NOT_FOUND`、`INVALID_*`、`OVERRIDE_CONFIG_FAILED` 等为 `ScidataToolError`（抛出，由 DSH 作为工具失败展示）；上表中列在 `error.code` 的 `ok:false` 错误由工具返回结构化对象。`defineTool` 参数校验错误为 `ToolArgsError`，其 `code` 为 `INVALID_ARGS`。

## 安全边界与实现要点

- **异步子进程**：`pythonRunner.ts` 只使用 `node:child_process.spawn`（没有 `spawnSync`），`shell: false`，参数以字符串数组传递（`['-m','scidata_pipeline', ...]` 或 `[legacyScript,'--config', configPath]`），**不把用户输入拼进 shell 字符串**。
- **路径校验**：`resolveScidataPaths` 对 `projectRoot`、`workdir`、`configPath` 先做词法边界检查，再 `realpath` 后二次检查；`workdir` 必须是目录，`configPath` 必须是普通文件，拒绝 `..`、边界外绝对路径和符号链接/junction 逃逸。`src/run_batch.py` 回退入口同样要求 realpath 位于 `projectRoot` 内且为普通文件。
- **校验范围限制**：realpath 边界只约束工具参数 `workdir` / `configPath`（以及插件自己使用的 `src/run_batch.py`）。**YAML 中引用的 `input`、`output_cleaned`、`output_summary` 等路径由 Python 按原配置规则解析，插件不递归限制它们，也不把 Python 放进沙箱**；配置文件和 Python 环境应视为可信输入。`validate` 降级检查同样只检查存在性。不要把不可信 YAML/输入交给具有额外文件权限的 DSH 进程。
- **取消与超时**：显式监听 `exec.signal` 的 abort，已 abort 的 signal 在 spawn 前就抛 `AbortError`。POSIX 上真实子进程以独立进程组（`detached: true`）启动并把 signal 传给 `spawn`；显式 abort 监听器在 `spawn` **之前**注册，确保 abort 时先于 Node 内置 signal 监听器执行 `process.kill(-pid, 'SIGTERM')` 覆盖整个进程树，默认 2 秒宽限后向进程组发 `SIGKILL`。Node 因转发 signal 发出的 AbortError `error` 事件不会提前 settle/清理，只触发进程树终止并继续等待 `close`。**Windows 上不把 signal 传给 `spawn`**（否则 Node 会先只杀直接子进程，父 PID 消失后 `taskkill /T` 再也找不到后代），而是由显式 abort 监听器在父进程仍存活时首次就执行 `taskkill /pid <pid> /t /f` 终止整棵进程树；宽限后仍存活的再执行一次，taskkill 启动失败/非零退出时回退为直接 `child.kill`。abort 后等待子进程 `close` 再 reject（若后代进程仍挂住管道，则 1 秒硬停止后 reject），避免工具已结束但子进程还在写文件；超时同样先终止进程树，1 秒硬停止兜底后返回 `timedOut: true`（内部 `PythonRunResult`，由工具层映射为 `ok:false` / `TIMEOUT`）。所有定时器在 settle 时清除；没有长期定时器。
- **stderr 与退出码**：`stdout`/`stderr` 均以 UTF-8 捕获并返回（受 `maxOutputBytes` 限制，保留头尾且按 UTF-8 码点边界截断）；回退尝试失败时把主/回退两段 `stderr` 用 `[primary attempt]` / `[fallback attempt]` 标注合并。非零退出码不吞掉，映射为 `ok:false` 并保留 `exitCode`。
- **卸载清理**：工具注册在插件 Cordis 作用域内，随插件卸载自动注销；`apply` 只调用一次 `createScidataBundle`，再通过 `ctx.effect` 注册 bundle disposer、4 个工具，并在 `ctx.inject(['commands'], ...)` 作用域内注册 1 个命令（共 6 次 effect）。`bundle.dispose()` 走 `createPluginRuntime` 的逆序清理：`FeedbackService.dispose()` 对每个渠道适配器调用 `dispose?.()`（取消在途 Webhook 请求并拒绝后续提交），`PythonRunner.dispose()` 对所有存活子进程立即走强制终止路径并拒绝后续运行；重复调用幂等。`PythonRunner.activeCount` 与 `FeedbackService.activeRequestCount`（汇总各适配器 `pendingCount()`）可观测当前存活子进程与在途反馈请求数。客户端 `ctx.effect` / `ctx.slots.inject` 同样由 Cordis 作用域管理，卸载时撤销。
- **反馈安全**：所有入口共用 `parseFeedbackInput`；未知字段拒绝；限制长度与 payload 字节数；本地文件用 `wx`（不覆盖已有文件）与 `0600` 权限；Webhook 仅 http(s)，不允许 URL 内嵌凭据，禁止重定向，超时/取消联动 `AbortController`，错误信息不回显令牌或完整反馈正文；GitHub 链接只允许 `https://github.com/...`（由 `buildGithubIssueUrl` 生成并校验，客户端重建时再校验一次）在 UI 中渲染为链接并带 `noopener noreferrer`，默认渠道只用 `window.open(href, '_blank')` 打开该受控链接并立即把返回窗口的 `opener` 置空；`/scidata-feedback` 命令 `recordInput: false` 防止正文进命令日志，命令回执本身也不含正文与 URL。反馈内容会按你选择的渠道落盘或发送（默认 GitHub 渠道会出现在新标签页的 `github.com` 地址里，即浏览器历史与 GitHub 请求中），**请勿提交密钥、令牌或敏感数据**；`local` 文件不会自动同步到云端。
- **Python 核心边界**：插件只包含 TS 源码、客户端 JS、测试、配置与文档。`0.3.3` 配合的 Python 核心 `1.0.4` 仅新增只读审计模块 `scidata_pipeline.audit`（`scidata-audit/v1`）、拆出 `scidata_pipeline.validation` 与新增 `scidata audit` 子命令；默认清洗、统计语义、旧 CLI/旧入口与旧 tag 均未改变。

## 验证记录（本机，2026-12-21 / 2026-12-23 / 2026-12-24 / 2026-12-26 / 2026-12-28）

### 0.3.25（当前）

- 2026-12-29：`npm run check` 等本地门禁全绿——TS **310/310**（9 文件）、`npm run typecheck`、`node --check client.js`、`npm run build`、`audit --check` 21/21；Python 核心 1.0.4 未改。真实隔离 DSH 0.4.0-rc.1（`tmp/dsh-home-0325`、`tmp/uat-0325`）：加载 0.3.25 后打开真实会话「数据面板」内嵌纯视频正常（7 段、playing、1153×649、cleaner=0/buttons=0）；浮窗 server PID 26588 与窗口进程 21112 的路径/cwd/参数全部位于 `tmp/dsh-home-0325/scidata-floating/` 下（`runtime/0.3.25`、`media`、`bin/404734e191ea2e6c`），自动绑定 36 行 `raw.csv`，无任何进程引用插件包目录；运行中插件目录改名探针成功（无文件锁）；真实 `dsh plugin --profile web add` 0.3.25→0.3.26 退出 0（1.74 s，pnpm 替换成功、无 EPERM，server/window 继续存活），`remove` 退出 0（0.98 s）+ 重装 0.3.25 退出 0（1.60 s）均在浮窗运行中通过；`/api/shutdown` 后 server 1.5 s 内退出。真实 desktop profile 中旧 0.3.23 服务 PID 22644 已停止并移除损坏的遗留插件目录；真实 DSH 桌面进程与业务数据未改动。截图 `tmp/uat-0325/shots/dsh-0325-embedded.png`（DSH 内嵌纯视频）、`tmp/uat-0325/shots/floating-0325-raw36.png`（v0.3.25 悬浮窗 36 行只读审计）。

### 0.3.24（历史）

- 2026-12-29：`npm run check` 等本地门禁全绿——TS **306/306**（9 文件）、`npm run typecheck`、`node --check client.js`、`npm run build`、`audit --check` 21/21、`sync-dashboard --check`；Python 核心 1.0.4 未改。真实回环 UAT `tmp/uat-0324/results-real.json`（7 组断言、page errors 0、截断 0，1200×800 与 1800×1200）：5 文件单列表（2 原始/3 派生）自动绑定 `raw.csv` 36 行，派生行无「选中」框且保留删除按钮，顶部全选只选 2 个派生并确认删除，单删取消/确认与原始保护通过（原始 SHA 不变、零清洗）；切 `raw-extra.csv` 6 行与派生只读零清洗；保存基线零清洗后确认 `clean-20261229023323-5960c1`（36→36、填充 4、截断 2、gates PASS、drift 4/4、新派生输出进列表无勾选框）；1200×800 列画像 4 行/8 指标零溢出/零重叠/零截断（`value`/`cost_ms` 5.56% / 36 行），1800×1200 单行无溢出。真实隔离 DSH 0.4.0-rc.1 Web UAT `tmp/uat-0324/results-dsh.json`（3 组断言、main/float errors 0）：内嵌纯视频 `280,76 1153×652` / `280,78 1153×649`、7 段、`transition=0s`、cleaner=0/buttons=0/cleaningRequests=[]；真实 DSH 会话账本 `session-4e4953a95209b568925dce45.json`；DSH 悬浮窗 `v0.3.24` 自动绑定真实工作区 36 行 `raw.csv`（跳过 3 个派生，单列表 4 文件=1 原始/3 派生，零 demo、零 run），派生行仅删除无勾选框、列画像无重叠/截断。真实对比：`bench/interaction-0.3.24.json` 冷导航 39 ms（0.3.23 54 ms）、DOM 1359（0.3.23 1223，如实记录）、12 卡/44 项/6 KPI/charts 不变、0 错误；`bench/results-load-0.3.24.json`（0.3.23 已发布包 vs 0.3.24 构建，21 次交错）import 52.65→52.18 ms、create 3.41→3.34 ms、堆增量 3,294,544→3,276,464 B、RSS 6,119,424→6,144,000 B、导出 74/工具 4 不变。

### 0.3.23（历史）

- 2026-12-28：`npm run check` 等本地门禁全绿——TS 306/306（9 文件）、`npm run typecheck`、`node --check client.js`、`npm run build`、`audit --check`、`sync-dashboard --check`；Python 核心 1.0.4 未改。真实回环 UAT（`tmp/uat-0323/results-real.json`，7 组断言、page errors 0、截断 0）：单列表 5 文件、原始保护、派生单删取消/确认与批量删、原始删除 API 403、空对话 409/空态无 demo、保存基线后确认 `clean-20261228102805-409565`（10→10、填充 2、截断 1、PASS、drift 4/4、原始 SHA 不变）；真实隔离 DSH Web UAT（`tmp/uat-0323/results-dsh.json`，main/float errors 0）：内嵌纯视频 `280,76 1153×652` / `280,78 1153×649`、7 段、`transition=0s`、cleaner=0，DSH 悬浮窗 `v0.3.23` 自动绑定既有 36 行 `raw.csv` 跳过 4 个派生、单列表 1 原始/4 派生、零 demo、零 run，派生只读/回最新零清洗。

### 0.3.8（历史）

- 2026-12-26：`pnpm run check` 全绿——TS 254/254（7 个文件）、三套 `tsc --noEmit`、`node --check client.js`、构建通过；Python unittest 96/96（32.9 s）；`audit --check` 15/15、`sync-dashboard --check` 通过。真实 DSH Web 视频 UAT（桌面 1440×900@1.5：mount 76 ms / ready 238 ms，page=stage 280,76 1153×652 全幅，fit=video 338,110 1038×584，ambient 65,-46 1583×895 覆盖整页，fit/stage 无背景无阴影无描边，前景 radial feather mask，20/20 检查 true；任务面板展开后 viewArea 652→512、composerSeat 172→312，而视频区几何完全不变并被叠加；浅色 10/186 ms；移动端 390×844@2 2/2 ms，page 383×596、fit 345×194；缺失媒体 404 降级 orbs=3/grid=true/buttons=0）；真实原生 WebView2 详情浏览器恢复 12/12 + 浅色 6/6；浮窗交互 7 轮中位 43 ms / 1298 DOM 不变；加载 A/B 15 进程中位 import 43.31→43.62 ms、create 3.55→3.61 ms、堆增量 3,249,032→3,239,736 B、RSS 6,000,640→6,041,600 B；包体 40 文件约 10.32 MB（精确字节/SHA-256 见 `bench/package-stats-0.3.8.json` 与发布回执）。只读审计、不自动改数；Python 1.0.4 与 demo（填充缺失 1、截断异常 1、样本数 30）不变；浮窗/详情浏览器功能不回退。

### 0.3.7（历史）

- 2026-12-26：TS 254/254（7 文件）、Python 96/96、三套 tsc、`audit --check` 15/15、`sync-dashboard --check` 全绿；真实 DSH Web 视频 UAT（桌面 65/380 ms、浅色 9/175 ms、移动端 1/1、缺失降级 404、任务面板叠加 18/18）、真实原生 WebView2 详情浏览器默认显示/关闭×/右侧胶囊恢复/i 键/旧 prefs 重载/浅色（12/12 + 6/6）、旧 0.3.6 运行时自动替换、停掉 DSH web 后浮窗独立存活与重启复用全部通过；真实对比 0.3.6→0.3.7：浮窗交互 DOM 1298 不变、冷导航 178→42 ms、加载 import 38.21→38.03 ms、create 3.29→3.31 ms、堆/RSS 增量均下降；最终 tarball 40 文件、约 10.96 MB（精确 10,959,907 B）（精确字节/SHA-256 见 `bench/package-stats-0.3.7.json` 与发布回执）。只读审计、不自动改数；Python 1.0.4 与 demo（填充缺失 1、截断异常 1、样本数 30）不变。

### 0.3.3（历史）

- **本地检查**：Node v22.23.2 / pnpm（corepack）；`node --check client.js`、源码与测试 tsconfig 类型检查 0 错、esbuild 构建（`lib/index.js` 104,014 B）、Vitest **6 文件 222/222** 通过（client 39、audit 9、feedback 87、scidataTools 50、framework 16、pythonRunner 21）。Python `unittest` **96/96** 通过（新增 `tests/test_audit.py` 9 例）；`run_batch.py --config configs/demo.yaml` 输出仍为“填充缺失 1 个，截断异常 1 个 / 样本数 30”。`node scripts/audit.mjs --check` 核对 **11/11** 个真实输入文件 SHA-256，`node scripts/sync-dashboard.mjs --check` 通过。
- **只读审计一致性**：`scidata_pipeline audit`（`scidata-audit/v1`）与 TypeScript `src/scidata/audit.ts` 解析同一份 `bench/quality/demo-audit.json` 的输出在 17 个字段上完全一致（`bench/audit-parity-0.3.3.json`，`equal: true`）；`summary.groups` 输出 `idColumns: ["sim_id","step"]`、`unique: {unique_sim_id: 10}`；首屏实时 KPI 来自 `demo-audit.json`（保留 30/30、缺失率 1/30 = 3.33%、填充 1、截断 1、门禁 OK/OK/OK → PASS、指纹 `sha256:7b69cf34…`），离线基准来自未改动的 `bench/quality/results-0.3.0.json`，二者在 DOM 中分卡呈现。
- **真实基准**：`results-0.3.3.json` 插件 vs Python CLI **9/9** 一致，热调用 **630.75 ms vs 618.21 ms**（+12.54 ms，+2.03%），冷启动 **993.88 ms**；`results-load-0.3.3.json` 对冻结的 0.3.2 包各 15 runs：import **57.29 → 55.43 ms**、create **3.48 → 3.53 ms**、import 堆增量 **2,982,216 → 3,028,600 B**、RSS 增量 **5,857,280 → 5,939,200 B**；导出数 64、工具数 4 不变。
- **真实位置与交互 UAT**：从 `dist/dsh-scidata-plugin-0.3.3.tgz` 全新安装到隔离 `DSH_HOME`（DSH 0.3.0-rc.5，headless Chrome CDP，1440×1080），仓库与安装后的 `client.js` 哈希一致。`对话 / 轨迹 / 数据面板` 同属 `[data-conversation-tabs]`，`entryRect [414,40,72,35]`、`chatRect [298,40,46,35]`、`trajectoryRect [356,40,46,35]`，同为 `y=40 / height=35 / cy=58`；旧 header utility 入口不存在。首屏 `hasDialog=true / hasLaunchPage=false / expandedCards=4 / compactCards=3 / nodes=316`，5 KPI、7 卡、1 环形图；展开七卡 595 节点、恢复 316。打开 11 轮中位 **16.5 ms / 316 节点**；原生标签 22.5 ms；宿主对话→轨迹 131.4 ms；筛选 31.0 ms / 267 节点；拖动 31.8 ms（`taskMs` 9.46）；resize 32.0 ms（`taskMs` 5.33）；最大化 26.1 ms；停靠 `mode-left [8,8,620,966]`、`mode-bottom [8,434,1402,540]`；折叠后 body/toolbar 卸载（`body=false`）；缩放 110%；Alt+M / Alt+C / Alt+0 全部生效；Escape 关闭后焦点回到原生“数据面板”tab，重新打开 `hasLaunchPage=false`；实时刷新 61 ms 后 `live · 已刷新`；移动端 390×844 全屏 `[0,0,390,844]`、无横向溢出、无 resize handle、停靠控件隐藏；浅色主题窗口底 `rgb(255,255,255)`、文字 `rgb(15,17,21)`；插件详情仍显示 `plugin v0.3.3 · core v1.0.4`，反馈按钮紧邻开关 16px，旧 `.dsh-sd-toggle` 不存在；最终 console/pageerror/HTTP error **0**。
- **打包与延迟发布**：`dist/dsh-scidata-plugin-0.3.3.tgz` 已生成并做真实 DSH 安装/加载；24 个文件、精确字节与 SHA-256 见 `bench/package-stats-0.3.3.json` 与下文。npm、awesome-dsh-plugin#25119 与社区索引按两天延迟约定**未发布、未更新**；npm 最新已发布仍为 0.2.8（以 `npm view dsh-scidata-plugin` 为准），未创建 npm 版本或新 tag。

### 0.3.2（历史）

- **本地检查**：Node v22.23.2 / pnpm 11.28.5；`node --check client.js`、源码与测试 tsconfig、esbuild 构建、Vitest **5 文件 210/210** 通过（client 36、feedback 87、scidataTools 50、framework 16、pythonRunner 21）。Python `unittest` **87/87** 通过；`src/` 与 Python 测试无 diff，核心版本仍 1.0.3。`audit-0.3.2.json` 为 **9/9 SHA-256** 核对，`sync-dashboard.mjs --check` 为真正只读校验。
- **真实基准**：`results-0.3.2.json` 插件 vs Python CLI **9/9** 一致，热调用 **858.43 ms vs 865.01 ms**、冷启动 **1337.45 ms**；`results-load-0.3.2.json` 使用独立 worktree 的冻结 0.3.1 提交 `c94dcaa4f0e1efd409653a97163641dbcefa7873`，7 次 import **44.08 → 43.49 ms**，核心 `lib/index.js` 两侧均 92,202 B。质量继续沿用未改核心的 0.3.0 P0 冻结结果：整体准确率 85.85%，核心/CLI 与插件/CLI 均 5/5。
- **真实位置与交互 UAT**：从 tarball 全新安装到隔离 `DSH_HOME`，仓库与安装后的 `client.js` 哈希一致。`对话 / 轨迹 / 数据面板` 同属 `[data-conversation-tabs]`，矩形均为 `y=40`、`height=35`、中心 `y=58`；旧 header utility 入口不存在。标准详情入口 7 次中位 **8.4 ms / 132 节点**，0.3.0 为 **8.3 ms / 335 节点**；七卡展开 490 节点、收起恢复 132。原生标签打开 **22.4 ms**（宿主对话→轨迹 162.5 ms），筛选 30.7 ms、拖动 8.7 ms、resize 10.9 ms，逐次数组见 `interaction-0.3.2.json`，不把帧调度波动包装成全面提升。拖动、左/右/底部停靠、最大化、折叠、缩放、tooltip、键盘/焦点恢复、移动端 390×844 全屏无横向溢出、浅色主题均通过，最终 console/pageerror/HTTP error **0**。
- **打包与延迟发布**：`dist/dsh-scidata-plugin-0.3.2.tgz` 已生成并做真实 DSH 安装/加载；精确包体与逐文件数据见 `bench/package-stats-0.3.2.json`。npm、awesome-dsh-plugin#25119 与社区索引按最新两天延迟约定**未发布、未更新**；npm 最新已发布仍为 0.2.8，未创建 npm 版本或新 tag。

### 0.3.1（历史）

- 类型检查、构建与测试（Node v22.23.2 / pnpm 11.28.5）：`pnpm run check` 通过——`node --check client.js`、`tsc -p tsconfig.json`、`tsc -p tsconfig.test.json` 均 0 错、`node scripts/build.mjs`（esbuild 0.28.2，`lib/index.js` 92,202 B）、Vitest **5 个文件 210 个用例全部通过**（client 36、feedback 87、scidataTools 50、framework 16、pythonRunner 21）。`pnpm run audit` 输出 `audit ok: 9/9 files verified (sha256, plugin 0.3.1)`；`node scripts/sync-dashboard.mjs --check` 通过。
- 真实基准（`bench/results-0.3.1.json`）：9 个样本（demo、run 默认/多组覆盖、大样本、validate 成功/schema 失败/quality 失败）插件 vs 直接调 Python CLI `ok`/退出码/`summary.json`/`cleaned.csv` SHA-256 **9/9 一致**；插件热调用均值 740.79 ms vs CLI 739.92 ms（+0.87 ms，+0.12%），冷启动均值 1225.41 ms。加载/内存（`bench/results-load-0.3.1.json`，7 runs 中位）：0.3.0 → 0.3.1 import 41.38 → 42.04 ms、create 3.24 → 3.21 ms、import 堆增量 2,989,320 → 2,984,280 B、RSS 增量 7,110,656 → 7,204,864 B。
- 真实浏览器交互（`bench/interaction-0.3.1.json`，Chrome headless/CDP 1440×1080）：0.3.0 modal 打开 8.0 ms / 335 节点；0.3.1 浮窗从详情摘要打开 23.2 ms / 476 节点（顶部入口 20.3 ms），筛选 16.7 ms、拖动 13.8 ms、resize 6.1 ms；这是含新交互控件与审计行的真实对比，负向 trade-off 已如实记录。
- 真实 DSH Web UAT（全新隔离 `DSH_HOME` 安装 `dist/dsh-scidata-plugin-0.3.1.tgz`，Chromium headless/CDP，1418×982）：session header `data-slot="conversation.session.header.utilities"` 包含 `button.dsh-sd-entry`（文本“数据面板”，aria-label“打开 SciData 数据面板（会话顶部入口）”），与“会话面板”同一行且在其右侧、位于 `[data-conversation-tabs]`（对话/轨迹）上方，header 文本顺序为“审查想法的前提与风险 / research-team / 会话面板 / 数据面板 / 对话 / 轨迹”；详情页“反馈意见 / Feedback”仍在开关旁（同排、间隔 16px、无旧 `.dsh-sd-toggle`），内联摘要显示 `v0.3.1` 与 4 个指标；打开浮窗后实测拖动（dx -46 / dy +28）、resize（dw +40 / dh +30）、最大化 `[8,8,1402,966]`、左侧停靠 `[8,8,620,966]`、筛选只保留 quality 2 张卡、tooltip `role="tooltip"`、折叠/展开、缩放 100%→110%、Escape 关闭且焦点回到入口；移动端 390×844 面板全屏 `[0,0,390,844]`、无横向溢出、无 resize handle/停靠控件；浅色主题窗口背景 `rgb(255,255,255)`、文字 `rgb(15,17,21)`；控制台/网络 events=0。UAT 摘要见 `tmp/ui-feedback-040/uat-summary.json`（仓库外本地验证产物），真实截图合成见 `assets/screenshot-9/10/11/12`。
- 打包与发布状态：`dist/dsh-scidata-plugin-0.3.1.tgz` 实测 **24 个文件、tarball 约 2.06 MB（约 1.97 MiB）、解包约 2.41 MB**（12 张 256 色 PNG 2,012,607 B：保留 1–8，重制 9 = 182,975 B，新增 10 = 255,009 B、11 = 287,631 B、12 = 233,421 B，并删除旧 `screenshot-10-plugin-030.png`；JS 253,105 B = `lib/index.js` 92,202 B + `client.js` 160,903 B；文档约 147 KB；精确字节以 `bench/package-stats-0.3.1.json` 为准）。相对 0.3.0（1,403,721 B / 22 文件）tarball 增加约 0.66 MB，全部来自截图净增（+635,551 B）与 `client.js` 交互/审计/同步数据（+57,131 B），`lib/index.js` 与运行时依赖 `yaml@2.9.1` 未变；`node scripts/sync-dashboard.mjs --check`、`pnpm run audit` 通过。npm 与 awesome-dsh-plugin/社区索引按 1.5 天延迟约定未发布、未更新，npm 最新已发布仍为 0.2.8。

### 0.3.0（历史）

- 类型检查与构建（Node v22.23.2 / pnpm 11.28.5）：`pnpm run check` 通过——`node --check client.js`、`tsc -p tsconfig.json`、`tsc -p tsconfig.test.json`（均 0 错）、`node scripts/build.mjs`（esbuild 0.28.2，输出 `lib/index.js` 约 92 KB，仅外部 import `@deepseek-ai/dsh-tools`，保留 `await import("yaml")` 动态加载）。
- TS 单元测试：Vitest **5 个文件、205 个用例全部通过**（client 31、feedback 87、scidataTools 50、framework 16、pythonRunner 21）。
- Python 核心 / CLI / 回归：`ruff check .` 通过、`mypy src` 通过（21 个源文件）、`python -m unittest discover -s tests` **87/87** 通过（新增 `tests/test_p0.py` 13 例）、`coverage` 实测 **91%**（1859 statements / 175 missed）。`python src/run_batch.py --config configs/demo.yaml` 与 `python -m scidata_pipeline demo` 均退出 0；Python 版本仍为 `1.0.3`，`v1.0.3` tag 指向 `3e3a37ae14c029c9887e78569cd2a9b1ed0d3b3c` 未动。
- P0 真实评测（`bench/quality/results-0.3.0.json`，seed 20261222，口径见 `bench/quality/README.md`）：缺失 1200 行注入 239 格，填充完整率 100.0%、MAE 4.83597 / RMSE 5.658954；异常 1200 行注入 60 个离群点，检测准确率 0.994167、F1 0.938053、精确率 1.0、召回率 0.883333、修复 MAE 25.58065 / RMSE 26.296162；漂移 1200 行 × 10 列（5 列漂移）准确率/F1 1.0、FPR 0.0，漂移列均值 PSI 0.792604、稳定列均值 PSI 0.0；整体准确率 0.858489；核心 vs CLI 5/5、插件 vs CLI 5/5 一致。
- 对比评测（口径与样本见 [`BENCHMARKS.md`](BENCHMARKS.md)，原始数据 `bench/results-0.3.0.json` / `results-load-0.3.0.json` / `package-stats-0.3.0.json`）：插件 vs 直接调 Python CLI **9/9 样本一致**；插件热调用均值 502.7 ms vs CLI 492.8 ms（+10.0 ms，约 +2.0%），冷启动均值 847.4 ms；新进程 import 中位数 0.2.8 40.26 ms → 0.3.0 39.81 ms，create 3.34 → 3.14 ms，import 堆增量 2.87 → 2.86 MB，RSS 增量 5.52 → 5.67 MB（噪声范围内）。
- 打包与 DSH 加载、真实界面 UAT：`dist/dsh-scidata-plugin-0.3.0.tgz` 实测 **约 1.34 MB（约 1,371 KiB）、22 个文件、解包约 1.63 MB**（10 张 PNG 1,377,056 B，含新增 screenshot-9 188,257 B / screenshot-10 135,228 B；JS 195,974 B = `lib/index.js` 92,202 B + `client.js` 103,772 B；精确字节以 `bench/package-stats-0.3.0.json` 为准），`node scripts/sync-dashboard.mjs --check` 通过；全新隔离 `DSH_HOME` 执行 `dsh plugin --profile web add` 退出 0 安装 `dsh-scidata-plugin 0.3.0`，`--dump-config` 含 `- id: scidata` / `name: dsh-scidata-plugin`。真实 DSH Web（Chromium headless/CDP，1418×982）验证：页头 `v0.3.0`；开关 `[951,91,36,20]` 右侧 16px 是“反馈意见 / Feedback” `[1003,86,155,30]`，其后 8px 是“数据面板 / Dashboard” `[1166,87,163,28]`，两者中心 `elementFromPoint` 命中自身；详情页内联 `.dsh-sd-section` 渲染 4 个真实指标（综合 PASS、58.1%、0.938、5/5）与“打开完整面板”；点击打开 1180×954 面板（6 张卡、4 个环形图、10 个漂移列、性能/包体/指纹/明细表），Escape 关闭后焦点回到触发按钮、按钮关闭与再次打开均正常；390×844 移动端两个按钮收为 30×28 图标（开关 `[250,139,36,20]`、反馈 `[302,135,30,28]`、面板 `[340,135,30,28]`，无横向溢出），移动端面板全屏 390×844；浅色主题文字/边框正常；控制台无 error/warning/exception、无 404；反馈表单仍默认“GitHub 预填 Issue（提交后跳转 github.com）”，主按钮“提交并跳转 GitHub”。UAT 摘要见 `tmp/ui-feedback-030/uat-summary.json`（仓库外本地验证产物），截图见 `assets/screenshot-9-dashboard.png`、`assets/screenshot-10-plugin-030.png`。

### 0.2.8（历史）

- 类型检查与构建（Node v22.23.2 / pnpm 11.28.5）：`pnpm run check` 通过——`node --check client.js`、`tsc -p tsconfig.json`、`tsc -p tsconfig.test.json`（均 0 错）、`node scripts/build.mjs`（esbuild 0.28.2，输出 `lib/index.js` 90,190 B、2338 行，仅外部 import `@deepseek-ai/dsh-tools`，保留 `await import("yaml")` 动态加载）。
- TS 单元测试：Vitest **5 个文件、198 个用例全部通过**（framework 16、feedback 87、scidataTools 47、client 27、pythonRunner 21）。
- Python 核心回归（未改动）：`python -m unittest discover -s tests` **74 个用例通过**；`python src/run_batch.py --config configs/demo.yaml` 与 `python -m scidata_pipeline demo` 均退出 0（读取 30 行 4 列，填充缺失 1 个，截断异常 1 个，样本数 30）。
- 对比评测（口径与样本见 [`BENCHMARKS.md`](BENCHMARKS.md)，原始数据 `bench/results-0.2.7.json` / `results-0.2.8.json` / `results-load.json`）：插件 vs 直接调 Python CLI **9/9 样本一致**（`ok` / `exitCode` / 结构化 `summary.json` / `cleaned.csv` SHA-256）；热调用均值 403.7 ms vs 391.7 ms（包装层 +12.0 ms，约 +3.1%）；`scidata_run` 类热调用均值 429.6 ms，0.2.7 为 779.6 ms（−44.9%）；新进程 import 中位数 74.12 → 38.07 ms（−48.6%），import 堆增量 5.16 → 2.96 MB（−42.6%），RSS 增量 8.91 → 5.98 MB（−32.9%）。
- 发布包（`pnpm pack --pack-destination dist`）：`dsh-scidata-plugin-0.2.8.tgz` **20 个文件**、tarball 约 1.08 MB（解包约 1.32 MB：截图 8 张 1,053,571 B（256 色量化，原 7 张 2,905,039 B）、JS 140,985 B（`lib/index.js` 90,190 B + `client.js` 50,795 B）、文档类约 0.12 MB）；`lib/` 仅 `index.js`；无 `types` 字段、无 `.d.ts`、无 `src/tests/scripts/bench`；`dependencies` 仅 `yaml@2.9.1`。隔离安装（`npm install`，额外提供 DSH 运行时同样会注入的 peer `@deepseek-ai/dsh-tools`）后运行 pack smoke：从 `node_modules/dsh-scidata-plugin/lib/index.js` 真实 `import()`、`apply()` 注册 6 次 effect（bundle + 4 工具 + 1 命令）、`scidata_validate` 真实调用 `ok:true`、默认 `scidata_feedback` 返回 `channel:'github'` / `status:'ready'` 预填链接（含 `DSH · dsh-scidata-plugin 0.2.8`，`~/.dsh/scidata-feedback` 提交前后均为 0 个文件）、显式 `local` 配置仍真实写入临时收件箱并保存 `plugin.version: "0.2.8"`；逆序 dispose 后工具/命令注册清空。
- DSH CLI 与真实加载（全新隔离 `DSH_HOME`）：`dsh plugin --profile web add <dsh-scidata-plugin-0.2.8.tgz>` 退出 0，安装 `dsh-scidata-plugin 0.2.8`；`dsh --profile web --dump-config` 含 `- id: scidata` / `name: dsh-scidata-plugin`；`dsh --profile web --no-open --host 127.0.0.1 --port 0` 启动成功并打印带 token 的地址，日志无插件加载错误。
- 真实 DSH Web 界面 UAT（0.2.8 复测，Windows + 本机 Chrome headless/CDP，DSH `0.3.0-rc.4`，桌面视口 1418×982）：从 `dsh-scidata-plugin-0.2.8.tgz` 安装到全新隔离 `DSH_HOME` 后进入“插件”页打开 SciData Pipeline 详情页，页头与详情均显示 `v0.2.8`；DOM 只有一个 `.dsh-sf-root` / `button.dsh-sf-toggle`（“反馈意见 / Feedback”），`display:flex; visibility:visible; pointer-events:auto`，边界 `[1174, 86, 155, 30]`，同容器启用开关 `[1122, 91, 36, 20]`（同一行、按钮在右侧 16px），按钮中心 `elementFromPoint` 命中自身，`title` / `aria-label` 为“打开 SciData 反馈表单（提交后跳转 GitHub 提交 Issue）”。点击后 `section#dsh-scidata-feedback-panel[role=dialog][aria-modal=true]` 边界 `[369, 224, 680, 535]`，字段 `category/contact/title/details`，提交去向“GitHub 预填 Issue（默认；提交后跳转 github.com）”，主按钮“提交并跳转 GitHub”。CDP `Input.dispatchMouseEvent` 受信任点击提交后：Host 返回 `channel:'github'` 结构化回执，客户端重建预填链接并**真实打开新标签页**（CDP `Target.targetInfoChanged` 捕获 `openerId` 为 DSH 页面的新 target；未登录的 headless Chrome 落在 GitHub 登录页，`return_to` 解码后为 `https://github.com/wwweeerrr123/scidata-pipeline/issues/new?title=[idea] 插件页开关旁反馈入口实测 0.2.8&body=…`，正文含 `**Feedback ID:** 6be92a50-c780-4991-9419-271b043ec24d`、`**Category:** idea`、`**Submitted from:** DSH · dsh-scidata-plugin 0.2.8`、`**Created:** …`、`**Contact:** verify@example.test`）；回执显示“已生成 GitHub Issue，请在 GitHub 页面提交”、“已在新标签页打开预填好的 GitHub Issue…”、反馈编号、预填链接以及“再写一条 / 在 GitHub 打开 Issue / 关闭反馈表单”（主按钮 `<a target="_blank" rel="noopener noreferrer">`）；`~/.dsh/scidata-feedback` 与 `DSH_HOME` 下对应目录提交前后均为 0 个文件。390×844 移动端：按钮收成 `[340, 135, 30, 28]` 图标按钮，仍在开关 `[288, 139, 36, 20]` 右侧 16px、不溢出；模态 `[8, 139, 374, 565]` 不溢出。`prefers-color-scheme: light`：按钮背景 `rgba(0,0,0,0)`、边框 `rgba(0,0,0,0.1)`、页面底色 `rgb(255,255,255)`。Chrome 控制台无 error/warning/exception。UAT 截图见 `assets/screenshot-5/6/7`（白底排版合成，截屏内容未改动）。

### 0.2.7 及以前（历史记录）

- TypeScript 类型检查：`pnpm run typecheck`（源码 + 测试）通过。
- TypeScript 构建：`pnpm run build`（`tsc -p tsconfig.json`）通过，生成 `lib/`（含 `lib/types/` 声明文件）；`node --check client.js` 通过。
- TS 单元测试：`pnpm test`（Vitest）4 个测试文件、**182 个用例**全部通过（pythonRunner 21、scidataTools 47、feedback 87、client 27）。覆盖 `defineTool` 参数校验成功/失败、`outlierMethod` 枚举、`chunksize` 校验、输出对象 schema、路径越界/符号链接逃逸、runner 的退出码 0/非 0/超时/abort/EPERM/ENOENT/dispose、abort/spawn 竞态、signal 转发顺序、真实进程树超时/abort、有界输出与 UTF-8 码点边界、严格配置、YAML 边界、`validate` traceback 分类、产物缺失、摘要上限、渲染截断与代理对安全；反馈的输入规范化/限制、**默认渠道为 `github` 且无 `fetch`/无 token/不写本机即可生成预填链接**、local 真实文件（权限与不覆盖）、webhook 2xx/非 2xx/超时/网络错误/令牌/禁止重定向/取消、GitHub URL 与超长拒绝、命令 `recordInput:false`、工具 `ok:false` 与 abort 语义；客户端 jsdom + React 测试验证 `plugins.detail.actions` 注册、只在自身 bundle / row / item 上渲染与依赖注入列表、`useSessions` 主视图/回退会话选择、排除 subagent/side、无会话时提交才按需创建、创建失败本地化报错且不调用命令、按钮渲染、表单校验、提交中禁用、成功回执、**GitHub 默认渠道真实调用 `window.open(href, '_blank')` 且把 `opener` 置空**、弹窗被拦截（返回 `null`）与 `window.open` 抛错时保留“在 GitHub 打开 Issue”主按钮、旧版纯文本 GitHub 回执只展示链接不自动打开、失败展示、关闭/Escape/“再写一条”及远程命令参数。
- 编译产物端到端（真实进程/文件/HTTP，不 mock 提交逻辑）：SciData 三个工具实际调用编译后 `lib/` 与真实 Python，验证 demo 产物 `samples=30`、填充 1、截断 1；`scidata_run` 覆盖 `chunksize=10` / `outlierMethod='mad'`、flow 根映射且 `...` 后带注释、重复键等边界，源配置不变、无临时文件残留；`validate` 原生判定正常。反馈（`0.2.7` 重新核对）：从 pack 产物导入的 `scidata_feedback` 在**默认配置**下返回 `channel: 'github'`、`status: 'ready'` 的预填链接（含 `[category] title` 与 `dsh-scidata-plugin 0.2.7`），不发送网络请求、不创建本机收件箱；显式配置 `local` 时写入临时目录 JSON（0600、内容完整）；本地 HTTP server 实际收到 Webhook POST（2xx + 收件结果）。
- 原有 Python 回归：`python -m unittest discover -s tests -v` **74 个用例通过**；`python src/run_batch.py --config configs/demo.yaml` 输出“填充缺失 1 个，截断异常 1 个 / 样本数 30”。Python 核心与测试无改动。
- 发布包检查：`pnpm pack --pack-destination dist` 生成 `dsh-scidata-plugin-0.2.7.tgz`；解包后校验 `exports`、`client.js`、`lib/`、locale/icon、README/CHANGELOG/LICENSE、`yaml` 依赖声明；在隔离安装目录做 pack smoke（真实 `import()`、`Config`、4 工具注册、`scidata_validate` 真实调用、默认配置下 `scidata_feedback` 返回 GitHub 预填链接且不落盘，不依赖仓库源码）。该隔离目录只额外提供了 DSH 运行时同样会注入的 peer `@deepseek-ai/dsh-tools`；不提供任何 peer 的裸 Node.js 环境不属于本插件的支持边界。
- DSH CLI 与真实加载：`dsh --profile web --patch ./dsh-plugin/cordis.patch.yml --dump-config` 退出 0，包含 `- id: scidata` / `name: dsh-scidata-plugin`。在隔离 `DSH_HOME` 中从 pack 产物执行 `dsh plugin --profile web add <tgz>` 成功安装 `dsh-scidata-plugin 0.2.7`；启动 `dsh --profile web --no-open --host 127.0.0.1 --port 0` 后进入真实页面，插件详情页展示 `v0.2.7`、新描述与开关旁的反馈按钮，Host 侧命令与反馈服务可用（详见下一条 UAT）。`0.2.6` 轮曾以认证后的 DSH RPC `pluginManager/listPlugins` 实测返回 `entryId: "include:scidata"`、`moduleName: "dsh-scidata-plugin"`、`enabled: true`、`fiberPhase: "active"`、`patchId: "scidata"`，并带中英文 `meta.title` / `meta.description` 与 36×36 图标。
- 真实 DSH Web 界面 UAT（`0.2.7` 复测，Windows + 本机 Chrome，headless/CDP，DSH `0.3.0-rc.4`，桌面视口 1418×982）：从 `dsh-scidata-plugin-0.2.7.tgz` 安装到隔离 `DSH_HOME` 后进入“插件”页并打开 SciData Pipeline 详情页（页头显示 `v0.2.7`），DOM 只有一个 `.dsh-sf-root` / `button.dsh-sf-toggle`（“反馈意见 / Feedback”），`display:flex; visibility:visible; pointer-events:auto`，边界 `[1174, 86, 155, 30]`；同一容器里的启用开关为 `[1122, 91, 36, 20]`，两者同一行、按钮在开关右侧 16px，按钮中心 `elementFromPoint` 命中自身，`title` / `aria-label` 为“打开 SciData 反馈表单（提交后跳转 GitHub 提交 Issue）”。点击后出现 `section#dsh-scidata-feedback-panel[role=dialog][aria-modal=true]`（`[369, 224, 680, 535]`）、类别/标题/详情/联系方式字段；未做任何配置时提交去向显示“GitHub 预填 Issue（提交后跳转 github.com）”，隐私提示写明会生成预填 Issue 并在新标签页打开 `github.com`、不会自动发布、仍需在 GitHub 页面点 “Submit new issue”，主按钮为“提交并跳转 GitHub”。用 CDP `Input.dispatchMouseEvent`（受信任鼠标事件）点击提交后：Host 返回 `channel: 'github'` 结构化回执，客户端重建 `https://github.com/wwweeerrr123/scidata-pipeline/issues/new?...`（`title=[idea] 插件页开关旁反馈入口实测 0.2.7`，正文含提交的详情、`**Feedback ID:** …`、`**Category:** idea`、`**Submitted from:** DSH · dsh-scidata-plugin 0.2.7`、`**Created:** …`、`**Contact:** verify@example.test`）并**真实打开了一个新标签页**（CDP `Target.targetInfoChanged` 捕获到 `openerId` 为 DSH 页面的新 page target；未登录的 headless Chrome 先落在 `https://github.com/login?return_to=…`，`return_to` 解码后正是该预填 `issues/new` 链接，说明 GitHub 原样收到了预填参数）。回执显示“已生成 GitHub Issue，请在 GitHub 页面提交”、“已在新标签页打开预填好的 GitHub Issue…”、反馈编号、预填链接以及“再写一条 / 在 GitHub 打开 Issue / 关闭反馈表单”三个操作（“在 GitHub 打开 Issue”为 `<a target="_blank" rel="noopener noreferrer">` 主按钮）。`~/.dsh/scidata-feedback` 在提交前后均为 0 个文件（默认渠道不落盘），`DSH_HOME` 下也不存在 `.dsh/scidata-feedback`；Chrome 控制台无 error/warning/exception。模拟移动视口 390×844：按钮自动收成 `[340, 135, 30, 28]` 的图标按钮，仍在开关 `[288, 139, 36, 20]` 右侧 16px、不溢出；模态 `[8, 139, 374, 565]` 不溢出，且同样显示 GitHub 渠道与“提交并跳转 GitHub”。`prefers-color-scheme: light` 下按钮背景 `rgba(0,0,0,0)`、边框 `rgba(0,0,0,0.1)`、页面底色 `rgb(255,255,255)`。
- 真实 DSH Web 界面 UAT（`0.2.6` 历史记录，Windows + 本机 Chrome，headless/CDP，DSH `0.3.0-rc.4`，桌面视口 1418×982）：从 `dsh-scidata-plugin-0.2.6.tgz` 安装到隔离 `DSH_HOME` 后进入“插件”页并打开 SciData Pipeline 详情页（页头显示 `v0.2.6`），DOM 只有一个 `.dsh-sf-root` / `button.dsh-sf-toggle`（“反馈意见 / Feedback”），`display:flex; visibility:visible; pointer-events:auto`，边界 `[1174, 86, 155, 30]`；同一个 `.V7pFBG_detailActions` 容器里的启用开关为 `[1122, 91, 36, 20]`，两者同一行、间距 16px，按钮中心 `elementFromPoint` 命中自身。点击后出现 `section#dsh-scidata-feedback-panel[role=dialog][aria-modal=true]`（`[369, 242, 680, 498]`）、类别/标题/详情/联系方式字段；填写并提交后显示“已保存到本机，尚未发送给维护者”和反馈编号，Chrome 控制台无 error/warning/exception，反馈 JSON 真实写入 `~/.dsh/scidata-feedback`（412 bytes，`plugin.version: 0.2.6`）。模拟移动视口 390×844：按钮自动收成 `[340, 135, 30, 28]` 的图标按钮（文字仅读屏可见），仍在开关 `[288, 139, 36, 20]` 右侧 16px、不溢出；模态 `[8, 176, 374, 492]` 不溢出。`prefers-color-scheme: light` 下按钮背景 `rgba(0,0,0,0)`、边框 `rgba(0,0,0,0.1)`、页面底色 `rgb(255,255,255)`。测试产生的虚拟反馈文件在验证后删除（该轮默认渠道为 local，所以落盘；`0.2.7` 起默认 GitHub 不落盘）。
- 真实 DSH Web 界面 UAT（`0.2.5` 历史记录，Windows + 本机 Chrome，headless/CDP，DSH `0.3.0-rc.4`，桌面视口 1418×982）：进入“插件”页并打开 SciData Pipeline 详情页后，DOM 只有一个 `.dsh-sf-root` / `button.dsh-sf-toggle`（“反馈意见 / Feedback”），`display:flex; visibility:visible; pointer-events:auto`，边界 `[1174, 86, 155, 30]`；同一个 `.V7pFBG_detailActions` 容器里的启用开关为 `[1122, 91, 36, 20]`，两者同一行、间距 16px，按钮中心 `elementFromPoint` 命中自身。点击后出现 `section#dsh-scidata-feedback-panel[role=dialog][aria-modal=true]`（`[369, 242, 680, 498]`）、类别/标题/详情/联系方式字段；填写并提交后显示“已保存到本机，尚未发送给维护者”和反馈编号，Chrome 控制台无 error/warning/exception，反馈 JSON 真实写入 `~/.dsh/scidata-feedback`（406 bytes，`plugin.version: 0.2.5`）。模拟移动视口 390×844：按钮自动收成 `[340, 135, 30, 28]` 的图标按钮（文字仅读屏可见），仍在开关 `[288, 139, 36, 20]` 右侧 16px、不溢出；模态 `[8, 176, 374, 492]` 不溢出。`prefers-color-scheme: light` 下按钮背景 `rgba(0,0,0,0)`、边框 `rgba(0,0,0,0.1)`、页面底色 `rgb(255,255,255)`。测试产生的虚拟反馈文件在验证后删除。
- 真实 DSH Web 界面 UAT（`0.2.4` 历史记录，入口为右下角 `shell.overlay` 浮窗；桌面视口 1418×982）：在欢迎页（无任何对话内容、无 composer dock）实测 DOM 只有一个 `button.dsh-sf-toggle`（“反馈意见 / Feedback”），`display:flex; visibility:visible; pointer-events:auto`，边界 `[1229, 928, 169, 34]` 完全在视口内，按钮中心 `elementFromPoint` 命中其自身文本；`.dsh-sf-root` 为 `position:fixed; right:20px; bottom:20px; z-index:30`，位于 `.overlayLayer`（`pointer-events:none`）内且只有按钮区域可点击。点击后出现 `section#dsh-scidata-feedback-panel[role=dialog][aria-modal=true]`、类别/标题/详情/联系方式字段，联系方式标签仅出现一次“联系方式 (选填)”；填写并点击提交后显示“已保存到本机，尚未发送给维护者”和反馈编号，Chrome 控制台无 error/warning/exception；对应 JSON 文件真实写入 `~/.dsh/scidata-feedback`（0600 字节级权限断言不适用于 Windows，Windows 使用继承 ACL），包含规范化标题/详情/联系方式与 `plugin.version: 0.2.4`。同一真实页面还实测了模拟移动视口 390×844：常驻按钮边界 `[209, 798, 169, 34]` 完全在视口内，打开后的模态边界 `[8, 131, 374, 581]` 不溢出且无需纵向滚动；并通过 `prefers-color-scheme: light` 验证亮色主题下按钮可见、背景 `rgb(255,255,255)`、文字 `rgb(15,17,21)`。
- 已知未完成/限制见下节（含 npm 发布由有凭据的维护者执行）。

## 已知限制

- `v1.0.3` 没有 `run` 子命令，因此 `scidata_run` 会多一次快速失败尝试（`run` → `clean`）；不影响产物，但会多一个 Python 启动/参数解析过程。`0.2.8` 起该探测结果在进程内缓存为 `unsupported`，仅首次调用多这一次尝试，后续直接走 `clean`（spawn 错误、超时、真实业务失败不缓存）。
- 产物路径依赖 CLI 固定中文输出行 `[4/4] 结果已保存: ... | ...`；升级 Python CLI 改变输出格式时需同步适配，否则会得到 `INVALID_CLI_OUTPUT`。
- `validate` 降级只是存在性检查，不是完整校验；生产环境应保证 Python 包可导入，走真实 `validate`。
- 超时按“每次子进程调用”计算；回退路径可能使总耗时超过单个 `timeoutMs`（每次调用仍受保护）。
- POSIX 进程组终止依赖子进程使用默认进程组（`detached: true`）；若 Python 自己再 `setsid` 派生子进程，插件无法保证覆盖。Windows 的进程树终止首次即通过外部 `taskkill.exe /T /F`（此时父进程仍存活），若 `taskkill.exe` 不可用或返回非零则回退为只终止直接子进程，独立的后代进程可能存活；宽限后重试并最终由 1 秒硬停止兜底，避免工具调用永久挂起。
- **视觉验证边界**：已在本机 Windows + Chrome headless 的真实 DSH Web 页面完成插件详情页开关旁按钮可见性、打开表单、填写提交、GitHub 默认渠道在新标签页打开预填 Issue 与回执的验证，并覆盖桌面暗色/亮色和 390×844 移动视口布局，有截图记录；未逐一验证所有操作系统、所有 DSH 版本、真实触屏设备或已存在对话的页面布局。`meta.detail` 未提供，列表页会回退到 README 摘要。
- 反馈默认 `github` 渠道只生成预填 Issue 并在浏览器打开 `github.com`，**不会自动创建 Issue**，需要用户登录 GitHub 并点击 “Submit new issue”（插件不持有 GitHub 写权限，也不要求任何 token）；用户未登录时需先登录再回到预填页面；预填链接会出现在浏览器历史与 GitHub 的请求里。若浏览器拦截弹窗（例如开启了严格弹窗拦截），回执会提示“浏览器阻止了自动打开新标签页”并保留“在 GitHub 打开 Issue”主按钮。`local` 模式只保存本机文件，不会自动同步或通知维护者；`webhook` 需要接收端支持 Bearer 可选鉴权与 JSON POST。命令服务不可用时按钮会报错，不会伪装成功。
- 本插件是本地 CLI 包装，不提供数据沙箱；对不可信的 YAML/数据集需要调用方在操作系统/容器层限制权限与网络。反馈表单也无法阻止用户主动填入敏感信息，请遵守隐私提示。
