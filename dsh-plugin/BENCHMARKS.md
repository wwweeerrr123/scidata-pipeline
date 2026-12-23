# BENCHMARKS — dsh-scidata-plugin

本文件记录 `dsh-scidata-plugin` 的真实评测，所有数字由仓库内脚本在本机执行生成，不对结果取整放大或手填。原始 JSON 与复现命令一并列出。当前版本 **0.3.0** 的历史基线包括 `0.2.7` / `0.2.8`（原始数据保留在 `bench/`）。

本机环境：Windows 11、Node.js `v22.23.2`、pnpm `11.28.5`、Python `3.12.14`、pandas `2.3.3`、numpy `2.3.5`、PyYAML `6.0.5`、DSH CLI `0.3.0-rc.4`。

## 1. 0.3.0 P0：真实清洗效果评测（`bench/quality/results-0.3.0.json`）

- 复现：`python bench/quality/run.py`（固定 seed `20261222`；口径与完整产物说明见 `../bench/quality/README.md`）。
- 样本：三组各 1200 行合成数据，真实调用清洗与 baseline 门禁，不是模拟打分。
  - 缺失场景：注入 239 个缺失格（union 239 行，共 246 个空值格），`median` 填充；
  - 异常场景：注入 60 个越界离群点，`iqr` 截断；
  - 漂移场景：10 列（`x0..x7` + `cat0/cat1`）中 5 列发生漂移，`validate --baseline` 输出列级 PSI/JS/KS。

| 指标 | 实测值 |
| --- | --- |
| 整体准确率 `overall_accuracy` | **0.858489**（85.85%） |
| 缺失填充完整率 | **1.000** |
| 缺失填充 MAE / RMSE | **4.83597 / 5.658954** |
| 缺失修复准确率（1σ 容差） | **0.581301**（58.1%） |
| 异常检测准确率 | **0.994167**（99.42%） |
| 异常检测 F1 / 精确率 / 召回率 | **0.938053 / 1.000 / 0.883333** |
| 异常修复准确率 | **0.683333** |
| 异常修复 MAE / RMSE | **25.58065 / 26.296162** |
| 漂移检测准确率 / F1 / 误报率 | **1.000 / 1.000 / 0.000** |
| 漂移列均值 PSI / 稳定列均值 PSI | **0.792604 / 0.0** |
| 核心 vs CLI 一致 | **5 / 5** |
| 插件 vs CLI 一致 | **5 / 5** |

漂移列结果（`scenarios.drift.column_metrics`）：`x0` fail（PSI 2.525995）、`x1` fail（0.406606）、`x2` warn（0.217461）、`x3` fail（0.020355，缺失率漂移）、`x4..x7` ok（0）、`cat0` fail（5.372519，未见类别 40%）、`cat1` ok（0）。清洗场景计数：缺失场景填充 246 格（`value` 151 / `cost_ms` 95）；异常场景截断 53 格（区间 `[73.2085, 127.6199]`）。

## 2. 插件 vs 直接调 Python CLI（`bench/results-0.3.0.json`）

- 复现：`node bench/bench.mjs --label 0.3.0 --python <python.exe> --pydeps "<pandas/numpy/PyYAML 目录>" --iterations 5 --json bench/results-0.3.0.json`
- 样本（9 个）：`W1-demo`、`W2-run-default`、`W3-override-17-mad`、`W4-override-9-zscore`、`W5-override-5-percentile`、`W6-large-synthetic`、`W7-validate-ok`、`W8-validate-schema-fail`、`W9-validate-quality-fail`。
- 判定口径：比较 `ok`、`exitCode`、结构化 `summary.json` 与 `cleaned.csv` SHA-256；插件热调用为进程内重复调用的中位数（5 次），CLI 基线为同机直接 `python -m scidata_pipeline ...` 的中位数，冷启动为插件首次加载后调用。

| 指标 | 插件 | Python CLI 基线 | 差值 |
| --- | --- | --- | --- |
| 结果一致样本 | 9 / 9 | 9 / 9 | 全部字段与产物哈希一致 |
| 热调用均值（全部 9 样本） | 502.7 ms | 492.8 ms | +10.0 ms（约 +2.0%） |
| 冷启动均值（9 样本） | 847.4 ms | — | — |
| `scidata_run` 类样本 W2–W6 热调用均值 | 558.1 ms | 551.2 ms | +6.9 ms（约 +1.3%） |

样本明细（热调用中位数，ms）：W1 561.3/553.0、W2 534.0/540.5、W3 560.3/549.2、W4 560.6/555.9、W5 564.9/555.1、W6 570.9/555.3、W7 389.4/379.5、W8 395.1/374.3、W9 388.1/372.1（插件/CLI）。

## 3. 加载与内存（`bench/results-load-0.3.0.json`）

- 复现：`node bench/load-compare.mjs --a <0.2.8>/lib/index.js --b ./lib/index.js --out bench/results-load-0.3.0.json`（7 runs，新进程探针；0.2.8 侧使用 `tmp/pack-install-028` 中已带 peer 依赖的 0.2.8 产物副本）。
- 口径：每次在全新 Node 进程中 `import()` 指定 entry，记录 import 耗时、`create` 耗时、import 后堆增量与 RSS 增量；取 7 次中位数。不同机器/负载下绝对值会波动，重点看同机同轮对比。

| 指标（中位数） | 0.2.8 | 0.3.0 | 变化 |
| --- | --- | --- | --- |
| import 耗时 | 40.26 ms | **39.81 ms** | −0.45 ms |
| create 耗时 | 3.34 ms | **3.14 ms** | −0.20 ms |
| import 堆增量 | 3,006,848 B（2.87 MB） | **2,994,640 B（2.86 MB）** | −12,208 B |
| import RSS 增量 | 5,791,744 B（5.52 MB） | 5,943,296 B（5.67 MB） | +151,552 B（噪声范围内） |

0.3.0 没有新增运行时依赖，`client.js` 增加的数据面板是纯原生 DOM/React 渲染与内联主题 token 样式，数据同步在构建前完成，不在运行时读取评测文件。

## 4. 体积与文件（`bench/package-stats-*.json`）

- 统计脚本：`python scripts/package_stats.py dist/dsh-scidata-plugin-<version>.tgz`（标准库 tarfile 实测字节）。
- 0.2.8 基线（`bench/package-stats-0.2.8.json`）：tarball 1,077,239 B、20 个文件、解包 1,319,010 B、8 张 PNG 1,053,571 B、`lib/index.js` 90,190 B、`client.js` 50,795 B。
- 0.3.0 最终实测（`bench/package-stats-0.3.0.json`，`pnpm pack --pack-destination dist`）：tarball **约 1.34 MB（约 1,371 KiB）**、**22 个文件**、解包约 1.63 MB、10 张 PNG **1,377,056 B**、JS 合计 195,974 B（`lib/index.js` 92,202 B + `client.js` 103,772 B）、文档约 131 KB（精确字节以每次打包后写入的 `bench/package-stats-0.3.0.json` 为准）。相对 0.2.8（1,077,239 B）：tarball 约 +31 万 B（约 +30%），主要来自新增 2 张数据面板/入口截图（合计 323,485 B）与 `client.js` 数据面板实现（+52,977 B）；`lib/index.js` 增加 2,012 B（+2.2%）；运行时依赖仍只有 `yaml@2.9.1`，发布包仍不包含 `src/tests/scripts/bench`。
- 面板同步数据自引用处理：`scripts/sync-dashboard.mjs` 将 tarball / 截图字节按 KiB 取整后写入 `client.js`，避免“重新打包使字节变化 → 同步数据再变 → 再打包”的抖动；精确字节以 `package-stats-0.3.0.json` 为准，面板显示为 MB（1.34 MB / 1.31 MB）。

## 5. 历史基线（0.2.8，保留原始 JSON）

- `bench/results-0.2.7.json` / `bench/results-0.2.8.json` / `bench/results-load.json`：0.2.8 框架化与占用优化对比（插件 vs CLI 9/9 一致；热调用 403.7 vs 391.7 ms，+12.0 ms 约 +3.1%；import 中位数 74.12 → 38.07 ms；import 堆增量 5.16 → 2.96 MB；tarball 2.87 MB → 1.08 MB）。
- 0.3.0 的 9/9 一致性、`client.js` 面板与 P0 能力为增量改动；旧结论（框架注册式装配、旧工具与反馈三渠道行为）保持有效。