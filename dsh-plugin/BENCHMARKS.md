# BENCHMARKS — dsh-scidata-plugin

本文件记录 `dsh-scidata-plugin` 的真实评测，所有数字由仓库内脚本在本机执行生成，不对结果取整放大或手填。原始 JSON 与复现命令一并列出。当前版本 **0.3.11**，历史基线包括 `0.2.7` / `0.2.8` / `0.3.0` / `0.3.1` / `0.3.2` / `0.3.3` / `0.3.4` / `0.3.5` / `0.3.6` / `0.3.7` / `0.3.8` / `0.3.9` / `0.3.10`（原始数据保留在 `bench/`）。

本机环境：Windows 11、Node.js `v22.23.2`、pnpm `11.28.5`、Python `3.12.14`、pandas `2.3.3`、numpy `2.3.5`、PyYAML `6.0.5`、DSH CLI `0.3.0-rc.5`（0.3.3–0.3.11 UAT）/ `0.3.0-rc.4`（≤0.3.2 历史基线）。

## 0. 0.3.11 真实对比（当前版本，2026-12-26）

- **只收窄「数据面板」视频边缘羽化范围（`bench/video-0.3.11.json`，真实桌面 DeepSeek Harness Electron 44.11.5 + 隔离 DSH Web 0.3.0-rc.5 + 真实原生 WebView2）**：0.3.10 的单层清晰 16:9 视频 + 四边 linear-gradient 渐隐方向正确，但羽化宽度 `42px` / `clamp(20px, 6.5cqmin, 64px)`（1440×900 实测 42.38px、移动端 24.895px）偏宽，四周形成过宽黑/白/灰晕边并挤小清晰画面。0.3.11 仅将 `--dsh-sd-video-feather` 改为 `18px` / `clamp(10px, 2.6cqmin, 24px)`；其余视频 CSS/逻辑、fallback 条件、layout-lock 与所有浮窗/详情功能均未动。媒体 mp4 未改：2,764,407 B、SHA-256 `ac8dd813ec2ee73359c9099e58134ecec85a3d90a4a68ae3895f57ff29858361`。
- **隔离 DSH Web 视频 UAT（`DSH_HOME=tmp/dsh-home-036`，Chrome headless CDP）**：桌面 1440×900@1.5 浅色 `mountMs=64`、`videoReadyMs=858`、`playing`、`readyState=4`、`objectFit=contain`、`videos=1`、`buttons=0`；page=stage `280,76 1153×652`，fit=video `338,110 1038×584`（16:9、radius 0、无背景/边框/阴影），pageBg=bodyBg=token=`rgb(255,255,255)`，computed mask 两条 linear-gradient、羽化 **16.952px**（0.3.10 42.38px）、`maskComposite=intersect, intersect`，`fallbackPresent=false / orbCount=0 / gridPresent=false`，**25/25 检查 true**。深色主题 `mountMs=10`、`videoReadyMs=177`、`rgb(21,21,23)`、16.952px、**16/16**；浅色 `11/177`、**16/16**；移动端 390×844@2 `2/2`、page/stage `0,76 383×596`、fit/video `19,277 345×194`、羽化 **10px**、无横向溢出、**16/16**。任务面板展开：viewArea `652→512`、composerSeat `172→312`、taskPanel `36→176`，page/stage/fit/video 四矩形全部不变，`elementFromPoint(854,600)` 命中 `SPAN.DXuOLW_progress`（任务面板叠加）。媒体临时移走 404 → `state=fallback`、`hasVideo=false`、`stagePresent=false`、`fallbackPresent=true`、`orbs=3`、`grid=true`、`buttons=0`、health `version=0.3.11 / mediaAvailable=false / mediaStatus=404`（测试后恢复）。
- **真实桌面 DSH 真机验证与回归**：0.3.11 最终构建部署到真实 profile `C:\Users\admin\.dsh\profiles\desktop` 并重启 DeepSeek Harness（Electron 44.11.5）；点击顶部「数据面板」→ 服务 pid 22712 / port 54319（health `version=0.3.11 / mediaAvailable=true`）+ 原生窗 pid 31556（hwnd 4195566，1800×1200@150%，firstPaintMs 192 / navToReadyMs 187.87）；真实深色页面 Win32 PrintWindow 1941×1243 截图为单层清晰 16:9 视频，仅最外缘窄羽化融入纯深色背景，无宽黑边/暗角/灰白晕边/放大光斑/硬边/双层框、无按钮；真实原生浮窗 v0.3.11 6 KPI / 12 卡 / 双折线图 / 60 项详情打开并固定（snapshot 含完整 sample series）；最小化主窗后浮窗保持可见存活（`mainIconic=True / floatingProcessAlive=True / hidden=False`），随后恢复主窗。隔离 WebView2（CDP 9333）详情浏览器 12/12、浅色 6/6。
- **浮窗交互（同表面 0.3.10 → 0.3.11）**（`bench/interaction-0.3.11.json`，Chrome headless/CDP 7 轮中位、1200×800@1.5、真实 0.3.11 回环服务）：冷导航 → 12 卡 **45 → 44 ms**、**DOM 1298 不变**、12 卡 / 60 项 / 6 KPI / charts 不变（donut 1、treemap 4、line 2、bubble 1、cmp 6），筛选 1.1→1.1 ms、固定 2.5→2.5 ms、搜索 0.5→0.3 ms、排序 0.7→0.6 ms、主题 0.1→0.0 ms、离线基准折叠 1.6→1.7 ms、键盘 9.3→9.5 ms、恢复详情 4.6→4.1 ms、`POST /api/refresh` 5.7→6.4 ms、0 错误（±1 ms 级同机波动，浮窗 JS/DOM 未改）。
- **加载 / 内存（同路径 A/B）**（`bench/results-load-0.3.11.json`，15 个新 Node 进程、交错 A/B、0.3.10 最终包 vs 0.3.11 包同一 `node_modules`）：import **45.05 → 45.25 ms**（+0.20 ms）、create **3.66 → 3.64 ms**（−0.02 ms）、import 堆增量 **3,243,944 → 3,228,760 B**（−15,184 B / −14.8 KiB）、import RSS 增量 **6,225,920 → 6,283,264 B**（+57,344 B / +0.92%）；导出数 74、工具数 4 不变。
- **包体与依赖**（`bench/package-stats-0.3.11.json`，最终 tarball 统计）：**40 文件、约 11.1 MB**（精确字节见 JSON）；全部 PNG 资产合计 7,899,662 B（含 9 张 0.3.11 真实截图，已无损压缩；0.3.10 为 8,536,609 B），无新增运行时依赖，仍仅 `yaml@2.9.1`。
- **验证与可复现**：TS **255/255**、Python **96/96**、`audit-0.3.11.json` 核对 **15** 个真实输入文件 SHA-256、`sync-dashboard --check` 通过；真实 DSH Web/原生 WebView2 UAT console/page/network error 0。

## 0. 0.3.10 真实对比（历史版本，2026-12-26）

- **只修「数据面板」视频边缘外观（`bench/video-0.3.10.json`，真实桌面 DeepSeek Harness Electron 44.11.5 + 隔离 DSH Web 0.3.0-rc.5 + 真实原生 WebView2）**：根因是 0.3.9 的页底 `color-mix(in srgb, black 88%, bg-base)`（浅色主题也呈深炭色宽黑框）+ 第二个放大模糊 `video.dsh-sd-video-ambient` + `.dsh-sd-video-stage::after` 暗角 + `radial-gradient` 前景羽化 + 37.8px 圆角框，以及 `DashboardVideoView` 在清晰视频播放时仍始终渲染的 `.dsh-sd-video-fallback`（3 orbs + 网格）垫在舞台后面透过羽化边缘显现。0.3.10 将页底改为主题 token `var(--dsw-alias-bg-base, Canvas)`，删除 ambient CSS/节点、stage `::after`、radial mask、blur 滤镜与圆角框；单层 16:9 `<video>` 居中 `object-fit:contain`，四条边用两条 `linear-gradient` 遮罩（`mask-composite:intersect`、`mask-repeat:no-repeat`、`feather = clamp(20px, 6.5cqmin, 64px)`，1440×900 实测 42.38px、移动端 24.895px）平滑渐隐到面板底色；fallback 改为 `videoSrc ? null : ...`，仅视频缺失时渲染；0.3.7 layout-lock 不动。
- **隔离 DSH Web 视频 UAT（`DSH_HOME=tmp/dsh-home-036`，Chrome headless CDP）**：桌面 1440×900@1.5 浅色 `mountMs=67`、`videoReadyMs=530`、`playing`、`readyState=4`、`objectFit=contain`、`videos=1`、`buttons=0`；page=stage `280,76 1153×652`，fit=video `338,110 1038×584`（16:9、radius 0、无背景/边框/阴影），pageBg=bodyBg=token=`rgb(255,255,255)`，computed mask 两条 linear-gradient、`maskComposite=intersect, intersect`，`fallbackPresent=false / orbCount=0 / gridPresent=false`，**24/24 检查 true**。深色主题 `mountMs=9`、`videoReadyMs=183`、`rgb(21,21,23)`、15/15；浅色 `12/187`、15/15；移动端 390×844@2 `1/2`、page/stage `0,76 383×596`、fit/video `19,277 345×194`、羽化 24.895px、无横向溢出、15/15。任务面板展开：viewArea `652→512`、composerSeat `172→312`、taskPanel `36→176`，page/stage/fit/video 四矩形全部不变，`elementFromPoint(854,600)` 命中 `SPAN.DXuOLW_progress`（任务面板叠加）。媒体临时移走 404 → `state=fallback`、`hasVideo=false`、`stagePresent=false`、`fallbackPresent=true`、`orbs=3`、`grid=true`、`buttons=0`、health `version=0.3.10 / mediaAvailable=false / mediaStatus=404`（测试后恢复）。媒体 mp4 未改：2,764,407 B、SHA-256 `ac8dd813ec2ee73359c9099e58134ecec85a3d90a4a68ae3895f57ff29858361`。
- **真实桌面 DSH 真机验证**：本地 0.3.10 构建部署到真实 profile `C:\Users\admin\.dsh\profiles\desktop` 并重启 DeepSeek Harness（Electron 44.11.5）；点击顶部「数据面板」→ 服务 pid 5732 / port 52498（health `version=0.3.10 / mediaAvailable=true`）+ 原生窗 pid 17228（hwnd 3539956，1800×1200@150%，firstPaintMs 201 / navToReadyMs 194.83）；真实深色页面 Win32 PrintWindow 1941×1243 截图为单层清晰 16:9 视频，四边平滑渐隐进纯深色 `#151517` 背景，无黑框/暗角/网格/光斑/放大模糊色块/硬边/双层框、无按钮；真实原生浮窗 v0.3.10 12 卡 / 6 KPI / 60 项详情打开；最小化主窗后浮窗保持可见存活（`mainIconic=True / floatingVisible=True / pid alive=True / hidden=False`），随后恢复主窗。隔离 WebView2（CDP 9333）详情浏览器 12/12、浅色 6/6。
- **浮窗交互（同表面 0.3.9 → 0.3.10）**（`bench/interaction-0.3.10.json`，Chrome headless/CDP 7 轮中位、1200×800@1.5、真实 0.3.10 回环服务，测量时最小化真实窗与隔离窗）：冷导航 → 12 卡 **45 ms**（0.3.9 同脚本中位 44 ms，+1 ms 属同机波动，浮窗代码未改）、**DOM 1298 不变**、12 卡 / 60 项 / 6 KPI / charts 不变（donut 1、treemap 4、line 2、bubble 1、cmp 6），筛选 1.1 ms、固定 2.5 ms、搜索 0.5 ms、排序 0.7 ms、主题 0.1 ms、键盘 9.3 ms、恢复详情 4.6 ms、离线基准折叠 1.6 ms、`POST /api/refresh` 5.7 ms、0 错误。
- **加载 / 内存（同路径 A/B）**（`bench/results-load-0.3.10.json`，15 个新 Node 进程、交错 A/B、0.3.9 最终包 vs 0.3.10 包同一 `node_modules`）：import **47.05 → 46.96 ms**（−0.09 ms）、create **3.85 → 3.75 ms**（−0.10 ms）、import 堆增量 **3,260,680 → 3,246,288 B**（−14.4 KB）、import RSS 增量 **6,213,632 → 6,230,016 B**（+16.4 KB / +0.26%）；导出数 74、工具数 4 不变。
- **包体与依赖**（`bench/package-stats-0.3.10.json`，最终 tarball 统计）：**40 文件、约 11.68 MB**（精确字节见 JSON）；重拍 9 张 0.3.10 真实截图后 PNG 8,536,609 B，无新增运行时依赖，仍仅 `yaml@2.9.1`；`lib/index.js` 150,949 B、`floating-server.js` 41,733 B、`floating-app.js` 81,319 B、`floating-app.css` 66,814 B、`client.js` 71,526 B。
- **验证与可复现**：TS **255/255**、Python **96/96**、`audit-0.3.10.json` 核对 **15** 个真实输入文件 SHA-256、`sync-dashboard --check` 通过；真实 DSH Web/原生 WebView2 UAT console/page/network error 0。

## 0. 0.3.9 真实对比（历史版本，2026-12-26）

- **根因与真机验证**（`bench/video-0.3.9.json`，真实桌面 DeepSeek Harness Electron 44.11.5 + 隔离 DSH Web 0.3.0-rc.5）：0.3.8 数据面板在真实桌面只剩 fallback 模糊 3-orbs + 网格（`tmp/uat-039/rootcause-before-fallback.png`），因会话级全局 mutex 被隔离测试窗 pid 13372 持有，新原生窗进程静默退出、host 返回 `ok:false`，而 `client.js` 的 `if (ok && status.url)` 丢弃了健康回环 URL。0.3.9 将 mutex 按 profile 状态路径 FNV-1a 哈希隔离，并让客户端只要拿到 URL 就持续渲染清晰前景视频。真实桌面部署 0.3.9 重启后：旧 0.3.8 server pid 10984 被自动替换为 0.3.9 server pid 16804 / port 64844，原生窗 pid 28712（hwnd 166266834，1800×1200@150%，firstPaintMs=265、navToReadyMs=260.54）；清晰前景视频完整显示、全幅模糊氛围底 + 径向羽化自然融合；同时隔离 0.3.9 原生窗 pid 29988 仍存活（`SciDataFloatingWindow.exe` 两个 profile 并存），证明按 profile 隔离生效。
- **视频页 UAT（隔离 `DSH_HOME=tmp/dsh-home-036`，Chrome headless CDP）**：桌面 1440×900@1.5（浅色配置）`mountMs=61`、`videoReadyMs=1147`、`playing`、`readyState=4`、`objectFit=contain`、`videos=2`、`buttons=0`；page=stage `280,76 1153×652`（stage radius 0 / shadow none / bg none），ambient `65,-46 1583×895` cover + blur(52px)… opacity 1，fit=video `338,110 1038×584`（16:9、radius 37.8px、bg none / shadow none），computed mask 为径向渐变；**21/21 检查 true**。任务面板展开：viewArea 652→512、composerSeat 172→312、taskPanel 176px，而 page/stage/fit/video 全部不变，`elementFromPoint(854,600)` 命中任务面板进度条。浅色 `mountMs=8`、`videoReadyMs=178`；移动端 390×844@2 `mountMs=2`、`videoReadyMs=3`、page `0,76 383×596`、fit `19,277 345×194`（radius 24px）、无横向溢出；隔离媒体移走 404 → `fallback`、`hasVideo=false`、`ambient=false`、`orbs=3`、`grid=true`、`buttons=0`、health `{version:0.3.9, mediaAvailable:false, mediaStatus:404}`。媒体 mp4 未改：2,764,407 B、SHA-256 `ac8dd813ec2ee73359c9099e58134ecec85a3d90a4a68ae3895f57ff29858361`。真实原生 WebView2（CDP 9333）回归：详情浏览器默认显示、12 卡 / 6 KPI / 60 项 / 1318 DOM、× → 右侧「逐项详情 60」恢复胶囊 → 重开保留 pinned 与 258 字符详情，**12/12**；浅色 **6/6**；PrintWindow 1800×1200 真实截图 v0.3.9。
- **浮窗交互（同表面 0.3.8 → 0.3.9）**（`bench/interaction-0.3.9.json`，Chrome headless/CDP 7 轮中位、1200×800@1.5、真实 0.3.9 回环服务 :57882，测量时最小化真实桌面窗与隔离窗）：冷导航 → 12 卡 **44 ms**（0.3.8 为 43 ms，+1 ms 属同机波动；首轮在可见真实窗 + 双 WebView2 时 57 ms，已最小化后按同口径重测，不据此宣称提速或倒退）、**DOM 1298 不变**、12 卡 / 60 项 / 6 KPI / charts 不变（donut 1、treemap 4、line 2、bubble 1、cmp 6），筛选 1.0 ms、固定 2.8 ms、搜索 0.4 ms、排序 0.6 ms、主题 0.1 ms、键盘 9.3 ms、恢复详情 4.6 ms、离线基准折叠 1.4 ms、`POST /api/refresh` 7.6 ms、0 错误。
- **加载 / 内存（同路径 A/B）**（`bench/results-load-0.3.9.json`，15 个新 Node 进程、交错 A/B、0.3.8 最终包 vs 0.3.9 包同一 `node_modules`）：import **46.86 → 45.08 ms**（−1.78 ms / −3.8%）、create **3.72 → 3.49 ms**（−0.23 ms）、import 堆增量 **3,240,384 → 3,243,936 B**（+3.5 KB）、import RSS 增量 **6,254,592 → 6,176,768 B**（−77.8 KB）；导出数 74、工具数 4 不变。
- **包体与依赖**（`bench/package-stats-0.3.9.json`，最终 tarball 统计）：**40 文件、约 10.68 MB**（精确字节见 JSON）；重拍 9 张 0.3.9 真实截图后 PNG 7,505,663 B，无新增运行时依赖，仍仅 `yaml@2.9.1`；`lib/index.js` 150,898 B、`floating-server.js` 41,683 B、`floating-app.js` 81,317 B、`floating-app.css` 66,814 B、`client.js` 72,339 B。
- **其余项沿用基线**：插件 vs 直接 Python CLI 9 采样一致性（`bench/results-0.3.5.json`）与原生窗进程/内存基线（`bench/floating-0.3.5.json`）沿用，未重跑项在 provenance 明确标注沿用基线；Python 核心 1.0.4 未改，demo 输出仍为填充缺失 1、截断异常 1、样本数 30。
- **验证与可复现**：TS **255/255**、Python **96/96**、`audit-0.3.9.json` 核对 **15** 个真实输入文件 SHA-256、`sync-dashboard --check` 通过；真实 DSH Web/原生 WebView2 UAT console/page/network error 0。

## 0. 0.3.8 真实对比（历史版本，2026-12-26）

- **视频外观全幅融合 + 任务面板叠加**（`bench/video-0.3.8.json`，隔离 `DSH_HOME` `tmp/dsh-home-036`，DSH 0.3.0-rc.5 web，Chrome headless CDP）：桌面 1440×900@1.5 点「数据面板」→ `mountMs=76`、`videoReadyMs=238`、`state=playing`、`readyState=4`、`objectFit=contain`、`buttons=0`、`videos=2`；page = stage `280,76 1153×652`（全幅铺满，stage radius `0px` / shadow none / bg none），ambient `{65,-46 1583×895}` 覆盖整页且 `blur(52px) saturate(1.22) contrast(1.06) brightness(0.58)` opacity 1，fit = video `338,110 1038×584`（16:9、radius 37.8px、fit bg none / shadow none / overflow visible），computed `videoMask` 为 `radial-gradient(50% 50%, rgb(0,0,0) 0%, rgb(0,0,0) 58%, color(srgb 0 0 0 / 0.86) 72%, color(srgb 0 0 0 / 0.42) 88%, rgba(0,0,0,0) 100%)`；**20/20 检查 true**（含 `ambientCoversPage`、`foregroundFeatherMask`、`noHardFitBorder`、`noStageFrame`、`fullBleedStage`、`containFit`、`ambientCover`、`ambientBlurred`、`pageIsFixed`、`hasLayoutLock`）。任务面板展开后 viewArea `652→512`、composerSeat `172→312`、taskPanel 176px，而 page/stage/fit/video 矩形全部不变，`elementFromPoint(854,600)` 命中任务面板进度条（`pageFixedOnTask` / `stageFixedOnTask` / `fitFixedOnTask` / `videoFixedOnTask` / `taskOverlayPointer` 全 true）。浅色 `mountMs=10`、`videoReadyMs=186`；移动端 390×844@2 `mountMs=2`、`videoReadyMs=2`、page `0,76 383×596` fixed、fit `19,277 345×194` radius 24px 居中、`buttons=0`、scroll `390×844`；媒体临时移走 → 404 → `state=fallback`、`hasVideo=false`、`ambient=false`、`orbs=3`、`grid=true`、`buttons=0`、health `{version:0.3.8, mediaAvailable:false, mediaStatus:404}`。媒体 mp4 未改：2,764,407 B、SHA-256 `ac8dd813ec2ee73359c9099e58134ecec85a3d90a4a68ae3895f57ff29858361`。
- **真实原生 WebView2 复测（未改浮窗 UI）**（`bench/video-0.3.8.json`）：默认显示详情浏览器 12 卡 / 6 KPI / 60 项 / 1318 DOM；真实指针点 × → `is-inspector-closed=true`、inspector `display:none`、右侧 `.insp-reopen` 30×124 文本「逐项详情 60」、content padding-right 36px → 点击恢复胶囊 → `display:flex`、DOM 回 1318、pinned「指标分布 · cost_ms」与 258 字符详情逐字保留；`i` 键切换、旧 prefs `inspectorOpen:false` 重载仍默认打开；12/12 检查 true。浅色 body `rgb(238,241,247)` 关闭→恢复→保留 pinned→恢复深色 6/6 全 true。Win32 DPI-aware `PrintWindow` 真实截图 1800×1200@150%（v0.3.8 / Python 1.0.4）。
- **浮窗交互（同表面 0.3.7 → 0.3.8）**（`bench/interaction-0.3.8.json`，Chrome headless/CDP **7 轮**中位、1200×800@1.5、真实 0.3.8 回环服务）：冷导航 → 12 卡 **43 ms**（0.3.7 为 42 ms，+1 ms 属同机波动，不据此声称提速或倒退），**DOM 1298 不变**、12 卡 / 60 项 / 6 KPI / charts 不变（donut 1、treemap 4、line 2、bubble 1、cmp 6），筛选 0.9 ms、固定 2.2 ms、排序 0.7 ms、搜索 0.3 ms、主题 0.1 ms、键盘 9.6 ms、恢复详情 4.5 ms、离线基准折叠 1.5 ms、`POST /api/refresh` 6.0 ms、0 错误。
- **加载 / 内存（同路径 A/B）**（`bench/results-load-0.3.8.json`，15 个新 Node 进程、交错 A/B、0.3.7 最终发布包 vs 0.3.8 包同一 `node_modules`）：import **43.31 → 43.62 ms**（+0.31 ms / +0.7%）、create **3.55 → 3.61 ms**（+0.06 ms）、import 堆增量 **3,249,032 → 3,239,736 B**（−9.1 KB）、import RSS 增量 **6,000,640 → 6,041,600 B**（+40.0 KB / +0.7%，属分配波动）；导出数 74、工具数 4 不变。
- **包体与依赖**（`bench/package-stats-0.3.8.json`，最终 tarball 统计）：**40 文件、约 10.32 MB**（精确字节见 JSON；0.3.7 为 10,959,907 B）；重拍/压缩 9 张真实截图使 PNG 由 7,795,097 B 降为 7,153,110 B，无新增运行时依赖，仍仅 `yaml@2.9.1`；`lib/index.js` 150,858 B、`floating-server.js` 41,643 B、`floating-app.js` 81,317 B、`floating-app.css` 66,814 B、`client.js` 71,636 B。
- **其余项沿用基线**：插件 vs 直接 Python CLI 9 采样一致性（`bench/results-0.3.5.json`）与原生窗进程/内存基线（`bench/floating-0.3.5.json`）沿用，未重跑项在 provenance 明确标注沿用基线；Python 核心 1.0.4 未改，demo 输出仍为填充缺失 1、截断异常 1、样本数 30。
- **验证与可复现**：TS **254/254**、Python **96/96**、`audit-0.3.8.json` 核对 **15** 个真实输入文件 SHA-256、`sync-dashboard --check` 通过；真实 DSH Web、原生 WebView2 UAT console/page/network error 0。

## 0. 0.3.7 真实对比（历史版本，2026-12-26）

- **视频外观 + 固定视频区**（`bench/video-0.3.7.json`，隔离 `DSH_HOME` `tmp/dsh-home-036`，DSH 0.3.0-rc.5 web，Chrome headless CDP）：桌面 1440×900@1.5 点「数据面板」→ `mountMs=65`、`videoReadyMs=380`、`state=playing`、`readyState=4`、`objectFit=contain`、`videoMask=none`、`buttons=0`、`videos=2`；page `280,76 1153×652`（fixed，lock `1153x652`）、stage `296,92 1121×620`（radius 23.4px）、fit/video `306,92 1102×620`（radius 18px）、ambient `{94,-19 1524×843}` `blur(48px) saturate(0.9) brightness(0.56)` opacity .82；任务面板展开后 viewArea 652→512、composerSeat 172→312、任务面板 176px，而 page/stage/fit/video 矩形全部不变，`elementFromPoint(854,600)` 命中任务面板进度条，18/18 检查通过。浅色 `mountMs=9`、`videoReadyMs=175`，page/stage/fit 与深色一致；移动端 390×844@2 `mountMs=1`、`videoReadyMs=1`、page `0,76 383×596` fixed、stage `10,86 363×576` radius 20px、视频 `10,272 363×204` radius 12px、`buttons=0`；媒体文件临时移走 → `state=fallback`、`hasVideo=false`、`ambient=false`、`orbs=3`、`grid=true`、`buttons=0`、page 仍 fixed `1153×652`、health `{version:0.3.7, mediaAvailable:false, mediaStatus:404}`。媒体 mp4 未改：2,764,407 B、SHA-256 `ac8dd813ec2ee73359c9099e58134ecec85a3d90a4a68ae3895f57ff29858361`。
- **真实原生 WebView2 详情浏览器恢复 + 旧运行时替换 + 生命周期**（`bench/video-0.3.7.json`）：最终导航 12 卡 / 6 KPI / 60 项 / 1318 DOM（含已打开详情）；真实指针固定「指标分布 · cost_ms」（258 字符）→ 指针点击头部 ×（28×28、`aria-expanded=true`、`aria-controls=sd-inspector`）→ `is-inspector-closed=true`、inspector `display:none`、`aria-hidden=true`、DOM 1324、右侧 `.insp-reopen` 30×124 文本「逐项详情 60」、content padding-right 36px；指针点击恢复胶囊 → `display:flex`、`aria-hidden=false`、胶囊移除、DOM 1318、固定项与 258 字符详情逐字保留（脚本含等待 425 ms）；`i` 键切换、旧 prefs `inspectorOpen:false` 重载仍默认打开；12/12 检查全 true。浅色 body `rgb(238,241,247)` 关闭→恢复→保留 pinned→恢复深色 6/6 全 true。旧 0.3.6 server pid 21120/port 56395 + 旧窗 pid 22460 在点标签后被自动替换为 0.3.7 server 9692/port 52625/window 15200，旧进程均退出、health `0.3.7, mediaAvailable:true`。停掉 DSH web 1.6 s 后 server 12380/window 13048 存活、health ok 0.3.7；重启 DSH web 再点标签复用同一 server/window、port 60536。Win32 DPI-aware `PrintWindow` 真实截图 1800×1200、701,482 B，12 卡 / 6 KPI / 60 项详情打开、双折线图完整。
- **浮窗交互（同表面 0.3.6 → 0.3.7）**（`bench/interaction-0.3.7.json`，Chrome headless/CDP **7 轮**中位、1200×800@1.5、真实 0.3.7 回环服务）：冷导航 → 12 卡 **42 ms**（0.3.6 同脚本 178 ms，−136 ms / −76.4%；同机多轮存在环境负载波动，仅记录实测），**DOM 1298 不变**、12 卡 / 60 项 / 6 KPI 不变（2 张实时双折线图 + 折叠离线基准内 2 张；donut 1、treemap 4、bubble 1、cmp 6），筛选 1 ms、固定 2.5 ms、排序 0.7 ms、搜索 0.3 ms、主题 0 ms、键盘 9 ms、恢复详情 4.1 ms、离线基准折叠 1.7 ms、`POST /api/refresh` 7.9 ms、0 错误。开发期曾因 `bench/dashboard-data-0.3.7.json` 缺失触发 `build-floating.mjs` 回退使用 0.3.3 seed（无 series、53 项、DOM 1024、line 0，属负向回退）→ 已生成完整 0.3.7 dashboard-data（含 sample series 30 行、缺失 #6、异常 #13、benchmark/performance/audit/provenance）并重建，重测 60 项 / 1298 DOM / 双折线图回归，旧 0.3.3 seed 不再被使用。
- **加载 / 内存（同路径 A/B）**（`bench/results-load-0.3.7.json`，15 个新 Node 进程、交错 A/B、0.3.6 发布包 vs 0.3.7 包同一 `node_modules`）：import **38.21 → 38.03 ms**（−0.18 ms / −0.5%）、create **3.29 → 3.31 ms**（+0.02 ms）、import 堆增量 **3,230,296 → 3,206,792 B**（−23.5 KB）、import RSS 增量 **6,098,944 → 6,062,080 B**（−36.9 KB）；导出数 74、工具数 4 不变。
- **包体与依赖**（`bench/package-stats-0.3.7.json`，最终 tarball 统计）：**40 文件、约 10.96 MB（精确 10,959,907 B）**（0.3.6 为 39 文件 / 10,395,392 B；新增 `assets/screenshot-21-task-overlay.png`、重拍 0.3.7 真实截图；无新增运行时依赖，仍仅 `yaml@2.9.1`）；`lib/index.js` 150,850 B、`floating-server.js` 41,635 B、`floating-app.js` 81,317 B、`floating-app.css` 66,814 B、`client.js` 71,458 B。
- **其余项沿用基线**：插件 vs 直接 Python CLI 9 采样一致性与 0.3.5 基准（`bench/results-0.3.5.json`）及原生窗进程/内存基线（`bench/floating-0.3.5.json`）沿用，未重跑项在 provenance 明确标注沿用基线；Python 核心 1.0.4 未改，demo 输出仍为填充缺失 1、截断异常 1、样本数 30。
- **验证与可复现**：TS **254/254**、Python **96/96**、`audit-0.3.7.json` 核对 **15** 个真实输入文件 SHA-256、`sync-dashboard --check` 通过；真实 DSH Web、原生 WebView2 UAT console/page/network error 0。

## 0. 0.3.6 真实对比（历史版本，2026-12-25）

- **视频页完整显示 + 圆角羽化**（`bench/video-0.3.6.json`，隔离 `DSH_HOME` `tmp/dsh-home-036`，DSH 0.3.0-rc.5 web，Chrome headless CDP，最终 0.3.6 tarball）：安装包内 mp4 2,764,407 B、SHA-256 `ac8dd813ec2ee73359c9099e58134ecec85a3d90a4a68ae3895f57ff29858361` 未改。桌面 1440×900@1.5 点「数据面板」→ `mountMs=62`、`videoReadyMs=394`、`state=playing`；`pageRect={x:280,y:76,w:1193,h:692}` 内 stage `{x:300,y:96,w:1153,h:652}`（radius 25.2px、`container-type:size`、`filter:blur(38px)` 光晕）、fit/video `{x:300,y:98,w:1153,h:649}`（aspect 1.778、radius 19.8px、径向羽化叠层 + 内阴影），`videoStyle.objectFit=contain`、mask `radial-gradient(100% 100%, black 82%, transparent 100%)`，9/9 布局检查通过（不裁切、16:9、在 stage 内、圆角、遮罩、光晕、羽化叠层），`buttons=0`，旧 0.3.3 DOM 全 0，播放推进 2.46→3.16 s。浅色主题（真实 UI 切浅色，body `rgb(255,255,255)`）`mountMs=9`、`videoReadyMs=172`；移动端 390×844@2 视频完整居中 `383×215`、`mountMs=2`、`videoReadyMs=2`、`playing`、`buttons=0`；媒体缺失时 `fallback`、`hasVideo=false`、`orbs=3`、`grid=true`、`health.mediaStatus=404`。同一次点击拉起真实 0.3.6 原生浮窗 pid 25540 / hwnd 919756 / 1800×1200 / `firstPaintMs=2231`、媒体 Range `206 bytes 0-1023/2764407`；`WM_CLOSE` → 托盘隐藏（`alive=true`）→ 再次点击标签 `show.request` 恢复（`hidden:false`、同 pid）；切走再切回重挂 `playing`；错误 0。真实原生窗截图 `tmp/uat-036/floating-036-native.png` 经 `PrintWindow` 实测 1800×1200、700,163 B。
- **逐项详情浏览器关闭 → 恢复**（`bench/video-0.3.6.json` 的 `inspectorRecovery` 与 `bench/interaction-0.3.6.json`）：1200×800@1.5 对真实 0.3.6 回环服务，初始 12 卡 / 60 项 / 6 KPI / **1298 DOM**；固定「列 · cost_ms」→ 点击头部 × → `is-inspector-closed=true`、inspector `display:none`、`aria-hidden=true`、DOM 1313、`.insp-reopen` 1 个（30×125、文本「逐项详情 60」、`aria-label=展开逐项详情浏览器`、`content padding-right:36px`）；点击恢复 tab **5.9 ms**（独立交互基准中位 **4.6 ms**）→ `display:flex`、`aria-hidden=false`、reopen 移除、DOM 1307、固定项 `column:cost_ms` 与 386 字符详情逐字一致、焦点回 `tbtn`；`statePreserved=true`；`i` 键关闭/恢复与浅色主题（`rgb(238,241,247)`）关闭/恢复通过；错误 0。
- **浮窗交互（同表面 0.3.5 → 0.3.6）**（`bench/interaction-0.3.6.json`，Chrome headless/CDP **7 轮**中位、1200×800@1.5、真实 0.3.6 回环服务）：冷导航 → 12 卡 **178 ms**（0.3.5 为 181 ms，−3 ms / −1.7%，属同机波动，不据此单独宣称提速），DOM **1298 不变**，12 卡 / 60 项 / 6 KPI（donut 3、treemap 4、line 4、bubble 2、cmp 6），筛选/固定/排序/主题亚毫秒，搜索 0.2 ms、恢复 tab 点击 4.6 ms、`POST /api/refresh` 5.3 ms，0 错误。7 轮中未出现比 0.3.5 更低的 DOM 或功能回退；openMs 比 0.3.5 低 3 ms（−1.7%），在测量波动内，不宣称更快。
- **加载 / 内存（同路径 A/B）**（`bench/results-load-0.3.6.json`，15 个新 Node 进程、交错 A/B、包解包到同一 `tmp` 目录并复用同一 `node_modules` 解析）：import **42.68 → 42.84 ms**（+0.16 ms / +0.4%）、create **3.63 → 3.62 ms**、import 堆增量 **3,251,944 → 3,228,456 B**（3.101 → 3.079 MB）、import RSS 增量 **6,119,424 → 6,098,944 B**（5.836 → 5.816 MB）；导出数 74、工具数 4 不变。首次直接在仓库 `dsh-plugin/lib` 测量 B 侧 import 高约 12 ms，经同目录解包对照确认是仓库路径/缓存环境差异（两文件差异仅版本/时间戳/内嵌数字），改用同路径 A/B 后差异消失，按同路径结果记录。
- **包体与依赖**（`bench/package-stats-0.3.6.json`，最终 tarball 统计）：**39 文件、约 10.40 MB**（精确字节见 JSON）；0.3.5 为 37 文件 / 8,761,655 B，增量来自重拍 6 张视频页/浮窗真实截图（并调整为 1440×900 桌面、780×1688 移动端）与新增 2 张详情恢复截图（1.38 MB）；`lib/` 148,924 + 41,236 + 81,416 B、`floating-app.css` 66,814 B；运行时依赖仍只有 `yaml@2.9.1`。
- **其余项沿用基线**：插件 vs 直接 Python CLI 9 采样一致性与 0.3.5 基准（`bench/results-0.3.5.json`）及原生窗进程/内存基线（`bench/floating-0.3.5.json`）沿用，未重跑项在 provenance 明确标注为沿用基线；Python 核心 1.0.4 未改，demo 输出仍为填充缺失 1、截断异常 1、样本数 30。
- **验证与可复现**：TS **253/253**、Python **96/96**、`audit-0.3.6.json` 核对 **15** 个真实输入文件 SHA-256、`sync-dashboard --check` 通过；真实 DSH Web UAT console/page/network error 0。

## 0. 0.3.5 真实对比（历史版本，2026-12-25）

- **数据面板视频页（新增表面）**：`floating/media/dashboard-loop.mp4` 为用户提供的真实视频（2,764,407 B，SHA-256 `ac8dd813ec2ee73359c9099e58134ecec85a3d90a4a68ae3895f57ff29858361`，H.264 1920×1080、11.233 s、仅视频轨道），通过回环 `/media/dashboard.mp4` 以 `video/mp4` + `accept-ranges: bytes` 提供，Range 请求实测 `206`、`bytes 0-1023/2764407`、CORS `*`。真实 DSH Web UAT（隔离 `DSH_HOME`，1440×900@1.5）：点击「数据面板」后 `mountMs=71`、`videoReadyMs=235`、视频页和 `<video>` 均精确铺满会话内容区 `1153×652 @ (280,76)`、`object-fit: cover`、`playing`、`readyState=4`、1920×1080、播放推进 2.16→2.87 s、**`buttons=0`**、旧内嵌面板 DOM 全为 0。浅色主题（真实 UI 切换外观→浅色，body `rgb(255,255,255)`）`mountMs=8`、`videoReadyMs=173`；移动端 390×844@2 经「更多会话视图」溢出菜单进入 `数据面板` 后视频页 `383×596`、`mountMs=1`、`videoReadyMs=2`、`playing`、`buttons=0`，文档无横向溢出；媒体缺失时（`health.mediaAvailable=false`、404）自动降级为 `data-video-state=fallback`、无 `<video>`、3 orbs + grid、0 控制台错误。完整字段见 `bench/video-0.3.5.json`。
- **关闭→恢复真实 UAT**：对真实 0.3.5 原生窗（pid 24316）发送 `WM_CLOSE`（等价于点击 × / Alt+F4）→ `window.log` 记录 `WM_CLOSE -> hide to tray`、`hide-to-tray`，`window-state.json` `hidden=true, visible=false`，进程仍存活；`status` 返回托盘恢复提示。再次真实点击已激活的「数据面板」标签 → host 写 `show.request`，原生窗日志 `show flag changed token=1798198241531`、`restore-from-tray reason=show-request`，`hidden=false`、同一 pid 24316；切换到「对话」卸载视频页再切回「数据面板」→ 重新挂载且 `videoState=playing`、`hidden=false`。浏览器 console/page/network 错误 0。
- **插件 vs 直接调 Python CLI**（`bench/results-0.3.5.json`，9 样本、每样本 5 次热调用中位）：`ok` / 退出码 / `summary.json` / `cleaned.csv` SHA-256 **9/9 一致**。本轮同机测量插件热调用均值 **986.42 ms**，CLI **964.84 ms**（+21.58 ms，约 **+2.24%**），冷启动均值 **1,509.80 ms**；0.3.4 测量为 622.87 / 609.05 ms（+2.27%）。绝对耗时随宿主机负载整体上移，插件相对 CLI 的固定开销比例一致，**不声称算法提速**。
- **加载 / 内存**（`bench/results-load-0.3.5.json`，7 个新 Node 进程中位，0.3.4 发布包与 0.3.5 构建在相同 `node_modules` 目录解析以排除 pnpm 符号链接路径差异）：import **39.61 → 40.35 ms**、create **3.30 → 3.47 ms**、import 堆增量 **3,243,200 → 3,237,288 B**（3.093 → 3.087 MB）、import RSS 增量 **10,964,992 → 10,780,672 B**（10.457 → 10.281 MB）（同机多次运行波动约 ±3–5 ms，不据此声称提速）；导出数 74、工具数 4 不变；`lib/index.js` 146,361 → **148,924 B**（+2,563 B，宿主浮窗 show-request 与内嵌 dashboard 数据）。
- **浮窗交互**（`bench/interaction-0.3.5.json`，Chrome headless/CDP 5 轮、1200×800@1.5、真实回环服务）：冷导航 → 12 卡绘制 **181 ms**、**1298 DOM 节点 / 12 卡 / 60 项 / 6 KPI**（donut 3、treemap 4、line 4、bubble 2、cmp 6）、筛选/固定/排序/主题 sub-ms、搜索 0.5 ms、`POST /api/refresh` 回环往返 **25.7 ms**、0 控制台错误。**负向项重做**：首轮测得 1342 DOM（较 0.3.4 的 1315 多 27 节点 / +2.1%，同表面负向）→ 详情列表状态点改由 CSS `li::before` 绘制（每项省 1 个 DOM 节点，视觉不变）→ 重测 **1298**（较 0.3.4 −17 节点 / −1.3%，openMs 185 → 181 ms / −2.2%；条目随实时审计 55 → 60 项）。
- **真实原生窗与 bundle**（`bench/floating-0.3.5.json`，Win32 1800×1200@150%，独立状态目录 `state-035-bench` 经真实 host open 拉起）：导航 → ready **2,253 ms**（`navToReadyMs=2,251.63`），工作集 窗口 **46.9 MB** / detached Node 服务 **54.2 MB** / 6 个 WebView2 进程 **454.2 MB**；`SciDataFloatingWindow.exe` **27,136 B**（0.3.4 为 23,040 B；增量来自系统托盘、`WM_CLOSE` 拦截与 show-request 监听），WebView2 SDK DLL 947,280 B，`floating-server.js` **41,236 B**（新增 Range/CORS 媒体路由与 OPTIONS）、`floating-app.js` **79,931 B**、`floating-app.css` **65,229 B**。
- **包体与依赖**（`bench/package-stats-0.3.5.json`，最终 tarball 统计）：**37 个文件、约 8.76 MB**（精确字节见 `bench/package-stats-0.3.5.json`）；相对 0.3.4（3,719,868 B / 36 文件）增加约 5.04 MB——必需的 2,764,407 B 视频与 4 张新真实截图 3,181,183 B（视频页 952,077 / 浅色 881,419 / 移动端 762,009 / 降级 585,678），同时移除 4 张 0.3.3 旧内嵌面板截图 882,353 B；`client.js` **217,067 → 65,924 B（−69.6%）**，`lib/` JS 270,091 B（`index.js` 148,924 + `floating-server.js` 41,236 + `floating-app.js` 79,931）+ `floating-app.css` 65,229 B，PNG 5,613,281 B，运行时依赖仍只有 `yaml@2.9.1`。
- **验证与可复现**：TS **252/252**、Python **96/96**、`audit-0.3.5.json` 核对 **15** 个真实输入文件 SHA-256、`sync-dashboard --check` 通过；真实 DSH Web 与原生窗 UAT console/page/network error 0。

## 0.0. 0.3.3 真实对比（历史版本，2026-12-24）

- **插件 vs 直接调 Python CLI**（`bench/results-0.3.3.json`，9 样本、每样本 5 次热调用中位）：`ok` / 退出码 / `summary.json` / `cleaned.csv` SHA-256 **9/9 一致**。插件热调用均值 **630.75 ms**，CLI **618.21 ms**（+12.54 ms，约 +2.03%）；插件冷启动均值 **993.88 ms**。绝对耗时低于 0.3.2 的 858.43 / 865.01 ms，主要来自机器负载差异（同一脚本同机同轮测量），不据此声称算法提速。
- **加载 / 内存**（`bench/results-load-0.3.3.json`，15 个新 Node 进程中位；对照为冻结的 0.3.2 构建）：import **57.29 → 55.43 ms**、create **3.48 → 3.53 ms**、import 堆增量 **2,982,216 → 3,028,600 B**（2.844 → 2.888 MB）、import RSS 增量 **5,857,280 → 5,939,200 B**（5.586 → 5.664 MB）。导出数 64、工具数 4 不变；`lib/index.js` 因新增审计/校验模块从 92,202 B 增至 **104,014 B**；create/堆/RSS 的小幅增加如实保留，未改写成提升。
- **标准交互对照**（`bench/interaction-0.3.3.json`，Chrome headless/CDP 1440×1080，DSH 0.3.0-rc.5 隔离 home，新页面、two-RAF、11 轮中位，另用 CDP `Performance.getMetrics` 记主线程任务/样式/布局）：0.3.0 **8.3 ms / 335 节点**，0.3.1 **23.2 ms / 476 节点**，0.3.2 **8.4 ms / 132 节点**，0.3.3 **16.5 ms / 316 节点**（暖启动 16.15 ms、`TaskDuration` 14.97 ms、样式 ≈3.2 ms、布局 ≈1.9 ms）。相对 0.3.0：节点 **−19（−5.67%）**、耗时 **+8.2 ms**；相对 0.3.1：耗时 **−6.7 ms（−28.88%）**、节点 **−160（−33.61%）**；相对 0.3.2：**+8.1 ms / +184 节点**——0.3.3 按要求在首屏一次渲染完整只读界面（4 张展开卡 + 3 张紧凑卡，含环形图/时间轴/分段条/列画像/指纹），不再使用“只画摘要再点开”的渐进披露，这是公开的、有意的取舍；七卡全展开为 **595 节点**（14 行漂移、3 行性能、11 行审计），全部收起恢复 **316**，没有把内容藏起来还留在 DOM。
- **原生标签、筛选与实时刷新**：原生标签打开 7 轮中位 **22.5 ms**（0.3.2 22.4 ms；含宿主视图切换），同脚本宿主“对话→轨迹” **131.4 ms**（0.3.2 162.5 ms）。筛选 7 轮中位 **31.0 ms / 267 节点**（0.3.2 30.7 ms / 103 节点；0.3.3 筛选“离线基准”会展开该卡，节点更多属预期，耗时差 +0.3 ms 不予宣称）。实时刷新点击 **61 ms** 后回到 `live · 已刷新`。拖动/resize 改为 7 轮稳态测量：拖动帧时间中位 **31.8 ms**、`TaskDuration` **9.46 ms**；resize（+40×30 再恢复）帧时间 **32.0 ms**、`TaskDuration` **5.33 ms**。无头软件栅格下 double-rAF 被量化到 ≈16.7 ms 帧（单轮 raf1/raf2 约 14–18 ms），与 0.3.2 的单次 two-RAF 测量口径不同，**不做跨版本快慢结论**；曾实现的 transform 拖拽方案经探针测量（task 3.5–4.4 ms，与 left/top 同量级，无收益）后已回退。
- **只读审计口径**：首屏实时 KPI 来自 `bench/quality/demo-audit.json`（`scidata-audit/v1`，`readonly: true`）：保留 **30/30**、真实缺失率 **1/30 = 3.33%**、插补填充 **1**、异常截断 **1**、门禁 schema/quality/drift **OK/OK/OK → PASS**、指纹 `sha256:7b69cf34…`。离线合成基准（整体 85.85%、异常 F1 0.938、漂移 F1 1.0，冻结自 `bench/quality/results-0.3.0.json`）只出现在独立的折叠卡并带“离线 · synthetic / offline”徽标与免责声明。TS 与 Python 解析同一快照在 **17 个字段**上完全一致（`bench/audit-parity-0.3.3.json`）。
- **包体与依赖**（`bench/package-stats-0.3.3.json`，最终 tarball 统计）：0.3.2 **1,841,818 B** → 0.3.3 **约 2.01 MB**（约 +9%，最终精确字节以该 JSON 为准），**24 个文件**；`client.js` **165,168 → 206,173 B**，`lib/index.js` **92,202 → 104,014 B**，12 张 256 色 PNG **1,784,863 → 1,935,924 B**（其中核验时以最终打包字节为准）。运行时依赖仍只有 `yaml@2.9.1`，发布包不含 `src/tests/scripts/bench`。
- **验证与可复现**：TS **222/222**、Python **96/96**、`audit-0.3.3.json` 核对 **11** 个真实输入文件 SHA-256、`sync-dashboard --check` 通过；UAT 最终 console/pageerror/HTTP error **0**（详见 README 验证记录）。

## 0.1. 0.3.2 真实对比（历史版本，2026-12-23）

- **插件 vs 直接调 Python CLI**（`bench/results-0.3.2.json`，9 样本、每样本 5 次热调用中位）：`ok` / 退出码 / `summary.json` / `cleaned.csv` SHA-256 **9/9 一致**。插件热调用均值 **858.43 ms**，CLI **865.01 ms**，差值 **−6.58 ms**；插件冷启动均值 **1337.45 ms**。W1–W9 插件/CLI（ms）依次为 900.09/888.50、896.19/853.09、894.79/1041.21、965.85/1046.81、932.64/891.35、971.99/882.28、718.13/737.90、721.06/718.13、725.14/725.84；均值差含机器负载波动，不据此声称核心算法加速。
- **加载 / 内存**（`bench/results-load-0.3.2.json`，7 个新 Node 进程中位）：冻结 0.3.1 → 0.3.2，import **44.08 → 43.49 ms**、create **3.32 → 3.64 ms**、import 堆增量 **3,002,616 → 2,993,960 B**、import RSS 增量 **5,816,320 → 5,890,048 B**。核心代码未改，`lib/index.js` 两侧均 **92,202 B**；create/RSS 的小幅负向差为同机运行波动，未隐藏或改写成提升。
- **标准交互对照**（`bench/interaction-0.3.2.json`，Chrome headless/CDP 1440×1080，详情页内联入口，新页面、two-RAF、各 7 次中位）：0.3.0 **8.3 ms / 335 DOM 节点**，0.3.2 **8.4 ms / 132 节点**；相对 0.3.0 节点减少 **203（60.6%）**，耗时仅差 **+0.1 ms**。相对误标后回正为 0.3.1 的 **23.2 ms / 476 节点**，打开快 **14.8 ms**、节点少 **344**。首屏不是空壳：4 KPI、7 张摘要卡、筛选和窗口控制均可见；七卡全展开为 **490 节点**，包含 10 行漂移、4 行质量表、4 个指纹和 9 行审计，收起后恢复 132。
- **原生标签与完整 UAT**：最终 `conversation.view` 标签打开 7 次中位 **22.4 ms**（包含宿主视图切换），同脚本宿主“对话→轨迹”为 **162.5 ms**，不能与详情入口 8.4 ms 混用。筛选 7 次中位 **30.7 ms**、拖动 **8.7 ms**、resize 7 次中位 **10.9 ms**；逐次数组全部保留。拖动从上一版 13.8 ms 降至 8.7 ms；筛选/resize 的 two-RAF 结果受帧调度影响，本轮不宣称优于上一版，也没有挑选较低的一次。UAT 同时核对标签矩形、左右/底部停靠、最大化、折叠、缩放、tooltip、键盘/焦点恢复、390×844 移动端、浅色主题，最终控制台/pageerror/网络错误合计为 **0**。
- **包体与依赖**（`bench/package-stats-0.3.2.json`，最终 tarball 统计）：0.3.1 tarball 为 **2,063,064 B**，0.3.2 约 **1.84 MB（约 −10.7%）**，24 个文件、解包约 **2.20 MB**；精确最终字节以 JSON 为准。PNG **2,012,607 → 1,784,863 B**，核心 `lib/index.js` **92,202 B** 不变；client 包含原生标签、渐进披露和真实面板数据。运行时依赖仍只有 `yaml@2.9.1`，发布包不含 `src/tests/scripts/bench`。
- **质量与可复现**：Python 核心未改，沿用冻结 `bench/quality/results-0.3.0.json`（seed 20261222，三组各 1200 行）：整体准确率 **85.85%**、缺失修复准确率 **58.13%** / MAE **4.83597**、异常 F1 **0.938053** / 修复 MAE **25.58065**、漂移 F1 **1.0** / FPR **0%**，核心 vs CLI **5/5**、插件 vs CLI **5/5**。`audit-0.3.2.json` 对质量、契约、校验、manifest、基准、版本和 package 共 9 类文件做 SHA-256 核对。

## 0.2. 0.3.1 真实对比（历史版本，2026-12-23）

- **插件 vs 直接调 Python CLI**（`bench/results-0.3.1.json`）：9 个样本 `ok`/退出码/`summary.json`/`cleaned.csv` SHA-256 **9/9 一致**；插件热调用均值 **740.79 ms** vs CLI **739.92 ms**（+0.87 ms，约 +0.12%），冷启动均值 **1225.41 ms**；样本 W1–W9 热调用插件/CLI（ms）分别 785.89/778.69、782.85/792.57、783.24/784.83、777.67/800.32、806.67/798.96、813.45/803.74、639.72/639.88、646.53/628.87、631.05/631.40。原始结果与 0.3.0 文件名不同，保留 0.3.0 数据用于历史对照。
- **加载 / 内存**（`bench/results-load-0.3.1.json`，7 runs 新进程探针，中位数）：0.3.0 → 0.3.1：import 41.38 → 42.04 ms、create 3.24 → 3.21 ms、import 堆增量 2,989,320 → 2,984,280 B（2.861 → 2.846 MiB）、import RSS 增量 7,110,656 → 7,204,864 B（6.78 → 6.87 MiB）；核心 `lib/index.js` 未改动，仍 92,202 B。
- **真实浏览器交互**（`bench/interaction-0.3.1.json`，Chrome headless/CDP 1440×1080，详情页入口，中位数）：0.3.0 modal 打开 8.0 ms / 335 DOM 节点（7 runs）；0.3.1 浮窗从详情摘要打开 23.2 ms / 476 DOM 节点（5 runs，首轮冷启动 79.9 ms 未计入中位），从会话顶部入口打开 20.3 ms；0.3.1 筛选切换 16.7 ms、拖动响应 13.8 ms、resize 响应 6.1 ms。结论：0.3.1 新增拖拽/停靠/resize/筛选/审计行，打开延迟与 DOM 节点高于 0.3.0 只读 modal（+15.2 ms、+141 节点），这是公开记录的负向权衡，未通过删减真实内容或改口径隐藏。
- **质量评测**：Python 核心未改，沿用冻结的 `bench/quality/results-0.3.0.json`（seed 20261222，三组各 1200 行；缺失准确率 58.1%/MAE 4.836、异常 F1 0.938/修复 MAE 25.58、漂移 F1 1.0/FPR 0%，整体 85.85%，核心 vs CLI 5/5、插件 vs CLI 5/5）。
- **包体与依赖**（`bench/package-stats-0.3.1.json`）：tarball 约 **2.06 MB（约 1.97 MiB，精确字节以 `bench/package-stats-0.3.1.json` 为准）**、**24 个文件**、解包约 2.41 MB；其中 12 张 256 色 PNG 2,012,607 B（较 0.3.0 的 10 张 1,377,056 B 净增 635,551 B：新增 3 张交互/移动端/浅色截图并重制 9，删除旧 0.3.0 入口图）、JS 253,105 B（`lib/index.js` 92,202 B 未变 + `client.js` 160,903 B，较 0.3.0 +57,131 B）、文档约 147 KB；运行时依赖仍仅 `yaml@2.9.1`，发布包不含 `src/tests/scripts/bench`。tarball 相对 0.3.0（1,403,721 B）增长主要来自新增真实截图资产（+635,551 B），JS/核心增量仅 +57,131 B。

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

## 2. 插件 vs 直接调 Python CLI（`bench/results-0.3.0.json`）（0.3.0 历史）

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

## 3. 加载与内存（`bench/results-load-0.3.0.json`）（0.3.0 历史）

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
## 0.3.4 — 2026-12-25（系统级独立悬浮窗）

全部为真实本机实测（Windows 11 x64，2560×1600 @150%，Node v22.23.2，Python 3.12.14 / pandas 2.3.3 / numpy 2.3.5 / PyYAML 6.0.5，WebView2 Runtime 159.0.4402.78）；原始数据见 `bench/*-0.3.4.json`。

| 维度 | 0.3.3 | 0.3.4（浮窗） | 说明 |
| --- | --- | --- | --- |
| 插件 vs CLI 一致 | 9/9 | 9/9 | `results-0.3.4.json` |
| 热调用均值 | 630.75 ms | 622.87 ms | CLI 基线 609.05 ms（0.3.3 轮为 618.21 ms） |
| 调用开销 | +12.54 ms (+2.03%) | +13.82 ms (+2.27%) | 插件均值 − CLI 均值 |
| 冷启动均值 | 993.88 ms | 987.49 ms | |
| import 中位 | 52.31 ms | 50.94 ms | 7 runs，对照冻结 0.3.3 包 |
| create 中位 | 3.36 ms | 3.44 ms | +0.08 ms |
| import 堆增量 | 2.893 MB | 3.037 MB | +0.144 MB（+5.0%，如实记录的小幅回退） |
| import RSS 增量 | 5.547 MB | 5.844 MB | +0.297 MB |
| 冷导航 → 12 卡 | — | 185 ms | Chrome headless/CDP 5 runs 中位，真实回环服务，HTTP 缓存清空 |
| DOM / 卡 / 项 / KPI | 316（标签页） | 1342 / 12 / 58 / 6 | 不同表面，对比卡标「新表面」不计算误导百分比 |
| 筛选 / 固定 / 排序 / 主题 | 31.0 ms 筛选 | 均 <1 ms（量化 0） | 页面内 `performance.now()`，5 次中位 |
| 搜索 / 刷新往返 | — | 0.3 ms / 27.6 ms | `POST /api/refresh` |
| 控制台错误 | 0 | 0 | 5 轮均 0 |
| 真实 WebView2 就绪 | — | 2,338 ms（navToReady 2,339.09） | 1800×1200@150%，`window.log` 三次启动 2,292–2,338 ms |
| 工作集 | — | 窗口 47 MB / Node 服务 54.1 MB / 6×WebView2 455.2 MB | `Get-Process` 实时 |
| 原生窗 exe / SDK DLL | — | 23,040 B / 947,280 B | csc 4.0.30319（C# 5），WebView2 1.0.4443.33 |
| 浮窗 bundle | — | server 36,745 B / app.js 79,947 B / app.css 64,853 B | `lib/floating-*` |
| tarball | 2,012,198 B / 24 文件 | 约 3.72 MB / 36 文件（png 3,315,093 B，DLL 947,280 B） | 精确值见 `package-stats-0.3.4.json`；增量=3 枚 WebView2 DLL + 浮窗 bundle + 4 张新截图 |

**真实 UAT**：`tmp/float-uat/drive.mjs` 启停 detached server 与原生窗；DPA-aware `PrintWindow(PW_RENDERFULLCONTENT)` 抓到 1800×1200 真实窗口首屏（`shots/17-top.png` → `assets/screenshot-13-floating-window.png`）；浅色主题与底部屏由 headless Chrome 对同一真实回环服务抓取（`out/v6-light-top.png`、`out/v6-bottom.png`）；DSH 主窗最小化后窗口仍显示运行（`shots/11-now.png` → `assets/screenshot-17-floating-desktop.png`）。**环境约束**：本机工具派生的前景窗口无法获得 `WS_EX_TOPMOST` 覆盖（`SetWindowPos(HWND_TOPMOST)` 返回 True，`exStyle=0x50000`，但被宿主/豆包工作窗口层压制）；`ShowWindow(SW_RESTORE)` 可恢复显示。不作为已通过项宣称。

**测试**：TS 257/257（7 文件），Python 96/96，`tsc`（3 配置）0 错误，`audit --check` 13/13，`sync-dashboard --check` 通过。
