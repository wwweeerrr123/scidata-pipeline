# dsh-scidata-plugin 架构说明（0.3.40）

本文档以 0.3.36 结构性重构与 0.3.39 方向 D 解耦为基础；0.3.40 仅新增开放式的生态接口边界（Python 核心同步升至 1.1.0），不改变既有 UI、视频层、只读审计与确认后才清洗的边界。外部行为、界面样式、视频观感与下载策略、只读审计、确认后才清洗、36 行 `raw.csv`、Python 核心 1.0.4 历史兼容行为均保持不变。

## 1. 依赖方向

```
┌─────────────────────────────────────────────────────────────┐
│ 入口/装配层  src/index.ts · src/core/feature.ts · src/core/registry.ts │
└───────────────┬──────────────────────────────┬──────────────┘
                │                              │
      ┌─────────▼────────┐          ┌──────────▼──────────┐
      │ 宿主/DSH 适配     │          │ 反馈 / 配置 / 工具  │
      │ floating/host.ts  │          │ feedback/ · scidata/ │
      │ floating/host/    │          │ core/config.ts       │
      └─────────┬────────┘          └──────────────────────┘
                │ 启动/探活（HTTP + 子进程）
      ┌─────────▼─────────────┐
      │ 本地回环服务           │
      │ floating/server.ts    │
      │ floating/server/*.ts  │
      └───────┬──────────┬────┘
              │          │
    ┌─────────▼───┐  ┌───▼──────────────┐
    │ 媒体资源层   │  │ 清洗/确认执行     │
    │ media/*.ts   │  │ cleaning.ts      │
    └──────┬───────┘  └───┬──────────────┘
           │              │
    ┌──────▼───────┐  ┌───▼──────────────┐
    │ 壁纸客户端    │  │ 规则领域模型      │
    │ wallpaper/*.js│  │ cleaning/rules.ts│
    └──────────────┘  └──────────────────┘

独立只读视图：src/floating/ui/*.ts（面板模型与 SVG 图表）
基础契约：src/core/contracts.ts · errors.ts · config.ts · lifecycle.ts
```

约定：

- `src/core/` 只依赖 TypeScript 标准能力，不反向依赖任何业务模块；所有层都可以依赖 `src/core/`。
- `src/floating/media/` 只允许依赖 `src/floating/media/` 与 `src/core/`，不得导入清洗、审计、UI、服务端或宿主模块。
- `src/wallpaper/`（`media-client.js`、`video-layer.js`）保持独立客户端资源层，通过 `/media/*` 与 `/api/media*` 协议与回环服务交互，不接触 `/api/cleaning` 或审计内部状态。
- `src/floating/ui/` 的纯模块（`types.ts`、`format.ts`、`chart-model.ts`、`charts.ts`、`model.ts`、`media-settings.ts`）不访问 DOM 全局，不反向导入 `app.ts`；`ui/scroll.ts` 是唯一显式声明 DOM lib 的滚动辅助。`ui/media-settings.ts` 只做「媒体与缓存」设置弹窗视图模型（计数/状态文本、表单归一化），不依赖媒体层、服务端或下载器。
- `src/floating/exports/*.ts` 是纯导出/复制格式化模块（如 `exports/readonly-audit.ts` 生成只读审计摘要、Markdown、JSON），只依赖纯规则/纯格式化类型，不访问 DOM，也不得反向导入 `app.ts`、清洗管理器或回环服务。
- `src/floating/media/service.ts` 是媒体资源层的生命周期门面：组合设置存储与媒体层、向服务端提供统一 API（状态/播放解析/Range 流式/设置更新/清理缓存），`server.ts` 不再直接装配或内联媒体逻辑。
- `src/floating/server/*` 的工具/媒体/SSE 子模块不依赖清洗、宿主或 UI；只有 `server.ts` 负责装配路由与生命周期。
- `src/floating/host/paths.ts` 是零依赖同步路径适配，`host.ts` 作为宿主门面重导出给测试与上层。

## 2. 模块边界与职责

| 层 | 模块 | 职责 |
| --- | --- | --- |
| 核心契约 | `src/core/contracts.ts` | `JsonRecord`、`Result`、`HealthReport`、`Disposable`/`Disposer`、`ModuleDescriptor` 等跨层类型 |
| 核心错误 | `src/core/errors.ts` | `CORE_ERROR_CODES`、`CodedError`、`isCodedError`、`errorMessage`、`errorCodeOf`、`errorStatusOf`、`toErrorEnvelope` |
| 核心配置 | `src/core/config.ts` | `defineConfigSection`、`splitListInput`、`readEnvList`、`readEnvFlag` |
| 生命周期 | `src/core/lifecycle.ts` | `SyncLifecycleScope`（同步逆序、幂等、异常后仍清理其余资源）、`AsyncLifecycleScope`（并发 dispose 共享 promise、逆序、AggregateError） |
| 特性组合 | `src/core/feature.ts`、`src/core/registry.ts` | 插件特性装配、配置校验、工具/命令/服务注册与逆序清理；`dispose` 后在 `finally` 清空注册表 |
| 宿主/DSH 适配 | `src/floating/host.ts` | 解析插件根/状态目录/版本化 runtime 路径、staging、拉起或复用回环服务、管理原生悬浮窗进程、后台预热任务、退出清理 |
| 宿主路径 | `src/floating/host/paths.ts` | `joinPath`/`dirName`/`isAbsolutePath`/`resolvePath`/`resolveFloatingStateDir`/`sanitizeVersionSegment` |
| 本地回环服务 | `src/floating/server.ts` | 回环 HTTP 装配：快照、刷新/重载、健康检查、清洗确认路由、优雅关闭；路由路径/状态码/响应头/文案与旧版一致 |
| 服务端工具 | `src/floating/server/http.ts`、`server/sse.ts` | JSON/文本响应、请求体读取、原子 JSON 写入；SSE 客户端集合、事件广播、15 秒 keep-alive 与关闭 |
| 媒体路由 | `src/floating/server/media-routes.ts` | `/media/<clip>.mp4`、`/api/media*` 辅助：白名单解析、HTTP Range 解析、已验证/边下边播文件流式响应、关闭时销毁流 |
| 媒体资源层 | `src/floating/media/` | `contract.ts` 媒体协议/类型（含 `MediaPhase='paused'` 与 `MediaRuntimeSettings`）；`config.ts` 配置默认值与镜像 env 解析；`failure.ts` 失败归类/回退 URL/退避（`supplement` 与 `replace` 镜像模式）；`partial.ts` 分片进度/断点状态/哈希与原子文件；`legacy.ts` 本地目录兼容层；`cache.ts` 多连接 Range 分片并发下载、首视频优先、后台静默自愈、暂停/恢复、限速、镜像热切换与受控缓存清理；`settings.ts` 媒体/缓存设置 schema、严格校验、原子持久化与 env 镜像合并；`rate-limit.ts` 共享令牌桶限速器；`service.ts` 媒体服务门面/生命周期；`index.ts` 公共出口 |
| 媒体/缓存设置 API | `src/floating/media/settings.ts`、`rate-limit.ts`、`service.ts`、`ui/media-settings.ts` | `MediaSettingsStore` 持久化 `media-settings.json`（`scidata-media-settings/v1`）；`MediaService` 统一状态/播放/Range/设置/清理入口；`ui/media-settings.ts` 仅返回已缓存数量与状态文本（绝不输出文件大小/总容量/内存数值）；设置变更即时作用于下载层并持久化 |
| 会话/数据源管理 | `src/scidata/` | 只读审计、项目根解析、会话数据源发现、配置解析、MCP 工具注册与只读指标 |
| 清洗规则与确认执行 | `src/cleaning/rules.ts`、`src/floating/cleaning.ts` | 纯规则解析/摘要/比较；`CleaningManager` 管理当前对话数据源、草稿、预设、确认后清洗、派生文件删除、原始输入只读保护 |
| 只读审计与指标 | `src/floating/sourceAudit.ts`、`src/floating/exports/readonly-audit.ts` | 当前对话数据审计汇总、指标计算与只读数据源快照；只读审计摘要复制与 Markdown/JSON 报告为纯模块（`exports/readonly-audit.ts`），`app.ts` 仅兼容重导出 |
| 面板 UI/图表渲染 | `src/floating/ui/*.ts`、`src/floating/app.ts` | `types/format/model/chart-model/charts/media-settings` 纯函数与 SVG/设置视图模型；`scroll.ts` 滚动记忆；`app.ts` 作为 DOM 控制器与兼容门面重导出全部既有导出 |
| 反馈 | `src/feedback/` | 反馈模型、校验、存储、渠道与投递；统一继承 `CodedError` |
| 壁纸客户端 | `src/wallpaper/` | 页面背景视频协议、播放列表、首视频边下边播、随机瞬时切换、失败隔离与静默重试；不感知清洗逻辑 |

## 3. 错误码与错误类

- 跨层错误统一实现 `CodedError<Code>`：保留各领域原有 `name`、`message`、`code`、`status`/`statusCode`，同时结构上可被 `isCodedError` 识别。
- 领域错误映射：
  - `ScidataToolError<'INVALID_CONFIG' | ...>`：`src/scidata/config.ts`，用于 SciData 工具/配置边界。
  - `FeedbackError<FeedbackErrorCode>`：`src/feedback/model.ts`，保留 `statusCode`。
  - `CleaningError`：`src/floating/cleaning.ts`，保留 `status` 与 `statusCode` 双字段兼容。
  - `CORE_ERROR_CODES`：`INVALID_CONFIG`、`INVALID_JSON`、`NOT_FOUND`、`INTERNAL_ERROR`。
  - `MEDIA_ERROR_CODES`：`INVALID_MEDIA_SETTINGS`（400，设置字段/类型/范围/镜像地址非法）、`MEDIA_UNAVAILABLE`、`MEDIA_SETTINGS_UNSUPPORTED`（409，本地目录媒体模式不支持修改设置或清理托管缓存）；`MediaSettingsError` 继承 `CodedError<MediaErrorCode>`，服务端统一由 `isCodedError` → `errorStatusOf` 输出 `{ ok:false, code, error }`。
- `errorCodeOf`/`errorStatusOf`/`toErrorEnvelope` 提供跨适配器的兜底提取与 400–599 状态钳制；不改变既有路由的错误响应体字段。

## 4. 配置与生命周期

- 配置：`config.ts` 提供列表/布尔环境变量读取；媒体镜像 env 解析（`SCIDATA_MEDIA_MIRRORS`、`SCIDATA_MEDIA_MIRROR_BASES`）集中在 `src/floating/media/config.ts` 的 `mirrorBaseUrlsFromEnv`，保持旧的 `http(s)://` 过滤与顺序去重语义。
- 媒体/缓存设置：`media-settings.json`（`<stateDir>`，schema `scidata-media-settings/v1`）保存 `backgroundPaused`、`concurrency`（1–16）、`rateLimitKBps`（0–102400，0=不限速）、`mirrorMode`（`supplement` 补充默认源 / `replace` 替代默认源，失败仍回退默认源+fallback）、`mirrorBases`（≤16 个 http(s) 地址，支持 `{name}` 模板，禁止内嵌账号/密码/片段）。`MediaSettingsStore` 写操作串行、临时文件 + rename 原子落盘，读取容错；env 镜像基址在有效设置中追加在后。设置通过 `MediaService.updateSettings` 即时应用：并发/限速热更新、暂停会中止在途分片并保留断点、恢复后静默续传、镜像变更重置失败并重新调度。播放画面与缓存提示只显示已缓存数量/状态（如 `7/15`），不显示文件大小/总容量/内存数字；清理缓存仅删除托管媒体、断点与缓存清单，不删除设置、原始数据或派生结果。
- 生命周期：
  - 同步插件特性使用 `SyncLifecycleScope`：逆序清理、每个 disposer 只执行一次、某一个抛错仍执行其余清理并重抛首个错误。
  - 长期异步控制器（服务/媒体/窗口）适用 `AsyncLifecycleScope`：并发 `dispose()` 复用同一清理过程，逆序等待，多个错误聚合为 `AggregateError`。
  - `server.ts` 关闭时继续按原顺序：关闭父进程探活定时器 → 关闭 SSE 客户端 → 销毁活动媒体流 → 通过 `MediaService.close()`（`AsyncLifecycleScope`）关闭媒体层并写回断点 → 关闭 HTTP server → 删除本进程的 `server.json`。
  - 媒体服务生命周期：`MediaService.create()` 读取设置并构造托管/本地目录媒体层；`server.ts` 仅在 `/api/media`、`/api/media/status` 且 phase 为 `idle` 时启动后台下载，`paused` 状态不会自动启动；设置页/标题栏按钮只通过 `/api/media/settings` 与 `/api/media/cache/clear` 交互，不触碰清洗/审计/图表状态。
  - `host.ts` 在 DSH 退出/插件卸载时暂停后台预热并保存媒体断点，下次启动由服务端续传。

## 5. 0.3.36 拆分清单

- 新增核心层：`contracts.ts`、`errors.ts`、`config.ts`、`lifecycle.ts`；`feature.ts` 改用 `SyncLifecycleScope`。
- 统一 `JsonRecord`（`floating/types.ts`、`sourceAudit.ts` 引用核心契约）与三个领域错误类的基类。
- `floating/media/cache.ts` 从 1,993 行降到 1,583 行，抽出 `config.ts`、`failure.ts`、`partial.ts`、`legacy.ts`；`contract.ts` 收敛媒体入口/层接口/选项类型。
- `floating/app.ts` 从 4,594 行降到 3,253 行，抽出纯 UI 模型与 SVG 图表到 `ui/`，`app.ts` 保持全部既有导出兼容。
- `floating/server.ts` 从 1,145 行降到 928 行，抽出 `server/http.ts`、`server/media-routes.ts`、`server/sse.ts`，路由顺序、响应内容与关闭行为不变。
- `floating/host.ts` 抽出 `host/paths.ts` 并保持路径工具重导出。
- 新增 `tests/core.test.ts`（错误、配置、生命周期）与 `tests/architecture.test.ts`（无循环依赖、核心/媒体/UI/服务端子模块/宿主路径边界、壁纸隔离、文档存在性）。

## 6. 0.3.39 方向 D：彻底解耦 + 媒体/缓存设置收口

- **模块边界再收口**：媒体层新增 `settings.ts`（schema/校验/原子持久化）、`rate-limit.ts`（共享令牌桶）、`service.ts`（媒体服务门面与 `AsyncLifecycleScope` 生命周期）；服务端 `server/media-routes.ts` 统一 `/media/*`、`/api/media*` 全部路由并通过 `MediaService` 访问媒体层，`server.ts` 不再内联媒体逻辑与装配。只读审计导出（摘要/Markdown/JSON）从 `app.ts` 抽到纯模块 `floating/exports/readonly-audit.ts`，`app.ts` 保留兼容重导出；`ui/media-settings.ts` 为无 DOM 的设置弹窗视图模型。
- **接口契约与错误码**：`core/errors.ts` 新增 `MEDIA_ERROR_CODES`/`MediaErrorCode`；`media/contract.ts` 扩展 `MediaPhase='paused'`、`MediaRuntimeSettings`、`MediaStatus` 的暂停/限速/镜像字段、`MediaLayer.settingsCapable`/`applySettings`/`clearCache`；`failure.ts` 支持 `supplement`/`replace` 镜像策略且始终回退默认源。
- **配置与生命周期**：`MediaSettingsStore` 原子持久化 `media-settings.json`，写操作串行、坏文件容错、env 镜像追加；`ManagedMediaLayer` 支持暂停/恢复（中止在途分片并保留断点）、并发与限速热更新、镜像热切换、代际保护（`generation`，清理后旧下载循环立即失效）、受控清理缓存（仅删清单相关媒体/断点/清单文件）。`LegacyMediaLayer` 对设置修改/清理返回 `MEDIA_SETTINGS_UNSUPPORTED` 或只读状态。
- **「媒体与缓存」设置入口**：面板标题栏新增「媒体与缓存」按钮（`data-act="media-settings"`）打开模态框，支持暂停/继续后台缓存、并发数 1–16、限速 0–102400 KB/s、镜像源策略与地址（每行一个）、清理本地缓存（内联二次确认）；所有变更即时生效并持久化，状态只显示已缓存数量/状态与限速配置，不显示文件大小/总容量/内存数值。壁纸层仅在 `paused` 状态展示「后台缓存已暂停」中性提示，已缓存/流式视频继续播放轮询，恢复后自动继续。
- **外部行为不变**：满幅清晰、边缘平滑渐隐、无空隙、播完随机瞬时切换、内嵌纯视频面板与独立悬浮窗、DSH 启动后台多连接缓存、首视频边下边播、静默重试、只读审计、确认后才清洗、原始文件只读、36 行 `raw.csv`、派生单删/批量删、滚动不回顶、图表无缩放与底拖线、基线一步复验、复制/导出、Star/反馈按钮、Python 核心 1.0.4 均保持不变。

## 7. 0.3.40 生态接口（开放 API 边界，Python 核心 1.1.0）

- **新增模块边界**：
  - `src/scidata/execution.ts`：从 `tools.ts` 抽出的 demo / run / validate 执行适配函数（`executeScidataDemo` / `executeScidataRun` / `executeScidataValidate`、`ScidataCallOptions{signal?, workspaceDir?}`），复用与 4 个 DSH 工具完全相同的 CLI 调用、workspace 解析与错误映射；`tools.ts` 保持薄注册层。
  - `src/scidata/audit-card.ts`：纯数据模块（不依赖 DSH、DOM、UI、服务端），`AUDIT_CARD_SCHEMA='scidata-audit-card/v1'`；`buildAuditCard(snapshot, options)` 将只读 `scidata-audit/v1` 快照转换为结构化卡片（`readonly:true`、`available`、`badges`、`metrics`、`sections.{source,gates,cleaning,drift,evidence,versions,runtime}`、`markdown`、`snapshot`），`formatAuditCardMarkdown(card)` 生成 Markdown 片段。版本字段如实取自快照（旧产物仍显示其真实版本），不伪造升级后的版本。
  - `src/scidata/ecosystem.ts`：`ECOSYSTEM_API_SCHEMA='scidata-ecosystem/v1'`；`createScidataEcosystemService({ cli, projectRoot?, env? })` 返回冻结服务，暴露 `schema/pluginVersion/pythonCoreVersion/readonly:true` 与 `auditSnapshot`、`auditCard`、`auditCardFromSnapshot`、`formatAuditText`、`formatAuditCardMarkdown`、`demo`、`run`、`validate`。审计入口全程只读，执行入口复用 `execution.ts` 的同一套工具适配器。
  - `src/plugin.ts`：`ScidataPluginBundle` 新增 `ecosystem` 与别名 `api`；`scidataFeature` 注册 `services.ecosystem`，现有 4 个工具（`scidata_demo` / `scidata_run` / `scidata_validate` / `scidata_feedback`）与 `/scidata-audit` 命令保持不变。
  - `src/index.ts`：`apply()` 在支持 `ctx.provide` 的 Cordis 上下文中通过 `ctx.effect` 注册并释放 `ctx.provide('scidata', bundle.ecosystem)`；对无 `provide` 的轻量测试上下文保持兼容；卸载时仍清理预热任务、bundle 与本地回环/悬浮窗运行时。
- **命令与复用面**：`/scidata-audit [snapshot|text|card]` 新增 `card` 模式（返回 `scidata-audit-card/v1` JSON 文本，不改变 `snapshot`/`text`）；其它 DSH 插件可通过 Cordis 服务 `scidata` 或 `createScidataBundle().ecosystem` 复用只读审计卡片与结构化结果供报告生成等场景消费，不接触壁纸/视频层与 UI 内部状态。
- **依赖方向约束**：`src/scidata/audit-card.ts` 只依赖 `src/version.ts`，不导入 UI/DOM/服务端/媒体/清洗管理器；`src/scidata/ecosystem.ts` 只依赖 `scidata/` 内部模块与 `version.ts`；`src/wallpaper/`、`src/floating/media/`、`src/floating/ui/`、`src/floating/exports/` 的既有边界不变；Python 核心 1.1.0 新增 `api.py` 与可选 HDF5/NetCDF IO 不改变 4 个工具的参数/输出契约与只读审计快照 schema。
- **文档与测试**：新增 `docs/ECOSYSTEM_API.md`（给其他插件/命令/报告工具的接入说明与数据契约），更新本文件、`README.md` 与 `CHANGELOG.md`；新增 `tests/ecosystem.test.ts`（卡片构建与诚实空态、`/scidata-audit card`、bundle 服务与 validate 复用、直接构造服务、Cordis `ctx.provide` 生命周期），并保持既有 13 个测试文件与架构边界回归全绿。`bench/quality` 审计产物由 Python 1.1.0 重新生成（manifest/audit `version=1.1.0`，同源 sample 30 行语义不变），使卡片版本与当前 Python 核心一致。

## 8. 架构回归测试

- `tests/architecture.test.ts` 解析 `src/**/*.ts` 的相对 import 图：断言无环、`src/core` 无业务反向依赖、`src/floating/media` 仅依赖 media/core、纯 UI 模块（含 `ui/media-settings.ts`）无 DOM 全局且不导入 `app.ts`、`src/floating/exports` 纯模块不依赖 app/cleaning/server/UI 且不访问 DOM、服务端助手模块不依赖 cleaning/host/UI、宿主路径模块零 import、壁纸脚本不含清洗 API 引用、架构文档存在且覆盖关键模块/媒体设置契约。
- `tests/media-settings.test.ts`（0.3.39）覆盖设置 schema 严格校验/损坏容错/原子持久化/env 镜像追加、令牌桶限速器、镜像 URL 顺序（supplement/replace）、媒体层暂停/恢复/镜像热切换/受控清理、真实回环服务 `/api/media/settings` + `/api/media/cache/clear` 集成、纯 UI 视图模型（只显示数量/状态，不含体积数字）。
- `tests/floating.test.ts` 追加 0.3.39 设置弹窗真机 DOM 回归：标题栏入口、无体积数字、并发/限速/镜像/暂停/清理二次确认、Escape/互斥、清洗状态零变化。
- `tests/core.test.ts` 覆盖 `CodedError` 继承链与错误/状态归一化、配置列表/布尔解析、同步/异步生命周期作用域的逆序、幂等与错误聚合。
- `tests/client.test.ts`、`tests/media-layer.test.ts`、`tests/floating.test.ts` 等既有 12 个测试文件（370 项基线）继续全绿并覆盖 `paused` 提示与新增回归；`npm run check` 串行执行 client 检查、媒体清单检查、`node --check client.js`、三套 tsconfig、构建与 Vitest。
