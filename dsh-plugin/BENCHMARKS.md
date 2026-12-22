# dsh-scidata-plugin 0.2.8 评测：一致性与占用对比

本文件记录 `0.2.8` 框架化重构前后的真实对比评测：**插件工具 vs 直接调用 Python 核心 / CLI 基线**，以及 **0.2.7 → 0.2.8** 的包体积、加载耗时、内存与测试对比。所有数字均由本机实际执行得到，原始数据在同目录的 `bench/results-*.json`，脚本在 `bench/`（`bench/`、`scripts/`、`BENCHMARKS.md` 属于仓库内容，`bench/` 与 `scripts/` 不进入 npm 发布包；`BENCHMARKS.md` 随包发布）。

## 1. 环境与对象

| 项 | 值 |
| --- | --- |
| 机器 / 系统 | Windows 11，Intel Core Ultra 7 251HX |
| 运行时 | Node.js `v22.23.2`，DSH CLI `0.3.0-rc.4`；基准全程未启动 DSH 进程，直接导入插件构建产物执行工具 `execute()` |
| Python | `3.12.14`，`pandas 2.3.3`、`numpy 2.3.5`、`PyYAML 6.0.5`（经 `PYTHONPATH` 的依赖目录提供） |
| 被测插件（0.2.8） | `dsh-plugin/lib/index.js`（esbuild 单文件，90,190 B），由 `scripts/build.mjs` 生成 |
| 对照插件（0.2.7） | `dsh-scidata-plugin@0.2.7` npm 安装产物 `node_modules/dsh-scidata-plugin/lib/index.js`（`tsc` 多文件，12 个文件 127,967 B） |
| 基线 | 同一仓库 `src/scidata_pipeline` 包，直接 `python -m scidata_pipeline <demo|clean|validate> --config …` |
| 执行时间 | 2026-12-22（UTC） |

**隔离方式**：两侧各使用独立工作目录 `<workRoot>/plugin` 与 `<workRoot>/baseline`，并各自持有一份 `src/scidata_pipeline` 拷贝（`<root>/pkg/scidata_pipeline`）与独立 `PYTHONPATH`，因此 Python 侧的 `PROJECT_ROOT` 分别为两侧自己的工作区——插件与基线从不读写同一批文件。基线只读取与插件完全相同的输入 CSV 与配置；override 样本由基线侧用 PyYAML 独立派生等价配置（不经过插件的 `yaml` 解析/编辑代码）。

## 2. 测试口径

- **冷调用（cold）**：新建插件 bundle 后第一次调用（空能力缓存、`yaml` 未加载）。
- **热调用（warm）**：同一 bundle 先预热 1 次，再连续调用 `N = 5` 次，取**中位数**。
- **基线耗时**：`spawnSync(python -m scidata_pipeline …)` 预热 1 次后 `N = 5` 次，取中位数（与插件一样包含一次 Python 进程启动；插件用异步 `spawn`，基线用同步 `spawnSync`，二者都从进程 create 计时到退出/产出读取完成）。
- **一致性判定**：`ok`、`exitCode` 必须一致；成功样本比较 `summary.json`（排除 `manifest` 字段——它包含绝对路径、时间戳与 git 信息，与执行环境相关）深度相等，且 `cleaned.csv` 的 SHA-256 完全相等；`validate` 失败样本比较失败类别（`VALIDATION_FAILED` ↔ CLI 退出码 1 的判定行）与退出码；失败样本 `ok=false` / 退出码一致即视为一致。
- 每样本先跑插件（冷 + 热），再在同一工作区用基线跑同配置并比对产物。脚本对任一不一致样本返回非零退出码；本次运行 `accuracy: 9/9`，退出码 0。

## 3. 样本与结果（插件 0.2.8 vs Python CLI 基线）

| # | 样本 | 插件冷调用 | 插件热调用（中位数） | 基线（中位数） | 插件 − 基线 | 一致 |
| --- | --- | ---: | ---: | ---: | ---: | :---: |
| W1 | `scidata_demo` vs `demo`（内置样例 `configs/demo.yaml`，30 行） | 551.33 ms | 432.26 ms | 418.01 ms | +14.3 ms | ✅ |
| W2 | `scidata_run` `configs/demo.yaml` vs `clean --config`（默认 iqr） | 752.26 ms | 410.88 ms | 408.18 ms | +2.7 ms | ✅ |
| W3 | `scidata_run` 覆盖 `chunksize=17` + `outlierMethod=mad` | 885.79 ms | 428.50 ms | 412.16 ms | +16.3 ms | ✅ |
| W4 | `scidata_run` 覆盖 `chunksize=9` + `outlierMethod=zscore` | 800.13 ms | 435.09 ms | 414.24 ms | +20.8 ms | ✅ |
| W5 | `scidata_run` 覆盖 `chunksize=5` + `outlierMethod=percentile` | 787.59 ms | 438.52 ms | 421.77 ms | +16.8 ms | ✅ |
| W6 | `scidata_run` 4000 行合成数据（2 个数值列，含缺失/异常，`mad`） | 785.84 ms | 434.95 ms | 417.13 ms | +17.8 ms | ✅ |
| W7 | `scidata_validate` 合法配置（`configs/demo.yaml`） | 361.81 ms | 351.67 ms | 344.16 ms | +7.5 ms | ✅ |
| W8 | `scidata_validate` schema 失败（`does_not_exist` 必需列） | 361.67 ms | 353.50 ms | 339.26 ms | +14.2 ms | ✅ |
| W9 | `scidata_validate` 质量规则失败 | 358.56 ms | 348.27 ms | 350.45 ms | −2.2 ms | ✅ |

**汇总**

- **一致性：9 / 9 样本一致**（`ok`、`exitCode`、结构化 `summary.json`、`cleaned.csv` SHA-256 全部相同；W8/W9 两侧同为失败且退出码 1，插件映射为 `VALIDATION_FAILED`）。
- 全部样本热调用均值：插件 **403.7 ms** vs 基线 **391.7 ms**（插件包装开销平均 **+12.0 ms，约 +3.1%**，其中包含 `yaml` 派生、参数/输出 schema 校验、产物定位与 `summary.json` 读取）。
- `scidata_run` 类样本（W2–W6）热调用均值：插件 **429.6 ms** vs 基线 414.8 ms（+14.9 ms）；`validate` 类（W7–W9）平均 +6.5 ms。
- 冷调用均值 627.2 ms：比热调用多出首次 `run` 子命令探测（v1.0.3 无 `run`，失败后再走 `clean`）与首次加载 `yaml` 的开销，仅进程内第一次调用发生。

## 4. 同一基准下的 0.2.7 对照（展示 0.2.8 优化效果）

| 样本 | 0.2.7 热调用 | 0.2.8 热调用 | 基线 | 0.2.8 vs 0.2.7 |
| --- | ---: | ---: | ---: | ---: |
| W1 demo | 427.95 ms | 432.26 ms | 418.01 ms | +1.0% |
| W2 run 默认 | 761.05 ms | 410.88 ms | 408.18 ms | −46.0% |
| W3 chunksize=17 + mad | 783.52 ms | 428.50 ms | 412.16 ms | −45.3% |
| W4 chunksize=9 + zscore | 778.08 ms | 435.09 ms | 414.24 ms | −44.1% |
| W5 chunksize=5 + percentile | 802.65 ms | 438.52 ms | 421.77 ms | −45.4% |
| W6 4000 行合成数据 | 772.69 ms | 434.95 ms | 417.13 ms | −43.7% |
| W7 validate OK | 346.00 ms | 351.67 ms | 344.16 ms | +1.6% |
| W8 validate schema 失败 | 354.17 ms | 353.50 ms | 339.26 ms | −0.2% |
| W9 validate quality 失败 | 352.81 ms | 348.27 ms | 350.45 ms | −1.3% |

- W2–W6 热调用均值：**0.2.7 为 779.6 ms → 0.2.8 为 429.6 ms（−322.0 ms，−44.9%）**，基线均值 414.8 ms。原因：`v1.0.3` 没有 `run` 子命令，0.2.7 每次 `scidata_run` 都先执行一次必然失败的 `run` 探测再执行 `clean`（两个 Python 进程）；0.2.8 的 `SciDataCli` 把「子命令/模块不可用」的结果缓存为 `unsupported`（三态 `unknown / supported / unsupported`），进程内首次之后直接走 `clean`。只缓存 invalid-choice / missing-module；spawn 错误、超时、真实业务失败不缓存。产物与基线完全一致（W2–W6 均一致）。
- W1（demo）与 W7–W9（validate）两类在 0.2.7 中本就是单次 Python 调用，两版本耗时在噪声范围内持平。
- 0.2.7 对照运行的 9 样本同样全部一致（`bench/results-0.2.7.json`）。

## 5. 包体积、文件数、依赖与加载/内存

### 5.1 npm 包内容（`pnpm pack` 产物 / npm registry 元数据）

| 指标 | 0.2.7（npm 安装基线） | 0.2.8 | 变化 |
| --- | ---: | ---: | ---: |
| tarball 大小 | 2,870,520 B | 约 1.08 MB（`pnpm pack` 实测） | −62.5% |
| 包内文件数 | 29 | 20 | −9 |
| 解包后大小 | 3,181,576 B | 约 1.32 MB | −58.5% |
| 截图 PNG | 7 张，2,905,039 B（24 位真彩） | 8 张，1,053,571 B（256 色量化，含新增 framework/bench 图） | −63.7%（数量 +1） |
| `lib/` 产物 | 12 个文件 127,967 B（6 JS + 6 `.d.ts`） | 1 个文件 90,190 B（`lib/index.js`） | 文件 −92%，字节 −29.5% |
| `.d.ts` / `types` 字段 | 6 个声明文件 + `exports.types` | 不再发布 | — |
| 包内 JS 合计（`lib/index.js` + `client.js`） | 151,574 B | 140,985 B | −7.0% |
| 运行时 `dependencies` | `yaml@2.9.1`（1 个） | `yaml@2.9.1`（1 个，改为动态 `import()` 按需加载） | 不变 |
| `npm install <tgz>` 后 `node_modules` 包数 | 2（`dsh-scidata-plugin`、`yaml`） | 2（同左） | 不变 |
| `node_modules` 总字节（不含 peer） | 3,867,873 B | 约 2.01 MB（解包后的插件 + `yaml` 686,297 B） | −48.2% |

说明：0.2.7 的 `@deepseek-ai/dsh-tools` 等 peer 由 DSH 运行时注入，两侧对比均不计入 peer；devDependencies 新增 `esbuild@0.28.2` 仅用于构建/测试，不进入发布包与运行时依赖。截图量化为 256 色（`PIL.Image.quantize(colors=256, method=FASTOCTREE, dither=NONE)` + `optimize=True`），在 2560×1600 原始分辨率下目测与原图无差别。

### 5.2 新进程加载与内存（`bench/load-compare.mjs`，9 次独立 Node 进程，中位数）

每个子进程只做：`await import(<lib/index.js>)` → `createScidataBundle({ env: {}, projectRoot: cwd })` → `dispose()`，打印耗时与 `process.memoryUsage()`。

| 指标 | 0.2.7 | 0.2.8 | 变化 |
| --- | ---: | ---: | ---: |
| `import` 耗时 | 74.12 ms | 38.07 ms | **−48.6%** |
| `createScidataBundle` 耗时 | 3.03 ms | 3.13 ms | +0.10 ms（噪声级） |
| `import` 后 `heapUsed` 增量 | 5,162,160 B（5.16 MB） | 2,961,504 B（2.96 MB） | **−42.6%** |
| `import` 后 RSS 增量 | 8,908,800 B（8.91 MB） | 5,980,160 B（5.98 MB） | **−32.9%** |
| `create` 后 RSS 增量 | 675,840 B | 311,296 B | −53.9% |
| `import` 后 `heapUsed` 绝对值 | 9,450,448 B | 7,249,432 B | −23.3% |
| 模块导出数 | 43 | 64（新增框架 API，向后兼容旧导出） | +21 |

0.2.7 需要从磁盘加载 6 个 ESM 模块并做多文件链接；0.2.8 为单个 `lib/index.js`（2338 行），且 `yaml` 在首次使用前不加载。

## 6. 测试与回归

| 套件 | 0.2.7 | 0.2.8 |
| --- | ---: | ---: |
| Vitest 测试文件 | 4 | 5（新增 `tests/framework.test.ts`） |
| Vitest 用例 | 182 | **198 全部通过**（framework 16、feedback 87、scidataTools 47、client 27、pythonRunner 21） |
| Python `unittest`（核心回归） | 74 | 74（核心未改动） |
| `pnpm run check` | 通过 | 通过（`node --check client.js` + 两次 `tsc --noEmit` + `node scripts/build.mjs` + `vitest run`） |
| 真实 DSH 加载 + 浏览器 UAT | 通过（`v0.2.7`） | 通过（`v0.2.8`，隔离 `DSH_HOME` 安装 tarball，详见 README 验证记录） |

## 7. 复现

在 `dsh-plugin/` 下（需要 Node.js ≥ 20、可用 `python` 及 `pandas / numpy / PyYAML`，Windows 示例）：

```bash
pnpm install --frozen-lockfile
pnpm run build

# 一致性与耗时：插件 vs 直接调 Python CLI（9 样本）
node bench/bench.mjs --label 0.2.8 --python <python.exe> --pydeps "<含 PyYAML/pandas 的依赖目录>" \
  --iterations 5 --json bench/results-0.2.8.json

# 0.2.7 对照（需先 npm install dsh-scidata-plugin@0.2.7 到临时目录）
node bench/bench.mjs --label 0.2.7 --plugin <0.2.7>/lib/index.js --python <python.exe> \
  --pydeps "<依赖目录>" --iterations 5 --json bench/results-0.2.7.json

# 新进程加载耗时与内存（两个 lib/index.js 各 9 次）
node bench/load-compare.mjs <0.2.7>/lib/index.js lib/index.js 9 --json bench/results-load.json
```

- 原始结果：`bench/results-0.2.7.json`、`bench/results-0.2.8.json`、`bench/results-load.json`（含每样本冷/热/基线每次耗时数组与环境元数据）。
- 测试环境为单机 Windows 11；Python 子进程启动（约 340–430 ms）占总耗时的大部分，绝对毫秒数随机器变化，但一致性判定与相对开销可用上述脚本复现。