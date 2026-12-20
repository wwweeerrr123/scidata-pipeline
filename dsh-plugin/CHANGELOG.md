# Changelog

本文件记录 `dsh-scidata-plugin` 的变化；格式遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。SciData-Pipeline 的 Python 核心版本与其独立维护，本插件的优化不会改变 Python 清洗口径。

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
