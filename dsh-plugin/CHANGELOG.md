# Changelog

## 0.3.14 — 2026-12-27

- **只改插件市场展示页/卡片（简介与截图）**：简介精简为两三行，只保留核心定位。英文简介（`package.json` description、`locale/en.json`）：`Read-only SciData-Pipeline DSH plugin: CSV audit, quality gates, live dashboard, floating window. Never edits data. Python 1.0.4.`；中文简介（`locale/zh.json`、README 顶部）：`SciData-Pipeline 的 DSH 只读审计插件：清洗校验 CSV，提供质量门禁、实时面板与悬浮窗；只审计不改数。Python 核心 1.0.4。` 不再在简介里堆叠历史版本细节。
- **简介下展示之前已发布的代表性截图**：`screenshots.json` 从 17 张（超出 awesome-dsh-plugin `probe-screenshots.mjs` 的 1–8 张上限、被市场回退到 README 抽图）收敛为 6 张 0.3.13 已发布真实界面截图（dsh-market 客户端上限 6 张；卡片取前 3 张），顺序：真实原生悬浮窗（`screenshot-13-floating-window.png`）、深色数据面板视频页（`screenshot-15-dashboard-video.png`）、浅色悬浮窗（`screenshot-14-floating-light.png`）、浅色数据面板视频页（`screenshot-16-dashboard-video-light.png`）、底部任务面板叠加（`screenshot-21-task-overlay.png`）、逐项详情浏览器恢复（`screenshot-20-inspector-reopened.png`）。README 顶部在短简介后直接展示同一组 6 张截图。
- **其余全部不变**：只读复述/审计/验证/可视化定位与不自动改数原则、Python 核心 1.0.4、旧入口/旧 tag、demo 输出（填充缺失 1、截断异常 1、样本数 30）、系统级悬浮窗、数据面板视频页、逐项详情浏览器及既有交互均未改；运行时依赖仍仅 `yaml@2.9.1`。新增 `tests/market.test.ts`（3 个用例）锁定简介长度/单行/无历史细节、`screenshots.json` 恰好 6 张且存在为 PNG、README 短简介与截图顺序。
- **真实对比与验证（0.3.13 → 0.3.14，无功能代码变更）**：`bench/interaction-0.3.14.json`（Chrome headless/CDP 7 轮中位、真实 0.3.14 回环服务）：冷导航 60→47 ms（浮窗 JS/CSS 未改，属同机测量波动，仅本机本轮读数）、DOM 1340 不变、12 卡 / 66 项 / 6 KPI / 图表（donut 1、treemap 4、line 2、bubble 1、cmp 6）不变、筛选 0.9 / 固定 2.5 / 搜索 0.3 / 排序 0.7 / 主题 0.1 / 离线基准折叠 1.4 / 键盘 9.8 / 恢复详情 4.5（节点变化 0，关闭/恢复均 true）/ refresh 8.8 ms、0 错误；`bench/results-load-0.3.14.json`（15 进程交错 A/B，0.3.13 registry 包 vs 0.3.14 包）：import 43.01→43.11 ms、create 3.60→3.64 ms、import 堆增量 3,261,720→3,271,256 B、import RSS 增量 6,447,104→6,299,648 B，导出 74 / 工具 4 不变；`bench/package-stats-0.3.14.json`：**46 文件约 80.4 MB**（uncompressed 约 81.7 MB；PNG 7,741,467 B；JS 359,197 B；lib 280,078 B；client 79,119 B；精确字节见 `bench/package-stats-0.3.14.json`），无新增依赖。
- **测试与兼容**：TS **260/260**（8 文件，新增 `tests/market.test.ts` 3 项）、Python **96/96**、三套 `tsc --noEmit` 全绿、`node --check client.js`、`audit --check` **21/21**、`sync-dashboard --check` 通过；`npm run build` 产物 `lib/index.js` 152,598 B、`lib/floating-server.js` 46,050 B、`lib/floating-app.js` 81,319 B、`lib/floating-app.css` 66,814 B。Python 核心保持 1.0.4（本版 Python 代码未改）、只读审计/不自动改数、旧入口/旧 tag/demo 输出不变；0.3.4–0.3.13 功能不回退。

## 0.3.13 — 2026-12-26

- **版本说明**：用户本轮原话要求从 0.3.11 升到 0.3.12，但 npm `0.3.12` 已被上一轮发布占用，按「若已占用则顺延」规则本轮实际版本为 `0.3.13`。
- **只改「数据面板」视频素材与播放逻辑**：删除旧随包循环视频 `floating/media/dashboard-loop.mp4`，新增 7 段新视频 `floating/media/dashboard-01..07.mp4`（合计 72,215,143 B，H.264 High 1920×1080、无音轨、faststart；时长 20.000 / 56.917 / 18.067 / 20.033 / 29.800 / 19.800 / 35.500 s）。`<video>` 移除 `loop`，`onEnded` 从存活播放列表排除当前与失败项后随机选择一段不同视频并立即 `load()/play()`（无淡入淡出/转场、始终单 `<video>`），仅剩一段时重播，`onError` 逐个跳过，全部失败才进入 0.3.5 纯 CSS 降级背景。`client.js` 初始播放 `dashboard-01.mp4`（静态 7 段兜底，同时异步 `GET /api/media` 刷新权威列表）；服务端新增 `/api/media`、白名单 `/media/<name>.mp4`（Range/HEAD/CORS/416、防目录穿越）、旧 `/media/dashboard.mp4` 指向首段，`/api/health` 增加 `mediaCount/mediaAvailable`，host 改传 `--media-dir`。0.3.11/0.3.12 清晰画面、满幅 16:9 适配盒、四边窄羽化、主题平铺底、无大空隙/脏边/光斑/硬框/按钮、0.3.7 任务面板叠加几何锁及所有悬浮窗/详情浏览器/只读策略不变。
- **真实 UAT（最终 66 项构建）**：隔离 DSH Web 0.3.13 视频 **38/38**（`mountMs=45`/`videoReadyMs=1137`、初始 `dashboard-01.mp4`、`data-video-count=7`、`loop=false`、`transitionDuration=0s`、`buttons=0`、fit `280,78 1153×649`、羽化 16.952px、`/api/media` 7 项、health `version=0.3.13/mediaAvailable=true/mediaCount=7`；真实播到结束后自动随机切换 01→06，`switchWaitMs=630ms`、`playing`、`readyState=4`、矩形不变、无过渡）；深色/浅色/移动端各 **21/21**（移动端 fit/video `0,266 383×215`、羽化 10px）；任务面板展开四矩形不变并命中任务面板；媒体 404 → fallback（3 orbs + grid、无 video/stage/按钮，mediaCount=0），恢复后 `mediaCount=7`；原生 WebView2 详情 **12/12**（66/66 项、12 卡、DOM 1360）、浅色 **6/6**。
- **真实桌面 DSH（Electron 44.11.5，最终 66 项构建）**：部署最终 0.3.13 到真实 profile 并启动，主窗 PID 3844/hwnd 1641640（`309,149 1941×1243`@150%），server PID 7796/port 57951（version 0.3.13，`--media-dir`），原生浮窗 PID 15688/hwnd 855654/1800×1200（firstPaint 788 / navToReady 782.88）；真实「数据面板」最终截图 `final-main-initial.png`（首段 dashboard-01）与 `final-01-video-page.png`（播完后自动切到深蓝星空少女与鲸鱼片段）清晰满幅、边缘窄羽化融入纯深色底；真实浮窗 `final-float-initial.png` / `final-04-reopened-float.png` 为 v0.3.13、6 KPI/12 卡/双折线/66 项详情默认打开并固定；真实点 × 后 `hidden=true` 窗口隐藏，再点「数据面板」标签 hwnd 855654 恢复 1800×1200 完整页面；主窗最小化瞬间 `mainIconic=True/floatingIconic=False/floatingVisible=True` 并留存 `final-05-main-minimized-float.png`（1800×1200）；`final-06-task-overlay.png` 确认任务面板展开覆盖上层、视频区位置尺寸不变。
- **真实对比**：`bench/interaction-0.3.13.json`（最终 66 项）冷导航中位 39→60 ms（浮窗 UI 未改；审计项 60→66 使 DOM 1298→1340（CDP）/1360（原生），同机全屏游戏高负载下 7 轮样本 294/74/62/53/52/60/52 ms，已最小化后台窗口复测，负向如实记录）、12 卡/66 项/6 KPI/charts 不变、筛选 1.4/固定 3.2/搜索 0.4/排序 1.1/主题 0.1/离线基准 1.7/键盘 13.2/恢复详情 7.5/refresh 10.8 ms、0 错误；`bench/results-load-0.3.13.json`（15 进程交错 A/B，0.3.12 vs 0.3.13）：import 55.69→57.14 ms、create 4.34→4.40 ms、堆增量 3,239,792→3,247,624 B、RSS 7,999,488→8,802,304 B (+10.04%)，导出 74/工具 4 不变；`bench/package-stats-0.3.13.json`：46 文件约 80.4 MB（7 mp4 72,215,143 B、PNG 7,741,467 B，无新增依赖仍仅 `yaml@2.9.1`）。
- **测试与兼容**：TS **257/257**（7 文件；client 36、floating 38）、Python **96/96**、三套 `tsc --noEmit`、`node --check client.js`、`audit --check` 21/21、`sync-dashboard --check` 通过；`bench/video-0.3.13.json` / `interaction-0.3.13.json` / `results-load-0.3.13.json` / `package-stats-0.3.13.json` / `audit-0.3.13.json` / `dashboard-data-0.3.13.json` 均为真实产物；demo 输出不变（填充缺失 1、截断异常 1、样本数 30）。Python 核心保持 1.0.4、只读复述/审计/不改数；旧入口/旧 tag/0.3.4–0.3.12 功能不回退。合并 main 后立即发布 npm 0.3.13 并同步社区条目。

## 0.3.12 — 2026-12-26

- **只修「数据面板」视频留白：16:9 适配盒从 90% 改为满幅铺满面板主区域**：0.3.11 的 `.dsh-sd-video-fit` 仍为 `width: min(90cqw, 160cqh); height: min(90cqh, 50.625cqw)`，`@supports not (width: 1cqw)` 回退为 `inset: 5%; width: 90%; height: 90%`，导致 1440×900 舞台 `280,76 1153×652` 中视频只有 `338,110 1038×584`（左右各空约 58px、上下各空约 34px），真实桌面 1941×1243 窗口里像小框悬在中间。0.3.12 只改适配盒与回退：`width: min(100cqw, 177.778cqh); height: min(100cqh, 56.25cqw); max-width: 100%; max-height: 100%; aspect-ratio: 16 / 9`，回退 `inset: 0; width: 100%; height: 100%`；保留单层 `<video>`、`object-fit: contain`、两条 `linear-gradient` + `mask-composite: intersect`、羽化 `18px` / `clamp(10px, 2.6cqmin, 24px)`、主题 token 背景、无 ambient/暗角/光斑/硬框/圆角/按钮、仅视频缺失时 fallback、0.3.7 layout-lock。其余功能代码未动。
- **真实 UAT（隔离 `DSH_HOME=tmp/dsh-home-036`，DSH 0.3.0-rc.5 web :3082，Chrome headless CDP）**：桌面 1440×900@1.5 浅色 `mountMs=67`、`videoReadyMs=226`、`playing`、`videos=1`、`buttons=0`、`objectFit=contain`；stage `280,76 1153×652`，**fit=video `280,78 1153×649`**（左右 0px、上下各 2px，宽 100% / 高 99.54%，0.3.11 为 1038×584），pageBg=bodyBg=`rgb(255,255,255)`，mask 两条 linear-gradient、羽化 **16.952px**、`maskComposite=intersect`、`fallbackPresent=false/orbCount=0/gridPresent=false`，**26/26 检查 true**；深色 **17/17**（rgb(21,21,23)、同几何）；浅色 **17/17**；移动端 390×844@2 **17/17**（stage `0,76 383×596`，fit/video `0,266 383×215`，左右 0px、宽 100%（0.3.11 为 345px），竖屏完整 16:9 上下 191px 属必然，羽化 10px、无横向溢出）；任务面板展开 viewArea `652→512`、composerSeat `172→312`、taskPanel `36→176`，page/stage/fit/video 四矩形全不变、`elementFromPoint(854,600)` 命中任务面板进度条；媒体 404 → `fallback`、无 video/stage、`fallbackPresent=true`、orbs=3、grid=true、buttons=0、health 404（测试后恢复）。
- **真实桌面 DSH（Electron 44.11.5）+ 既有功能回归**：0.3.12 构建部署到真实 profile 并重启后，主窗 PID 31852 / hwnd 3736928（物理 `309,149 1941×1243`@150%），点「数据面板」坐标 `(990,290)` → 服务 PID 17220 / port 58613（health `version=0.3.12 / mediaAvailable=true`）+ 原生窗 PID 29588（hwnd 1181030，1800×1200@150%，firstPaintMs 292 / navToReadyMs 288.63）；真实 1941×1243 截图为满幅清晰视频，左右 0 大空隙、仅最外缘窄羽化融入深色底（无宽黑边/暗角/灰晕/放大光斑/硬框/双层框、无按钮）；真实浮窗 v0.3.12 6 KPI / 12 卡 / 60 项详情打开并固定，snapshot 含完整 sample series；最小化主窗后浮窗仍可见存活。隔离 WebView2 详情浏览器 12/12、浅色 6/6。
- **真实对比**：浮窗交互 `bench/interaction-0.3.12.json` 冷导航 44→39 ms、DOM 1298 不变、12 卡 / 60 项 / 6 KPI / charts 不变、筛选 0.8 / 固定 2.4 / 搜索 0.4 / 排序 0.6 / 主题 0.1 / 离线基准折叠 1.4 / 键盘 8.7 / 恢复详情 3.5 / refresh 7.9 ms、0 错误；加载 A/B 15 进程交错中位 `bench/results-load-0.3.12.json`（0.3.11 最终包 vs 0.3.12 包）：import 49.30→48.92 ms、create 3.41→3.29 ms、堆增量 3,247,616→3,242,744 B、RSS 6,070,272→6,090,752 B，导出 74 / 工具 4 不变；包体 40 文件约 11.33 MB（`bench/package-stats-0.3.12.json`，PNG 8,151,532 B，无新增依赖，仍仅 `yaml@2.9.1`）。
- **测试与兼容**：TS **255/255**（7 文件）、Python **96/96**、三套 `tsc --noEmit`、`node --check client.js`、`audit --check` 15/15、`sync-dashboard --check` 通过；`bench/video-0.3.12.json` / `interaction-0.3.12.json` / `results-load-0.3.12.json` / `package-stats-0.3.12.json` / `audit-0.3.12.json` / `dashboard-data-0.3.12.json` 均为真实产物。Python 核心 1.0.4、默认清洗语义、旧入口/旧 tag/demo 输出（填充缺失 1、截断异常 1、样本数 30）不变；只读审计、不自动改数；0.3.4–0.3.11 功能不回退。合并 main 后立即发布 npm 0.3.12 并同步社区条目。

## 0.3.11 — 2026-12-26

- **只收窄「数据面板」视频边缘羽化范围**：0.3.10 的单层清晰 16:9 视频 + 四边 linear-gradient 渐隐方向正确，但 `--dsh-sd-video-feather` 为 `42px` / `clamp(20px, 6.5cqmin, 64px)`（1440×900 实测 42.38px、移动端 24.895px），形成过宽黑/白/灰晕边并挤小清晰画面。0.3.11 只改 `.dsh-sd-video-fit` 的羽化参数为 `18px` / `clamp(10px, 2.6cqmin, 24px)`；其余视频 CSS/逻辑、fallback 条件、layout-lock 与全部浮窗/详情功能未动。
- **真实 UAT（隔离 `DSH_HOME=tmp/dsh-home-036`，DSH 0.3.0-rc.5 web :3082，Chrome headless CDP）**：桌面 1440×900@1.5 浅色 `mountMs=64`、`videoReadyMs=858`、`playing`、`videos=1`、`buttons=0`；page=stage `280,76 1153×652`，fit=video `338,110 1038×584`，pageBg=bodyBg=token=`rgb(255,255,255)`，mask 两条 linear-gradient、羽化 **16.952px**（0.3.10 42.38px）、`maskComposite=intersect`，`fallbackPresent=false/orbCount=0/gridPresent=false`，**25/25 检查 true**；深色 `10/177`、`rgb(21,21,23)`、16.952px、**16/16**；浅色 `11/177`、**16/16**；移动端 390×844@2 `2/2`、stage `0,76 383×596`、fit `19,277 345×194`、羽化 **10px**、**16/16**；任务面板展开 viewArea `652→512`、composerSeat `172→312`、taskPanel `36→176`，page/stage/fit/video 四矩形全不变、`elementFromPoint(854,600)` 命中任务面板进度条；媒体 404 → `fallback`、无 video/stage、`fallbackPresent=true`、orbs=3、grid=true、buttons=0、health 404（测试后恢复）。
- **真实桌面 DSH（Electron 44.11.5）+ 既有功能回归**：0.3.11 最终构建部署到真实 profile 并重启后点「数据面板」→ 服务 pid 22712 / port 54319（health `version=0.3.11 / mediaAvailable=true`）+ 原生窗 pid 31556（hwnd 4195566，1800×1200@150%，firstPaintMs 192 / navToReadyMs 187.87）；真实深色页面 1941×1243 为单层清晰视频、仅最外缘窄羽化融入纯深色底（无宽黑边/暗角/灰白晕边/放大光斑/硬边/双层框、无按钮）；真实浮窗 v0.3.11 6 KPI / 12 卡 / 60 项详情打开并固定，snapshot 含完整 sample series；最小化主窗后浮窗仍可见存活。隔离 WebView2 详情浏览器 12/12、浅色 6/6。
- **真实对比**：浮窗交互 `bench/interaction-0.3.11.json` 冷导航 45→44 ms、DOM 1298 不变、12 卡 / 60 项 / 6 KPI / charts 不变、筛选 1.1 / 固定 2.5 / 搜索 0.3 / 排序 0.6 / 主题 0.0 / 键盘 9.5 / 恢复详情 4.1 / refresh 6.4 ms（±1 ms 级波动，浮窗 JS/DOM 未改）、0 错误；加载 A/B 15 进程交错中位 `bench/results-load-0.3.11.json`（0.3.10 最终包 vs 0.3.11 包）：import 45.05→45.25 ms、create 3.66→3.64 ms、堆增量 3,243,944→3,228,760 B、RSS 6,225,920→6,283,264 B，导出 74 / 工具 4 不变；包体 40 文件约 11.1 MB（`bench/package-stats-0.3.11.json`，无新增依赖，仍仅 `yaml@2.9.1`）。
- **测试与兼容**：TS **255/255**（7 文件）、Python **96/96**、三套 `tsc --noEmit`、`node --check client.js`、`audit --check` 15/15、`sync-dashboard --check` 通过；`bench/video-0.3.11.json` / `interaction-0.3.11.json` / `results-load-0.3.11.json` / `package-stats-0.3.11.json` / `audit-0.3.11.json` / `dashboard-data-0.3.11.json` 均为真实产物。Python 核心 1.0.4、默认清洗语义、旧入口/旧 tag/demo 输出（填充缺失 1、截断异常 1、样本数 30）不变；只读审计、不自动改数；0.3.4–0.3.10 功能不回退。合并 main 后立即发布 npm 0.3.11 并同步社区条目。

## 0.3.10 — 2026-12-26

- **只修「数据面板」视频外观：单层清晰视频 + 四条边线性渐隐到面板背景色**：根因是 0.3.9 的页底为 `color-mix(in srgb, black 88%, bg-base)`（浅色主题也呈深炭色，形成宽黑框），并叠加第二个放大模糊的 `video.dsh-sd-video-ambient`、`.dsh-sd-video-stage::after` 径向/纵向暗角、`radial-gradient` 前景羽化、37.8px 圆角前景框；同时 `DashboardVideoView` 在视频播放时仍始终渲染 `.dsh-sd-video-fallback`（3 orbs + 网格）垫在舞台后面，透过羽化边缘显现成网格/光斑。修复：`.dsh-sd-video-page` 背景改为 `var(--dsw-alias-bg-base, Canvas)`；删除 ambient CSS 与 `<video>`、stage `::after`、radial mask、blur 滤镜与圆角框；单层 `.dsh-sd-video`（`object-fit:contain`、16:9、居中、无背景/边框/阴影）使用两条 `linear-gradient` 遮罩（`to right` + `to bottom`：`transparent 0 → black feather → black calc(100% - feather) → transparent 100%`，`mask-composite: intersect`，`mask-repeat: no-repeat`，`feather` 默认 42px / `clamp(20px, 6.5cqmin, 64px)`）；`.dsh-sd-video-fallback` 仅在 `videoSrc` 为空（命令失败/媒体 404/解码失败）时渲染；0.3.7 layout-lock 保持不变。其余功能代码未动。
- **真实 UAT（隔离 `DSH_HOME=tmp/dsh-home-036`，DSH 0.3.0-rc.5 web :3082，Chrome headless CDP）**：桌面 1440×900@1.5 浅色 `mountMs=67`、`videoReadyMs=530`、`playing`、`readyState=4`、`videos=1`、`buttons=0`；page=stage `280,76 1153×652`，fit=video `338,110 1038×584`，pageBg=bodyBg=token=`rgb(255,255,255)`，mask 两条 linear-gradient（羽化 42.38px）、`maskComposite=intersect`，`fallbackPresent=false/orbCount=0/gridPresent=false`，**24/24 检查 true**；深色 `mountMs=9/videoReadyMs=183`、`rgb(21,21,23)`、15/15；浅色 `12/187`、15/15；移动端 390×844@2 `1/2`、stage `0,76 383×596`、fit `19,277 345×194`、羽化 24.895px、15/15；任务面板展开 viewArea `652→512`、composerSeat `172→312`、taskPanel `36→176`，page/stage/fit/video 矩形全不变、`elementFromPoint(854,600)` 命中任务面板进度条；媒体 404 → `fallback`、无 video/stage、`fallbackPresent=true`、orbs=3、grid=true、buttons=0、health 404（测试后恢复）。
- **真实桌面 DSH（Electron 44.11.5）+ 既有功能回归**：本地 0.3.10 构建部署到真实 profile 并重启后点「数据面板」→ 服务 pid 5732 / port 52498（health `version=0.3.10 / mediaAvailable=true`）+ 原生窗 pid 17228（hwnd 3539956，1800×1200@150%，firstPaintMs 201 / navToReadyMs 194.83）；真实深色页面 1941×1243 为单层清晰视频、四边自然渐隐到纯深色背景（无黑框/暗角/网格/光斑/硬边/双层框、无按钮）；浮窗 v0.3.10 12 卡 / 6 KPI / 60 项详情打开；最小化主窗后浮窗仍可见存活。隔离 WebView2 详情浏览器 12/12、浅色 6/6。
- **真实对比**：浮窗交互 `bench/interaction-0.3.10.json` 冷导航 45 ms（0.3.9 44 ms，+1 ms 属波动）、DOM 1298 不变、12 卡 / 60 项 / 6 KPI / charts 不变、筛选 1.1 / 固定 2.5 / 搜索 0.5 / 排序 0.7 / 主题 0.1 / 键盘 9.3 / 恢复详情 4.6 / refresh 5.7 ms、0 错误；加载 A/B 15 进程交错中位 `bench/results-load-0.3.10.json`（0.3.9 最终包 vs 0.3.10 包）：import 47.05→46.96 ms、create 3.85→3.75 ms、堆增量 3,260,680→3,246,288 B、RSS 6,213,632→6,230,016 B，导出 74 / 工具 4 不变；包体 40 文件约 11.68 MB（`bench/package-stats-0.3.10.json`，PNG 8,536,609 B，无新增依赖，仍仅 `yaml@2.9.1`）；`lib/index.js` 150,949 B、`floating-server.js` 41,733 B、`floating-app.js` 81,319 B、`floating-app.css` 66,814 B、`client.js` 71,526 B。
- **测试与兼容**：TS **255/255**（7 文件）、Python **96/96**、三套 `tsc --noEmit`、`node --check client.js`、`audit --check` 15/15、`sync-dashboard --check` 通过；`bench/video-0.3.10.json` / `interaction-0.3.10.json` / `results-load-0.3.10.json` / `package-stats-0.3.10.json` / `audit-0.3.10.json` / `dashboard-data-0.3.10.json` 均为真实产物。Python 核心 1.0.4、默认清洗语义、旧入口/旧 tag/demo 输出（填充缺失 1、截断异常 1、样本数 30）不变；只读审计、不自动改数；0.3.4–0.3.9 功能不回退。合并 main 后立即发布 npm 0.3.10 并同步社区条目。

## 0.3.9 — 2026-12-26

- **修复「数据面板」清晰前景视频完全消失、只剩一团模糊色块**：根因为原生窗单实例互斥锁 `Local\SciDataFloatingWindowHost_SingleInstance` 是会话级全局常量；同机另一 DSH profile（隔离 0.3.8 测试浮窗 pid 13372）持锁时，真实桌面 profile 的新原生窗进程以退出码 0 静默退出（不写状态/日志），host 超时返回 `ok:false`，而 `client.js` 的 `if (ok && status.url)` 丢弃了仍健康的回环地址，回退到 3-orbs + grid 的纯 CSS 模糊背景。已在真实桌面 Electron 44.11.5 复现（`tmp/uat-039/rootcause-before-fallback.png`）。修复：① `floating/window/SciDataFloatingWindow.cs` 新增 `InstanceKey(parsed.StatePath)`（规范化状态路径 FNV-1a 32 位哈希），mutex 改为 `Local\SciDataFloatingWindowHost_<hash8>`，不同 profile 不再互锁、同 profile 仍单实例，C# 5 兼容；② `client.js` 只要解析到 `status.url` 就渲染清晰前景 + ambient 全幅模糊底，即使 `ok:false` 也不再退回模糊降级（真 404 媒体缺失仍优雅降级）。0.3.8 视频 CSS（无硬框、无脏边、径向羽化、全幅同源氛围底、任务面板叠加时几何不变）逐字未改；其他功能代码未动，仅版本/测试/元数据更新。
- **真机验证**：真实桌面 DSH（Electron 44.11.5，真实 profile）部署 0.3.9 并重启后，自动停掉旧 0.3.8 server pid 10984，启动 0.3.9 server pid 16804 / port 64844 与原生窗 pid 28712（hwnd 166266834，1800×1200@150%，firstPaintMs 265 / navToReadyMs 260.54）；真实深色「数据面板」清晰前景完整显示、全幅模糊氛围底 + 径向羽化融合。隔离 0.3.9 原生窗 pid 29988 同时存活，证明 profile 级单实例锁生效。隔离 DSH Web 0.3.9 UAT：**21/21** 检查（page=stage `280,76 1153×652`、fit/video `338,110 1038×584`、mask 径向渐变、buttons=0、任务面板展开 viewArea 652→512 而视频几何全不变、点击穿透任务面板）；浅色 8/178 ms；移动端 2/3 ms、`0,76 383×596`、fit `19,277 345×194`；隔离媒体移走 404 → `fallback`、3 orbs、grid、buttons=0。WebView2 回归：详情浏览器 12/12、浅色 6/6，v0.3.9 原生窗截图 1800×1200。
- **真实性能 / 内存 / 包体（0.3.8 → 0.3.9）**：浮窗交互（`bench/interaction-0.3.9.json`，7 轮中位、1200×800@1.5、真实 0.3.9 服务，测量时最小化真实窗与隔离窗）冷导航 **44 ms**（0.3.8 43 ms，+1 ms 波动；首轮在高负载可见窗下 57 ms，按同口径复测）、**DOM 1298 不变**、12 卡 / 60 项 / 6 KPI / charts 不变、筛选 1.0 ms、固定 2.8 ms、搜索 0.4 ms、排序 0.6 ms、主题 0.1 ms、键盘 9.3 ms、恢复详情 4.6 ms、refresh 7.6 ms、0 错误。加载/内存（`bench/results-load-0.3.9.json`，0.3.8 最终包 vs 0.3.9 包，15 进程交错 A/B 中位）：import **46.86 → 45.08 ms**（−1.78 ms / −3.8%）、create **3.72 → 3.49 ms**（−0.23 ms）、import 堆增量 **3,240,384 → 3,243,936 B**（+3.5 KB）、RSS 增量 **6,254,592 → 6,176,768 B**（−77.8 KB）；导出 74 / 工具 4 不变。包体 **40 文件、约 10.68 MB**（`bench/package-stats-0.3.9.json`；重拍 9 张真实截图后 PNG 7,505,663 B；无新增运行时依赖，仍仅 `yaml@2.9.1`）；`client.js` 72,339 B、`floating-server.js` 41,683 B、`lib/index.js` 150,898 B。
- **测试与兼容**：TS **255/255**（7 文件；client 34、floating 38）、Python **96/96**、三套 `tsc --noEmit` 全绿、`node --check client.js`、`audit --check` **15/15**、`sync-dashboard --check` 通过；`bench/video-0.3.9.json`、`interaction-0.3.9.json`、`results-load-0.3.9.json`、`package-stats-0.3.9.json`、`audit-0.3.9.json`、`dashboard-data-0.3.9.json` 均为真实产物。Python 核心保持 **1.0.4**、默认清洗语义与旧入口/旧 tag/demo 输出（填充缺失 1、截断异常 1、样本数 30）不变；只读审计、不自动改数；0.3.4–0.3.8 浮窗/详情浏览器/生命周期功能不回退。合并 main 后立即发布 npm 0.3.9 并同步 awesome-dsh-plugin#25119 / 社区索引。

## 0.3.8 — 2026-12-26

- **只改「数据面板」视频边缘展示：全幅同源模糊氛围底 + 清晰前景径向羽化融合**：`client.js` 删除 0.3.7 的暗色圆角镜头框、`fit` 背景/阴影/1px 白色描边与左右暗条；`.dsh-sd-video-page` padding 归零、背景 `color-mix(in srgb, black 88%, var(--dsw-alias-bg-base, Canvas))`；`.dsh-sd-video-stage` 全幅透明、`border-radius:0`、`box-shadow:none`；`video.dsh-sd-video-ambient` 为同源 `aria-hidden` 副本（`inset:-16%`、132% 宽高、`object-fit:cover`、`filter: blur(52px) saturate(1.22) contrast(1.06) brightness(.58)`、`opacity:1`、`transform:scale(1.04)`），放大铺满整面板作无缝氛围底；`stage::after` 只保留径向中心透明→边缘 `black 58%` + 纵向 `black 26%`→透明→`black 38%` 柔和暗角；前景 `.dsh-sd-video-fit` 居中 `min(90cqw,160cqh) × min(90cqh,50.625cqw)`、精确 16:9、无背景/无阴影/无描边、`overflow:visible`、radius `clamp(24px,4.2vmin,56px)`；`video.dsh-sd-video` 保持 `object-fit:contain` 并新增 `-webkit-mask-image` / `mask-image`：`radial-gradient(ellipse 50% 50% at 50% 50%, black 0%, black 58%, color-mix(in srgb, black 86%, transparent) 72%, color-mix(in srgb, black 42%, transparent) 88%, transparent 100%)`，清晰视频边缘自然融进背景，无接缝/无灰条/脏块/双层矩形。仍无任何按钮；缺失媒体仍走 3 orbs + grid 纯 CSS 降级；`visibilitychange`、`prefers-reduced-motion` 保留。
- **真实 DSH 视频 UAT（隔离 `DSH_HOME`，DSH 0.3.0-rc.5 web，Chrome headless CDP）**：桌面 1440×900@1.5 点「数据面板」→ `mountMs=76`、`videoReadyMs=238`、`playing`、`readyState=4`；page = stage = `280,76 1153×652`（全幅，stage radius 0 / shadow none / bg none），ambient `65,-46 1583×895` 覆盖整页，fit = video `338,110 1038×584`（16:9、radius 37.8px、bg none / shadow none），computed mask 为 radial-gradient，`buttons=0`、`videos=2`，**20/20 检查 true**（含 ambientCoversPage / foregroundFeatherMask / noHardFitBorder / noStageFrame / fullBleedStage / containFit / ambientCover / ambientBlurred）。任务面板展开后 viewArea `652→512`、composerSeat `172→312`、taskPanel 176px，而 page/stage/fit/video 几何完全不变，`elementFromPoint(854,600)` 命中任务面板进度条。浅色 10/186 ms；移动端 390×844@2 2/2 ms，page `0,76 383×596`、fit `19,277 345×194`（radius 24px）居中无溢出；媒体临时移走 → 404 → `fallback`、`hasVideo=false`、`ambient=false`、`orbs=3`、`grid=true`、`buttons=0`、health `0.3.8 / mediaAvailable=false / 404`。
- **既有功能复测（未改代码）**：真实原生 WebView2（CDP 9333）详情浏览器默认显示、12 卡 / 6 KPI / 60 项 / 1318 DOM、真实指针点 × → 右侧「逐项详情 60」胶囊 → 点击重开保留 pinned「指标分布 · cost_ms」与 258 字符详情、`i` 键、旧 prefs 重载仍打开，**12/12**；浅色 **6/6**；Win32 PrintWindow 1800×1200 真实截图 v0.3.8 / Python 1.0.4。
- **真实性能 / 内存 / 包体（0.3.7 → 0.3.8）**：浮窗交互 7 轮中位（live 0.3.8 回环服务）冷导航 **43 ms**（0.3.7 42 ms，+1 ms 属波动）、**DOM 1298 不变**、12 卡 / 60 项 / 6 KPI / charts 不变、筛选 0.9 ms、固定 2.2 ms、排序 0.7 ms、搜索 0.3 ms、键盘 9.6 ms、恢复详情 4.5 ms、refresh 6.0 ms、0 错误；加载/内存交错 A/B 15 进程中位（0.3.7 最终包 vs 0.3.8 包）：import **43.31 → 43.62 ms**（+0.31 ms）、create **3.55 → 3.61 ms**（+0.06 ms）、import 堆增量 **3,249,032 → 3,239,736 B**（−9.1 KB）、RSS 增量 **6,000,640 → 6,041,600 B**（+40.0 KB / +0.7%，属分配波动），导出 74 / 工具 4 不变。包体 40 文件、约 **10.32 MB**（精确字节见 `bench/package-stats-0.3.8.json`；PNG 由 7,795,097 B 降为 7,153,110 B，无新增运行时依赖，仍仅 `yaml@2.9.1`）；`lib/index.js` 150,858 B、`floating-server.js` 41,643 B、`floating-app.js` 81,317 B、`floating-app.css` 66,814 B、`client.js` 71,636 B。
- **测试与兼容**：TS **254/254**（7 文件；client 33、floating 38）、Python **96/96**（32.9 s）、三套 `tsc --noEmit` 全绿、`node --check client.js`、`audit --check` **15/15**、`sync-dashboard --check` 通过；`bench/video-0.3.8.json`、`interaction-0.3.8.json`、`results-load-0.3.8.json`、`package-stats-0.3.8.json`、`audit-0.3.8.json`、`dashboard-data-0.3.8.json` 均为真实产物。Python 核心保持 **1.0.4**、默认清洗语义与旧入口/旧 tag/demo 输出（填充缺失 1、截断异常 1、样本数 30）不变；只读审计、不自动改数；0.3.4–0.3.7 浮窗/详情浏览器/生命周期功能不回退。合并 main 后立即发布 npm 0.3.8 并同步 awesome-dsh-plugin#25119 / 社区索引。

## 0.3.7 — 2026-12-26

- **重做「数据面板」视频外观（中性暗色圆角镜头框 + 同源放大模糊环境层 + 平滑暗角渐变）**：`client.js` 删除 0.3.6 的彩色 radial 光晕、彩色羽化 `::after` 与前景视频 mask；改为中性暗色圆角 `.dsh-sd-video-stage`（`color-mix(in srgb, black 84%, bg-base)`，radius `clamp(20px,2.6vmin,34px)`）+ 同源 `video.dsh-sd-video-ambient`（`aria-hidden`，`inset:-18%`、136% 宽高、`object-fit:cover`、`filter: blur(48px) saturate(.9) brightness(.56)`、`opacity:.82`）+ 前景 `object-fit:contain` 视频（无 mask，radius `clamp(12px,2vmin,24px)`、柔和阴影 + 1px 白 14% 描边）；stage `::after` 仅保留平滑中性暗角（左右 black 42% 在 6%/94% 淡出 + 径向 black 40% + 纵向 black 14%→34%）。真实 DSH 截图不再出现彩色脏边/糊边；仍无任何按钮（`buttons=0`），缺失媒体仍走 3 orbs + grid 降级，`prefers-reduced-motion` 与 `visibilitychange` 同时作用于主视频与环境层。
- **固定视频区尺寸与位置（任务面板展开不缩小/不变形/不改剖面）**：`DashboardVideoView` 增加 `pageRef` + layout-lock `useEffect`，向上找到第一个 `display!=='contents'` 且有宽度的祖先（真实 DSH `.an3WzG_viewArea`）测 rect 后给 page 写内联 `position:fixed; left/top/width/height; minHeight:0; boxSizing:border-box; zIndex:0` 与 `data-layout-lock="${w}x${h}"`；`window.resize` 重算，`ResizeObserver` 仅 left/top/width 变化重算、忽略高度变化。真实 DSH 1440×900@1.5：任务面板展开后 page `280,76 1153×652`、stage `296,92 1121×620`、fit/video `306,92 1102×620` 全部不变；viewArea 652→512、composerSeat 172→312、任务面板 176px 叠加在上层（`elementFromPoint(854,600)` 命中任务面板进度条），18/18 检查通过。
- **修复右侧「逐项详情浏览器」真实界面不显示 + 旧 0.3.6 运行时自动替换**：根因是真实 profile 旧 0.3.6 运行时被旧回环服务复用（之前只查 `health.ok`），真实原生窗加载旧 JS。`src/floating/host.ts` 新增 `serverVersionMatches()` 严格版本相等才复用；否则 `stopStaleFloatingRuntime`：kill 旧窗口 pid tree（≤1.2 s）→ POST `/api/shutdown`（失败则 kill）→ 等 ≤2.2 s → 旧 pid 已死时删除旧 `server.json`/`window-state.json`/`show.request` → 启动 0.3.7 新服务与窗口。`src/floating/app.ts` 的 `loadPrefs()` 不再读取持久化 `inspectorOpen`、`savePrefs()` 不再写它，启动/恢复默认打开详情（旧值 `inspectorOpen:false` 仍打开）；关闭 × 后右侧出现「逐项详情 60」恢复胶囊，点击或按 `i` 重开并保留固定项/筛选/搜索。真实验证：旧 0.3.6 服务 pid 21120 / port 56395 + 旧窗 pid 22460 在重启 0.3.7 DSH web 点标签后被替换为 0.3.7 server 9692 / port 52625 / window 15200，旧进程均退出。
- **真实原生 WebView2 UAT（最终 60 项数据）**：初始 12 卡 / 6 KPI / 60 项 / 1318 DOM，详情浏览器 `display:flex`、rect `x854 y42 336×722`、closeBtn 28×28 `aria-expanded=true`；真实指针固定「指标分布 · cost_ms」（258 字符）→ 指针点击 × → `is-inspector-closed=true`、inspector `display:none`、`aria-hidden=true`、DOM 1324、右侧 `.insp-reopen` 30×124 文本「逐项详情 60」、content padding-right 36px → 指针点击恢复胶囊 → `display:flex`、DOM 回 1318、固定项与 258 字符详情逐字保留（脚本含等待 425 ms）；`i` 键切换；写入旧 prefs `inspectorOpen:false` 重载仍默认打开；12/12 检查全 true。浅色（body `rgb(238,241,247)`）关闭→恢复→保留固定项→恢复深色 6/6 全 true。Win32 DPI-aware PrintWindow 真实截图 1800×1200：12 卡 / 6 KPI / 60 项、双折线图完整、pinned `指标分布 · cost_ms`。
- **真实 DSH Web 视频 UAT（隔离 `DSH_HOME`，DSH 0.3.0-rc.5 web，Chrome headless CDP）**：桌面 1440×900@1.5 `mountMs=65`、`videoReadyMs=380`、`playing`、`readyState=4`、`objectFit=contain`、`videoMask=none`、`buttons=0`、`videos=2`、`layoutLock=1153x652`、stage radius 23.4px / fit radius 18px、ambient `blur(48px) saturate(0.9) brightness(0.56)`；浅色 9/175；移动端 390×844@2 `mountMs=1`、`videoReadyMs=1`、视频 `363×204` 在 `363×576` 圆角舞台内；媒体缺失 `fallback`（`hasVideo=false`、`ambient=false`、`orbs=3`、`grid=true`、`buttons=0`、`health.mediaStatus=404`）；停掉 DSH web 1.6 s 后浮窗/服务仍存活（server pid 12380 / window pid 13048、health 0.3.7），重启 DSH web 再点标签复用同一 server/window/port 60536。
- **真实性能 / 内存 / 包体（0.3.6 → 0.3.7）**：浮窗交互（Chrome headless/CDP 7 轮中位、1200×800@1.5、真实 0.3.7 回环服务）：冷导航 → 12 卡 **42 ms**（0.3.6 同脚本 178 ms），**DOM 1298 不变**、12 卡 / 60 项 / 6 KPI 不变（2 张实时双折线图，折叠离线基准内另 2 张），筛选 1 ms、固定 2.5 ms、排序 0.7 ms、搜索 0.3 ms、键盘 9 ms、恢复详情 4.1 ms、`POST /api/refresh` 7.9 ms、0 错误。加载/内存交错 A/B（15 个新 Node 进程中位）：import **38.21 → 38.03 ms**（−0.18 ms）、create **3.29 → 3.31 ms**（+0.02 ms）、import 堆增量 **3,230,296 → 3,206,792 B**（−23.5 KB）、import RSS 增量 **6,098,944 → 6,062,080 B**（−36.9 KB）；导出 74 / 工具 4 不变。包体 **40 文件、约 10.96 MB（精确 10,959,907 B）**（0.3.6 39 文件 / 10,395,392 B；新增 `screenshot-21-task-overlay.png` 并重拍真实截图；无新增运行时依赖，仍仅 `yaml@2.9.1`）。
- **测试与兼容**：TS **254/254**（7 文件；client 33、floating 38）、Python **96/96**、三套 `tsc --noEmit` 全绿、`node --check client.js`、`audit --check` 15/15、`sync-dashboard --check` 通过；`bench/video-0.3.7.json`、`interaction-0.3.7.json`、`results-load-0.3.7.json`、`package-stats-0.3.7.json`、`audit-0.3.7.json`、`dashboard-data-0.3.7.json` 全部为真实产物。Python 核心保持 1.0.4、默认清洗语义与 demo 输出（填充缺失 1、截断异常 1、样本数 30）不变；只读审计、不自动改数。合并 main 后立即发布 npm 0.3.7 并同步 awesome-dsh-plugin#25119 / 社区索引。

## 0.3.6 — 2026-12-25

- **数据面板背景视频完整显示 + 圆角羽化**：`client.js` 的 `DashboardVideoView` 不再以 `object-fit: cover` 裁切视频；新增 `.dsh-sd-video-stage`（圆角 `clamp(18px,2.8vmin,34px)`、`container-type:size`、径向渐变背景 + 外发光/内描边、`::before` `filter: blur(38px)` 暖彩/蓝绿光晕）与 `.dsh-sd-video-fit`（`min(100cqw,177.7778cqh) × min(100cqh,56.25cqw)` 精确保持 16:9 居中、圆角 `clamp(12px,2.2vmin,24px)`、`::after` 径向透明→彩边羽化叠层 + 内阴影）；`<video>` 改为 `object-fit: contain` 并加 `mask-image: radial-gradient(ellipse 100% 100% at 50% 50%, black 82%, transparent 100%)` 羽化边缘。保留 `@supports not (width:1cqw)` 回退与 `prefers-reduced-motion`；仍无任何按钮，视频缺失仍走原 3 orbs + grid 降级且不渲染 stage。被否决方案：`.fit::after` + `backdrop-filter: blur(13px)` 在真实 Chrome 截图中把整段视频糊掉，已删除并重做。
- **修复右侧「逐项详情浏览器」× 关闭后无法恢复**：`src/floating/app.ts` 增加 `chevronLeft` 图标、`renderInspectorReopen()`（仅 `inspectorOpen===false` 时动态创建右侧竖排 `.insp-reopen` 胶囊 tab：30×125、文字「逐项详情」+ 数量 badge `60`、hover/focus 加宽到 38px，打开时移除，因此首屏 DOM 仍为 1298）、`toggleInspector()` 统一保存偏好/切换 class/同步 `#sd-inspector aria-hidden`/恢复焦点、头部 × 的 `aria-expanded`/`aria-controls` 与「i 收起/展开」提示，支持 `i`/`I` 键盘切换；`app.css` 新增 `.insp-reopen` 与关闭态 `.content` 右侧 36px 预留。关闭后固定项、筛选与搜索状态保留，重开完整恢复。
- **真实 UAT（隔离 `DSH_HOME`，DSH 0.3.0-rc.5 web，Chrome headless CDP，最终 0.3.6 tarball）**：视频页桌面 `mountMs=62` / `videoReadyMs=394`、`playing`、fit/video `1153×649`（aspect 1.778）位于 `1153×652` 圆角 stage 内、`objectFit=contain`、mask 径向 82%、9/9 布局检查通过、`buttons=0`、旧 DOM 0；浅色 `mountMs=9` / `videoReadyMs=172`；移动端 `383×215` 完整居中、`mountMs=2` / `videoReadyMs=2`；媒体缺失 `fallback`（`hasVideo=false`、`orbs=3`、`grid=true`、404）；同一次点击拉起原生浮窗 pid 25540 / hwnd 919756 / 1800×1200 / `firstPaintMs=2231` / `health.version=0.3.6`；`WM_CLOSE` 托盘隐藏→再次点击标签恢复（同 pid 25540、`hidden:false`）；详情浏览器关闭→右侧 `.insp-reopen` 出现（30×125、文本「逐项详情 60」）→点击恢复 **5.9 ms**、固定「列 · cost_ms」与 386 字符详情逐字一致、焦点回头部按钮、`statePreserved=true`；`i` 键与浅色主题关闭/恢复通过；0 错误。
- **真实性能 / 内存 / 包体**：浮窗交互 7 轮中位（Chrome headless/CDP 1200×800@1.5，真实 0.3.6 回环服务）：冷导航 **178 ms**（0.3.5 181 ms，−1.7% 属波动）、DOM **1298 不变**、12 卡 / 60 项 / 6 KPI，恢复 tab 点击 **4.6 ms**、`POST /api/refresh` **5.3 ms**、0 错误；加载/内存交错 A/B 15 进程中位（0.3.5 vs 0.3.6 包）：import **42.68 → 42.84 ms**、create **3.63 → 3.62 ms**、import 堆增量 **3.101 → 3.079 MB**、RSS 增量 **5.836 → 5.816 MB**；包体 **39 文件、约 10.40 MB**（精确字节见 `bench/package-stats-0.3.6.json`；0.3.5 为 37 文件 / 8,761,655 B，增量来自重拍视频页/浮窗截图与 2 张新增详情恢复截图；无新增运行时依赖）。
- **测试与兼容**：TS **253/253**（client 33、floating 37 等 7 文件）、Python **96/96**、三套 `tsc --noEmit` 全绿、`node --check client.js`、`audit --check` 15/15、`sync-dashboard --check` 通过；Python 核心保持 1.0.4、默认清洗语义与 demo 输出（填充缺失 1、截断异常 1、样本数 30）不变；只读审计、不自动改数。合并 main 后立即发布 npm 0.3.6 并更新 awesome-dsh-plugin#25119 / PR #26505。

## 0.3.5 — 2026-12-25

- **「数据面板」标签页 = 全屏循环视频页**：`client.js` 的 `conversation.view`（`scidata-dashboard`, order 20）现在挂载 `DashboardVideoView`：`<video class="dsh-sd-video">` 使用插件回环服务的 `/media/dashboard.mp4`，`autoPlay` / `loop` / `muted` / `playsInline` / `controls=false` / `preload=auto` / `tabIndex=-1`，`object-fit: cover` 铺满 DSH 会话内容区；页面内 **没有任何按钮/链接/输入控件**（实测 `buttons=0`）。内置视频为用户提供的 `chibi-girl-cozy-blue-bedroom.mp4`，原样复制到 `floating/media/dashboard-loop.mp4`（2,764,407 B，SHA-256 `ac8dd813…58361`，H.264 1920×1080、11.233 s、仅视频轨道），随 npm 包发布。视频不可用（媒体路由 404 / 解码错误）时自动切换到纯 CSS 动态降级背景（3 个 orb + 网格，无 `<video>` 元素，`data-video-state="fallback"`），不报错、不空白。按 `visibilitychange` 在页面隐藏时暂停解码、恢复可见时继续播放。
- **点击/打开标签直接唤起或恢复 0.3.4+ 系统级独立悬浮窗**：`DashboardVideoView` 挂载时调用会话命令 `/scidata-floating open`，用 `SCIDATA_FLOATING_RESULT` 解析回环地址并显示 `数据面板` 视频页；同时监听 `[data-conversation-tabs] [role="tab"]` 的捕获阶段 `click`/`pointerdown`（含当前已激活标签的再次点击，650 ms 节流 + in-flight 防重），每次点击「数据面板」都请求 host 打开或从托盘恢复独立悬浮窗；切走标签→切回会卸载并重新挂载视频页，同时保持浮窗运行。
- **清理 0.3.3 遗留内嵌面板**：删除 `DASHBOARD_DATA` 内嵌数据、旧 `DashboardWindow` / `Section` / `View` / 旧 `.dsh-sd-*` 样式、旧 locale 文案和 `plugins.detail.section` 内联摘要；旧 `.dsh-sd-layer` / `#dsh-scidata-dashboard-panel` / `.dsh-sd-section` / `.dsh-sd-kpi` / `button.dsh-sd-open` 在真实 DSH DOM 中实测全为 0。`client.js` 从 217,067 B 降至 **65,924 B（−151,143 B，约 −69.6%）**。
- **修复「× 关闭后无法恢复」**：原生窗 `floating/window/SciDataFloatingWindow.cs` 的 `WndProc` 在 `WM_CLOSE`（应用内 ×、Alt+F4、外部 `PostMessage`）时直接拦截并 `HideToTray()`：窗口隐藏到系统托盘（`hidden=true`、进程存活），首次弹出托盘气泡提示；托盘图标右键菜单提供「打开数据面板 / 退出数据面板」，左键/双击直接恢复。`window-state.json` 与 `/api/floating/status` 增加 `hidden` 字段；`host.openFloatingWindow` 检测到 `hidden` 时写 `show.request` token（最多等 1.5 s 轮询 `window-state.json` 直到 `hidden!==true`），原生窗 `showTimer`（220 ms）发现 token 变化后 `ShowWindow(SW_RESTORE)` + 置顶 + `SetForegroundWindow` + `PersistState` 并回写页面状态；日志实测 `WM_CLOSE -> hide to tray` → `hide-to-tray` → `show flag changed token=…` → `restore-from-tray reason=show-request`。
- **修复「叉掉整个数据面板后再次点击顶部「数据面板」标签无法重开」**：即使窗口已隐藏/退出或标签页已卸载，再次点击标签会经 `openFloatingForSession` 调 `/scidata-floating open`：隐藏则走 `show.request` 恢复；窗口进程不在或服务退出则由 host 重新 spawn 回环服务与原生窗；视频页始终重挂并回到 `playing`（真实 UAT：`hidden:true→false`、同一 pid 24316、切换「对话」再切回「数据面板」后 `videoState=playing`）。
- **回环媒体路由（Range/CORS）**：`src/floating/server.ts` 新增 `OPTIONS 204`、`/media/dashboard.mp4` 与 `/media/dashboard-loop.mp4`：只读流式 `video/mp4`、`accept-ranges: bytes`、`cache-control: public,max-age=3600`、CORS `*` 与 `cross-origin-resource-policy: cross-origin`，支持 `GET/HEAD/Range 206`、后缀范围、`416` 与缺失文件 JSON 404；`/api/health` 增加 `mediaAvailable`；`parseFloatingServerArgs`/host 启动参数新增 `--media <path>`（本地回环只读，不写数据）。
- **真实 UAT（隔离 DSH_HOME，DSH 0.3.0-rc.5 web，Chrome headless CDP）**：桌面 1440×900@1.5 点「数据面板」→ `mountMs=71`、`videoReadyMs=235`、视频页与 `<video>` 均精确铺满会话内容区 `1153×652 @ (280,76)`、`objectFit=cover`、`playing`、1920×1080、`readyState=4`、播放推进 2.16→2.87 s、`buttons=0`、旧 DOM=0；同一次点击经真实 host 拉起原生浮窗（pid 24316 / hwnd 1901966 / 1800×1200 / firstPaintMs 2278 / `mediaRange 206 bytes 0-1023/2764407` / `health.version=0.3.5 mediaAvailable=true`）；浅色主题（真实 UI 切换 `外观→浅色`，body `rgb(255,255,255)`）`mountMs=8`、`videoReadyMs=173`；移动端 390×844@2 经「更多会话视图」溢出菜单选「数据面板」→ 视频页 `383×596`、`mountMs=1`、`videoReadyMs=2`、`playing`、`buttons=0`；媒体缺失降级 → `fallback`、`hasVideo=false`、`orbs=3`、`grid=true`、`health.mediaAvailable=false`；关闭恢复 → `WM_CLOSE` 隐藏（`hidden=true, visible=false, alive=true`）→ 再次点击已激活「数据面板」标签 → `show.request` token 变化、`restored=true`、`hidden=false`、pid 不变；切换标签卸载/重挂后仍 `playing`，console/page/network error 全 0。
- **真实性能 / 内存 / 包体对比（`bench/*-0.3.5.json`）**：插件 vs 直接 Python CLI 9/9 一致（`results-0.3.5.json`）；本轮同机同时段测量热调用均值 **986.42 ms vs 964.84 ms**（+21.58 ms，+2.24%，与 0.3.4 的 +2.27% 相对开销一致；绝对耗时受宿主机负载影响，冷启动均值 1,509.80 ms）。加载/内存（同目录依赖解析，7 个新进程运行取中位）：0.3.4 → 0.3.5 import **39.61 → 40.35 ms**、create **3.30 → 3.47 ms**、import 堆增量 **3.093 → 3.087 MB**、import RSS 增量 **10.457 → 10.281 MB**（`results-load-0.3.5.json`；多次运行 ±3–5 ms 属同机波动，不据此声称提速）。浮窗交互 5 轮（真实回环服务、Chrome headless/CDP 1200×800@1.5）：冷导航 → 12 卡 **181 ms**，**1298 DOM / 12 卡 / 60 项 / 6 KPI**，筛选/固定/排序/主题亚毫秒，搜索 0.5 ms，`POST /api/refresh` **25.7 ms**，0 错误（`interaction-0.3.5.json`）；首轮测得 1342 DOM（相对 0.3.4 的 1315 节点 +2.1%，负向项）→ 详情列表状态点改由 CSS `li::before` 绘制（每项省 1 个 DOM 节点，视觉不变）后重测 1298 DOM（较 0.3.4 −17 节点 / −1.3%，同表面 0.3.4 → 0.3.5 对比）。真实原生窗（`floating-0.3.5.json`）：firstPaint **2,253 ms**、1800×1200@150%，工作集窗口 **46.9 MB** / 回环服务 **54.2 MB** / 6 个 WebView2 进程 **454.2 MB**，`SciDataFloatingWindow.exe` **27,136 B**（含托盘/恢复逻辑，0.3.4 为 23,040 B），WebView2 SDK DLL 947,280 B，`floating-server.js` **41,236 B**（+4,491 B，媒体路由与更新后的 dashboard 数据）、`floating-app.js` **79,931 B**、`floating-app.css` **65,229 B**（状态点 CSS 伪元素化）。
- **只读审计与架构**：`scripts/audit.mjs` 核对 **15** 个真实输入（新增 `video-0.3.5.json`、内置 mp4 等）；`scripts/sync-dashboard.mjs` 0.3.5 起只生成 `bench/dashboard-data-0.3.5.json`（不再向 `client.js` 写 `DASHBOARD_DATA`）。Python 核心保持 1.0.4 与原默认清洗语义，demo 输出仍为填充缺失 1、截断异常 1、样本数 30；旧入口/旧 tag 不变。
- **测试与打包**：TS **252/252**（7 个文件；client 33、floating 36）、Python **96/96**、`tsc -p tsconfig.json` / `tsconfig.floating.json` / `tsconfig.test.json` 全绿、`csc.exe` 编译原生窗通过、`audit --check` 15/15、`sync-dashboard --check` 通过；最终 tarball **37 文件、约 8.76 MB**（精确字节见 `bench/package-stats-0.3.5.json`；0.3.4 为 3,719,868 B / 36 文件：增量来自必需的 2,764,407 B 视频与 4 张新真实截图 3,181,183 B，移除 4 张旧 0.3.3 旧内嵌面板截图 882,353 B，`client.js` 减少 151,143 B）；PNG 资产 5,613,281 B，`lib/` JS 270,091 B（`lib/index.js` 148,924 B + `floating-server.js` 41,236 B + `floating-app.js` 79,931 B）+ `floating-app.css` 65,229 B，运行时依赖仍只有 `yaml@2.9.1`。npm 0.3.5 与 awesome-dsh-plugin 条目（PR #26505）在合并 main 后立即发布/更新。

## 0.3.4 — 2026-12-25

- **System-level floating window**: the live data panel is no longer confined to the DSH frame. A detached loopback-only Node server (`lib/floating-server.js`, bound to `127.0.0.1` on a random port, state in `server.json`) serves the standalone panel, and a native borderless WinForms/WebView2 window (`floating/window/SciDataFloatingWindow.cs`, built with the in-box C# 5 compiler, single-instance Mutex, DWM rounded corners, per-monitor DPI via `GetDpiForWindow`, WebView2 SDK 1.0.4443.33 in `floating/sdk/`) presents it. Drag anywhere on the desktop, 8-way resize (`WM_NCHITTEST`), dock (left/right/top/bottom/fill/center), maximize/restore, collapse to title bar, minimize, close, always-on-top toggle, and remembered bounds/topmost/collapsed state in `window-state.json`. Closing the in-tab panel or closing/minimizing the DSH main window leaves the detached server and window running.
- **Linked to the DSH tab**: new `scidata-floating open|status|refresh|close` host command (`recordInput:false`, result prefix `SCIDATA_FLOATING_RESULT`) and a 「系统浮窗」 button in the dashboard header (session-scoped, `data-act="system-float"`) that calls `/scidata-floating open` and shows a success/failure status pill. The in-tab panel remains read-only and both surfaces replay the same `scidata-audit/v1` live snapshot.
- **dsh-context-grade, and beyond**: 12-card 12-column grid with six compact read-only audit KPIs (rows retained 30/30, true missing filled 1 / 3.33%, outliers clipped 1, quality gates PASS 3/3, drift 4/4, run fingerprint), donut + legend + stacked composition bar (120 cells: 118 normal / 1 filled / 1 clipped), column × quality treemap (4 groups), numeric-column bubble circles (mean ± σ with min–max whiskers), dual line charts from real read-only sample rows (`value`: gradient area, missing/outlier markers, extrema labels; `cost_ms`: mean ± σ band, mean threshold with backing chip, end/extrema labels), row retention ring + fill/clip segmented bar, column profile, quality gates & drift, read-only stage timeline, performance & package card, 6-row version comparison, provenance (13/13) and a collapsed offline synthetic benchmark with PSI/accuracy charts. The 58-item inspector supports hover preview, click-to-pin, type filter, sort, search (`/`), keyboard navigation and Esc; dark (13 brighter hues + stronger contrast) and light themes; SSE refresh paused when hidden or collapsed.
- **Honest semantics & comparisons**: first-screen KPIs only show live read-only audit metrics; cleaning accuracy 58.1% / outlier F1 0.938 / drift F1 1.0 stay inside the clearly labelled `synthetic/offline` benchmark card. Cross-surface rows (v0.3.3 in-tab 16.5 ms / 316 nodes vs v0.3.4 floating 185 ms cold nav / 1342 nodes) are flagged 「新表面」 instead of showing a misleading percentage.
- **Real measurements (no synthetic data)**: plugin vs Python CLI 9/9 consistent, warm mean 622.87 ms vs 609.05 ms (+13.82 ms, +2.27%), cold 987.49 ms; load/memory vs frozen 0.3.3 (7 runs median): import 52.31 → 50.94 ms, create 3.36 → 3.44 ms, heap delta 2.893 → 3.037 MB (+0.144 MB, recorded as a small regression), RSS delta 5.547 → 5.844 MB; floating interaction (Chrome headless/CDP, 5 runs, real loopback server): cold nav → 12 cards 185 ms, 1342 DOM / 12 cards / 58 items, in-page filter/pin/sort/theme sub-ms, search 0.3 ms, `POST /api/refresh` 27.6 ms, zero console errors; real WebView2 window: nav → ready 2,338 ms at 1800×1200 @150%, working sets window 47 MB / server 54.1 MB / 6 WebView2 processes 455.2 MB; exe 23,040 B, SDK DLLs 947,280 B, bundles 36,745 / 79,947 / 64,853 B. `bench/floating-0.3.4.json`, `results-0.3.4.json`, `results-load-0.3.4.json`, `interaction-0.3.4.json`, `package-stats-0.3.4.json`, `audit-0.3.4.json` (13 files) are regenerated by `scripts/audit.mjs`, `scripts/sync-dashboard.mjs` and `scripts/sample-series.mjs` (series digest checked against `demo-audit.json`).
- **Environment note**: on this machine a tool-spawned window cannot override the Harness/DSH window layer (`SetWindowPos(HWND_TOPMOST)` returns True, `exStyle=0x50000`, yet the window is covered while the host is foreground); restoring/focusing makes it visible. Recorded as an environment constraint, not claimed as verified topmost coverage.
- **Verification & packaging**: TS 257/257 (7 files, incl. 34 floating + 40 client), Python 96/96, all three `tsc` projects clean, `audit --check` 13/13, `sync-dashboard --check` clean; tarball ≈ 3.72 MB / 36 files (`bench/package-stats-0.3.4.json`; 0.3.3 was 2,012,198 B / 24 files — delta from three WebView2 DLLs, the floating bundles and two new screenshots). Python core stays 1.0.4 with unchanged default cleaning semantics and demo output (filled 1, clipped 1, samples 30); runtime dependency remains `yaml@2.9.1` only. Published to npm and awesome-dsh-plugin (PR #26062 → 0.3.4) immediately after merging to main.

## 0.3.3 — 2026-12-24

- **Redesigned live data panel (appearance + UX)**: opening the native `数据面板` tab now lands directly on the complete live read-only audit view — no intermediate “打开完整面板” gate. The layout follows the DSH context-panel idiom and upgrades it: dense multi-card grid, dark theme with light-theme parity, rounded cards, compact KPIs, donut chart + legend, segmented progress bars / timeline, grouped statistics, collapsible + filterable lists, status-colour highlights and subtle hover/transition motion. All colours still resolve from DSH theme tokens (`--dsw-alias-*` / `color-mix` / `currentColor`), with `prefers-reduced-motion` fallbacks.
- **Honest metric semantics**: the first-screen live overview only shows read-only audit metrics of the *current* data — real missing rate (1 / 30 = 3.33%), filled cells (1), clipped outliers (1), retained rows (30 / 30), contract / quality / drift gates (OK / OK / OK → PASS) and the run fingerprint (`sha256:7b69cf34…`). Cleaning-recovery accuracy (58.1%), outlier F1 (0.938) and drift F1 (1.0) moved into a separate collapsible **离线合成基准评测 / Benchmark (synthetic/offline)** card that carries an explicit “离线 · synthetic / offline” badge and disclaimer banner, so offline benchmark results can never be mistaken for live automatic data edits.
- **Architecture pass (plugin side)**: the client is split into an event/state adapter layer (live audit snapshot ingestion, `EventSource`-free polling listener paused while hidden or collapsed, throttled/debounced refresh), a render layer (KPI/donut/timeline/segbar/list cards built from pure view-model helpers) and a lifecycle/cache layer (per-mount controller, memoised snapshot cache, observers and listeners disposed on unmount/close). New `src/scidata/audit.ts` mirrors the Python `scidata-audit/v1` schema in TypeScript for validation and parity tests.
- **Python core 1.0.4 (read-only audit architecture, cleaning semantics unchanged)**: new `scidata_pipeline.audit` module (`AUDIT_SCHEMA = "scidata-audit/v1"`, `build_audit`, `load_audit_files`, `format_audit_text`, `audit_gates`, grouped `summary.groups`); `build_validation_report` extracted into `scidata_pipeline.validation` (the old `cli._build_validation_report` alias is kept); new `scidata audit` subcommand (`--summary` / `--manifest` / `--validation` / `--contract` / `--json` / `--output`); default cleaning rules, CLI entry points and demo output (filled 1, clipped 1, samples 30) unchanged.
- **No performance regression**: opening the panel keeps a single mount path (no guide page → panel round-trip), live refresh is event-driven and paused when the panel is hidden or collapsed, list filtering re-renders only the affected cards. Real Chrome/CDP numbers versus 0.3.0 / 0.3.2 are recorded in `bench/interaction-0.3.3.json` and `BENCHMARKS.md`; no improvement was claimed where the measurement did not support it (the transform-based drag experiment was reverted after probing showed no measurable task-time gain).
- **Real verification**: TS **222/222** tests, Python **96/96** tests, `pnpm run audit` (11 files) and `sync-dashboard --check` green; plugin vs Python CLI 9/9 identical; read-only audit parity between TS and Python identical across 17 fields; fresh isolated `DSH_HOME` install of the 0.3.3 tarball with real Web UAT (dark/light, desktop/mobile, drag/dock/maximise/collapse/filter/tooltip/keyboard), zero console/page/network errors.
- **Packaging**: `dsh-plugin/dist/dsh-scidata-plugin-0.3.3.tgz` — 24 files, about 2.01 MB; exact per-file bytes in `bench/package-stats-0.3.3.json` (final tarball SHA-256 is recorded in the release handoff). npm and awesome-dsh-plugin stay on the two-day delay; this round prepares GitHub merge + handoff only.

本文件记录 `dsh-scidata-plugin` 的变化；格式遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。SciData-Pipeline 的 Python 核心版本与其独立维护，本插件的优化不会改变 Python 清洗口径。

## 0.3.2 — 2026-12-23

- **Correct native-tab placement**: register `scidata-dashboard` through DSH `conversation.view` (order 20). The real DSH 0.3.0-rc.4 tablist is now `对话 / 轨迹 / 数据面板`; all three tabs have the same parent, y=40, height=35 and centre y=58. Remove the previous `conversation.session.header.utilities` entry, which rendered in the title utility area rather than the requested tab row.
- **Progressive, lightweight dashboard**: the initial view keeps four KPIs, seven compact card summaries, filters and all window controls, while SVG charts, ten drift rows, quality tables, fingerprints and nine audit rows mount only when a card is expanded. All seven details can be expanded (490 nodes) and collapsed back to 132 nodes.
- **Performance recovery**: the standard same-script detail-entry benchmark is **8.4 ms / 132 DOM nodes** (7-run median), versus **8.3 ms / 335 nodes** for 0.3.0 and **23.2 ms / 476 nodes** for the corrected 0.3.1 implementation. DOM nodes fall 60.6% versus 0.3.0; the 0.1 ms timing difference is within run noise. Native tab opening is reported separately because it includes DSH view switching.
- **Interaction refinements**: local per-mount controllers replace the cross-React-root external store; preferences are written at most once per 120 ms and flushed on close; drag/resize pointer moves update geometry directly and commit React state once on release. Drag/dock, eight-way resize, maximize/restore, collapse, zoom, filters, tooltip, keyboard/focus restoration, mobile fullscreen and light/dark themes remain covered.
- **Real verification**: plugin vs direct Python CLI 9/9 consistent; seven-run load/memory comparison against frozen 0.3.1; real Chrome/CDP UAT with zero console/page/network errors; TS and Python regressions retained. See `BENCHMARKS.md` and `bench/*-0.3.2.json` for exact per-run data.
- **Smaller real package**: tarball 2,063,064 B → about 1.84 MB (about −222 KB, −10.7%) and PNG assets 2,012,607 → 1,784,863 B, while adding the native-tab/progressive-dashboard logic. Runtime dependencies remain only `yaml@2.9.1`; core `lib/index.js` remains 92,202 B. Exact final bytes are recorded in `bench/package-stats-0.3.2.json`.
- **No core or publishing change**: Python core remains 1.0.3, all four tools and feedback channels remain compatible, `v1.0.3` is untouched. npm and community publication remain deferred by two days; this release prepares GitHub and handoff artifacts only.

本文件记录 `dsh-scidata-plugin` 的变化；格式遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。SciData-Pipeline 的 Python 核心版本与其独立维护，本插件的优化不会改变 Python 清洗口径。

## [0.3.1] - 2026-12-23

> **版本更正**：本条目对应的交互面板此前在 PR #50 中误标为 `0.4.0`；它从未发布到 npm，也没有创建 `v0.4.0` tag。现通过普通提交把代码、文档、测试、界面和基准文件名统一回正为 `0.3.1`，不改写既有 Git 历史。

交互式只读数据面板与审计版本。Python 核心保持 `v1.0.3`（`v1.0.3` tag 指向 `3e3a37ae14c029c9887e78569cd2a9b1ed0d3b3c` 未动），四个工具参数/输出、反馈三渠道与详情页开关旁入口保持兼容；面板仍为只读复述/审计/验证/可视化层，不改数据、无黑盒/LLM 推断。按 1.5 天延迟约定本轮不发布 npm/社区，只合并 main 并准备发布交接。

### Added

- **会话顶部入口（官方扩展点）**：`conversation.session.header.utilities`（`@deepseek-ai/dsh-client-ui-conversation`，`package.json` 的 `dsh.client.inject` 已加入该包）挂载 `DashboardEntryButton`（“数据面板 / Dashboard”，`aria-controls`/`aria-expanded`）；实测位于“会话面板”按钮同一行右侧、`对话/轨迹` tabs 正上方。DSH 0.3.0-rc.4 的 tabs 行只接受 `conversation.view` 视图，不能直接注入工具按钮，且当前 tabs 只有“对话/轨迹”（无“上下文”），因此采用最接近的官方 header 扩展点，不修改宿主 DOM。
- **可交互完整面板**（`shell.overlay` 根作用域）：`DashboardWindow` 支持拖拽移动、拖到左/右/底部边缘吸附停靠、工具栏停靠切换（浮窗/左侧/右侧/底部）、8 向 resize、最大化/还原（按钮/双击标题栏/Alt+M）、折叠/展开（Alt+C）、内容缩放 90%–120%（Alt+±/0）、卡片筛选（全部/清洗/质量/漂移/性能/审计 + KPI 快捷筛选 + 方向键）、tooltip、Tab 焦点环、Esc 关闭并恢复入口焦点、`localStorage`（`dsh.scidata.dashboard.v1`）持久化位置/模式/恢复状态/缩放/折叠/筛选；移动端（≤720px）强制全屏、隐藏 resize/停靠/缩放控件，且不把移动端尺寸写回桌面窗口；仅使用 DSH 主题 token、`color-mix`、`currentColor`，支持 reduced-motion。
- **只读审计卡**：`scripts/audit.mjs`（`--write` / `--check`）生成 `bench/audit-0.3.1.json`，核对 9 个真实输入文件（0.3.0 质量评测、contract-demo、validation-demo、demo-run-manifest、0.3.1 结果/加载/交互基准、version.ts、package.json）的 SHA-256；面板 Audit 卡展示逐项校验、哈希前缀、只读声明与复制指纹（`navigator.clipboard` + `execCommand` fallback）。`bench/package-stats-0.3.1.json` 不参与自引用哈希。
- **评测与基准**：`bench/results-0.3.1.json`（9/9 插件 vs CLI 一致，插件热调用均值 740.79 ms vs CLI 739.92 ms，冷启动 1225.41 ms）、`bench/results-load-0.3.1.json`（7 runs：0.3.0→0.3.1 import 41.38→42.04 ms，create 3.24→3.21 ms，堆增量 2,989,320→2,984,280 B，RSS 增量 7,110,656→7,204,864 B）、`bench/interaction-0.3.1.json`（0.3.0 modal 8.0 ms/335 节点；0.3.1 浮窗 23.2 ms/476 节点、顶部入口 20.3 ms、筛选 16.7 ms、拖动 13.8 ms、resize 6.1 ms；如实记录新增交互带来的开销）、`bench/dashboard-data-0.3.1.json`。

### Changed

- 插件版本 `0.3.0` → `0.3.1`：`package.json`、`src/version.ts`、`locale/zh.json`、`locale/en.json`、`README.md`（根与插件）、`BENCHMARKS.md`、`screenshots.json`、CHANGELOG 与截图资产（`screenshot-9/10/11/12`，移除 0.3.0 的 `screenshot-10-plugin-030.png`）；`package.json` description/keywords 补充 `interactive`/`dockable`，`scripts.audit` 新增。
- `scripts/sync-dashboard.mjs` 升级到 0.3.1 输入/输出：读取 interaction/audit/package-stats，生成含 7 张卡（清洗/质量/漂移/性能/明细/运行指纹/只读审计）的面板数据；仍可 `--check` 校验；tarball/client/截图字节按 KiB 取整避免自引用振荡。
- 面板详情页内联摘要（`plugins.detail.section`）与“打开完整面板”按钮保留，旧 `.dsh-sd-toggle` 面板按钮移除；反馈按钮仍仅在插件详情页开关旁渲染（`plugins.detail.actions`），`shell.overlay` 只渲染数据面板窗口，不污染反馈入口。
- 文档说明：`README.md` 记录 0.3.1 入口/交互/只读审计/真实基准与 UAT；发布状态仍为“npm/社区延迟 1.5 天、本轮未发布”，npm 最新已发布为 0.2.8。

### Tests

- TS 用例 205 → **210**（5 个文件）：`client.test.ts` 36 例（dashboard 9 例覆盖 header/overlay 注册、入口打开与焦点恢复、详情摘要、筛选/KPI/方向键、拖动吸附停靠/resize、最大化/折叠/缩放/持久化、tooltip/Tab 焦点环/复制/快捷键、移动端全屏、无字面量颜色与同步数据）；`feedback.test.ts`、`framework.test.ts` 版本断言更新为 0.3.1（保留 0.3.0 历史结果文件名）。
- 打包：`dist/dsh-scidata-plugin-0.3.1.tgz` 24 个文件、tarball 约 2.06 MB（约 1.97 MiB，精确字节见 `bench/package-stats-0.3.1.json`）、解包约 2.41 MB（PNG 12 张 2,012,607 B、`lib/index.js` 92,202 B、`client.js` 160,903 B；相对 0.3.0 的增量主要是新增真实截图 +635,551 B 与 client +57,131 B，核心 `lib/index.js` 与运行时依赖未变）；
- Python 核心回归 `unittest discover` **87/87** 通过（未改动 Python 源码）；`pnpm run check`、`pnpm run audit`、`sync-dashboard --check` 通过；真实 DSH Web UAT 通过（详见 README 验证记录）。

## [0.3.0] - 2026-12-22

P0 数据质量工具链与数据面板版本。Python 核心版本保持 `v1.0.3`（`v1.0.3` tag 指向 `3e3a37ae14c029c9887e78569cd2a9b1ed0d3b3c` 未动），旧工具参数/输出、反馈三渠道与既有界面行为保持兼容。

### Added

- **Python P0：profile / baseline 漂移门禁 / quality bench**（`src/scidata_pipeline/`，属于仓库核心代码，不改变 `1.0.3` 版本号）：
  - `profile.py` + CLI `scidata profile`：对真实 CSV/JSON 数据生成 `contract.yaml`（`contract_version: 1`），包含数值列统计与分位数、21 点 `quantile_grid`、直方图、类别列 categories、字符串长度统计和默认门禁阈值。
  - `drift.py` + CLI `scidata validate --baseline <contract.yaml>`：schema 检查（缺列/类型退化/新列，可选 `--strict-new-columns`）、分布漂移（手写 PSI、JS 散度、KS 近似、缺失率/越界值/均值偏移/未见类别）、质量门禁；输出 `{ok, schema, drift, thresholds, errors, warnings}`，支持 `--json` 与 `--report`，失败返回非零退出码。插件 `scidata_validate` 新增 `baselinePath` 参数，越界/空白/缺失/目录路径在 spawn 前拒绝（`INVALID_BASELINE` / `PATH_OUTSIDE_ROOT` / `BASELINE_NOT_FOUND`）。
  - `quality_bench.py` + CLI `scidata quality-bench`（别名 `bench-quality`）+ `bench/quality/run.py`：确定性合成缺失（1200 行注入 239 个缺失格）、异常（1200 行注入 60 个离群点）、漂移（1200 行 × 10 列，5 列漂移）场景，真实执行清洗并输出缺失/异常/漂移准确率、F1、修复误差、列级漂移指标与核心-CLI-插件一致性。本机 seed 20261222 实测：整体准确率 85.85%，缺失填充完整率 100.0%（MAE 4.836 / RMSE 5.659），异常检测准确率 99.42% / F1 0.9381 / 精确率 1.0 / 召回率 88.33% / 修复 MAE 25.58，漂移准确率与 F1 100% / FPR 0%；核心 vs CLI 5/5、插件 vs CLI 5/5。
  - `manifest.py` 增加确定性 `fingerprint`（sha256），将输入、配置、清洗摘要、版本与 git commit 纳入指纹，写入每次运行的 `summary.json.manifest`。
- **轻量数据面板（DSH 客户端 `client.js`，无新增运行时依赖）**：
  - 插件详情页新增 `plugins.detail.section` 内联摘要（4 个 mini 指标 + “打开完整面板”按钮，与反馈按钮一样仅在自己的插件页显示）。
  - 完整面板：4 个 KPI 卡、清洗统计（环形图 + 图例 + 列缺失/截断条）、质量评测（3 个环形仪表 + 误差/检测指标格 + Q1–Q4 明细表）、漂移结果（Schema/Quality/Drift chips + 列级 PSI 条与风险状态）、性能对比（插件热调用 / CLI 基线 / 冷启动条、加载内存、包体对比）、运行指纹卡与 provenance 页脚；支持 backdrop / Escape / 关闭按钮、焦点恢复与 Tab 焦点环、响应式与 reduced-motion，仅使用 DSH 主题 token / `color-mix` / `currentColor`，无颜色字面量。
  - 面板数据由 `scripts/sync-dashboard.mjs` 从真实评测/基准/包体/指纹 JSON 生成并支持 `--check`，不手写假数据；`bench/dashboard-data-0.3.0.json` 为同步输出。
- **评测与脚本**：`bench/quality/run.py` 与真实产物（`bench/quality/results-0.3.0.json`、`contract-demo.yaml`、`validation-demo.json`、`demo-run-manifest.json`）；`dsh-plugin/bench/quality-plugin.mjs`、`bench/results-0.3.0.json`、`bench/results-load-0.3.0.json`、`scripts/package_stats.py`、`scripts/sync-dashboard.mjs`；`tests/test_p0.py`（13 个 Python 测试）。

### Changed

- 插件版本 `0.2.8` → `0.3.0`：`package.json`、`src/version.ts`、`locale/*.json`（更新 `meta.description`）、README、CHANGELOG、`screenshots.json` 与新增 0.3.0 截图；`package.json` description/keywords 补充 profile / drift / quality / dashboard 能力。
- 0.3.0 基准（`dsh-plugin/BENCHMARKS.md`，本机真实执行）：插件 vs 直接调 Python CLI 在 9/9 样本上 `ok` / 退出码 / `summary.json` / `cleaned.csv` SHA-256 全部一致；插件热调用均值 502.7 ms vs CLI 492.8 ms（+10.0 ms，约 +2.0%），冷启动均值 847.4 ms；新进程 import 中位数 0.2.8 40.26 ms → 0.3.0 39.81 ms，create 3.34 → 3.14 ms，import 堆增量 2.87 → 2.86 MB（RSS 增量 5.52 → 5.67 MB，处于测量波动范围）。
- `lib/index.js` 由 esbuild 单文件构建（0.3.0 实测 92,202 B，90.0 KB）；`pnpm pack` 实测 tarball **约 1.34 MB（约 1,371 KiB）**、22 个文件、解包约 1.63 MB（10 张 256 色量化截图 1,377,056 B，其中新增 screenshot-9/10 共 323,485 B；`client.js` 103,772 B；精确字节见 `bench/package-stats-0.3.0.json`）；相对 0.2.8 的 1,077,239 B / 20 文件增长主要来自新增面板/入口截图与 `client.js` 数据面板，运行时依赖仍只有 `yaml@2.9.1`，仍只包含运行时文件、`client.js`、locale、icon、README/CHANGELOG/BENCHMARKS/LICENSE 与截图，不包含源码/测试/bench/scripts。
- **发布状态**：按本轮要求，npm 发布与 awesome-dsh-plugin 社区更新延迟 1.5 天，当前仅合并到 GitHub `main` 并准备 `dsh-plugin/dist/dsh-scidata-plugin-0.3.0.tgz` 与发布交接；npm registry 仍以 `0.2.8` 为最新已发布版本，未假称已发布。

### Tests

- TS 用例 198 → **205**（5 个文件）：新增 `client.test.ts` 数据面板 4 例（section/actions 注册、打开/关闭、KPI/清洗/质量/漂移/性能/指纹内容、无字面量颜色）、`scidataTools.test.ts` baseline 3 例（转发 + WARN 通过、FAIL 映射 `VALIDATION_FAILED`、非法 baselinePath 在 spawn 前拒绝）；`client 31、feedback 87、scidataTools 50、framework 16、pythonRunner 21`。
- Python 用例 74 → **87**：新增 `tests/test_p0.py` 13 例（profile/契约 roundtrip/CLI profile、baseline drift+schema/CLI 退出码与报告、manifest 指纹、quality bench 跳过插件/小行数/缺 entry skip/CLI、插件一致性集成测试带 node_modules 条件跳过）；`ruff check .` 与 `mypy src` 通过；`coverage` 实测 91%（1859 statements，175 missed，≥85 门槛通过）。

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
