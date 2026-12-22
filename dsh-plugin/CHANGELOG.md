# Changelog

本文件记录 `dsh-scidata-plugin` 的变化；格式遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。SciData-Pipeline 的 Python 核心版本与其独立维护，本插件的优化不会改变 Python 清洗口径。

## [0.2.8] - 2026-12-22

框架化、可扩展重构与占用优化版本。四个工具的参数/输出、反馈三渠道行为、界面与 Python 核心（`v1.0.3`，tag 未动）均保持不变；`pnpm run check` 198 个 TS 用例通过、Python 74 个回归通过。

### Added

- **通用注册表与特性运行时**（`src/core/`）：
  - `registry.ts`：泛型 `Registry<T>`，`register(id, item)` 返回幂等 disposer，拒绝空 id / 重复 id；`require` / `get` / `has` / `ids` / `list` / `entries` / `size` / `registerAll`（原子注册、失败逆序回滚）/ `clear`。
  - `feature.ts`：`defineConfigSection`、`defineFeature`、`createPluginRuntime({ id, features })`——每个特性声明配置分区、工具、命令、服务与 disposer；启动时校验特性 id 与配置 key 唯一；`parseConfig` 拒绝未知 key 并聚合各分区 issues；`create` 按特性顺序 setup，`dispose` 逆序清理且幂等。
- **SciData 与反馈拆分为可插拔特性**：`src/scidata/{config,paths,cli,output,tools}.ts`（`scidataFeature`、`SciDataCli` 能力三态缓存 `unknown → supported/unsupported`，仅对 invalid-choice / missing-module 缓存，spawnError / timeout / 真实失败不缓存；`yaml` 改为 `await import('yaml')` 懒加载）、`src/feedback/{model,channels,service,tools}.ts`（`FeedbackChannelAdapter` 接口 + `FeedbackChannelRegistry`，内置 `local` / `webhook` / `github`，`FeedbackServiceOptions.channels` 与 `createScidataBundle({ channels })` 可追加自定义渠道；新增 `AdapterFeedbackReceipt` 兼容自定义渠道回执）。
- **统一装配入口** `src/plugin.ts`：`createScidataBundle(options)` 支持注入 `features` / `channels` / `env` / `runner`；`src/index.ts` 只保留 `name` / `inject` / `Config` / `apply`（注册 4 个工具、`/scidata-feedback` 命令与生命周期），并继续导出全部旧公开符号。
- **评测与基准**（仅仓库内，不进入 npm 包）：`bench/bench.mjs`（插件 vs 直接调 Python CLI 的 9 样本一致性与耗时基准）、`bench/load-probe.mjs` + `bench/load-compare.mjs`（新进程加载/创建耗时与内存）、`bench/results-*.json` 与 [`BENCHMARKS.md`](BENCHMARKS.md)。新增 `tests/framework.test.ts`（16 用例）。
- `scripts/build.mjs` 与 devDependency `esbuild@0.28.2`（lockfile 仅 importers 增加 3 行）。

### Changed

- **构建改为 esbuild 单文件产物**：`lib/index.js`（90,190 B；仅外部化 `@deepseek-ai/dsh-tools`，`yaml` 保留动态 import；不再发布 `.d.ts` 与 `types` 字段），替代原 `tsc` 多文件输出（0.2.7 为 12 个文件 128 KB，其中 6 个 JS + 6 个声明文件）；`tsconfig.json` 改为 `noEmit` 专职类型检查，`build` / `prepare` 走 `node scripts/build.mjs`。`src/runtime/pythonRunner.ts` 与 `client.js` 未改。
- **占用与性能（本机实测，口径见 [`BENCHMARKS.md`](BENCHMARKS.md)）**：新进程 import 中位数 74.1 → 38.1 ms（−49%），import 后堆增量 5.16 → 2.96 MB（−43%），RSS 增量 8.91 → 5.98 MB（−33%）；`scidata_run` 类样本热调用均值 779.6 → 429.6 ms（−45%：0.2.8 在进程内首次探测到 `run` 子命令不受支持后缓存，后续直接走 `clean`，产物与基线逐字节一致）；7 张旧截图统一 256 色量化并新增 1 张框架/评测图（8 张 PNG 合计 2,905,039 B → 1,053,571 B，−63.7%）；npm 包文件 29 → 20，tarball 2.87 MB → 约 1.08 MB（−62.5%，`pnpm pack` 实测）。
- 版本 `0.2.7` → `0.2.8`：`package.json`、`src/version.ts`、`locale/*.json`、README（根与插件）、CHANGELOG、截图（`screenshot-2/3/4` 的窗口徽章同步重绘为 `v0.2.8`）。
- 已知限制更新：`scidata_run` 的 `run → clean` 回退只在进程内首次调用产生额外尝试，后续命中能力缓存。

### Tests

- TS 用例 182 → **198**（5 个文件）：新增 `tests/framework.test.ts` 16 例（Registry；createPluginRuntime 配置聚合/顺序/逆序 dispose/重复 id；SciDataCli 能力缓存、validate fallback stderr 复用；自定义渠道与自定义 feature 注入）；其余 4 个文件仅随重构调整导入路径与版本串，断言不变（client 27、feedback 87、scidataTools 47、pythonRunner 21）。

## [0.2.7] - 2026-12-22

默认反馈渠道调整版本。**不改 SciData 三个工具、反馈校验/投递实现与 Python 核心（`v1.0.3`）**；反馈按钮位置不变（仍在插件详情页启用开关旁边）。

### Changed

- **“反馈意见 / Feedback”默认提交渠道由 `local` 改为 `github`**：`DEFAULT_FEEDBACK_CHANNEL = 'github'`，不配置 `feedback.channel` 时即走 GitHub 渠道——不需要 token、不发送网络请求、不写本机收件箱。表单提交后 Host 侧 `FeedbackService` 返回 `channel: 'github'` / `status: 'ready'` 的结构化回执，客户端用服务端返回并再次校验的仓库/标签/版本元数据与当前草稿重建预填 Issue 链接，包含**反馈类型、标题、详情、插件版本（`0.2.7`）**、反馈编号、创建时间与可选联系方式，然后在新标签页真实打开 `github.com`（`window.open(href, '_blank')`，随即把返回窗口的 `opener` 置空防止脚本回连）。未登录 GitHub 时会先跳转登录页，登录后回到预填的 `issues/new` 页面；仍需用户在 GitHub 页面检查内容并点击 “Submit new issue” 完成提交，插件不持有 GitHub 写权限、也不会自动发帖。
- **界面文案明确提示会跳转 GitHub**（中文 + 英文同步）：
  - 插件开关旁按钮 `title` / `aria-label` 改为“打开 SciData 反馈表单（提交后跳转 GitHub 提交 Issue）”，按钮可见文案仍为“反馈意见 / Feedback”。
  - 表单副标题：“帮助我们改进 SciData DSH 插件；提交后会打开预填好的 GitHub Issue 页面”。
  - 提交去向：`GitHub 预填 Issue（提交后跳转 github.com）`；渠道尚未加载时显示 `GitHub 预填 Issue（默认；提交后跳转 github.com）`。
  - 隐私/去向提示说明会生成预填 Issue 并在新标签页打开 `github.com`，不会自动发布、无需任何登录令牌，仍需在 GitHub 页面点 “Submit new issue”。
  - 提交按钮：“提交并跳转 GitHub”（提交中：“正在生成 GitHub Issue…”）。
  - 回执：标题“已生成 GitHub Issue，请在 GitHub 页面提交”；自动打开成功时提示“已在新标签页打开预填好的 GitHub Issue…如果没看到新标签页，请点下方‘在 GitHub 打开 Issue’按钮”；被浏览器拦截（`window.open` 返回空或抛错）时提示“浏览器阻止了自动打开新标签页”，并保留醒目的主按钮 `<a href=… target="_blank" rel="noopener noreferrer">在 GitHub 打开 Issue</a>` 与可点击的预填链接；旧的纯文本回执（旧 Host）仍按链接展示、不自动打开。
- `scidata_feedback` 工具描述、`/scidata-feedback` 命令描述与无参数回执、`locale/zh.json`、`locale/en.json`、`package.json` 描述同步为默认 `github` 口径（`local` 本机收件箱、`webhook` 仍可通过 `feedback.channel` 配置，行为不变）。
- `package.json` / `src/version.ts` 版本 `0.2.6` → `0.2.7`；README（根与插件）、截图与元数据同步。

### Tests

- TS 用例 179 → **182**（4 个文件）：
  - `tests/feedback.test.ts`（86 → 87）：默认配置解析为 `github`；默认服务在 `fetch` 不可用、无 token、无环境变量时提交成功并返回带 `[category] title` / 正文 / `dsh-scidata-plugin 0.2.7` 的预填链接，且不创建本机收件箱目录。
  - `tests/client.test.ts`（25 → 27）：GitHub 结构化回执用例断言 `window.open(href, '_blank')` 被调用一次、`opener` 被置空、回执提示与“在 GitHub 打开 Issue”主按钮；新增“弹窗被拦截（返回 null）”与“`window.open` 抛错”两个兜底用例（仍展示链接与主按钮）；文案/渠道披露断言同步到新口径。

## [0.2.6] - 2026-12-22

依赖与工程维护版本。**不改插件功能、界面与行为**；Python 核心（`v1.0.3`）和 179 个 TS 用例保持不变。

### Changed

- 合并 Dependabot 依赖升级（均为开发/测试依赖，不进入运行时包）：`typescript` `5.9.3` → `7.1.2`、`jsdom` `26.1.0` → `31.3.0`、`@types/node` `22.15.3` → `26.6.12`。`pnpm run check` 179/179 通过；TypeScript 7 生成的 `lib/` 与 5.9 相比只有引号风格差异，语义一致。
- 合并 GitHub Actions 升级：`pnpm/action-setup` v4 → v6、`actions/setup-node` v4 → v7、`actions/upload-pages-artifact` v4 → v5、`actions/upload-artifact` v4 → v7、`actions/setup-python` v5 → v7。
- `.github/dependabot.yml`：npm（`/dsh-plugin`）忽略 `semver-major` 自动升级（`dependency-name: "*"` + `update-types: ["version-update:semver-major"]`），避免未来不兼容的大版本自动开 PR；minor / patch 与安全更新不受影响。
- `package.json` / `src/version.ts` 版本 `0.2.5` → `0.2.6`；README、截图与元数据同步到 `0.2.6`。

## [0.2.5] - 2026-12-22

入口位置微调版本。只改反馈按钮**放在哪里**，反馈的渠道、校验、投递实现与 SciData 三个工具、Python 核心（`v1.0.3`）均未变。

### Changed

- **“反馈意见 / Feedback”按钮从右下角浮窗移到插件详情页的启用开关旁边**：槽位由 `shell.overlay`（`position: fixed`，页面右下角）改为 `plugins.detail.actions`（插件详情页页头控件区，渲染在该插件行自身开关与卸载按钮之前，即紧邻开关、同一行）。按钮样式随之由浮标胶囊改为贴合插件页控件的小按钮（28px 高、小圆角、透明底、12px 字号，hover 用主题 token），不再遮挡对话内容，也不需要用户在页面角落寻找。
- 新增按槽位 `subject` 过滤：`bundle` 比对 `subject.pkg.name`，`row` 比对模块名 / 行 id，`item` 比对条目 id；其它插件的详情页不会出现本插件按钮。
- `package.json` / `src/version.ts` 版本 `0.2.4` → `0.2.5`。原计划写 `0.2.4.1`，四段版本号不合法（semver 只允许三段 + 预发布标识），故按预发布之外的最小变更取 `0.2.5`。
- README、`locale/zh.json`、`locale/en.json` 的入口描述同步为“插件详情页开关旁”；截图重拍为插件页形态。

### Tests

- `tests/client.test.ts`：注册断言改为 `plugins.detail.actions` / `order: 10`；新增“只在自己的 bundle / row / item 上渲染，其它插件页保持沉默”用例。TS 用例总数 178 → 179（client 24 → 25）。

## [0.2.4] - 2026-12-21

应用内反馈入口与质量收尾版本。SciData 三个工具的既有参数与 Python 入口保持兼容；Python 核心与仓库版本（`v1.0.3`）不变。

### Added

- **常驻可见的“反馈意见 / Feedback”按钮**：Web 客户端（`client.js`）注册全应用常驻的 `shell.overlay` 根槽位，固定在页面右下角（窄屏自动缩小内边距），欢迎页、空会话页和对话页均可见；通过 `useSessions` 选择主视图会话/最新普通会话，仅在无会话时提交才按需创建空白会话。点击打开可访问的模态对话框（`role="dialog"`、`aria-modal`、焦点循环/恢复、Escape/遮罩关闭、实时计数与字段级错误、窄屏/触摸/减少动效适配），包含类别、标题、详细描述、可选联系方式、当前提交去向与隐私提示、提交/取消/关闭、“再写一条”。提交中可关闭对话框让请求在后台继续，重新打开可看到结果。
- **真实提交链路**：表单通过 DSH `remote.commands.execute` 调用 Host 命令 `/scidata-feedback`（`recordInput:false`），先用 `ui:info` 获取真实渠道，再用 `ui:b64:<payload>` 的版本化 JSON 信封提交；Host 用 `FeedbackService` 实际提交，与新增的 `scidata_feedback` 工具共享同一套校验/投递实现。
- **三种反馈渠道**：`local`（默认，写入本机 JSON 收件箱 `~/.dsh/scidata-feedback`，文件 `wx`/`0600`，目录 `0700`）；`webhook`（真实 HTTP POST，可选 Bearer 令牌、超时/取消联动、禁止重定向、错误响应摘要有界清洗）；`github`（返回预填 Issue URL，并在 UI 明确提示“还差一步：在 GitHub 提交 Issue”，不伪称已发送）。`feedback` 嵌套配置严格校验 `channel`、`directory`、`endpoint`、`tokenEnv`、`repository`、`labels`、`timeoutMs`。
- 客户端本地化字典 `zh` / `en`、可访问性属性（`aria-expanded`/`aria-controls`/`aria-haspopup="dialog"`/`aria-modal`/`role="alert"`/`role="status"`/焦点管理/Escape 关闭），样式仅使用 `--dsw-alias-*` 主题 token。
- `dsh.client` 清单（`platform: web`、`immediately: true`、依赖注入列表）、`exports["./client"]`、`files` 纳入 `client.js`，`sideEffects` 标记客户端模块；`locale/*.json` 与 `icon.svg` 展示元数据更新到 0.2.4。
- 新增 `src/version.ts`、`src/feedback/feedbackService.ts`、`src/feedback/feedbackTools.ts`、`tests/feedback.test.ts`、`tests/client.test.ts`；更新 `src/index.ts`（4 个工具、可选 `commands` 注入、生命周期）和 `Config`。
- TS 测试扩展到 **4 个测试文件、178 个用例**（反馈 86、客户端 24、runner 21、SciData 工具 47），覆盖真实本地文件、Webhook HTTP 行为/令牌脱敏/ dispose 取消、GitHub URL 与仓库校验、命令/工具 schema、结构化 UI 信封、jsdom 模态表单交互、`shell.overlay` 根槽位注册、会话选择/按需创建和远程命令调用。

### Changed

- `package.json` / `src/version.ts` 版本 `0.2.0` → `0.2.4`；`@deepseek-ai/dsh-commands`、React/React-DOM/jsdom 等加入开发/测试依赖（客户端运行时仍由 DSH 注入），锁文件同步。
- README 与根 README 的 DSH 章节同步反馈入口、三渠道配置、安全边界、验证记录与发布状态；根 CHANGELOG 记录本次插件升级，Python 版本/变更记录保持独立。
- 升级现有 `scidataTools` 的消息/校验细节与测试（schema、输出渲染、YAML 派生与错误映射不再回退）；属性/字段与 0.2.0 兼容。

### Fixed

- 修复反馈按钮注册在 `conversation.composer.dock` 时欢迎页/无输入框状态完全不渲染、用户看不到入口的问题：改注册始终渲染的 `shell.overlay`，并用真实 DSH Web + Chrome 验证欢迎页按钮可见、可打开表单、可提交并落盘。
- 修复客户端 Cordis 注入列表只声明 `remote.commands` 而未声明父服务 `remote`，导致真实页面提交时命令服务不可用的问题；补齐注入后真实提交成功。
- 修复反馈表单联系方式字段标签重复显示“（可选） (选填)”的问题，中英文标签统一为“联系方式”/“Contact”。
- 修复 Webhook 令牌含非法请求头字符时 `fetch` 错误原文把令牌带入工具/命令结果的问题：发送前校验为可见 ASCII，非法值返回 `FEEDBACK_AUTH_INVALID`；HTTP 状态文本、响应摘要、网络错误统一脱敏令牌（含 URL 编码形式），配置令牌时不再保留可能含敏感信息的底层 `cause`。
- 修复 GitHub 渠道命令回执携带完整预填 Issue URL/正文、可能进入 DSH 持久化 `command/done.text` 的隐私问题：命令文本现仅返回短回执（普通路径）或不含正文的结构化信封（UI 路径），GitHub 链接由客户端基于本地草稿重建；`recordInput:false` 的边界在 README 中明确说明为只隐藏 `command/run.args`。
- 修复 `FeedbackService` 卸载时未取消在途 Webhook 请求的问题：新增 `dispose()`、活跃请求计数与请求中止，`bundle.dispose()` 同时释放反馈服务与 Python runner；已取消/卸载后的提交以 `AbortError` 结束。
- 修复 GitHub `repository` 接受 `.` 单点路径段、owner 下划线等不规范形式导致 URL 规范化后指向错误仓库的问题，改为显式分段白名单校验；直接调用 `buildGithubIssueUrl` 也同样拒绝。
- 补充清理 C1 控制字符以及双向文本/零宽格式控制符（U+202A–U+202E、U+2066–U+2069 等），避免反馈文本在 Issue/回执/日志中伪装显示顺序；README 明确长度按 UTF-16 代码单元计数。
- 修正文档中“本地文件 0600 权限已验证”的夸大表述：`0700/0600` mode 仅在 POSIX 生效，Windows 依赖目录继承 ACL，本机 Windows 测试未声称验证 ACL；并修正反馈配置错误码（`INVALID_CONFIG` 与 `INVALID_FEEDBACK_CONFIG` 的触发阶段）、Webhook 摘要大小/错误类型与 `recordInput:false` 隐私边界的说明。
- 反馈 Webhook 在超时或 abort 发生于读取错误响应体期间时，不再被误报为普通 HTTP 失败，而分别映射为 `FEEDBACK_TIMEOUT` / `AbortError`。
- 反馈输入规范化在客户端与服务端保持一致（零宽字符、控制字符、CRLF）；GitHub repository 解析拒绝 `..`、前后斜杠等异常形态；labels 全部校验通过后才写入配置。
- `FeedbackService` 的 `fetch` 缺失检查推迟到 Webhook 提交时，local/GitHub 渠道在没有全局 `fetch` 的运行环境也能工作。
- 生产构建不再依赖被误标为副作用自由的客户端模块（`sideEffects` 指向 `client.js`）。

## [0.2.0] - 2026-12-20

工程质量与 DSH 展示元数据版本。工具名、参数与核心 Python 入口保持兼容。

### Added

- `Config` Standard Schema 与 `apply()` 严格配置校验：`projectRoot`、`pythonPath`、`timeoutMs`、`maxOutputBytes`，拒绝未知键和非法类型；`pythonPath` 会去除首尾空白。
- `maxOutputBytes` / `SCIDATA_MAX_OUTPUT_BYTES`（默认 32768 字节，范围 1024–4194304）：`stdout` 与 `stderr` 分别做有界捕获，超限时保留头部与滚动尾部并标注省略字节数，避免大输出导致内存无限增长。
- 新的结构化错误码 `ARTIFACT_MISSING`、`INVALID_MAX_OUTPUT_BYTES`、`INVALID_PROJECT_ROOT`；`scidata_validate` 的数据校验失败映射为 `VALIDATION_FAILED`，不再与通用非零退出混淆。
- 子进程中止策略：POSIX 进程组 `SIGTERM` → 宽限期后 `SIGKILL`；Windows **首次终止即** `taskkill /T /F`（趁父进程仍存活时清理整棵进程树；失败回退直接 `child.kill`），宽限期后重试，管道迟迟不关闭时 1 秒硬停止兜底，确保超时/abort/卸载不会永远挂起或遗留孙进程。
- `CHANGELOG.md`、`locale/en.json`、`locale/zh.json`、`icon.svg`，并在 `exports`/`files` 中暴露；新增 `tsconfig.test.json`，`typecheck` 同时检查源码与测试。
- 测试扩充到 68 个 TS 用例，覆盖有界输出与 UTF-8 截断边界、真实进程树超时/abort 集成测试、进程树升级与硬停止、`dispose` 未关闭管道、严格配置、超时整数校验、YAML 文档结束标记/flow 根映射/结束标记后注释/重复键覆盖、`validate` traceback 分类、产物缺失、摘要大小上限、渲染截断与代理对安全。

### Changed

- 成功结果会校验 `cleanedPath` 的真实存在，并在读取前检查 `summary.json` 不超过 5 MiB；缺失或超大时返回带产物路径的结构化错误。
- 派生配置的 YAML 覆盖项插入到文档结束标记 `...` 之前，保持单一文档。
- `model-facing` 的摘要文本超过 16K 字符时截断（保留头尾），完整 JSON 仍在 `summary.json` 与规范输出对象中。
- 插件版本 `0.1.0` → `0.2.0`；`README.md` 全面同步实际行为、配置、错误码、安全边界与验证记录。
- `package.json` 增加 `peerDependenciesMeta`（两个 peer 标为可选），新增运行时依赖 `yaml@2.9.1`，与 README 声明及打包内容保持一致。

### Fixed

- 修复 `outlierMethod` 覆盖在源配置含 `outlier_chain` 时不生效的问题（临时配置清空 `outlier_chain`；源文件不变）。
- 修复 `validate` 失败时错误码不够明确的问题；`VALIDATION_FAILED` 只用于真实校验失败或降级存在性检查失败。
- 修复超时或 abort 后若后代进程持有管道导致 Promise 永挂起的风险。
- 修复 Windows 上超时/abort 只先杀直接子进程、宽限后 `taskkill /T` 因父 PID 已退出而无法终止孙进程的问题（改为首次即终止进程树，Windows 不向 `spawn` 传 signal 以避免 Node 抢先只杀父进程）。
- 修复派生 YAML 在 flow 根映射或 `...` 后带注释/空行时生成非法配置的问题（改用 YAML 文档级解析/编辑/序列化），并确保重复键源文件中的覆盖项最后写入、不被旧同名键覆盖。
- 修复 `BoundedOutput` 在 head/tail 字节切点截断多字节 UTF-8 字符产生 U+FFFD 的问题（切点对齐码点边界）。
- 修复 `validate` 内部异常 traceback 被误判为数据校验失败的问题（要求明确 verdict 行且无 traceback）。
- 修复 abort 与 `spawn()` 同步竞态时抛出的 AbortError 被当作 `spawnError` 返回的问题（现在按取消契约 reject AbortError）。
- 修复 POSIX 上显式 abort 监听器注册晚于 Node 内置 `signal` 监听器、`spawn` 的 AbortError 事件提前 settle 并移除监听器导致进程组未被清理的问题：现在先注册显式监听器，AbortError 事件只触发进程树终止并等待 `close`/硬停止，不再提前 settle，并新增回归测试。

## [0.1.0] - 2026-12-19

首个版本：`scidata_demo`、`scidata_run`、`scidata_validate` 三个 DSH 原生工具，使用 `defineTool` 参数/输出 schema，异步 `spawn` 调用现有 Python CLI，支持 `exec.signal`、超时、`stderr`/退出码映射、realpath 路径边界和卸载清理。
