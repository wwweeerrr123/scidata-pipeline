# dsh-scidata-plugin 架构说明（0.3.36）

0.3.36 只做结构性重构：把宿主适配、回环服务、媒体缓存/下载、界面渲染、清洗与反馈等边界拆清，统一契约/错误码/配置/生命周期。外部行为、界面样式、视频观感与下载策略、只读审计、确认后才清洗、36 行 `raw.csv`、Python 核心 1.0.4 均保持不变。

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
- `src/floating/ui/` 的纯模块（`types.ts`、`format.ts`、`chart-model.ts`、`charts.ts`、`model.ts`）不访问 DOM 全局，不反向导入 `app.ts`；`ui/scroll.ts` 是唯一显式声明 DOM lib 的滚动辅助。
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
| 媒体资源层 | `src/floating/media/` | `contract.ts` 媒体协议/类型；`config.ts` 配置默认值与镜像 env 解析；`failure.ts` 失败归类/回退 URL/退避；`partial.ts` 分片进度/断点状态/哈希与原子文件；`legacy.ts` 本地目录兼容层；`cache.ts` 多连接 Range 分片并发下载、首视频优先、后台静默自愈与缓存验证；`index.ts` 公共出口 |
| 会话/数据源管理 | `src/scidata/` | 只读审计、项目根解析、会话数据源发现、配置解析、MCP 工具注册与只读指标 |
| 清洗规则与确认执行 | `src/cleaning/rules.ts`、`src/floating/cleaning.ts` | 纯规则解析/摘要/比较；`CleaningManager` 管理当前对话数据源、草稿、预设、确认后清洗、派生文件删除、原始输入只读保护 |
| 只读审计与指标 | `src/floating/sourceAudit.ts` | 当前对话数据审计汇总、指标计算与只读数据源快照 |
| 面板 UI/图表渲染 | `src/floating/ui/*.ts`、`src/floating/app.ts` | `types/format/model/chart-model/charts` 纯函数与 SVG；`scroll.ts` 滚动记忆；`app.ts` 作为 DOM 控制器与兼容门面重导出全部既有导出 |
| 反馈 | `src/feedback/` | 反馈模型、校验、存储、渠道与投递；统一继承 `CodedError` |
| 壁纸客户端 | `src/wallpaper/` | 页面背景视频协议、播放列表、首视频边下边播、随机瞬时切换、失败隔离与静默重试；不感知清洗逻辑 |

## 3. 错误码与错误类

- 跨层错误统一实现 `CodedError<Code>`：保留各领域原有 `name`、`message`、`code`、`status`/`statusCode`，同时结构上可被 `isCodedError` 识别。
- 领域错误映射：
  - `ScidataToolError<'INVALID_CONFIG' | ...>`：`src/scidata/config.ts`，用于 SciData 工具/配置边界。
  - `FeedbackError<FeedbackErrorCode>`：`src/feedback/model.ts`，保留 `statusCode`。
  - `CleaningError`：`src/floating/cleaning.ts`，保留 `status` 与 `statusCode` 双字段兼容。
  - `CORE_ERROR_CODES`：`INVALID_CONFIG`、`INVALID_JSON`、`NOT_FOUND`、`INTERNAL_ERROR`。
- `errorCodeOf`/`errorStatusOf`/`toErrorEnvelope` 提供跨适配器的兜底提取与 400–599 状态钳制；不改变既有路由的错误响应体字段。

## 4. 配置与生命周期

- 配置：`config.ts` 提供列表/布尔环境变量读取；媒体镜像 env 解析（`SCIDATA_MEDIA_MIRRORS`、`SCIDATA_MEDIA_MIRROR_BASES`）集中在 `src/floating/media/config.ts` 的 `mirrorBaseUrlsFromEnv`，保持旧的 `http(s)://` 过滤与顺序去重语义。
- 生命周期：
  - 同步插件特性使用 `SyncLifecycleScope`：逆序清理、每个 disposer 只执行一次、某一个抛错仍执行其余清理并重抛首个错误。
  - 长期异步控制器（服务/媒体/窗口）适用 `AsyncLifecycleScope`：并发 `dispose()` 复用同一清理过程，逆序等待，多个错误聚合为 `AggregateError`。
  - `server.ts` 关闭时继续按原顺序：关闭父进程探活定时器 → 关闭 SSE 客户端 → 销毁活动媒体流 → 关闭媒体层 → 关闭 HTTP server → 删除本进程的 `server.json`。
  - `host.ts` 在 DSH 退出/插件卸载时暂停后台预热并保存媒体断点，下次启动由服务端续传。

## 5. 0.3.36 拆分清单

- 新增核心层：`contracts.ts`、`errors.ts`、`config.ts`、`lifecycle.ts`；`feature.ts` 改用 `SyncLifecycleScope`。
- 统一 `JsonRecord`（`floating/types.ts`、`sourceAudit.ts` 引用核心契约）与三个领域错误类的基类。
- `floating/media/cache.ts` 从 1,993 行降到 1,583 行，抽出 `config.ts`、`failure.ts`、`partial.ts`、`legacy.ts`；`contract.ts` 收敛媒体入口/层接口/选项类型。
- `floating/app.ts` 从 4,594 行降到 3,253 行，抽出纯 UI 模型与 SVG 图表到 `ui/`，`app.ts` 保持全部既有导出兼容。
- `floating/server.ts` 从 1,145 行降到 928 行，抽出 `server/http.ts`、`server/media-routes.ts`、`server/sse.ts`，路由顺序、响应内容与关闭行为不变。
- `floating/host.ts` 抽出 `host/paths.ts` 并保持路径工具重导出。
- 新增 `tests/core.test.ts`（错误、配置、生命周期）与 `tests/architecture.test.ts`（无循环依赖、核心/媒体/UI/服务端子模块/宿主路径边界、壁纸隔离、文档存在性）。

## 6. 架构回归测试

- `tests/architecture.test.ts` 解析 `src/**/*.ts` 的相对 import 图：断言无环、`src/core` 无业务反向依赖、`src/floating/media` 仅依赖 media/core、纯 UI 模块无 DOM 全局且不导入 `app.ts`、服务端助手模块不依赖 cleaning/host/UI、宿主路径模块零 import、壁纸脚本不含清洗 API 引用、架构文档存在且覆盖关键模块。
- `tests/core.test.ts` 覆盖 `CodedError` 继承链与错误/状态归一化、配置列表/布尔解析、同步/异步生命周期作用域的逆序、幂等与错误聚合。
- 既有 10 个测试文件（344 项）继续保持全绿；`npm run check` 串行执行 client 检查、媒体清单检查、`node --check client.js`、三套 tsconfig、构建与 Vitest。
