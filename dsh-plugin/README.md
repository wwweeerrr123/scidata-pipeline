# dsh-scidata-plugin

SciData-Pipeline 的 **DSH（DeepSeek Harness）原生工具插件（Bundle）**，插件版本 `0.2.0`，适配仓库 `v1.0.3`（不要求 Python 核心升级）。

## 它能干什么

装进 DSH 之后，你对着会话说一句「把 demo 跑一遍」或者「用这个配置清洗一下」就够了，不用自己写 pandas：

1. **读原始日志**（CSV）：`sample_raw.csv` 这种仿真 / 实验记录。
2. **清洗**：缺失值按中位数或均值补上，离群值按 `iqr` / `mad` / `zscore` / `percentile` 截断到边界内。
3. **出结果**：写一份 `cleaned.csv`，一份 `summary.json`（样本数、均值、标准差、最小 / 最大值、耗时 p50 与总计、清洗口径与截断个数）。
4. **跑之前先验配置**：schema 过不了就直接失败，不会先跑半小时再告诉你 YAML 写错了。

![装上之后 DSH 里多出三个工具：scidata_demo、scidata_run、scidata_validate](assets/screenshot-1-tools.png)

### ① 一句话跑通演示

![在会话里调用 scidata_demo，终端里打印四步进度与产物路径](assets/screenshot-2-demo.png)

### ② 同一条管线换口径重跑

想对比 IQR 和 MAD 的差别，不用改配置文件——调用时带上 `outlierMethod: "mad"`、`chunksize: 10` 就行，插件在配置旁边写一份临时 YAML 交给 Python，跑完删掉，源文件一个字节不动。

![scidata_run 覆盖 outlierMethod 与 chunksize 后的边界、截断数与均值变化](assets/screenshot-3-override.png)

### ③ 看清楚到底改了哪几个格子

![sample_raw.csv 与 cleaned.csv 并排对比，空值被补、9999.0 被截断](assets/screenshot-4-diff.png)

> 以上四张图是本机 2026-12-21 的真实运行结果（DSH `0.3.0-rc.4`、插件 `0.2.0`、Python `3.13.16`、pandas `3.1.2`）：`scidata_demo` 599 ms、`scidata_run` 1016 ms、`scidata_validate` 447 ms，图里的数字都能在当次 `summary.json` 里对上。

**什么时候用得上**：仿真跑完想快速看一眼数据质量；清洗口径要跟同事对齐、需要有据可查的 summary；批量跑实验前先验配置。
**不适合**：想要图形界面点点点，或者数据源不是 CSV + YAML 的场景。

安装（DSH 0.2.x / 0.3.x）：

```bash
dsh plugin --profile web add dsh-scidata-plugin
```

装完把插件行的 `projectRoot` 指到 scidata-pipeline 仓库根、`pythonPath` 指到装了 `pandas` / `numpy` / `PyYAML` 的解释器即可，细节见下面的[配置项](#配置项)。

## 定位与实现

> **定位：TypeScript 包装 + 调用现有 Python CLI。** 插件只做三件事：用 `defineTool` 声明工具参数/输出 schema；在 `execute` 里用异步 `child_process.spawn` 调用现有 Python CLI；转发取消信号、设置超时、捕获有界 `stdout`/`stderr`、映射退出码，并在卸载时清理子进程。清洗、统计、校验规则仍全部由 Python 实现，**没有把清洗逻辑重写成 TypeScript，也没有修改 Python 核心代码或旧入口**。

## 提供的工具

| 工具 | 参数（DSH `ParameterSchemaSpec`） | 调用的 Python 入口 |
| --- | --- | --- |
| `scidata_demo` | 可选 `configPath`（默认 `configs/demo.yaml`）、可选 `workdir` | 优先 `python -m scidata_pipeline demo`；包或子命令不可用时回退 `python src/run_batch.py --config <configPath>` |
| `scidata_run` | 必填 `configPath`；可选 `chunksize`（正整数）、`outlierMethod`（`iqr` / `mad` / `zscore` / `percentile`）、`workdir` | 优先 `python -m scidata_pipeline run --config <configPath>`；`v1.0.3` 没有 `run` 子命令时回退到 `clean --config`；Python 包不可导入时回退到 `src/run_batch.py --config` |
| `scidata_validate` | 必填 `configPath`；可选 `workdir` | `python -m scidata_pipeline validate --config <configPath>`；包或子命令不可用时显式降级为“配置与输入文件存在性检查” |

行为细节：

- `scidata_demo` 只有在解析后的 `configPath` realpath 等于默认 `configs/demo.yaml` 时才走原生 `demo`；显式传入其他配置时走旧入口，因为原生 `demo` 不接受 `--config`。
- `scidata_run` 提供 `chunksize` 或 `outlierMethod` 时，用 `yaml`（运行时依赖 `yaml@2.9.1`）解析源配置并直接编辑文档，再在源配置同目录生成权限 `0600`、名字为 `.dsh-scidata-<pid>-<随机>.yaml` 的临时派生 YAML：设置 `chunksize`、`outlier_method`，并在设置 `outlier_method` 时设置 `outlier_chain: []`（Python 中 `outlier_chain` 优先于 `outlier_method`，必须清空覆盖才生效）。该方式保留原有注释与 `...` 文档结束标记，也支持 flow 根映射（`{a: 1}`）以及 `...` 后还有注释/空行的合法源文件，避免文本追加产生非法 YAML；对 PyYAML 会接受的重复键，先删除所有同名旧键再写入覆盖值，使覆盖项最后生效；源 YAML 语法非法或顶层不是 mapping 时，在启动 Python 前抛 `INVALID_CONFIG`。源配置不修改；正常返回、抛错和 abort 时都在 `finally` 中删除临时文件，进程被强杀时可能残留。
- `scidata_validate` 的降级路径只读取顶层 `input:` 标量并检查配置文件与输入文件是否存在且为普通文件，stdout 带 `[validate:fallback]`，`summary` 为 `{kind:'validate',mode:'fallback',valid:true,inputPath}`。**它没有执行 schema / 质量规则**。原生 `validate` 仅当退出码为 1、stdout 含独立成行的 `[validate] schema: OK|FAIL` 或 `[validate] quality: OK|FAIL` 判定，且 stdout/stderr 均不含 Python traceback 时映射为 `VALIDATION_FAILED`；只有 `[validate]` banner/前缀（例如 `[validate] 行数=...`）或内部异常 traceback 仍为 `NON_ZERO_EXIT`。
- 三个工具的成功和“子进程失败”结果都使用同一个严格对象 schema（`additionalProperties: false`）：`{ ok, exitCode, summary, cleanedPath, summaryPath, stdout, stderr, error }`。`error` 成功时为 `null`，失败时为 `{ code, message }`；`summary` 是读取到的 `summary.json`（`validate` 为固定摘要，失败为 `null`）；`stdout`/`stderr` 分别有界捕获（默认每流 32 KiB，见下文 `maxOutputBytes`）。`output.render` 把规范对象渲染为一个 `text` 内容块；其中内嵌的 `summary` 文本超过 16K 字符时保留头尾并标注截断，完整 JSON 仍保存在 `summaryPath` 和规范输出对象中。
- 参数校验、路径校验等**调用前/周边错误**以 `ToolArgsError`（DSH `INVALID_ARGS`）或 `ScidataToolError` 抛出；调用方主动取消抛出 `AbortError`，不伪装成 `ok:false`。

## 目录结构

```text
dsh-plugin/
├── package.json
├── tsconfig.json
├── tsconfig.test.json        # 源码 + 测试一起做类型检查（noEmit）
├── cordis.patch.yml
├── pnpm-lock.yaml            # 固定构建/测试依赖
├── pnpm-workspace.yaml       # pnpm 11：hoisted linker + 允许 esbuild 安装脚本
├── locale/
│   ├── en.json               # DSH 插件列表展示标题/描述
│   └── zh.json
├── icon.svg                  # DSH 插件列表图标（36×36，原创 SVG）
├── CHANGELOG.md
├── LICENSE
├── src/
│   ├── index.ts              # name / inject / Config / apply / default，注册工具并挂卸载清理
│   ├── tools/scidataTools.ts # 参数/输出 schema、路径校验、CLI 回退、派生 YAML、渲染
│   └── runtime/pythonRunner.ts # 异步 spawn、有界输出、取消/超时/进程树清理/注册表
├── tests/
│   ├── pythonRunner.test.ts
│   └── scidataTools.test.ts
└── README.md
```

`lib/` 是 `tsc` 构建产物（`lib/index.js`、`lib/runtime/`、`lib/tools/`、`lib/types/`），由 `package.json` 的 `prepare` 脚本在安装/打包时构建，已在 `.gitignore` 中忽略。npm 包的 `files` 字段只发布 `lib`、`cordis.patch.yml`、`locale/*.json`、`icon.svg`、`README.md`、`CHANGELOG.md`、`LICENSE`；源码、测试和 tsconfig 不进入发布包。

## 环境与兼容范围

- Node.js：本地构建/测试用 `v24.22.3`（纯 ESM，`module: esnext`，`moduleResolution: bundler`）。
- pnpm：`11.28.5`（`pnpm-lock.yaml` 的 lockfile 版本 9.0）。
- 运行时依赖：`yaml@2.9.1`（用于派生配置的解析/编辑与序列化，随 npm 包自动安装；`lib/` 不内联第三方代码）。
- Python：`3.9–3.13`，并已安装 SciData-Pipeline 依赖（`pandas` / `numpy` / `PyYAML`），或运行环境可导入 `scidata_pipeline` / 可执行仓库的 `src/run_batch.py`。
- 发布元数据：`engines.dsh: ">=0.2.0 <0.4.0"`；`peerDependencies`: `@deepseek-ai/cordis: "~4.2.1"`、`@deepseek-ai/dsh-tools: ">=0.2.0 <0.4.0"`。`peerDependenciesMeta` 把两者标为可选（DSH 运行时注入，独立测试环境使用 devDependencies）。本机实际构建/测试版本为 `@deepseek-ai/dsh-tools@0.3.0-rc.4`、`@deepseek-ai/cordis@4.2.1`，DSH CLI 静态验证版本 `0.3.0-rc.4`；**`engines` 范围中其他版本未逐一实跑**。
- 展示元数据：`locale/en.json`、`locale/zh.json` 提供 `meta.title`/`meta.description`（`meta.detail` 为可选长描述，这里省略，按 DSH 规范回退到本 README）；`icon.svg` 为 36×36 原创、自包含矢量图，无脚本、外链或文本元素。两个 locale 和图标均通过 `exports` 暴露并包含在发布包中；`package.json` 同时带 `sideEffects: false`、`packageManager` 和 `publishConfig`。本环境不能启动 DSH Web UI 做视觉检查，展示资源只做了静态内容与打包清单验证。

## 安装与构建

在仓库根目录执行：

```bash
# 1) 准备 Python 侧（任选其一：可编辑安装，或保证 PYTHONPATH 包含 src/）
python -m pip install -e .
# 只使用旧入口时，能导入 pandas/PyYAML/numpy 并执行 src/run_batch.py 即可

# 2) 安装依赖、检查、构建、测试 TS 插件
cd dsh-plugin
pnpm install --frozen-lockfile
pnpm run typecheck     # 源码 + 测试类型检查
pnpm run build         # tsc -p tsconfig.json -> lib/
pnpm test              # vitest run
pnpm run check         # 上述检查的串联（不含 install）
```

构建后主要产物：

```text
lib/index.js
lib/tools/scidataTools.js
lib/runtime/pythonRunner.js
lib/types/index.d.ts
lib/types/tools/scidataTools.d.ts
lib/types/runtime/pythonRunner.d.ts
```

### 打包与发布（维护者）

```bash
# 在 dsh-plugin 目录；产物 tgz 可放到已被忽略的 dist/ 便于检查
pnpm pack --pack-destination dist
tar -tzf dist/dsh-scidata-plugin-0.2.0.tgz   # 核对包内容

# 具备 npm 账号权限时（publishConfig 已指定 npmjs 与 public）
pnpm publish --access public
```

`prepublishOnly` 会在发布前重新执行源码/测试类型检查和 Vitest；`prepare` 负责构建 `lib/`。发布前请确认 npm 登录状态（`pnpm whoami` 或 `npm whoami`）；若账号启用 2FA，请按终端提示在浏览器/OTP 中批准，不要绕过。发布后可用 `npm view dsh-scidata-plugin version dist.tarball`（或 `pnpm view dsh-scidata-plugin version`）核对。**是否已发布以对应 GitHub Release/PR 回执和 npm registry 查询结果为准。**

## 配置项

插件行的 `config`（`src/tools/scidataTools.ts` 中的 `ScidataPluginConfig`）和对应环境变量，优先级为 `config` > 环境变量 > 默认值：

| 配置项 | 环境变量 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `projectRoot` | `SCIDATA_PROJECT_ROOT` | `process.cwd()` | 安全边界及默认配置/旧入口的基准目录。**在 DSH 里运行建议显式设为 scidata-pipeline 仓库根的绝对路径**，因为 DSH 进程的 cwd 不一定是本仓库。会 realpath 解析，必须是已存在目录。 |
| `pythonPath` | `SCIDATA_PYTHON` | `python`（PATH 查找） | Python 可执行文件；建议需要固定环境时填绝对路径。会去除首尾空白，空白字符串被拒绝。 |
| `timeoutMs` | `SCIDATA_TIMEOUT_MS` | `60000`（60 秒） | 单次 Python 子进程调用的超时毫秒数，`1` 到 `2147483647` 的整数。回退路径中每次子进程调用各自受此超时约束。 |
| `maxOutputBytes` | `SCIDATA_MAX_OUTPUT_BYTES` | `32768`（32 KiB，每个流） | `stdout` 与 `stderr` 各自的捕获上限，`1024`–`4194304` 的整数。超过上限时保留开头与滚动尾部，中间以 `...[output truncated: N bytes omitted]...` 标注；不会无界占用内存。 |

`Config`（Standard Schema）与 `apply()` 都会调用 `parseScidataPluginConfig` 做严格校验：只允许上面 4 个键，未知键、错误类型、`timeoutMs`/`maxOutputBytes` 非整数或越界都会在插件激活阶段报配置错误，不会被静默忽略。`ScidataToolOptions` 供编程调用/测试注入 `env` 与 `runner`。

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
```

子进程继承 DSH 进程的环境变量，并在最上层设置 `PYTHONIOENCODING=utf-8`、`PYTHONUTF8=1`；`PYTHONPATH` 等需由启动 DSH 的环境提供。`request.env` 中的同名变量可覆盖这两个 UTF-8 默认值。

## 本地 patch 加载与验证

`cordis.patch.yml` 是顶层 YAML 数组，通过包名 `dsh-scidata-plugin` 插入 `id: scidata` 插件行。要真正激活插件，包含该包名的包必须能从所使用的 DSH profile 解析到；只有 patch 文件而没有安装/链接该包时，`--dump-config` 可以合成配置，但启动加载会找不到实现。

1. 先完成上面的 `pnpm install --frozen-lockfile && pnpm run build`，确认产物存在于 `dsh-plugin/lib/index.js`。
2. 把本地目录安装/链接到你要用的 DSH profile（二选一，按你的 DSH 版本提供的入口操作）：
   - 在 DSH Desktop 的 **Plugins / 插件管理 → Add plugin** 选择本地的 `dsh-plugin` 目录（或通过 DSH 的 `plugin_manager` `install_bundle`，目标为 `dsh-plugin` 的绝对路径）。这种方式会安装并选择 bundle，之后通常不再需要手动传 `--patch`。
   - CLI 可用时，用 `dsh plugin --profile <你的profile> add <dsh-plugin 的绝对或相对路径>` 将包加入该 profile；若该包尚未作为 bundle 被 profile 选中，再叠加本插件的 patch：

     ```bash
     cd /path/to/scidata-pipeline
     dsh --profile <你的profile> --patch ./dsh-plugin/cordis.patch.yml --dump-config
     dsh --profile <你的profile> --patch ./dsh-plugin/cordis.patch.yml
     ```

     如果 profile 已经启用本 bundle，不要再重复传同一个 `--patch`，否则可能重复插入 `scidata` 行。请使用你自己可写的 profile；本仓库不修改任何用户 profile。

3. 不启动应用、只静态检查 patch 是否被 DSH 组合器识别：

   ```bash
   dsh --profile <你的profile> --patch ./dsh-plugin/cordis.patch.yml --dump-config
   # 等价写法示例：dsh --patch ./dsh-plugin/cordis.patch.yml（具体 profile 约束见下）
   ```

   在 DSH CLI `0.3.0-rc.4` 上，本机执行该命令退出码为 `0`，输出的合成配置末尾包含：

   ```yaml
   - id: scidata
     name: dsh-scidata-plugin
   ```

   `--dump-config` 只验证 patch YAML 语法与 profile 组合，不加载 JS 包、也不执行工具。本环境使用临时 `DSH_HOME` 创建隔离的 `headless` profile 做了额外启动验证：`dsh plugin add` 链接本地包后，`--dump-config` 输出包含插件行；启动 headless 后 DSH 成功创建会话并进入 `turn_start`，没有插件加载/注册错误，随后因隔离环境没有模型 API key 报 `MISSING_CREDENTIAL` 退出，因此**没有完成由模型发起的工具调用**。本机用编译后 `lib/index.js` + 模拟 `ctx.tools.register`/`ctx.effect` 的真实子进程端到端脚本验证了三个工具实际调用 Python（见“验证记录”）。在具备 DSH profile 的环境里，请按上面的安装方式启动后用一次工具调用确认实际激活。

> 本机备注：`dsh --patch ... --dump-config` 不带 `--profile` 会报 `error: --profile <name> is required`；`--profile desktop --dump-config` 会报 `profile "desktop" is managed exclusively by the Electron application`。这是当前 DSH 的 profile 约束，不是插件 patch 的错误。请按实际 DSH 版本的帮助（`dsh --help`、`dsh plugin --help`）选择可用的 profile 名称。

## 工具参数与返回示例

参数名使用 DSH 工具调用时的 camelCase 字段：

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

路径解析规则：`workdir` 相对 `projectRoot`（必须是已存在目录）；显式 `configPath` 相对 `workdir`（必须是已存在普通文件）；默认 `configPath` 相对 `projectRoot`。词法路径与 realpath 都必须位于 `projectRoot` 内。

成功返回（节选真实字段，`summary` 来自生成的 `summary.json`）：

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

子进程级失败返回（非零退出、超时、找不到 Python、`SPAWN_EPERM` 等映射为结构化 `ok:false`）：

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

## 错误码与常见错误

子进程级失败以 `ok:false` + `error.code` 返回：

| `error.code` / 现象 | 含义与处理 |
| --- | --- |
| `SPAWN_EPERM` | `spawn ... EPERM`：宿主、沙箱或 OS 策略禁止创建 Python 子进程，不是数据或配置错误。检查 DSH 的沙箱/进程创建权限，或在允许子进程的环境运行，并确认 `pythonPath` 指向可执行文件。 |
| `CLI_NOT_FOUND` | `spawn ... ENOENT`（Python 找不到）或 `src/run_batch.py` 不存在：安装 Python 并 `pip install -e .`，或设置 `pythonPath` / `SCIDATA_PYTHON`；Windows 上注意 Microsoft Store 的 `python` 占位别名。 |
| `TIMEOUT` | 子进程超过 `timeoutMs`（默认 60 秒）被终止：POSIX 先 `SIGTERM`（进程组），宽限 2 秒后 `SIGKILL`；Windows 首次即 `taskkill /T /F` 终止进程树（宽限期后仍存活再试），再由 1 秒硬停止兜底。调大 `timeoutMs` / `SCIDATA_TIMEOUT_MS` 或减小数据/分块规模；返回中的 `stdout`/`stderr` 保留已捕获部分输出。 |
| `NON_ZERO_EXIT` | Python CLI 真实失败（配置/输入/运行错误等），`exitCode`（或信号终止时为 `null`）与 `stderr` 保留；查看 `stderr`/`stdout`。`validate` 仅在打印了 schema/quality 判定行且无 traceback 的退出码 1 场景映射为 `VALIDATION_FAILED`，内部崩溃仍为此码。 |
| `SPAWN_FAILED` | 其他 spawn errno（如 `EACCES`、`E2BIG`）或同步抛出；查看 message 中的 errno。 |
| `INVALID_CLI_OUTPUT` | CLI 退出 0，但未打印预期的 `[4/4] 结果已保存: <cleaned> | <summary>` 行，无法定位产物（可能 CLI 输出格式改变或 `python` 指向了别的命令）。 |
| `ARTIFACT_MISSING` | CLI 成功，但报告的 `cleanedPath` 不存在或不是普通文件；返回中尽可能带回 `cleanedPath`/`summaryPath`。 |
| `SUMMARY_READ_FAILED` | CLI 成功，但 `summary.json` 不存在、不是普通文件、不是合法 JSON，或超过 5 MiB 读取上限；返回中带回产物路径。 |
| `PATH_OUTSIDE_ROOT` | `workdir` 或 `configPath` 的词法路径或 realpath 落在 `projectRoot` 外（`..`、越界绝对路径、符号链接/junction 逃逸）。把 `projectRoot` 设为仓库根，或改用边界内路径。 |
| `VALIDATION_FAILED` | 两种来源：① 原生 `validate` 退出 1，stdout 含独立成行的 `[validate] schema: OK|FAIL` 或 `[validate] quality: OK|FAIL` 判定，且 stdout/stderr 无 `Traceback (most recent call last):`；只有 banner 或内部 traceback 保持 `NON_ZERO_EXIT`；② 降级路径配置不可读、缺少顶层 `input` 或输入文件不存在。查看 stdout/stderr 区分 `[validate:fallback]`。 |
| `CONFIG_NOT_FOUND` / `INVALID_CONFIG` / `INVALID_WORKDIR` | 配置不存在/不是普通文件；请求 `chunksize`/`outlierMethod` 覆盖时源 YAML 语法非法或顶层不是 mapping；或 workdir 不存在/不是目录/为空。 |
| `INVALID_TIMEOUT` / `INVALID_MAX_OUTPUT_BYTES` / `INVALID_PROJECT_ROOT` | 插件配置或环境变量取值非法（非整数、越界、空路径等）；在启动 Python 前拒绝。 |
| `INVALID_CHUNKSIZE` / `ToolArgsError(INVALID_ARGS)` | 工具参数非法（`chunksize` 必须为正整数、`outlierMethod` 必须为四个枚举值之一、必填缺失/类型错误由 `defineTool` 校验）；在启动 Python 前拒绝。 |
| `OVERRIDE_CONFIG_FAILED` | 无法在配置同目录创建临时派生 YAML（权限/只读目录）。 |
| `Error: PythonRunner has been disposed` / `AbortError` | 卸载后不再接受新调用 / 调用方主动取消；属于生命周期或取消语义。 |

说明：`PATH_OUTSIDE_ROOT`、`CONFIG_NOT_FOUND`、`INVALID_*`、`OVERRIDE_CONFIG_FAILED` 等为 `ScidataToolError`（抛出，由 DSH 作为工具失败展示）；上表中列在 `error.code` 的 `ok:false` 错误由工具返回结构化对象。`defineTool` 参数校验错误为 `ToolArgsError`，其 `code` 为 `INVALID_ARGS`。

## 安全边界与实现要点

- **异步子进程**：`pythonRunner.ts` 只使用 `node:child_process.spawn`（没有 `spawnSync`），`shell: false`，参数以字符串数组传递（`['-m','scidata_pipeline', ...]` 或 `[legacyScript,'--config', configPath]`），**不把用户输入拼进 shell 字符串**。
- **路径校验**：`resolveScidataPaths` 对 `projectRoot`、`workdir`、`configPath` 先做词法边界检查，再 `realpath` 后二次检查；`workdir` 必须是目录，`configPath` 必须是普通文件，拒绝 `..`、边界外绝对路径和符号链接/junction 逃逸。`src/run_batch.py` 回退入口同样要求 realpath 位于 `projectRoot` 内且为普通文件。
- **校验范围限制**：realpath 边界只约束工具参数 `workdir` / `configPath`（以及插件自己使用的 `src/run_batch.py`）。**YAML 中引用的 `input`、`output_cleaned`、`output_summary` 等路径由 Python 按原配置规则解析，插件不递归限制它们，也不把 Python 放进沙箱**；配置文件和 Python 环境应视为可信输入。`validate` 降级检查同样只检查存在性。不要把不可信 YAML/输入交给具有额外文件权限的 DSH 进程。
- **取消与超时**：显式监听 `exec.signal` 的 abort，已 abort 的 signal 在 spawn 前就抛 `AbortError`。POSIX 上真实子进程以独立进程组（`detached: true`）启动并把 signal 传给 `spawn`；显式 abort 监听器在 `spawn` **之前**注册，确保 abort 时先于 Node 内置 signal 监听器执行 `process.kill(-pid, 'SIGTERM')` 覆盖整个进程树，默认 2 秒宽限后向进程组发 `SIGKILL`。Node 因转发 signal 发出的 AbortError `error` 事件不会提前 settle/清理，只触发进程树终止并继续等待 `close`。**Windows 上不把 signal 传给 `spawn`**（否则 Node 会先只杀直接子进程，父 PID 消失后 `taskkill /T` 再也找不到后代），而是由显式 abort 监听器在父进程仍存活时首次就执行 `taskkill /pid <pid> /t /f` 终止整棵进程树；宽限后仍存活的再执行一次，taskkill 启动失败/非零退出时回退为直接 `child.kill`。abort 后等待子进程 `close` 再 reject（若后代进程仍挂住管道，则 1 秒硬停止后 reject），避免工具已结束但子进程还在写文件；超时同样先终止进程树，1 秒硬停止兜底后返回 `timedOut: true`（内部 `PythonRunResult`，由工具层映射为 `ok:false` / `TIMEOUT`）。所有定时器在 settle 时清除；没有长期定时器。
- **stderr 与退出码**：`stdout`/`stderr` 均以 UTF-8 捕获并返回（受 `maxOutputBytes` 限制，保留头尾）；回退尝试失败时把主/回退两段 `stderr` 用 `[primary attempt]` / `[fallback attempt]` 标注合并。非零退出码不吞掉，映射为 `ok:false` 并保留 `exitCode`。
- **卸载清理**：工具注册在插件 Cordis 作用域内，随插件卸载自动注销；`apply` 通过 `ctx.effect(() => () => bundle.dispose())` 返回 disposer，`PythonRunner.dispose()` 对所有存活子进程立即走强制终止路径并拒绝后续运行，重复调用安全。`activeCount` 可观测当前存活子进程数。优雅退出时临时派生 YAML 在 `finally` 中删除；进程被强杀等异常退出时可能残留 `.dsh-scidata-*.yaml`。
- **无 Python 核心改动**：本目录只包含 TS 插件、测试、配置与文档；Python 的清洗、统计、校验以及旧 CLI/旧入口均未修改。

## 验证记录（本机，2026-12-20）

- TypeScript 类型检查：`pnpm run typecheck`（源码 + 测试）通过。
- TypeScript 构建：`pnpm run build`（`tsc -p tsconfig.json`）通过，生成 `lib/`（含 `lib/types/` 声明文件）。
- TS 单元测试：`pnpm test`（Vitest）2 个测试文件、**68 个用例**全部通过；覆盖 `defineTool` 参数校验成功/失败、`outlierMethod` 枚举、`chunksize` 校验、输出对象符合 schema、路径越界/符号链接逃逸拒绝、runner 的退出码 0/非 0/超时/abort/EPERM/ENOENT/dispose、abort/spawn 竞态与转发 signal 的 AbortError 事件顺序、有界输出与 UTF-8 截断边界、真实进程树的超时/abort 终止（真实 `spawn` + 孙进程 PID 存活检查）、进程树升级与硬停止、`dispose` 未关闭管道、严格配置、超时整数校验、YAML 文档结束标记/flow 根映射/`...` 后注释/重复键覆盖/非法 YAML、产物缺失、摘要大小上限、渲染截断与代理对安全，以及三个工具的成功、回退、validate traceback 分类与生命周期。
- 真实 Python 端到端（编译后的 `lib/index.js`，非 mock 的 Python 进程）：三个工具均实际执行成功；`demo` 产物 `samples=30`、填充 1、截断 1；`run` 使用 `chunksize=10`、`outlierMethod='mad'` 后 `summary.cleaning.outlier_method='mad'`、`chunked=true`，源配置未变、无临时文件残留；另以 flow 根映射且 `...` 后带注释的源配置执行 `chunksize=7`、`outlierMethod='zscore'`，产物 `outlier_method='zscore'`、`outlier_chain=[]`、`chunksize=7`、`chunked=true`，源文件未变且无临时文件残留；`validate` 原生 CLI 输出 `[validate] schema: OK`；越界路径被拒绝。
- 原有 Python 回归：`python -m unittest discover -s tests -v` 74 个用例通过；`python src/run_batch.py --config configs/demo.yaml` 输出“填充缺失 1 个，截断异常 1 个 / 样本数 30”（源配置与旧入口未变）。
- DSH CLI：`dsh --profile web --patch ./dsh-plugin/cordis.patch.yml --dump-config` 退出 0 并包含 `- id: scidata` / `name: dsh-scidata-plugin`（静态组合检查，未加载 JS）。另在临时 `DSH_HOME` 的隔离 profile 中安装本地包并启动 headless：DSH 输出 `session`、`turn_start`/`step_start`，无插件加载/注册错误；最终退出 1 的原因仅为 `MISSING_CREDENTIAL`（隔离环境没有模型 API key），未执行模型工具调用，也未触碰正在使用的 Desktop profile。
- 发布包检查：`pnpm pack --pack-destination dist` 生成 `dsh-scidata-plugin-0.2.0.tgz`（含 `yaml@2.9.1` 运行时依赖声明），包内含 `lib/`、`cordis.patch.yml`、`locale/en.json`、`locale/zh.json`、`icon.svg`、`README.md`、`CHANGELOG.md`、`LICENSE`、`package.json`，不含 `src/`、`tests/`、`node_modules/`；在独立临时目录解包、安装依赖（devDependencies 提供与 DSH 运行时一致的 peer）后做 pack smoke：导出、`Config` 校验、三工具注册、真实 `validate` 与 `dispose` 注销均通过。注意：独立执行 `pnpm install --prod` 且不提供 peers 时，pnpm 的自动 peer 安装会尝试从 registry 解析 peer 范围，而 npm 上 `@deepseek-ai/dsh-tools` 的稳定 dist-tag 仍停留在 `0.0.1-rc.1`；这类独立验证需要 `--config.auto-install-peers=false` 并保留 `yaml` 依赖，DSH 运行时/profile 则负责注入 peers。

## 已知限制

- `v1.0.3` 没有 `run` 子命令，因此 `scidata_run` 会多一次快速失败尝试（`run` → `clean`）；不影响产物，但会多一个 Python 启动/参数解析过程。
- 产物路径依赖 CLI 的固定中文输出行 `[4/4] 结果已保存: ... | ...`；升级 Python CLI 改变输出格式时需要同步适配，否则会得到 `INVALID_CLI_OUTPUT`。
- `validate` 降级只是存在性检查，不是完整校验；生产环境应保证 Python 包可导入，走真实 `validate`。
- 超时按“每次子进程调用”计算；回退路径可能使总耗时超过单个 `timeoutMs`（每次调用仍受保护）。
- POSIX 进程组终止依赖子进程使用默认进程组（`detached: true`）；若 Python 自己再 `setsid` 派生子进程，插件无法保证覆盖。Windows 的进程树终止首次即通过外部 `taskkill.exe /T /F`（此时父进程仍存活），若 `taskkill.exe` 不可用或返回非零则回退为只终止直接子进程，独立的后代进程可能存活；宽限后重试并最终由 1 秒硬停止兜底，避免工具调用永久挂起。
- 展示元数据（locale/icon）已按 DSH 规范打包，但本环境无法启动 DSH Web GUI 做视觉检查；`meta.detail` 未提供，列表页会回退到 README 摘要。
- 本插件是本地 CLI 包装，不提供数据沙箱；对不可信的 YAML/数据集需要调用方在操作系统/容器层限制权限与网络。
