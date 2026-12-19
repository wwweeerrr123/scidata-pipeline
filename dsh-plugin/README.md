# dsh-scidata-plugin

SciData-Pipeline 的 **DSH（DeepSeek Harness）原生工具插件（Bundle）**，插件版本 `0.1.0`，适配仓库 `v1.0.3`。

> **定位：TypeScript 包装 + 调用现有 Python CLI。** 插件只做三件事：用 `defineTool` 声明工具参数/输出 schema；在 `execute` 里用异步 `child_process.spawn` 调用现有 Python CLI；转发取消信号、设置超时、捕获 `stderr`、映射退出码，并在卸载时清理子进程。清洗、统计、校验规则仍全部由 Python 实现，**没有把清洗逻辑重写成 TypeScript，也没有修改 Python 核心代码或旧入口**。

## 提供的工具

| 工具 | 参数（DSH `ParameterSchemaSpec`） | 调用的 Python 入口 |
| --- | --- | --- |
| `scidata_demo` | 可选 `configPath`（默认 `configs/demo.yaml`）、可选 `workdir` | 优先 `python -m scidata_pipeline demo`；若 Python 包或子命令不存在，回退 `python src/run_batch.py --config <configPath>` |
| `scidata_run` | 必填 `configPath`；可选 `chunksize`（正整数）、`outlierMethod`（`iqr` / `mad` / `zscore` / `percentile`）、`workdir` | 优先 `python -m scidata_pipeline run --config <configPath>`；`v1.0.3` 没有 `run` 子命令时回退到现有 `clean --config`；Python 包不可导入时回退到 `src/run_batch.py --config` |
| `scidata_validate` | 必填 `configPath`；可选 `workdir` | 优先 `python -m scidata_pipeline validate --config <configPath>`；若子命令或 Python 包不可用，显式降级为“配置和输入文件存在性检查” |

补充说明：

- `scidata_demo` 的 `configPath` 只有在 realpath 等于默认的 `configs/demo.yaml` 时才走原生 `demo`；显式传入其他配置时直接走旧入口，因为原生 `demo` 始终使用内置示例，不接受 `--config`。
- `scidata_run` 的 `chunksize` / `outlierMethod` 如果提供，会在源配置文件同目录生成一个临时派生 YAML（追加 `chunksize`、`outlier_method` 和 `outlier_chain: []`；清空 `outlier_chain` 是为了让 `outlier_method` 覆盖真正生效），源配置不会被修改，正常返回、报错或 abort 后都会在 `finally` 中删除临时文件。不提供覆盖参数时直接使用原配置，不生成临时文件。
- `scidata_validate` 的降级路径只读取顶层 `input:` 标量并检查配置文件与输入文件是否存在、是否可读，输出带 `[validate:fallback]` 标记，`summary` 为 `{kind:'validate',mode:'fallback',valid:true,inputPath}`。**它没有执行 schema / 质量规则，不能当作完整校验结果。** 如果 CLI 可用但校验失败，会保留真实退出码并返回 `ok:false` / `NON_ZERO_EXIT`，不会降级掩盖失败。
- 三个工具的成功/失败输出都使用同一个严格对象 schema（`additionalProperties: false`）：`{ ok, exitCode, summary, cleanedPath, summaryPath, stdout, stderr, error }`。`error` 在成功时为 `null`，失败时为 `{ code, message }`；`summary` 为读取到的 `summary.json`（`validate` 为固定摘要，失败为 `null`）；`output.render` 把它渲染成一个 `text` 内容块。

## 目录结构

```text
dsh-plugin/
├── package.json
├── tsconfig.json
├── cordis.patch.yml
├── pnpm-lock.yaml          # 固定构建/测试依赖
├── pnpm-workspace.yaml     # pnpm 11：hoisted linker + 允许 esbuild 安装脚本
├── src/
│   ├── index.ts            # name / inject / apply，注册工具并挂卸载清理
│   ├── tools/scidataTools.ts
│   └── runtime/pythonRunner.ts
├── tests/
│   ├── pythonRunner.test.ts
│   └── scidataTools.test.ts
└── README.md
```

`lib/` 是 `tsc` 的构建产物，已在 `.gitignore` 中忽略；`package.json` 的 `files` 只包含 `lib`、`cordis.patch.yml`、`README.md`。本适配不执行 `npm pack` 或发布流程。

## 环境与版本

- Node.js：本地用 `v24.22.3` 构建和测试（ESM，`module: esnext` + `moduleResolution: bundler`）。
- pnpm：`11.28.5`（`pnpm-lock.yaml` 的 lockfile 版本为 9.0）。
- Python：`3.9–3.13`，并已安装 SciData-Pipeline 的依赖（`pandas` / `numpy` / `PyYAML`），或在运行环境里可导入 `scidata_pipeline` / 能执行仓库的 `src/run_batch.py`。
- 声明的兼容范围：`engines.dsh: ">=0.2.0 <0.4.0"`，`peerDependencies`: `@deepseek-ai/cordis: "~4.2.1"`、`@deepseek-ai/dsh-tools: ">=0.2.0 <0.4.0"`。本机实际构建/测试使用的是 `@deepseek-ai/dsh-tools@0.3.0-rc.4` 和 `@deepseek-ai/cordis@4.2.1`；DSH CLI 静态验证使用 `0.3.0-rc.4`，并在临时 `DSH_HOME` 的隔离 headless profile 中实际启动到 `turn_start`（无插件加载/注册错误）。其他声明范围版本没有在本次环境中逐一实跑。

## 安装与构建

在仓库根目录执行：

```bash
# 1) 准备 Python 侧（任选其一：可编辑安装，或保证 PYTHONPATH 包含 src/）
python -m pip install -e .
# 只使用旧入口时，能 import pandas/PyYAML/numpy 并执行 src/run_batch.py 即可

# 2) 构建并测试 TS 插件
cd dsh-plugin
pnpm install --frozen-lockfile
pnpm run typecheck
pnpm run build
pnpm test
```

构建成功后产物为：

```text
lib/index.js
lib/tools/scidataTools.js
lib/runtime/pythonRunner.js
lib/types/index.d.ts
lib/types/tools/scidataTools.d.ts
lib/types/runtime/pythonRunner.d.ts
```

## 配置项

插件行的 `config`（见 `src/tools/scidataTools.ts` 中的 `ScidataPluginConfig`）和环境变量：

| 配置项 | 环境变量 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `projectRoot` | `SCIDATA_PROJECT_ROOT` | `process.cwd()` | 安全边界与默认配置/旧入口的基准目录。**在 DSH 里运行时建议显式设为 scidata-pipeline 仓库根目录**，因为 DSH 进程的 cwd 不一定是本仓库。 |
| `pythonPath` | `SCIDATA_PYTHON` | `python`（通过 PATH 查找） | 要启动的 Python 可执行文件；建议需要固定环境时填绝对路径。 |
| `timeoutMs` | `SCIDATA_TIMEOUT_MS` | `60000`（60 秒） | 单次 Python 子进程调用的超时毫秒数，必须为 1 到 2147483647 的有限数字。若发生回退，每次子进程调用各自受该超时约束。 |

示例：在本地副本的 `cordis.patch.yml` 中为插件行补充配置（仓库自带的最小 patch 不含 config，使用默认值）：

```yaml
- insert:
    - id: scidata
      name: dsh-scidata-plugin
      config:
        projectRoot: /absolute/path/to/scidata-pipeline
        pythonPath: /absolute/path/to/python
        timeoutMs: 60000
```

子进程继承 DSH 进程的环境变量，并额外设置 `PYTHONIOENCODING=utf-8`、`PYTHONUTF8=1`；`PYTHONPATH` 等需要由启动 DSH 的环境提供。

## 本地 patch 加载与验证

`cordis.patch.yml` 是顶层 YAML 数组，通过包名 `dsh-scidata-plugin` 插入 `id: scidata` 插件行。要真正激活插件，包含该包名的包必须能从所使用的 DSH profile 解析到；只有 patch 文件而没有安装/链接该包时，`--dump-config` 可以合成配置，但启动加载会找不到实现。

1. 先完成上面的 `pnpm install && pnpm run build`。
2. 把本地目录安装/链接到你要用的 DSH profile（二选一，按你的 DSH 版本提供的入口操作）：
   - 在 DSH Desktop 的 **Plugins / 插件管理 → Add plugin** 选择本地的 `dsh-plugin` 目录（或通过 DSH 的 `plugin_manager` `install_bundle`，目标为 `dsh-plugin` 的绝对路径）。这种方式会安装并选择 bundle，之后通常不再需要手动传 `--patch`。
   - CLI 可用时，用 `dsh plugin --profile <你的profile> add <dsh-plugin 的绝对或相对路径>` 将包加入该 profile；若该包尚未作为 bundle 被 profile 选中，再叠加本插件的 patch：

     ```bash
     cd /path/to/scidata-pipeline
     dsh --profile <你的profile> --patch ./dsh-plugin/cordis.patch.yml --dump-config
     dsh --profile <你的profile> --patch ./dsh-plugin/cordis.patch.yml
     ```

     如果 profile 已经启用本 bundle，不要再重复传同一个 `--patch`，否则可能重复插入 `scidata` 行。请使用你自己可写的 profile；本仓库不修改任何 profile。

3. 不启动应用、只静态检查 patch 是否被 DSH 组合器识别：

   ```bash
   dsh --profile web --patch ./dsh-plugin/cordis.patch.yml --dump-config
   ```

   在 DSH CLI `0.3.0-rc.4` 上，本机执行该命令的退出码为 `0`，输出的合成配置末尾包含：

   ```yaml
   - id: scidata
     name: dsh-scidata-plugin
   ```

   `--dump-config` 只验证 patch YAML 语法与 profile 组合，不加载 JS 包、也不执行工具。本环境没有把插件安装进正在使用的 Desktop profile，而是使用临时 `DSH_HOME` 创建隔离的 `headless` profile 做了额外启动验证：`dsh plugin add` 链接本地包后，`--dump-config` 的输出包含本插件行；启动 headless 后 DSH 成功创建会话并进入 `turn_start`，没有插件加载/注册错误，随后因为隔离环境没有模型 API key 报 `MISSING_CREDENTIAL` 退出，因此**没有完成由模型发起的工具调用**。本机通过编译后模块 + 模拟 `ctx.tools.register`/`ctx.effect` 的真实子进程端到端脚本验证了三个工具的实际 Python 调用（见“验证记录”）。在具备 DSH profile 的环境里，请按上面的安装方式启动后用一次工具调用确认实际激活。

> 本机备注：`dsh --patch ... --dump-config` 不带 `--profile` 会报 `error: --profile <name> is required`；`--profile desktop --dump-config` 会报 `profile "desktop" is managed exclusively by the Electron application`。这是当前 DSH 的 profile 约束，不是插件 patch 的错误。

## 工具参数与返回示例

参数名使用 DSH 工具调用时的 camelCase 字段：

```json
// scidata_demo：全部可选
{}
```

```json
// scidata_demo：显式配置 + 工作目录
{"configPath": "configs/demo.yaml", "workdir": "."}
```

```json
// scidata_run：必填 configPath，可覆盖 chunksize / outlierMethod
{
  "configPath": "configs/demo.yaml",
  "chunksize": 10,
  "outlierMethod": "mad",
  "workdir": "."
}
```

```json
// scidata_validate
{"configPath": "configs/demo.yaml", "workdir": "."}
```

路径解析规则：`workdir` 相对 `projectRoot`（必须是已存在目录）；显式 `configPath` 相对 `workdir`（必须是已存在普通文件）；默认 `configPath` 相对 `projectRoot`。解析后的 realpath 必须位于 `projectRoot` 内。

成功返回（节选真实字段，`summary` 来自生成的 `summary.json`）：

```json
{
  "ok": true,
  "exitCode": 0,
  "summary": {"samples": 30, "cleaning": {"filled_total": 1, "clip": {"value": {"clipped": 1}}}},
  "cleanedPath": "/abs/work/scidata-demo/cleaned.csv",
  "summaryPath": "/abs/work/scidata-demo/summary.json",
  "stdout": "[2/4] 清洗完成: 填充缺失 1 个, 截断异常 1 个\n...",
  "stderr": "",
  "error": null
}
```

失败返回（非零退出、超时、找不到 Python、`SPAWN_EPERM` 等映射为结构化 `ok:false`；参数错误/路径越界抛 `ToolArgsError` 或 `ScidataToolError`）：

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

取消（`exec.signal` abort）不会包装成 `ok:false`，而是终止子进程后抛出 `AbortError`（保留调用方的 `signal.reason`），由 DSH 按取消语义处理。

## 常见错误

| `error.code` / 现象 | 含义与处理 |
| --- | --- |
| `SPAWN_EPERM` | `spawn ... EPERM`：宿主、沙箱或 OS 策略禁止创建 Python 子进程，不是数据或配置错误。检查 DSH 的沙箱/进程创建权限，或在允许子进程的环境运行，并确认 `pythonPath` 指向可执行文件。 |
| `CLI_NOT_FOUND` | `spawn ... ENOENT`（Python 找不到）或 `src/run_batch.py` 不存在：安装 Python 和 `pip install -e .`，或设置 `pythonPath` / `SCIDATA_PYTHON`；Windows 上注意 Microsoft Store 的 `python` 占位别名。 |
| `TIMEOUT` | 子进程超过 `timeoutMs`（默认 60 秒）被 `SIGTERM`（随后 `SIGKILL`）终止。调大 `timeoutMs` / `SCIDATA_TIMEOUT_MS` 或减小数据/分块规模；返回中的 `stdout` / `stderr` 保留已捕获部分输出。 |
| `NON_ZERO_EXIT` | Python CLI 真实失败（配置/输入/校验/运行错误），`exitCode` 与 `stderr` 原样保留；查看 `stderr` 和 `stdout`。`scidata_validate` 校验不通过也走这里。 |
| `SPAWN_FAILED` | 其他 spawn errno（如 `EACCES`、`E2BIG`）或同步抛出；查看 message 中的 errno。 |
| `INVALID_CLI_OUTPUT` | CLI 退出 0，但未打印预期的 `[4/4] 结果已保存: <cleaned> | <summary>` 行，无法定位产物（可能 CLI 输出格式改变或 `python` 指向了别的命令）。 |
| `SUMMARY_READ_FAILED` | CLI 成功但 `summary.json` 不存在/不是合法 JSON；`cleanedPath` / `summaryPath` 会尽量带回。 |
| `PATH_OUTSIDE_ROOT` | `workdir` 或 `configPath` 的词法路径或 realpath 落在 `projectRoot` 外（包括 `..`、绝对路径越界、符号链接/junction 逃逸）。把 `projectRoot` 设为仓库根，或改用边界内路径。 |
| `CONFIG_NOT_FOUND` / `INVALID_CONFIG` / `INVALID_WORKDIR` | 配置不存在/不是普通文件/不可读，或 workdir 不存在/不是目录/为空。 |
| `INVALID_TIMEOUT` / `INVALID_CHUNKSIZE` / `ToolArgsError(INVALID_ARGS)` | 插件配置或工具参数非法（`chunksize` 必须是正整数，`outlierMethod` 必须为四个枚举值之一）；在启动 Python 前拒绝。 |
| `OVERRIDE_CONFIG_FAILED` | 无法在配置同目录创建临时派生 YAML（权限/只读目录）。 |
| `VALIDATION_FAILED` | 仅出现在 `validate` 降级路径：配置不可读、缺少顶层 `input` 或输入文件不存在。 |
| `Error: PythonRunner has been disposed` / `AbortError` | 卸载后不再接受新调用 / 调用方主动取消；属于生命周期或取消语义。 |

## 安全边界与实现要点

- **异步子进程**：`pythonRunner.ts` 只使用 `node:child_process.spawn`（没有 `spawnSync`），`shell:false`，参数以字符串数组传递（`['-m','scidata_pipeline', ...]` 或 `[legacyScript,'--config', configPath]`），**不把用户输入拼进 shell 字符串**。
- **路径校验**：`resolveScidataPaths` 对 `projectRoot`、`workdir`、`configPath` 先做词法边界检查，再 `realpath` 后二次检查；`workdir` 必须是目录，`configPath` 必须是普通文件，拒绝 `..`、边界外绝对路径和符号链接/junction 逃逸。`src/run_batch.py` 回退入口同样校验 realpath 位于 `projectRoot` 内。
- **校验范围限制**：realpath 边界只约束工具参数 `workdir` / `configPath`（以及插件自己使用的 `src/run_batch.py`）。**YAML 中引用的 `input`、`output_cleaned`、`output_summary` 等路径由 Python 按原配置规则解析，插件不递归限制它们，也不把 Python 放进沙箱**；配置文件和 Python 环境应视为可信输入。`validate` 降级检查同样只检查存在性。不要把不可信 YAML/输入交给具有额外文件权限的 DSH 进程。
- **取消与超时**：`exec.signal` 原样传给 `spawn`，并额外监听 abort 立即 kill 子进程；已 abort 的 signal 在 spawn 前就抛 `AbortError`。abort 后等待子进程 `close` 再 reject，避免工具已结束但子进程还在写文件。超时先 `SIGTERM`，默认 2 秒宽限后 `SIGKILL`，结果带 `timedOut:true` 并由工具层映射为 `ok:false` / `TIMEOUT`。这里清理的是直接子进程，不是整个进程树；Windows 下 Node 的 `SIGTERM`/`SIGKILL` 由系统终止语义模拟。
- **stderr 与退出码**：`stdout`/`stderr` 均以 UTF-8 捕获并原样返回；回退尝试失败时会把主/回退两段 `stderr` 用 `[primary attempt]` / `[fallback attempt]` 标注合并。非零退出码不吞掉，映射为 `ok:false` 且保留 `exitCode`。
- **卸载清理**：工具注册在插件 Cordis 作用域内，随插件卸载自动注销；`apply` 通过 `ctx.effect(() => () => bundle.dispose())` 返回 disposer，`PythonRunner.dispose()` 对仍存活子进程发 `SIGKILL` 并拒绝后续运行，同时每个运行在 settle 时清除超时/强杀定时器与 abort 监听（没有长期定时器）。优雅退出场景下临时派生 YAML 在 `finally` 中删除；进程被强杀等异常退出时可能残留 `.dsh-scidata-*.yaml` 临时文件。
- **无 Python 核心改动**：本目录只包含 TS 插件、测试和配置/文档；Python 的清洗、统计、校验以及旧 CLI/旧入口均未修改。

## 验证记录（本机，2026-12-19）

- TypeScript 构建：`pnpm run build`（`tsc -p tsconfig.json`）通过，生成 `lib/`（含 `lib/types/` 声明文件）。
- TS 单元测试：`pnpm test`（Vitest）2 个测试文件、41 个用例全部通过；覆盖 `defineTool` 参数校验成功/失败、`outlierMethod` 枚举、`chunksize` 校验、输出对象符合 schema、路径越界/符号链接逃逸拒绝、runner 的退出码 0/非 0/超时/abort/EPERM/ENOENT/dispose，以及三个工具的成功、回退与生命周期。
- 真实 Python 端到端（编译后的 `lib/index.js`，非 mock 的 Python 进程）：三个工具均实际执行成功；`demo` 产物 `samples=30`、填充 1、截断 1；`run` 使用 `chunksize=10`、`outlierMethod='mad'` 后 `summary.cleaning.outlier_method='mad'`、`chunked=true`，源配置未变、无临时文件残留；`validate` 原生 CLI 输出 `[validate] schema: OK`；越界路径被拒绝。
- 原有 Python 回归：`python -m unittest discover -s tests -v` 74 个用例通过；`python src/run_batch.py --config configs/demo.yaml` 输出“填充缺失 1 个, 截断异常 1 个 / 样本数 30”。
- DSH CLI：`dsh --profile web --patch ./dsh-plugin/cordis.patch.yml --dump-config` 退出 0 并包含 `- id: scidata` / `name: dsh-scidata-plugin`（静态组合检查）。另在临时 `DSH_HOME` 的隔离 profile 中安装本地包并启动 headless：DSH 输出 `session`、`turn_start`/`step_start`，无插件加载错误；最终退出 1 的原因仅为 `MISSING_CREDENTIAL`（隔离环境没有模型 API key），未执行模型工具调用，也未触碰正在使用的 Desktop profile。

## 已知限制

- `v1.0.3` 没有 `run` 子命令，因此 `scidata_run` 会多一次快速失败尝试（`run` → `clean`）；不影响产物，但会多一个 Python 启动/参数解析过程。
- 产物路径依赖 CLI 的固定中文输出行 `[4/4] 结果已保存: ... | ...`；升级 Python CLI 改变输出格式时需要同步适配，否则会得到 `INVALID_CLI_OUTPUT`。
- `validate` 降级只是存在性检查，不是完整校验；生产环境应保证 Python 包可导入，走真实 `validate`。
- 超时按“每次子进程调用”计算；回退路径可能使总耗时超过单个 `timeoutMs`（每次调用仍受保护）。
- 未包含 `locale/`、`icon.svg`、`docs/DETAIL.md` 等可选展示元数据（遵循任务给定的最小目录结构）；DSH 插件列表会回退显示包名、描述和默认图标。需要上架/完善展示时再补充。
