/**
 * System-level floating SciData data panel — vanilla TS/DOM app (no framework).
 *
 * Renders the read-only audit snapshot served by the detached loopback server
 * (`floating-server.ts`) inside the native WebView2 window host
 * (`floating/window/SciDataFloatingWindow.cs`), or in any browser for preview.
 *
 * Information architecture (aligned with dsh-context's density, extended):
 *   - custom title bar (drag, pin, dock, theme, collapse, minimise, maximise)
 *   - compact KPI strip: real-time read-only audit metrics only
 *   - card grid: retention ring + legend, per-column profile bars, quality
 *     gates + drift, pipeline stage bar, split bars, performance/package,
 *     provenance/audit files, and a clearly separated collapsed
 *     "离线合成基准评测 · synthetic/offline" card
 *   - item-by-item inspector: hover preview, click to pin, type filter, sort,
 *     search, keyboard navigation, live linkage with KPI/column rows
 * Refresh is event-driven (SSE) + manual; it pauses when hidden or collapsed
 * and is throttled/debounced. Nothing here ever mutates data.
 */
import {
  FLOATING_SCHEMA,
  isValidFloatingSnapshot,
  type FloatingSnapshot,
  type JsonRecord,
} from './types.ts'
import {
  CLEANING_RULE_PARAM_SPECS,
  FILL_STRATEGIES,
  OUTLIER_METHODS,
  cleaningRuleColumnAction,
  cleaningRuleSummary,
  diffCleaningRules,
  parseCleaningRules,
  sameCleaningRules,
  type CleaningNumericParam,
  type CleaningRules,
} from '../cleaning/rules.ts'
import type { CleaningRunRecord, CleaningStatePayload, ConversationDataFile, ConversationScopeInfo } from './cleaning.ts'
import {
  ITEM_TYPES,
  TYPE_LABEL,
  TYPE_ORDER,
  STATUS_ORDER,
  PREFS_KEY,
  type AnyRec,
  type ItemType,
  type ItemStatus,
  type BrowserItem,
  type FloatingUiState,
} from './ui/types.ts'
import {
  esc,
  basenameOf,
  isRec,
  rec,
  arr,
  num,
  fmtInt,
  fmtPct,
  fmtMs,
  fmtBytes,
  fmtMb,
  shortHash,
  clockTime,
  parseSnapshot,
  isEmptySnapshot,
  EMPTY_CONVERSATION_TITLE,
  EMPTY_CONVERSATION_HINT,
} from './ui/format.ts'
import {
  type Tone,
  fmtNum,
  type SampleSeries,
  sampleSeries,
  seriesLabels,
  type CellSlice,
  type CellComposition,
  cellComposition,
  type TreemapRect,
  squarify,
  type TreemapCell,
  type TreemapGroup,
  type TreemapModel,
  columnTreemap,
  type LineSeriesDef,
  type LineMarker,
  type LineThreshold,
  type LineChartOptions,
  type BubbleMetric,
  bubbleMetrics,
  type CompareRow,
  compareRows,
} from './ui/chart-model.ts'
import {
  ringSvg,
  donutSvg,
  treemapSvg,
  lineChartSvg,
  bubbleChartSvg,
} from './ui/charts.ts'
import {
  type KpiDef,
  gateStatus,
  liveKpis,
  buildItems,
  filterItems,
  chartCsvRows,
} from './ui/model.ts'
import {
  captureScrollMemory as captureRootScroll,
  restoreScrollMemory as restoreRootScroll,
  replaceHtmlPreservingScroll as replaceRootHtml,
  scrollCleanerToTop as scrollRootCleaner,
  type ScrollMemoryEntry,
} from './ui/scroll.ts'
import {
  buildReadonlyAuditSummary,
  buildReadonlyAuditReportMarkdown,
  buildReadonlyAuditReportJson,
} from './exports/readonly-audit.ts'
import {
  MEDIA_MIRROR_MODE_OPTIONS,
  buildMediaSettingsDialogModel,
  parseMirrorLines,
  type MediaSettingsDialogModel,
} from './ui/media-settings.ts'

export {
  ITEM_TYPES,
  TYPE_LABEL,
  type ItemType,
  type ItemStatus,
  type BrowserItem,
  type FloatingUiState,
} from './ui/types.ts'
export {
  esc,
  num,
  fmtInt,
  fmtPct,
  fmtMs,
  fmtBytes,
  fmtMb,
  shortHash,
  clockTime,
  parseSnapshot,
  isEmptySnapshot,
  EMPTY_CONVERSATION_TITLE,
  EMPTY_CONVERSATION_HINT,
} from './ui/format.ts'
export {
  type KpiDef,
  liveKpis,
  buildItems,
  filterItems,
  chartCsvRows,
} from './ui/model.ts'
export {
  ringSvg,
  donutSvg,
  treemapSvg,
  lineChartSvg,
  bubbleChartSvg,
} from './ui/charts.ts'
export {
  type Tone,
  fmtNum,
  type SampleSeries,
  sampleSeries,
  seriesLabels,
  type CellSlice,
  type CellComposition,
  cellComposition,
  type TreemapRect,
  squarify,
  type TreemapCell,
  type TreemapGroup,
  type TreemapModel,
  columnTreemap,
  type LineSeriesDef,
  type LineMarker,
  type LineThreshold,
  type LineChartOptions,
  type BubbleMetric,
  bubbleMetrics,
  type CompareRow,
  compareRows,
} from './ui/chart-model.ts'
export {
  buildReadonlyAuditSummary,
  buildReadonlyAuditReportMarkdown,
  buildReadonlyAuditReportJson,
} from './exports/readonly-audit.ts'

function captureScrollMemory(): ScrollMemoryEntry[] {
  return captureRootScroll(root)
}

function restoreScrollMemory(entries: readonly ScrollMemoryEntry[]): void {
  restoreRootScroll(root, entries)
}

function replaceHtmlPreservingScroll(host: HTMLElement, html: string, options: { reset?: boolean } = {}): void {
  replaceRootHtml(root, host, html, options)
}

function scrollCleanerToTop(): void {
  scrollRootCleaner(root)
}
// ---------------------------------------------------------------------------
// DOM rendering
// ---------------------------------------------------------------------------

let state: FloatingUiState = {
  snapshot: null,
  theme: 'dark',
  filter: 'all',
  query: '',
  sort: 'type',
  pinnedId: null,
  hoverId: null,
  activeIndex: 0,
  benchOpen: false,
  sse: 'connecting',
  refreshing: false,
  native: false,
  collapsed: false,
  topmost: false,
  maximized: false,
  dockOpen: false,
  inspectorOpen: true,
  flash: null,
  flashUntil: 0,
}

let root: HTMLElement | null = null
let itemsCache: BrowserItem[] = []
let visibleCache: BrowserItem[] = []
let lastRefreshAt = 0
let eventSource: EventSource | null = null
let snapshotFetching = false
let cleaningState: CleaningStatePayload | null = null
let cleaningError: string | null = null
let cleaningBusy = false
let cleaningBaselineBusy = false
let cleaningName = ''
// 0.3.16: explicit CSV source binding controls (shared state on the server).
let cleaningSourcePath = ''
let cleaningSourceBusy = false
// 0.3.23: derived-result deletion controls (raw inputs are never selectable/deletable).
let derivedChecked = new Set<string>()
let derivedDeleteDialog: { open: boolean; mode: 'selected' | 'all'; paths: string[]; names: string[]; busy: boolean; error: string | null } = {
  open: false,
  mode: 'selected',
  paths: [],
  names: [],
  busy: false,
  error: null,
}
let cleaningFetching = false
let autoScanTimer: number | null = null
let cleaningDraftTimer: number | null = null
let cleaningPendingRules: CleaningRules | null = null
let cleaningPendingPresetId: string | null = null
let cleaningLastRenderKey = ''
const CLEANER_CLIENT_ID = `float-${Math.random().toString(36).slice(2, 10)}`

// 0.3.26: interaction polish state (all local UI state; never mutates data).
let cleaningValidation: { tone: 'info' | 'warn' | 'fail'; text: string } | null = null
let cleaningOutcome: { tone: 'ok' | 'fail' | 'info'; text: string; at: number } | null = null
let sourceSearch = ''
let sourceFilter: 'all' | 'raw' | 'derived' = 'all'
let sourceSort: 'time' | 'name' | 'rows' = 'time'
const collapsedSourceGroups = new Set<string>()
// 0.3.38: current-conversation derived results are collapsed by default; the
// section header shows the count and expands on demand (search/filter still
// force-expand matching derived rows).
let derivedSectionExpanded = false
let presetDialog: { mode: 'rename' | 'export' | 'import' | null; title: string; value: string; error: string | null; busy: boolean } = {
  mode: null, title: '', value: '', error: null, busy: false,
}
let sourceSwitchDialog: { open: boolean; path: string; latest: boolean; name: string; busy: boolean } = {
  open: false, path: '', latest: false, name: '', busy: false,
}
// 0.3.39: panel settings → "媒体与缓存" (pause/resume, concurrency, rate,
// mirrors, clear managed cache). Reads/writes only /api/media/settings + clear.
let mediaSettingsDialog: {
  open: boolean
  loading: boolean
  busy: boolean
  error: string | null
  model: MediaSettingsDialogModel | null
  clearConfirm: boolean
} = {
  open: false,
  loading: false,
  busy: false,
  error: null,
  model: null,
  clearConfirm: false,
}
let toastState: { text: string; tone: 'ok' | 'fail' | 'info' | 'warn'; until: number } | null = null

const FILL_LABELS: Record<string, string> = {
  median: '中位数填充 (median)',
  mean: '均值填充 (mean)',
  ffill: '前向填充 (ffill)',
  bfill: '后向填充 (bfill)',
  constant: '常数填充 (constant)',
}
const OUTLIER_LABELS: Record<string, string> = {
  iqr: 'IQR 四分位截断',
  mad: 'MAD 绝对中位差',
  zscore: 'Z-score 标准差',
  percentile: '分位数缩尾 (percentile)',
}

function webview(): { postMessage: (message: string) => void; addEventListener: (type: string, listener: (event: { data: unknown }) => void) => void } | null {
  const candidate = (window as unknown as { chrome?: { webview?: { postMessage?: unknown; addEventListener?: unknown } } }).chrome?.webview
  if (candidate && typeof candidate.postMessage === 'function' && typeof candidate.addEventListener === 'function') {
    return candidate as { postMessage: (message: string) => void; addEventListener: (type: string, listener: (event: { data: unknown }) => void) => void }
  }
  return null
}

function sendToHost(message: AnyRec): void {
  const target = webview()
  if (!target) return
  try { target.postMessage(JSON.stringify(message)) } catch { /* host gone; panel keeps running in browser fallback */ }
}

function loadPrefs(): void {
  try {
    const raw = localStorage.getItem(PREFS_KEY)
    if (!raw) return
    const parsed = JSON.parse(raw) as AnyRec
    if (parsed.theme === 'light' || parsed.theme === 'dark') state.theme = parsed.theme
    if (typeof parsed.benchOpen === 'boolean') state.benchOpen = parsed.benchOpen
    if (parsed.filter === 'all' || ITEM_TYPES.includes(parsed.filter as ItemType)) state.filter = parsed.filter as ItemType | 'all'
    if (parsed.sort === 'type' || parsed.sort === 'name' || parsed.sort === 'status') state.sort = parsed.sort
    if (typeof parsed.pinnedId === 'string') state.pinnedId = parsed.pinnedId
    // 0.3.8: the detail inspector always starts open on every launch/restore.
    // A previously persisted `inspectorOpen: false` (for example from 0.3.5,
    // before the recovery tab existed) must never hide the inspector by
    // default; closing it during a session still shows the right-edge tab.
  } catch { /* storage unavailable */ }
}

function savePrefs(): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify({
      theme: state.theme,
      benchOpen: state.benchOpen,
      filter: state.filter,
      sort: state.sort,
      pinnedId: state.pinnedId,
    }))
  } catch { /* ignore */ }
}

function snapshot(): FloatingSnapshot | null {
  return state.snapshot
}

function flash(text: string, tone: 'ok' | 'fail' | 'info' | 'warn' = 'info'): void {
  state.flash = text
  state.flashUntil = Date.now() + 1800
  renderStatusbar()
  toast(text, tone)
  window.setTimeout(() => {
    if (Date.now() >= state.flashUntil) { state.flash = null; renderStatusbar() }
  }, 1900)
}

/** 0.3.26: transient capsule/toast feedback for every explicit operation. */
function toast(text: string, tone: 'ok' | 'fail' | 'info' | 'warn' = 'info'): void {
  const host = root?.querySelector<HTMLElement>('[data-region="toast"]')
  if (!host) return
  toastState = { text, tone, until: Date.now() + 2200 }
  host.innerHTML = `<div class="sd-toast sd-toast-${tone}" role="status">${esc(text)}</div>`
  window.setTimeout(() => {
    if (toastState && Date.now() >= toastState.until) {
      toastState = null
      const current = root?.querySelector<HTMLElement>('[data-region="toast"]')
      if (current) current.innerHTML = ''
    }
  }, 2300)
}

// --- title bar -------------------------------------------------------------

const ICONS: Record<string, string> = {
  media: '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><circle cx="8" cy="8" r="2.3" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M8 1.8v1.5M8 12.7v1.5M1.8 8h1.5M12.7 8h1.5M3.6 3.6l1.1 1.1M11.3 11.3l1.1 1.1M12.4 3.6l-1.1 1.1M4.7 11.3l-1.1 1.1" stroke="currentColor" stroke-width="1.35" stroke-linecap="round"/></svg>',
  refresh: '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M13.2 8a5.2 5.2 0 1 1-1.5-3.7M13.2 2.6v3h-3" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  theme: '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><circle cx="8" cy="8" r="5.6" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M8 2.4a5.6 5.6 0 0 1 0 11.2z" fill="currentColor"/></svg>',
  pin: '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M9.6 2.2l4.2 4.2-1.4 1.4-1.2-.4-2.4 2.4.5 2.5-1.2 1.2-2.6-2.6-3 3-.7-.7 3-3-2.6-2.6 1.2-1.2 2.5.5 2.4-2.4-.4-1.2z" fill="currentColor"/></svg>',
  dock: '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><rect x="2" y="2.5" width="12" height="11" rx="1.6" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M6.6 2.5v11" stroke="currentColor" stroke-width="1.4"/></svg>',
  collapse: '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M3.5 9.5l4.5-4 4.5 4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  expand: '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M3.5 6.5l4.5 4 4.5-4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  minimize: '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M3.5 8.5h9" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
  maximize: '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><rect x="3.2" y="3.2" width="9.6" height="9.6" rx="1.4" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>',
  restore: '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><rect x="5" y="5" width="8" height="8" rx="1.2" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M3.2 10.6V4.6c0-.8.6-1.4 1.4-1.4h6" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>',
  close: '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
  copy: '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><rect x="5.5" y="5.5" width="7.5" height="7.5" rx="1.3" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M10.5 5.5V4.3c0-.7-.5-1.3-1.2-1.3H4.3c-.8 0-1.3.6-1.3 1.3v5c0 .7.5 1.2 1.3 1.2h1.2" fill="none" stroke="currentColor" stroke-width="1.3"/></svg>',
  chevron: '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M5 6.5l3 3 3-3" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  chevronLeft: '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M10 3.5L5.5 8l4.5 4.5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>',
}

function headerStatusText(): string {
  const snap = snapshot()
  if (!snap) return '正在连接只读审计服务…'
  const liveChecked = clockTime(snap.floating.liveCheckedAt)
  return `只读核验 ${liveChecked} · rev ${snap.floating.revision}`
}

function renderTitlebar(): void {
  const bar = root?.querySelector<HTMLElement>('[data-region="titlebar"]')
  if (!bar) return
  const snap = snapshot()
  const version = String(snap?.floating.version ?? snap?.pluginVersion ?? '0.3.39')
  const sseTone = state.sse === 'live' ? 'ok' : state.sse === 'connecting' ? 'warn' : 'off'
  const sseLabel = state.collapsed ? '已折叠' : state.sse === 'live' ? '实时' : state.sse === 'connecting' ? '连接中' : '重连中'
  bar.innerHTML = `
    <div class="tb-left" data-role="tb-status">
      <span class="brand-dot"></span>
      <span class="brand-name">SciData</span>
      <span class="brand-sub">数据面板</span>
      <span class="chip chip-ver">v${esc(version)}</span>
      <span class="chip chip-ro">只读审计</span>
      <span class="pill pill-live pill-${sseTone}"><i></i>${esc(sseLabel)}</span>
      <span class="tb-status">${esc(headerStatusText())}</span>
    </div>
    <div class="tb-right">
      <button class="tbtn tbtn-settings" data-act="media-settings" title="设置 · 媒体与缓存" aria-label="媒体与缓存设置" aria-haspopup="dialog">${ICONS.media}<span class="tbtn-label">媒体与缓存</span></button>
      <button class="tbtn ${state.refreshing ? 'spin' : ''}" data-act="refresh" title="只读刷新 (r)" aria-label="只读刷新">${ICONS.refresh}</button>
      <button class="tbtn" data-act="theme" title="切换深色/浅色 (t)" aria-label="切换主题">${ICONS.theme}</button>
      ${state.native ? `
      <button class="tbtn ${state.topmost ? 'on' : ''}" data-act="pin" title="窗口置顶" aria-label="窗口置顶" aria-pressed="${state.topmost}">${ICONS.pin}</button>
      <div class="dock-wrap">
        <button class="tbtn" data-act="dock-toggle" title="停靠到屏幕边缘" aria-label="停靠菜单" aria-expanded="${state.dockOpen}">${ICONS.dock}</button>
        ${state.dockOpen ? `<div class="menu" role="menu">
          <button class="menu-item" data-act="dock" data-value="left" role="menuitem">⇤ 停靠左半屏</button>
          <button class="menu-item" data-act="dock" data-value="right" role="menuitem">⇥ 停靠右半屏</button>
          <button class="menu-item" data-act="dock" data-value="top" role="menuitem">⇡ 停靠上半屏</button>
          <button class="menu-item" data-act="dock" data-value="bottom" role="menuitem">⇣ 停靠下半屏</button>
          <button class="menu-item" data-act="dock" data-value="fill" role="menuitem">⛶ 铺满当前屏</button>
          <button class="menu-item" data-act="dock" data-value="center" role="menuitem">◎ 居中并恢复默认尺寸</button>
        </div>` : ''}
      </div>
      <button class="tbtn" data-act="collapse" title="${state.collapsed ? '展开面板' : '折叠为标题栏'}" aria-label="折叠或展开">${state.collapsed ? ICONS.expand : ICONS.collapse}</button>
      <button class="tbtn" data-act="minimize" title="最小化" aria-label="最小化">${ICONS.minimize}</button>
      <button class="tbtn" data-act="maximize" title="${state.maximized ? '还原' : '最大化'}" aria-label="最大化或还原">${state.maximized ? ICONS.restore : ICONS.maximize}</button>
      <button class="tbtn tbtn-close" data-act="close" title="关闭浮窗" aria-label="关闭">${ICONS.close}</button>` : ''}
    </div>`
}

// --- KPI strip -------------------------------------------------------------

function renderKpis(): void {
  const host = root?.querySelector<HTMLElement>('[data-region="kpis"]')
  if (!host) return
  const snap = snapshot()
  if (!snap) { host.innerHTML = '<div class="skeleton-row"><i></i><i></i><i></i><i></i><i></i><i></i></div>'; return }
  if (isEmptySnapshot(snap)) {
    host.innerHTML = `<div class="empty-banner" data-role="empty-state" data-empty="true">
      <span class="empty-banner-ico">∅</span>
      <span class="empty-banner-main"><b>${EMPTY_CONVERSATION_TITLE}</b><span>${esc(EMPTY_CONVERSATION_HINT)}</span></span>
      <span class="empty-tags"><em>只读审计</em><em>确认后才清洗</em><em>不显示默认 demo</em></span>
    </div>`
    return
  }
  const kpis = liveKpis(snap)
  host.innerHTML = kpis.map((kpi) => {
    const active = state.pinnedId === kpi.id || state.hoverId === kpi.id
    const width = Math.round(Math.max(0, Math.min(1, kpi.bar)) * 100)
    return `<button class="kpi kpi-${kpi.tone} kpi-h-${kpi.hue} ${active ? 'is-active' : ''}" data-act="item" data-item-id="${esc(kpi.id)}" title="点击固定到逐项详情浏览器">
      <span class="kpi-top"><span class="kpi-label"><i class="kpi-hue-dot"></i>${esc(kpi.label)}</span><em class="kpi-sub-en">${esc(kpi.sub)}</em></span>
      <span class="kpi-value">${esc(kpi.value)}<small>${esc(kpi.unit)}</small></span>
      <span class="kpi-foot">${esc(kpi.foot)}</span>
      <span class="kpi-bar"><i style="width:${width}%"></i></span>
    </button>`
  }).join('')
}

// --- cards -----------------------------------------------------------------

function liveColsRows(snap: FloatingSnapshot): string {
  const columns = arr<AnyRec>(rec(snap.live).columns)
  const maxPsi = Math.max(0.001, ...columns.map((c) => num(c.psi)))
  return columns.map((column) => {
    const name = String(column.name ?? '—')
    const item = itemsCache.find((i) => i.id === `column:${name}`)
    const status = item?.status ?? 'info'
    const active = state.pinnedId === `column:${name}` || state.hoverId === `column:${name}`
    const psiW = Math.round(Math.max(0, Math.min(1, num(column.psi) / maxPsi)) * 100)
    const missW = Math.round(Math.max(0, Math.min(1, num(column.missingRatio) * 8)) * 100)
    return `<div class="colrow ${active ? 'is-active' : ''}" data-coltype="${esc(String(column.type ?? 'unknown'))}" data-act="item" data-item-id="column:${esc(name)}" tabindex="0">
      <span class="dot dot-${status}"></span>
      <span class="col-name">${esc(name)}</span>
      <span class="tag tag-type">${esc(String(column.type ?? '—'))}</span>
      <span class="col-metrics">
        <span class="col-metric"><i>缺失</i><b class="mini-bar"><em style="width:${missW}%"></em></b><u>${fmtPct(column.missingRatio, 2)}</u></span>
        <span class="col-metric"><i>PSI</i><b class="mini-bar mini-psi"><em style="width:${psiW}%"></em></b><u>${column.psi === null || column.psi === undefined ? '—' : num(column.psi).toFixed(3)}</u></span>
      </span>
      <span class="col-flags">${num(column.filled) > 0 ? `<span class="tag tag-fill">填 ${fmtInt(column.filled)}</span>` : ''}${num(column.clipped) > 0 ? `<span class="tag tag-clip">截 ${fmtInt(column.clipped)}</span>` : ''}<span class="col-count">${fmtInt(column.count)} 行</span></span>
    </div>`
  }).join('')
}

function gatesBody(snap: FloatingSnapshot): string {
  const gates = rec(rec(snap.live).gates)
  const drift = rec(rec(snap.live).drift)
  const gateItem = (key: string, text: string): string => {
    const item = itemsCache.find((i) => i.id === `gate:${key}`)
    const tone = item?.status ?? 'info'
    return `<button class="gate gate-${tone}" data-act="item" data-item-id="gate:${key}" title="点击查看详情">
      <i class="dot dot-${tone}"></i><span>${esc(key)}</span><b>${esc(text)}</b></button>`
  }
  const pass = Math.max(0, Math.min(1, num(drift.checked) > 0 ? num(drift.passed) / num(drift.checked) : 0))
  const stateBaseline = rec(cleaningState?.baseline)
  const stateBaselineStatus = String(stateBaseline.status ?? '')
  const stateBaselineApplicable = stateBaseline.applicable
  const stateOverallGate = String(rec(rec(rec(cleaningState?.lastRun).results).gates).overall ?? '')
  const baselineNA = stateBaselineApplicable === false || drift.baselineApplicable === false || stateOverallGate === 'CROSS_DATASET'
  const pending = rec(rec(snap.live).cleaning).pending === true
  const baselineAwaiting = !baselineNA && pending
  const baselineStatus = stateBaselineApplicable === false && stateBaselineStatus
    ? stateBaselineStatus
    : String(drift.baselineStatus ?? stateBaselineStatus ?? '')
  const baselineLabel = baselineStatus === 'missing' ? '无基线' : baselineStatus === 'stale' ? '基线过期' : baselineStatus === 'cross-dataset' ? '跨数据集' : '基线已就绪'
  const baselineSaved = cleaningState?.baseline?.applicable === true
  const baselineSavedSinceRun = baselineNA && baselineSaved
  const baselineSource = String(drift.baselineSource ?? cleaningState?.baseline?.source ?? '—')
  const baselineRows = drift.baselineRows === null || drift.baselineRows === undefined
    ? (cleaningState?.baseline?.rows ?? null)
    : drift.baselineRows
  const lastRunNeedsRecheck = cleaningState?.lastRunNeedsRecheck === true
  const overallText = String(gates.overall ?? '—')
  // 0.3.38: direct CROSS_DATASET / rebuild-baseline copy with an inline one-step
  // button (save this raw file's own baseline + read-only re-validate → PASS/FAIL).
  const contractLine = baselineNA
    ? baselineSavedSinceRun
      ? `当前原始文件独立基线已保存（${esc(baselineSource)}，${baselineRows === null ? '—' : fmtInt(baselineRows)} 行）；尚无当前文件的已确认清洗结果，点击「确认并清洗」后直接按此基线给出 PASS/FAIL（不会自动清洗、不修改原始文件）。`
      : baselineStatus === 'stale'
        ? `基线过期（STALE_BASELINE）· 需重建 baseline：当前原始文件 SHA-256 已变化。点击下方「设为当前数据基线并复验」为当前文件独立保存基线并只读复验，直接给出 PASS/FAIL；不自动清洗、不修改原始文件。`
        : baselineStatus === 'missing'
          ? `无基线（NO_BASELINE）· 需重建 baseline：当前原始文件尚未保存独立基线。点击下方「设为当前数据基线并复验」只读保存并复验，直接给出 PASS/FAIL；不自动清洗、不修改原始文件。`
          : `跨数据集（CROSS_DATASET）· 需重建 baseline：当前数据与已有基线不是同一数据集，已跳过旧基线比对。点击下方「设为当前数据基线并复验」为当前原始文件独立保存基线并只读复验，直接给出 PASS/FAIL；不自动清洗、不修改原始文件。`
    : baselineAwaiting
      ? lastRunNeedsRecheck
        ? `当前原始文件独立基线已保存（${esc(baselineSource)}，${baselineRows === null ? '—' : fmtInt(baselineRows)} 行）· 最近一次确认结果尚未按新基线判定，点击下方按钮只读复验给出 PASS/FAIL（不会重新清洗、不修改原始文件）。`
        : `当前原始文件独立基线已保存（${esc(baselineSource)}，${baselineRows === null ? '—' : fmtInt(baselineRows)} 行）· 确认清洗后按基线校验并给出 PASS/FAIL（不自动修改数据）。`
      : `当前原始文件独立基线已保存（${esc(baselineSource)}，${baselineRows === null ? '—' : fmtInt(baselineRows)} 行）· 最近一次只读复验 ${esc(overallText)} · 只读校验，不自动修改数据`
  const baselineBusy = cleaningBaselineBusy || cleaningBusy || cleaningState?.running === true
  const baselineCanRebuild = Boolean(cleaningState?.baselineCanRebuild) && !baselineBusy
  const baselineAction = `<div class="baseline-actions">
      <button type="button" class="btn-baseline" data-act="baseline-rebuild" ${baselineCanRebuild ? '' : 'disabled'} title="按当前原始文件独立保存只读基线并立即只读复验 PASS/FAIL（不重新清洗、不修改原始文件）">${cleaningBaselineBusy ? '正在保存基线并复验…' : '设为当前数据基线并复验'}</button>
      <span class="baseline-state">${baselineNA ? (baselineSavedSinceRun ? '基线已保存 · 待确认清洗' : `${baselineLabel} · 需重建 baseline`) : lastRunNeedsRecheck ? '基线已就绪 · 待只读复验' : baselineAwaiting ? '基线已就绪' : `基线已就绪 · ${overallText}`}</span>
    </div>`
  return `<div class="gates-layout">
    <div class="gates">${gateItem('schema', String(gates.schema ?? '—'))}${gateItem('quality', String(gates.quality ?? '—'))}${gateItem('drift', String(gates.drift ?? '—'))}${gateItem('overall', String(gates.overall ?? '—'))}</div>
    <div class="drift-line"><div class="drift-ring">${ringSvg(pass, 56, 6, baselineNA ? 'info' : (num(drift.failed) > 0 ? 'fail' : 'ok'))}</div>
      <div class="drift-facts">
        <div class="fact"><b>${baselineNA ? (baselineSavedSinceRun ? '待复验' : '—') : baselineAwaiting ? '—' : `${fmtInt(drift.passed)}/${fmtInt(drift.checked)}`}</b><span>${baselineNA ? (baselineSavedSinceRun ? '待确认清洗' : '需重建 baseline') : baselineAwaiting ? '待判定' : '列通过'}</span></div>
        <div class="fact"><b>${drift.maxPsi === null || drift.maxPsi === undefined || baselineAwaiting ? '—' : num(drift.maxPsi).toFixed(3)}</b><span>max PSI</span></div>
        <div class="fact"><b>${baselineNA ? (baselineSavedSinceRun ? '已保存' : '需重建') : baselineAwaiting ? '基线就绪' : `${fmtInt(drift.warned)} / ${fmtInt(drift.failed)}`}</b><span>${baselineNA ? 'baseline' : baselineAwaiting ? '待清洗/复验' : '告警/失败'}</span></div>
      </div>
    </div>
    <div class="baseline-panel" data-role="gate-baseline-panel">
      <div class="baseline-head"><b>漂移基线（按原始文件独立）</b><span class="baseline-pill">${baselineNA ? (baselineSavedSinceRun ? '已保存' : `${baselineLabel} · 需重建`) : baselineAwaiting ? '待确认清洗' : '基线已就绪'}</span></div>
      <div class="hint-line">${contractLine}</div>
      ${baselineAction}
    </div>
  </div>`
}

function cleanBody(snap: FloatingSnapshot): string {
  const cleaning = rec(rec(snap.live).cleaning)
  const fill = rec(cleaning.fill)
  const clip = rec(cleaning.clip)
  const retained = num(cleaning.retainedRatio)
  const missPct = num(cleaning.missingRate)
  const metricRows = Object.entries(rec(rec(rec(snap.live).summary).metrics)).map(([name, m]) => {
    const metric = rec(m)
    const filled = num(rec(fill)[name])
    const clipped = num(rec(rec(clip)[name]).clipped)
    return `<div class="split-row"><span class="split-name">${esc(name)}</span><span class="split-bar"><i class="seg-fill" style="width:${Math.min(100, filled * 12)}%"></i><i class="seg-clip" style="width:${Math.min(100, clipped * 12)}%"></i></span><span class="split-val">填 ${fmtInt(filled)} · 截 ${fmtInt(clipped)}</span></div>`
  }).join('')
  const pending = cleaning.pending === true
  return `<div class="clean-top">
      <div class="ring-wrap">${ringSvg(retained, 86, 9, pending ? 'info' : (retained >= 0.99 ? 'ok' : 'warn'))}<div class="ring-cap">行保留率</div></div>
      <ul class="legend">
        <li><i class="lg lg-in"></i><span>输入行</span><b>${fmtInt(cleaning.rowsIn)}</b></li>
        <li><i class="lg lg-out"></i><span>输出行</span><b>${fmtInt(cleaning.rowsOut)}</b></li>
        <li><i class="lg lg-drop"></i><span>丢弃行</span><b>${fmtInt(cleaning.rowsDropped)}</b></li>
        <li><i class="lg lg-fill"></i><span>${pending ? '缺失（待清洗）' : '缺失 → 填充'}</span><b>${pending ? fmtInt(cleaning.missingCells) : `${fmtInt(cleaning.missingCells)} → ${fmtInt(cleaning.filled)}`}</b></li>
        <li><i class="lg lg-clip"></i><span>${pending ? '异常候选' : '异常截断'}</span><b>${pending ? fmtInt(cleaning.outlierCandidates) : fmtInt(cleaning.clipped)}</b></li>
      </ul></div>
    <div class="split-block"><div class="split-head"><span>分指标：填充 vs 截断</span><em>${pending ? `只读原始输入画像 · 缺失率 ${missPct.toFixed(3)} · 待确认清洗` : `缺失率 ${missPct.toFixed(3)} · ${esc(String(cleaning.fillStrategy ?? '—'))} / ${esc(String(cleaning.outlierMethod ?? '').toUpperCase())}`}</em></div>${metricRows}</div>
    ${pending ? `<div class="hint-line">只读原始输入画像（尚未清洗）：缺失 ${fmtInt(cleaning.missingCells)} 格、异常候选 ${fmtInt(cleaning.outlierCandidates)} 处；点击左侧「确认并清洗」后才生成清洗结果。</div>` : ''}`
}

function stageBody(snap: FloatingSnapshot): string {
  const live = rec(snap.live)
  const cleaning = rec(live.cleaning)
  const gates = rec(live.gates)
  const stages: Array<{ key: string; label: string; value: string; ratio: number; tone: ItemStatus; item?: string }> = [
    { key: 'in', label: '读入样本', value: `${fmtInt(cleaning.rowsIn)} 行`, ratio: 1, tone: 'ok', item: 'clean:rows' },
    { key: 'fill', label: '缺失填充', value: `${fmtInt(cleaning.filled)} 格`, ratio: Math.max(0.08, num(cleaning.filled) / Math.max(1, num(cleaning.rowsIn))), tone: 'info', item: 'clean:fill' },
    { key: 'clip', label: '异常截断', value: `${fmtInt(cleaning.clipped)} 处`, ratio: Math.max(0.08, num(cleaning.clipped) / Math.max(1, num(cleaning.rowsIn))), tone: 'warn', item: 'clean:clip' },
    { key: 'gate', label: '门禁校验', value: String(gates.overall ?? '—'), ratio: 1, tone: gateStatus(gates.overall), item: 'gate:overall' },
    { key: 'fp', label: '指纹签发', value: shortHash(live.fingerprint, 8), ratio: 1, tone: 'ok', item: 'fingerprint:run' },
  ]
  const cells = stages.map((stage, index) => `<button class="stage stage-${stage.tone} stage-c${index + 1}" data-act="item" data-item-id="${esc(stage.item ?? '')}" title="点击查看详情">
      <span class="stage-idx">${index + 1}</span><span class="stage-dot"></span><b>${esc(stage.label)}</b><em>${esc(stage.value)}</em></button>`).join('')
  const bar = stages.map((stage, index) => `<i class="seg-c${index + 1}" style="flex:${Math.max(1, Math.round(stage.ratio * 10))}"></i>`).join('')
  const summary = rec(live.summary)
  const groups = rec(summary.groups)
  const unique = rec(groups.unique)
  const uniqueText = Object.entries(unique).map(([k, v]) => `${k.replace(/^unique_/, '')} ${fmtInt(v)}`).join(' · ') || '—'
  const primary = String(summary.primaryMetric ?? '—')
  return `<div class="stage-bar" aria-hidden="true">${bar}</div>
    <div class="stages">${cells}</div>
    <div class="stat-grid">
      <div class="stat"><span>主指标</span><b>${esc(primary)}</b><em>x̄ ${num(summary.mean).toFixed(3)} ± ${num(summary.std).toFixed(3)}</em></div>
      <div class="stat"><span>样本数</span><b>${fmtInt(summary.samples)}</b><em>只读汇总</em></div>
      <div class="stat"><span>分组维度</span><b>${esc(arr(groups.idColumns).join(' + ') || '—')}</b><em>${esc(uniqueText)}</em></div>
    </div>`
}

function perfBody(snap: FloatingSnapshot): string {
  const performance = rec(snap.performance)
  const latency = rec(performance.latency)
  const load = rec(performance.load)
  const size = rec(performance.size)
  const after = rec(rec(performance.interaction).after)
  const floating = rec(performance.floating)
  const qc = rec(performance.qualityConsistency)
  const bc = rec(performance.benchmarkConsistency)
  const maxLatency = Math.max(1, num(latency.pluginWarmMean), num(latency.baselineMean))
  const barW = (v: unknown): number => Math.round(Math.max(3, Math.min(100, (num(v) / maxLatency) * 100)))
  const floatingRow = Object.keys(floating).length > 0
    ? `<div class="perf-row"><span>系统浮窗首屏 / exe</span><b>${esc(floating.firstPaintText ?? `${fmtMs(rec(floating.timings).firstPaintMs)} · ${fmtBytes(rec(floating.size).exeBytes ?? floating.exeBytes)}`)}</b></div>`
    : ''
  return `<div class="perf-block">
      <div class="perf-head"><span>调用延迟（热）</span><em>插件 vs CLI 基线</em></div>
      <div class="pair"><span>插件</span><b class="pair-bar"><i style="width:${barW(latency.pluginWarmMean)}%"></i></b><u>${fmtMs(latency.pluginWarmMean)}</u></div>
      <div class="pair"><span>CLI</span><b class="pair-bar pair-base"><i style="width:${barW(latency.baselineMean)}%"></i></b><u>${fmtMs(latency.baselineMean)}</u></div>
      <div class="perf-note">开销 +${num(latency.overheadMs).toFixed(2)} ms · +${num(latency.overheadPct).toFixed(2)}% · 冷调用 ${fmtMs(latency.pluginColdMean)}</div>
    </div>
    <div class="kpi-mini-grid">
      <div class="mini mini-c1"><span>一致性</span><b>${fmtInt(qc.matched)}/${fmtInt(qc.total)}</b><em>基准 ${fmtInt(bc.matched)}/${fmtInt(bc.total)}</em></div>
      <div class="mini mini-c2"><span>加载 import</span><b>${fmtMs(load.importMs, 1)}</b><em>堆增 ${fmtMb(load.heapImportMB, 2)}</em></div>
      <div class="mini mini-c3"><span>面板打开</span><b>${fmtMs(after.openMs, 1)}</b><em>${fmtInt(after.domNodes)} DOM</em></div>
      <div class="mini mini-c4"><span>Tarball</span><b>${fmtBytes(size.tarballBytes)}</b><em>${fmtInt(size.files)} files</em></div>
    </div>
    ${floatingRow}`
}

function auditBody(snap: FloatingSnapshot): string {
  const audit = rec(snap.audit)
  const live = rec(snap.live)
  const input = rec(live.input)
  const files = arr<AnyRec>(audit.files).slice(0, 6).map((file) => {
    const path = String(file.path ?? '—')
    const ok = file.verified !== false
    return `<button class="file ${ok ? '' : 'file-bad'}" data-act="item" data-item-id="audit:${esc(path)}" title="${esc(path)}">
      <span class="dot dot-${ok ? 'ok' : 'fail'}"></span><span class="file-name">${esc(String(file.label ?? path))}</span><span class="file-hash">${esc(shortHash(file.sha256, 10))}</span></button>`
  }).join('')
  return `<div class="audit-top">
      <div class="audit-score">${ringSvg(num(audit.total) > 0 ? num(audit.checked) / num(audit.total) : 0, 56, 6, 'ok')}<div><b>${fmtInt(audit.checked)}/${fmtInt(audit.total)}</b><span>产物 SHA-256 校验</span></div></div>
      <div class="audit-facts"><span>输入 <b>${esc(String(input.name ?? '—'))}</b> · ${fmtBytes(input.bytes)}</span><span>指纹 <b>${esc(shortHash(live.fingerprint, 16))}</b></span></div>
    </div>
    <div class="files">${files}</div>
    <div class="hint-line">核心 ${esc(String(live.version ?? '—'))} · Python ${esc(String(rec(live.runtime).python ?? '—'))} · pandas ${esc(String(rec(live.runtime).pandas ?? '—'))}</div>`
}

function benchBody(snap: FloatingSnapshot): string {
  if (!state.benchOpen) return ''
  const benchmark = rec(snap.benchmark)
  const kpis = arr<AnyRec>(benchmark.kpis)
  const rows = arr<AnyRec>(rec(benchmark.quality).rows)
  const driftCols = arr<AnyRec>(rec(benchmark.drift).columns).filter((c) => c.drifted === true).slice(0, 4)
  const kpiCards = kpis.map((kpi, index) => {
    const ratio = Math.max(0, Math.min(1, num(kpi.value)))
    return `<div class="bk-kpi bk-c${index + 1}"><div class="bk-ring">${ringSvg(ratio, 52, 6, 'bench')}</div><div><span>${esc(String(kpi.label ?? kpi.key ?? ''))}</span><b>${esc(String(kpi.display ?? ''))}</b><em>${esc(String(kpi.hint ?? ''))}</em></div></div>`
  }).join('')
  const rowsHtml = rows.map((row) => `<tr data-act="item" data-item-id="bench:row:${esc(String(row.id ?? ''))}">
      <td><b>${esc(String(row.id ?? ''))}</b></td><td>${esc(String(row.scenario ?? ''))}</td><td class="num">${fmtPct(row.accuracy, 1)}</td><td class="num">${row.f1 === null || row.f1 === undefined ? '—' : num(row.f1).toFixed(3)}</td><td>${esc(String(row.injected ?? ''))}</td></tr>`).join('')
  const driftHtml = driftCols.map((c) => `<span class="tag tag-drift">${esc(String(c.name ?? ''))} PSI ${num(c.psi).toFixed(2)}</span>`).join('')
  const driftAll = arr<AnyRec>(rec(benchmark.drift).columns)
  const psiChart = driftAll.length > 0
    ? lineChartSvg({
        width: 520, height: 168, ariaLabel: '离线基准漂移 PSI 曲线（10 列）',
        series: [{ values: driftAll.map((c) => num(c.psi)), tone: 'violet', area: true, label: 'PSI' }],
        yMin: 0, xLabels: driftAll.map((c) => String(c.name ?? '')), xStride: 1,
        thresholds: [{ value: 0.10, tone: 'amber', label: 'warn 0.10' }, { value: 0.25, tone: 'rose', label: 'fail 0.25' }],
        markers: driftAll.map((c, i) => ({ index: i, kind: (c.status === 'fail' ? 'fail' : c.status === 'warn' ? 'warn' : 'ok') as LineMarker['kind'], label: `${String(c.name ?? '')} PSI ${num(c.psi).toFixed(3)} · ${String(c.status ?? '')}` })).filter((m, i) => driftAll[i]?.drifted === true),
        extremeLabels: true,
      })
    : ''
  const accChart = rows.length > 0
    ? lineChartSvg({
        width: 320, height: 168, ariaLabel: '离线基准场景准确率与 F1 折线（Q1–Q4）',
        series: [
          { values: rows.map((r) => num(r.accuracy)), tone: 'fuchsia', area: true, label: 'accuracy' },
          { values: rows.map((r) => (r.f1 === null || r.f1 === undefined ? null : num(r.f1))), tone: 'cyan', label: 'F1' },
        ],
        yMin: 0, yMax: 1, yTicks: [0, 0.25, 0.5, 0.75, 1], xLabels: rows.map((r) => String(r.id ?? '')), xStride: 1,
        extremeLabels: true,
      })
    : ''
  const charts = psiChart || accChart
    ? `<div class="bk-charts">
        ${psiChart ? `<div class="bk-chart"><h4>漂移 PSI 曲线 · 10 列 <em>阈值 warn 0.10 / fail 0.25</em></h4>${chartShell('bench:psi', '漂移 PSI 曲线', psiChart, { csv: true })}</div>` : ''}
        ${accChart ? `<div class="bk-chart"><h4>场景准确率 / F1 折线 <em>Q1–Q4 · 注入错误</em></h4>${chartShell('bench:accuracy', '场景准确率折线', accChart, { csv: true })}</div>` : ''}
      </div>`
    : ''
  return `<div class="bench-body">
      <div class="bench-banner"><b>synthetic / offline</b><span>向真实数据注入已知错误后的离线评测 · 综合分 ${num(benchmark.overall).toFixed(3)} · 与实时审计 KPI 严格区分</span></div>
      <div class="bk-grid">${kpiCards}</div>
      ${charts}
      <table class="bk-table"><thead><tr><th>ID</th><th>场景</th><th>准确率</th><th>F1</th><th>注入</th></tr></thead><tbody>${rowsHtml}</tbody></table>
      <div class="bk-drift"><span>注入漂移列</span>${driftHtml || '<em>—</em>'}</div>
    </div>`
}

// --- 0.3.4 visual cards: pie / treemap / line / bubble / comparison -------

/**
 * 0.3.27: chart actions keep PNG/CSV export only (zoom controls and scrollbars
 * removed). 0.3.38: exports live in a compact per-card menu/dropdown instead of
 * permanently occupying button slots on the card.
 */
function chartTools(id: string, label: string, opts: { csv?: boolean } = {}): string {
  const csv = opts.csv !== false
  return `<div class="chart-tools" data-role="chart-tools">
    <button type="button" class="chart-tool chart-menu-trigger" data-act="chart-menu-toggle" data-chart-id="${esc(id)}" aria-haspopup="menu" aria-expanded="false" title="图表导出菜单（PNG / CSV）">导出 ▾</button>
    <div class="chart-menu" data-chart-menu="${esc(id)}" role="menu" aria-label="${esc(label)}导出菜单" hidden>
      <button type="button" class="chart-tool chart-tool-text" role="menuitem" data-act="chart-act" data-chart-act="export-png" data-chart-id="${esc(id)}" title="导出${esc(label)}为 PNG 图片">PNG</button>
      ${csv ? `<button type="button" class="chart-tool chart-tool-text" role="menuitem" data-act="chart-act" data-chart-act="export-csv" data-chart-id="${esc(id)}" title="导出${esc(label)}数据为 CSV">CSV</button>` : ''}
    </div>
  </div>`
}

function closeChartMenus(): void {
  root?.querySelectorAll<HTMLElement>('[data-chart-menu]').forEach((menu) => { menu.hidden = true })
  root?.querySelectorAll<HTMLElement>('[data-act="chart-menu-toggle"]').forEach((button) => { button.setAttribute('aria-expanded', 'false') })
}

function toggleChartMenu(chartId: string): void {
  if (!root || !chartId) return
  const menu = root.querySelector<HTMLElement>(`[data-chart-menu="${chartId}"]`)
  const trigger = root.querySelector<HTMLElement>(`[data-act="chart-menu-toggle"][data-chart-id="${chartId}"]`)
  if (!menu || !trigger) return
  const opening = menu.hidden
  closeChartMenus()
  menu.hidden = !opening
  trigger.setAttribute('aria-expanded', String(opening))
}

function chartShell(
  id: string,
  label: string,
  inner: string,
  options: { itemId?: string; csv?: boolean; className?: string } = {},
): string {
  const itemAttrs = options.itemId
    ? ` data-act="item" data-item-id="${esc(options.itemId)}" role="button" tabindex="0" title="点击固定 · ${esc(label)}"`
    : ''
  return `<div class="chart-shell${options.className ? ` ${options.className}` : ''}" data-chart-shell="${esc(id)}">
    ${chartTools(id, label, options)}
    <div class="chart-viewport${options.itemId ? ' chart-clickable' : ''}" data-chart-viewport="${esc(id)}"${itemAttrs}>
      <div class="chart-canvas">${inner}</div>
    </div>
  </div>`
}


function csvEscapeCell(value: string): string {
  return /[",\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value
}

function exportChartCsv(chartId: string): void {
  const snap = snapshot()
  if (!snap) return
  const rows = chartCsvRows(snap, chartId)
  if (rows.length === 0) { toast('没有可导出的图表数据', 'warn'); return }
  const text = `\uFEFF${rows.map((row) => row.map(csvEscapeCell).join(',')).join('\r\n')}\r\n`
  const blob = new Blob([text], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = `scidata-${chartId.replace(/[^a-zA-Z0-9_-]+/g, '-')}.csv`
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1500)
  toast(`已导出 ${rows.length - 1} 行图表数据 CSV`, 'ok')
}

function exportChartPng(chartId: string): void {
  const shell = root?.querySelector<HTMLElement>(`[data-chart-shell="${chartId}"]`)
  const svg = shell?.querySelector<SVGSVGElement>('svg')
  if (!svg) { toast('当前图表没有可导出的 SVG', 'warn'); return }
  try {
    const clone = svg.cloneNode(true) as SVGSVGElement
    const vb = clone.getAttribute('viewBox')?.split(/[\s,]+/).map(Number) ?? []
    const width = vb.length === 4 && vb[2] > 0 ? vb[2] : (clone.clientWidth || 480)
    const height = vb.length === 4 && vb[3] > 0 ? vb[3] : (clone.clientHeight || 240)
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
    clone.setAttribute('width', String(width))
    clone.setAttribute('height', String(height))
    const cssVars = getComputedStyle(document.documentElement)
    const bg = cssVars.getPropertyValue('--panel').trim() || '#0f172a'
    const text = new XMLSerializer().serializeToString(clone)
    const blob = new Blob([text], { type: 'image/svg+xml;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const img = new Image()
    img.onload = () => {
      const scale = 2
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round(width * scale))
      canvas.height = Math.max(1, Math.round(height * scale))
      const ctx = canvas.getContext('2d')
      if (ctx) {
        ctx.fillStyle = bg
        ctx.fillRect(0, 0, canvas.width, canvas.height)
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
        canvas.toBlob((png) => {
          if (!png) { toast('PNG 导出失败', 'fail'); URL.revokeObjectURL(url); return }
          const pngUrl = URL.createObjectURL(png)
          const link = document.createElement('a')
          link.href = pngUrl
          link.download = `scidata-${chartId.replace(/[^a-zA-Z0-9_-]+/g, '-')}.png`
          document.body.appendChild(link)
          link.click()
          link.remove()
          window.setTimeout(() => URL.revokeObjectURL(pngUrl), 1500)
          toast('已导出图表明细 PNG（2× 清晰度）', 'ok')
        }, 'image/png')
      }
      URL.revokeObjectURL(url)
    }
    img.onerror = () => { URL.revokeObjectURL(url); toast('PNG 导出失败：SVG 无法渲染', 'fail') }
    img.src = url
  } catch {
    toast('PNG 导出失败', 'fail')
  }
}

function copyTextWithFallback(text: string): Promise<boolean> {
  const attempt = async (): Promise<boolean> => {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(text)
        return true
      }
    } catch { /* fall through to legacy copy */ }
    try {
      const area = document.createElement('textarea')
      area.value = text
      area.setAttribute('readonly', '')
      area.style.position = 'fixed'
      area.style.left = '-9999px'
      area.style.opacity = '0'
      document.body.appendChild(area)
      area.select()
      const ok = typeof document.execCommand === 'function' ? Boolean(document.execCommand('copy')) : false
      area.remove()
      return ok
    } catch {
      return false
    }
  }
  return attempt()
}

async function copyReadonlyAuditSummaryAction(): Promise<void> {
  const snap = snapshot()
  if (!snap && !cleaningState) {
    toast('暂无可复制的只读审计摘要', 'warn')
    return
  }
  const text = buildReadonlyAuditSummary(snap, cleaningState)
  const ok = await copyTextWithFallback(text)
  if (ok) toast('已复制只读审计摘要', 'ok')
  else toast('复制失败，请检查剪贴板权限', 'fail')
}

function downloadReportFile(filename: string, text: string, mime: string): void {
  const blob = new Blob([text], { type: mime })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1500)
}

function exportReadonlyAuditReportAction(format: 'markdown' | 'json'): void {
  const snap = snapshot()
  if (!snap && !cleaningState) {
    toast('暂无可导出的只读审计报告', 'warn')
    return
  }
  try {
    const generatedAt = new Date().toISOString()
    const date = generatedAt.slice(0, 10)
    if (format === 'json') {
      const text = buildReadonlyAuditReportJson(snap, cleaningState, generatedAt)
      downloadReportFile(`scidata-readonly-audit-${date}.json`, text, 'application/json;charset=utf-8')
      toast('已导出只读审计报告（JSON）', 'ok')
    } else {
      const text = buildReadonlyAuditReportMarkdown(snap, cleaningState, generatedAt)
      downloadReportFile(`scidata-readonly-audit-${date}.md`, text, 'text/markdown;charset=utf-8')
      toast('已导出只读审计报告（Markdown）', 'ok')
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    toast(`导出只读审计报告失败：${message.slice(0, 120)}`, 'fail')
  }
}

function cellsBody(snap: FloatingSnapshot): string {
  const comp = cellComposition(snap)
  if (!comp) return '<div class="hint-line">暂无可解析的单元格构成数据</div>'
  const donut = donutSvg(comp.slices, { size: 124, thickness: 14, center: fmtInt(comp.total), centerSub: '单元格' })
  const legend = comp.slices.map((s) => `<li class="dn-li t-${s.tone}"><i class="dn-dot"></i><span>${esc(s.label)}</span><b>${fmtInt(s.count)}</b><em>${fmtPct(s.ratio, 1)}</em></li>`).join('')
  const stack = comp.slices.filter((s) => s.count > 0).map((s) => `<i class="t-${s.tone}" style="flex:${Math.max(1, s.count)}" title="${esc(s.label)} ${fmtInt(s.count)} 格"></i>`).join('')
  return `${chartShell('cells:composition', '单元格构成', `<div class="dn-wrap">
      <div class="dn-ring">${donut}</div>
      <ul class="dn-legend">${legend}</ul>
    </div>`, { itemId: 'cells:composition', csv: true })}
    <div class="dn-stack">${stack}</div>
    <div class="hint-line">${fmtInt(comp.rows)} 行 × ${fmtInt(comp.columns)} 列 = ${fmtInt(comp.total)} 格 · 丢弃行 ${fmtInt(comp.droppedRows)} · 只读审计</div>`
}

function treemapBody(snap: FloatingSnapshot): string {
  const model = columnTreemap(snap, { width: 320, height: 196 })
  if (!model) return '<div class="hint-line">暂无列画像数据</div>'
  const pending = rec(rec(rec(snap.live).cleaning)).pending === true
  const legend = pending
    ? '<div class="tm-legend"><span><i class="tm-dot t-emerald"></i>正常</span><span><i class="tm-dot t-blue"></i>缺失（待清洗）</span><span><i class="tm-dot t-amber"></i>异常候选</span><em>点击列块看详情</em></div>'
    : '<div class="tm-legend"><span><i class="tm-dot t-emerald"></i>正常</span><span><i class="tm-dot t-blue"></i>缺失→填充</span><span><i class="tm-dot t-amber"></i>异常→截断</span><em>点击列块看详情</em></div>'
  return `<div class="chart-card-fill"><div class="chart-card-main">${chartShell('treemap', '列×质量树状图', treemapSvg(model), { csv: true })}${legend}</div></div>`
}

function seriesBody(snap: FloatingSnapshot): string {
  const series = sampleSeries(snap)
  const live = rec(snap.live)
  if (!series) {
    const noRows = Array.isArray(rec(snap.series).rows) ? arr<AnyRec>(rec(snap.series).rows).length : 0
    if (noRows === 0 && String(live.auditMode ?? '') === 'source-readonly') {
      return '<div class="hint-line">当前数据源暂无可视化行样本序列（如 Parquet 仅提供列/行数只读画像）；其余卡片与逐项详情均来自当前绑定数据源。</div>'
    }
    return '<div class="hint-line">当前快照未包含只读样本序列（运行 scripts/sample-series.mjs 生成）</div>'
  }
  const valueCol = series.primaryColumn || 'value'
  const costCol = series.costColumn
  const valueIdx = series.columns.indexOf(valueCol)
  if (valueIdx < 0) return '<div class="hint-line">当前数据源未找到可连线的主指标列</div>'
  const pending = rec(live.cleaning).pending === true
  const rawValues = series.rows.map((row) => row[valueIdx])
  const outlierSet = new Set(series.outlierIndices)
  const displayValues = rawValues.map((v, index) => (typeof v === 'number' && !outlierSet.has(index) ? v : null))
  const valid = rawValues.filter((v, index): v is number => typeof v === 'number' && !outlierSet.has(index))
  if (valid.length === 0) return '<div class="hint-line">当前数据源主指标列暂无可绘制的数值样本</div>'
  const cleaning = rec(live.cleaning)
  const clip = rec(cleaning.clip)
  const clipCol = rec(clip[valueCol])
  const clipHigh = num(clipCol.high, 0)
  const domainLo = Math.floor(Math.min(...valid)) - 1
  const domainHi = Math.ceil(Math.max(...valid, clipHigh > 0 ? clipHigh : 0)) + 0
  const dispSpan = Math.max(1, domainHi - domainLo)
  const labels = seriesLabels(snap)
  const markers: LineMarker[] = []
  for (const idx of series.missingIndices) markers.push({ index: idx, kind: 'missing', label: '缺失' })
  for (const idx of series.outlierIndices) {
    const outVal = rawValues[idx]
    markers.push({ index: idx, kind: 'outlier', label: pending ? `${fmtNum(outVal, 0)}→候选` : `${fmtNum(outVal, 0)}→截` })
  }
  const valueChart = lineChartSvg({
    width: 420, height: 172, ariaLabel: `样本 ${valueCol} 折线图`,
    series: [{ values: displayValues, tone: 'emerald', label: valueCol, area: true }],
    yMin: domainLo, yMax: domainHi, yTicks: [domainLo, domainLo + dispSpan / 3, domainLo + (dispSpan * 2) / 3, domainHi],
    xLabels: labels, xStride: 4, markers, extremeLabels: true,
  })
  const rowRef = (idx: number, withStepSpace: boolean): string => {
    const row = series.rows[idx]
    if (!row) return '—'
    const simIdx = series.columns.indexOf('sim_id')
    const stepIdx = series.columns.indexOf('step')
    if (simIdx >= 0 && stepIdx >= 0) return `${String(row[simIdx] ?? '')}·step${withStepSpace ? ' ' : ''}${String(row[stepIdx] ?? '')}`
    if (simIdx >= 0) return String(row[simIdx] ?? `#${idx + 1}`)
    return `#${idx + 1}`
  }
  const hashOk = String(rec(live.input).sha256 ?? '') === series.sha256
  let costBlock = '<div class="ln-block"><div class="ln-head"><span class="t-blue"><i class="ln-k"></i>辅助指标列</span><em>—</em></div><div class="hint-line">当前数据源未识别到第二个数值列，仅展示主指标折线。</div></div>'
  const costIdx = costCol ? series.columns.indexOf(costCol) : -1
  if (costIdx >= 0) {
    const costs = series.rows.map((row) => (typeof row[costIdx] === 'number' ? (row[costIdx] as number) : null))
    const costNums = costs.filter((v): v is number => typeof v === 'number')
    if (costNums.length > 0) {
      const costMean = costNums.reduce((s, v) => s + v, 0) / costNums.length
      const costSummary = rec(rec(rec(rec(snap.live).summary).metrics)[costCol])
      const costStd = num(costSummary.std, 0)
      const costLo = Math.floor(Math.min(...costNums) - 2)
      const costHi = Math.ceil(Math.max(...costNums) + 2)
      const costSpan = Math.max(1, costHi - costLo)
      const costChart = lineChartSvg({
        width: 420, height: 172, ariaLabel: `样本 ${costCol} 折线图`,
        series: [{ values: costs, tone: 'blue', label: costCol, area: true }],
        yMin: costLo, yMax: costHi, yTicks: [costLo, costLo + costSpan / 2, costHi],
        band: costStd > 0 ? { center: costMean, radius: costStd, tone: 'cyan' } : undefined,
        thresholds: [{ value: costMean, tone: 'cyan', label: `均值 ${costMean.toFixed(1)} ±σ ${costStd.toFixed(2)}` }],
        xLabels: labels, xStride: 4, extremeLabels: true, endLabel: true,
      })
      costBlock = `<div class="ln-block">
      <div class="ln-head"><span class="t-blue"><i class="ln-k"></i>${esc(costCol)} 逐行原始值</span><em>${costNums.length}/${fmtInt(series.rows.length)} 有效 · 圆带＝均值 ±σ</em></div>
      ${chartShell('series:cost', `${costCol} 序列`, costChart, { itemId: 'series:cost' })}
      <div class="ln-note"><span><i class="ln-legend-band"></i>阴影带＝均值 ±σ（summary.metrics）</span><span><i class="ln-legend-line ln-legend-dash"></i>虚线＝均值</span></div>
    </div>`
    }
  }
  const noteParts: string[] = []
  if (series.missingIndices.length > 0) {
    const list = series.missingIndices.map((idx) => `#${idx + 1} ${rowRef(idx, false)}`).join('、')
    noteParts.push(`<span class="ln-dot-miss"></span>缺失 ${series.missingIndices.length} 行：${esc(list)}${pending ? '（待确认清洗）' : ''}`)
  }
  if (series.outlierIndices.length > 0) {
    const list = series.outlierIndices.map((idx) => `#${idx + 1} ${rowRef(idx, false)} = ${fmtNum(rawValues[idx], 2)}`).join('、')
    noteParts.push(`<span class="ln-dot-out"></span>${pending ? '异常候选' : '异常'} ${series.outlierIndices.length} 处：原始 ${esc(list)}${pending ? '（待确认清洗）' : ` → 截断 ≤ ${clipHigh || '—'}`}`)
  }
  return `<div class="ln-grid2">
    <div class="ln-block">
      <div class="ln-head"><span class="t-emerald"><i class="ln-k"></i>${esc(valueCol)} 逐行原始值</span><em>${valid.length}/${fmtInt(series.rows.length)} 有效 · 缺失 ${series.missingIndices.length} · 异常候选 ${series.outlierIndices.length} · ${hashOk ? 'SHA-256 一致 ✓' : '当前数据源输入'}</em></div>
      ${chartShell('series:value', `${valueCol} 序列`, valueChart, { itemId: 'series:value' })}
      <div class="ln-note">${noteParts.join('')}<span><i class="ln-legend-line"></i>折线＝有效原始值 ${valid.length} 点（断线处不填充；异常候选不参与折线）</span></div>
    </div>
    ${costBlock}
  </div>`
}

function bubbleBody(snap: FloatingSnapshot): string {
  const metrics = bubbleMetrics(snap)
  if (metrics.length === 0) return '<div class="hint-line">暂无 summary.metrics 数值分布</div>'
  const svg = bubbleChartSvg(metrics, { width: 320, height: 200 })
  const legend = metrics.map((m) => `<span class="bb-lg t-${m.tone}"><i></i>${esc(m.name)} <b>[${fmtNum(m.min)}, ${fmtNum(m.max)}]</b></span>`).join('')
  return `<div class="chart-card-fill"><div class="chart-card-main">${chartShell('bubble', '数值列分布·圆圈图', svg, { csv: true })}<div class="bb-legend">${legend}</div></div><div class="hint-line">圆圈半径 ∝ 标准差 σ · 须线为 min–max 值域 · summary.metrics（清洗后只读汇总）</div></div>`
}

function compareBody(snap: FloatingSnapshot): string {
  const rows = compareRows(snap)
  if (rows.length === 0) return '<div class="hint-line">暂无对比基准数据</div>'
  const html = rows.map((r) => {
    const max = Math.max(r.before, r.after, 1e-9)
    const bw = Math.max(6, Math.round((r.before / max) * 100))
    const aw = Math.max(6, Math.round((r.after / max) * 100))
    return `<div class="cmp-row t-${r.tone}" data-act="item" data-item-id="${esc(r.itemId)}" role="button" tabindex="0" title="${esc(`${r.label}: ${r.beforeLabel} ${r.beforeText} → ${r.afterLabel} ${r.afterText} (${r.deltaText})`)}">
      <span class="cmp-k">${esc(r.label)}</span>
      <span class="cmp-bars"><i class="cmp-b" style="width:${bw}%"></i><i class="cmp-a" style="width:${aw}%"></i></span>
      <span class="cmp-v"><em>${esc(r.beforeText)}</em><b>${esc(r.afterText)}</b></span>
      <em class="cmp-d ${r.neutral ? 'is-neutral' : (r.good ? 'is-good' : 'is-bad')}">${esc(r.deltaText)}</em>
    </div>`
  }).join('')
  return `<div class="cmp-list">${html}</div><div class="hint-line">真实基准对比：CLI 基线 / 上一版本 → 当前 · 绿=改善 · 红=开销/回退</div>`
}

interface FloatingCardSpec {
  readonly key: string
  readonly span: number
  readonly className: string
  readonly head: string
  readonly body: () => string
}

let lazyCards: FloatingCardSpec[] = []
let lazyCardObserver: IntersectionObserver | null = null

function floatingCardSpecs(snap: FloatingSnapshot): FloatingCardSpec[] {
  const audit = rec(snap.audit)
  const series = sampleSeries(snap)
  return [
    {
      key: 'cells', span: 4, className: '',
      head: '<header class="card-head"><h3>单元格构成 · 扇形图</h3><em>只读审计</em></header>',
      body: () => cellsBody(snap),
    },
    {
      key: 'treemap', span: 4, className: '',
      head: '<header class="card-head"><h3>列 × 质量树状图</h3><em>Treemap · 面积∝格数</em></header>',
      body: () => treemapBody(snap),
    },
    {
      key: 'bubble', span: 4, className: '',
      head: '<header class="card-head"><h3>数值列分布 · 圆圈图</h3><em>均值 ± σ · min–max</em></header>',
      body: () => bubbleBody(snap),
    },
    {
      key: 'series', span: 12, className: '',
      head: `<header class="card-head"><h3>样本序列 · 折线图</h3><em>${series ? `${series.rowsCount > series.rows.length ? `预览 ${fmtInt(series.rows.length)}/${fmtInt(series.rowsCount)} 行` : `${fmtInt(series.rows.length)} 行`} · ${esc(series.source)} · 只读输入` : '只读输入'}</em></header>`,
      body: () => seriesBody(snap),
    },
    {
      key: 'clean', span: 5, className: '',
      head: '<header class="card-head"><h3>行保留与缺失修复</h3><em>Cleaning audit · 实时</em></header>',
      body: () => cleanBody(snap),
    },
    {
      key: 'columns', span: 7, className: '',
      head: `<header class="card-head"><h3>列画像 · Column profile</h3><em>${fmtInt(arr(rec(snap.live).columns).length)} 列 · 点击行固定详情</em></header>`,
      body: () => `<div class="colrows">${liveColsRows(snap)}</div>`,
    },
    {
      key: 'gates', span: 12, className: '',
      head: '<header class="card-head"><h3>质量门禁与漂移校验</h3><em>Read-only gates · 完整状态不截断</em></header>',
      body: () => gatesBody(snap),
    },
    {
      key: 'timeline', span: 6, className: '',
      head: '<header class="card-head"><h3>运行时间轴 · 清洗阶段</h3><em>只读阶段 · 非耗时</em></header>',
      body: () => stageBody(snap),
    },
    {
      key: 'perf', span: 6, className: '',
      head: '<header class="card-head"><h3>性能与包体</h3><em>真实基准</em></header>',
      body: () => perfBody(snap),
    },
    {
      key: 'compare', span: 6, className: '',
      head: '<header class="card-head"><h3>对比 · 基线与版本</h3><em>真实基准 · Δ%</em></header>',
      body: () => compareBody(snap),
    },
    {
      key: 'audit', span: 6, className: '',
      head: `<header class="card-head"><h3>审计溯源 · Provenance</h3><em>${fmtInt(audit.checked)}/${fmtInt(audit.total)} verified</em></header>`,
      body: () => auditBody(snap),
    },
    {
      key: 'benchmark', span: 12, className: `card-bench ${state.benchOpen ? 'is-open' : ''}`,
      head: `<header class="card-head">
        <button class="bench-toggle" data-act="bench-toggle" aria-expanded="${state.benchOpen}">
          ${state.benchOpen ? ICONS.chevron : ICONS.chevron}<h3>离线合成基准评测 · Benchmark</h3><em class="tag tag-offline">synthetic / offline · 注入错误</em>
        </button>
        <em>独立于实时审计 KPI · 点击展开/折叠</em>
      </header>`,
      body: () => benchBody(snap),
    },
  ]
}

function cardHtml(spec: FloatingCardSpec): string {
  return `<section class="card span-${spec.span}${spec.className ? ` ${spec.className}` : ''}" data-card="${spec.key}">
      ${spec.head}
      ${spec.body()}
    </section>`
}

function renderCards(): void {
  const host = root?.querySelector<HTMLElement>('[data-region="cards"]')
  if (!host) return
  if (lazyCardObserver) { try { lazyCardObserver.disconnect() } catch { /* noop */ } lazyCardObserver = null }
  const snap = snapshot()
  if (!snap) { host.innerHTML = '<div class="skeleton-card"></div><div class="skeleton-card"></div>'; return }
  if (isEmptySnapshot(snap)) {
    host.innerHTML = `<section class="card span-12 empty-card" data-card="empty" data-role="empty-state" data-empty="true">
      <header class="card-head"><h3>${EMPTY_CONVERSATION_TITLE}</h3><em>Empty conversation · read-only</em></header>
      <div class="empty-body">
        <div class="empty-body-main">
          <b>这里只展示当前对话内真实产出的数据；没有数据时保持为空。</b>
          <p>${esc(EMPTY_CONVERSATION_HINT)}</p>
        </div>
        <div class="empty-steps">
          <span><i>1</i>在当前对话生成原始 CSV / JSONL / Parquet</span>
          <span><i>2</i>左侧数据面板只读识别列与可用数值列</span>
          <span><i>3</i>调整规则后点击「确认并清洗」才执行</span>
        </div>
      </div>
    </section>`
    return
  }
  const specs = floatingCardSpecs(snap)
  lazyCards = specs
  // 0.3.26: keep the first 4 chart cards eager; defer below-the-fold heavy cards
  // (columns/gates/timeline/perf/compare/audit/bench) until they approach the viewport.
  // In jsdom / environments without IntersectionObserver everything renders eagerly.
  const eagerCount = 4
  const canLazy = typeof IntersectionObserver === 'function'
  host.innerHTML = specs.map((spec, index) => {
    if (!canLazy || index < eagerCount) return cardHtml(spec)
    return `<section class="card span-${spec.span}${spec.className ? ` ${spec.className}` : ''} card-lazy" data-card="${spec.key}" data-lazy-card="${spec.key}" aria-busy="true">
      ${spec.head}
      <div class="lazy-skeleton" aria-hidden="true"><i></i><i></i><i></i></div>
    </section>`
  }).join('')
  if (!canLazy || specs.length <= eagerCount) return
  const scroll = root?.querySelector<HTMLElement>('[data-role="scroll"]') ?? null
  try {
    lazyCardObserver = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue
        const target = entry.target as HTMLElement
        const key = target.dataset.lazyCard
        const spec = lazyCards.find((item) => item.key === key)
        if (!spec) continue
        const wrapper = document.createElement('div')
        wrapper.innerHTML = cardHtml(spec)
        const next = wrapper.firstElementChild
        if (next) target.replaceWith(next)
        lazyCardObserver?.unobserve(target)
      }
    }, { root: scroll, rootMargin: '260px 0px', threshold: 0.01 })
    host.querySelectorAll<HTMLElement>('[data-lazy-card]').forEach((node) => lazyCardObserver?.observe(node))
  } catch {
    lazyCardObserver = null
    host.innerHTML = specs.map(cardHtml).join('')
  }
}

// --- inspector -------------------------------------------------------------

function currentDetailItem(): { item: BrowserItem | null; mode: 'hover' | 'pin' | 'none' } {
  if (state.pinnedId) {
    const pinned = itemsCache.find((i) => i.id === state.pinnedId)
    if (pinned && (state.hoverId === null || state.hoverId === state.pinnedId)) return { item: pinned, mode: 'pin' }
  }
  if (state.hoverId) {
    const hovered = itemsCache.find((i) => i.id === state.hoverId)
    if (hovered) return { item: hovered, mode: 'hover' }
  }
  if (state.pinnedId) {
    const pinned = itemsCache.find((i) => i.id === state.pinnedId)
    if (pinned) return { item: pinned, mode: 'pin' }
  }
  return { item: null, mode: 'none' }
}

function statusLabel(status: ItemStatus): string {
  return status === 'ok' ? '正常' : status === 'warn' ? '告警' : status === 'fail' ? '失败' : '信息'
}

function renderInspectorHead(): void {
  const host = root?.querySelector<HTMLElement>('[data-region="insp-head"]')
  if (!host) return
  host.innerHTML = `<div class="insp-title"><b>逐项详情浏览器</b><span class="insp-count">${fmtInt(visibleCache.length)} / ${fmtInt(itemsCache.length)} 项</span></div>
    <div class="insp-actions"><span class="insp-hint">悬停预览 · 点击固定 · i 收起/展开</span><button class="tbtn" data-act="insp-toggle" title="${state.inspectorOpen ? '收起详情浏览器（i 或右侧「逐项详情」可恢复）' : '展开详情浏览器'}" aria-label="收起或展开详情浏览器" aria-expanded="${state.inspectorOpen}" aria-controls="sd-inspector">${state.inspectorOpen ? ICONS.close : ICONS.chevronLeft}</button></div>`
}

function renderInspectorTools(): void {
  const host = root?.querySelector<HTMLElement>('[data-region="insp-tools"]')
  if (!host) return
  const chips = (['all', ...ITEM_TYPES] as const).map((type) => {
    const active = state.filter === type
    return `<button class="chipbtn ${active ? 'on' : ''}" data-act="filter" data-value="${type}" aria-pressed="${active}">${esc(TYPE_LABEL[type].zh)}</button>`
  }).join('')
  host.innerHTML = `<div class="search-wrap"><input id="sd-search" class="search" data-role="search" type="search" placeholder="搜索指标 / 列名 / 文件…（/）" value="${esc(state.query)}" autocomplete="off" spellcheck="false" aria-label="搜索指标"/></div>
    <div class="chiprow">${chips}</div>
    <div class="sortrow">
      <span class="sort-label">排序</span>
      <button class="sortbtn ${state.sort === 'type' ? 'on' : ''}" data-act="sort" data-value="type">类型</button>
      <button class="sortbtn ${state.sort === 'name' ? 'on' : ''}" data-act="sort" data-value="name">名称</button>
      <button class="sortbtn ${state.sort === 'status' ? 'on' : ''}" data-act="sort" data-value="status">状态</button>
      <span class="keys-hint">↑↓ 选择 · Enter 固定 · Esc 清除</span>
    </div>`
}

function renderList(): void {
  const host = root?.querySelector<HTMLElement>('[data-region="list"]')
  if (!host) return
  if (isEmptySnapshot(snapshot())) {
    host.innerHTML = `<li class="empty" data-role="empty-state" data-empty="true">${EMPTY_CONVERSATION_TITLE}：未加载内置示例（sample_raw.csv · 30 行 demo），因此没有可列出的指标。</li>`
    return
  }
  if (visibleCache.length === 0) {
    host.innerHTML = '<li class="empty">没有匹配的指标。调整筛选或搜索关键词。</li>'
    return
  }
  if (state.activeIndex >= visibleCache.length) state.activeIndex = 0
  host.innerHTML = visibleCache.map((item, index) => {
    const pinned = state.pinnedId === item.id
    const active = index === state.activeIndex
    // 0.3.5: the status dot is painted by CSS (li::before) instead of a child <i>, saving one DOM node per item.
    return `<li class="it it-${item.type} ${active ? 'is-active' : ''} ${pinned ? 'is-pinned' : ''}" data-type="${item.type}" data-status="${item.status}" data-act="item" data-item-id="${esc(item.id)}" data-index="${index}" tabindex="-1" role="option" aria-selected="${pinned}">
      <span class="it-main"><b class="it-t">${esc(item.title)}</b><em class="it-s">${esc(item.subtitle)}</em></span>
      <span class="it-side"><b class="it-v">${esc(item.value)}</b><em class="it-k">${esc(TYPE_LABEL[item.type].zh)}${pinned ? ' · 已固定' : ''}</em></span>
    </li>`
  }).join('')
}

function prettyJson(value: unknown): string {
  try {
    const text = JSON.stringify(value, null, 2)
    return text.length > 4000 ? `${text.slice(0, 4000)}\n…` : text
  } catch {
    return String(value)
  }
}

function renderDetail(): void {
  const host = root?.querySelector<HTMLElement>('[data-region="detail"]')
  if (!host) return
  if (isEmptySnapshot(snapshot())) {
    host.innerHTML = `<div class="detail-empty" data-role="empty-state" data-empty="true">
        <div class="detail-empty-ico">∅</div>
        <b>${EMPTY_CONVERSATION_TITLE}</b>
        <span>未使用内置示例/默认 demo 顶替；当前没有可展示的逐项详情。请先在当前对话生成真实数据，再在左侧只读审计并确认清洗。</span>
      </div>`
    return
  }
  const { item, mode } = currentDetailItem()
  if (!item) {
    host.innerHTML = `<div class="detail-empty">
        <div class="detail-empty-ico">${ICONS.dock}</div>
        <b>选择任一指标查看详情</b>
        <span>悬停 KPI、列画像行或列表项即时预览；点击固定后，移动鼠标不会丢失详情。</span>
        <div class="detail-tips"><kbd>↑</kbd><kbd>↓</kbd> 选择 · <kbd>Enter</kbd> 固定 · <kbd>Esc</kbd> 清除 · <kbd>/</kbd> 搜索 · <kbd>r</kbd> 刷新 · <kbd>t</kbd> 主题</div>
      </div>`
    return
  }
  const rows = item.detail.map(([key, value]) => `<div class="kv"><dt>${esc(key)}</dt><dd>${esc(value)}</dd></div>`).join('')
  const modeChip = mode === 'hover'
    ? `<span class="mode-chip mode-hover">预览${state.pinnedId && state.pinnedId !== item.id ? ' · 已固定项保留' : ''}</span>`
    : '<span class="mode-chip mode-pin">已固定</span>'
  host.innerHTML = `<div class="detail-card type-${item.type}">
      <div class="detail-head">
        <span class="tag tag-type">${esc(TYPE_LABEL[item.type].zh)}</span>
        <i class="dot dot-${item.status}"></i><span class="detail-status">${esc(statusLabel(item.status))}</span>${modeChip}
        ${mode === 'pin' ? '<button class="tbtn tbtn-mini" data-act="unpin" title="取消固定 (Esc)" aria-label="取消固定">×</button>' : ''}
      </div>
      <h4 class="detail-title">${esc(item.title)}</h4>
      <div class="detail-sub">${esc(item.subtitle)}</div>
      <div class="detail-value">${esc(item.value)}</div>
      <dl class="kv-list">${rows}</dl>
      <details class="raw-details" ${mode === 'pin' ? 'open' : ''}><summary>原始 JSON</summary><pre>${esc(prettyJson(item.raw))}</pre></details>
    </div>`
}

function renderStatusbar(): void {
  const host = root?.querySelector<HTMLElement>('[data-region="statusbar"]')
  if (!host) return
  const snap = snapshot()
  const floating = rec(snap?.floating)
  const sseDot = state.sse === 'live' ? 'ok' : state.sse === 'connecting' ? 'warn' : 'fail'
  const sseText = state.collapsed ? '折叠暂停刷新' : state.sse === 'live' ? 'SSE 实时推送' : state.sse === 'connecting' ? 'SSE 连接中' : 'SSE 重连中'
  const source = String(floating.source ?? '—')
  const sourceLabel: Record<string, string> = { embedded: '构建期快照', seed: '宿主种子快照', host: 'DSH 宿主只读快照', refresh: '磁盘只读重读' }
  const served = clockTime(floating.servedAt)
  const flashText = state.flash ? `<span class="sb-flash">${esc(state.flash)}</span>` : ''
  host.innerHTML = `<span class="sb-item"><i class="dot dot-${sseDot}"></i>${esc(sseText)}</span>
    <span class="sb-item">数据源：${esc(sourceLabel[source] ?? source)}</span>
    <span class="sb-item">${flashText || esc(`下发 ${served} · 审计核验 ${clockTime(floating.liveCheckedAt)}`)}</span>
    <span class="sb-spacer"></span>
    <span class="sb-item sb-ro">只读 · 无 LLM · 不修改数据</span>
    <span class="sb-item">Python ${esc(String(snap?.pythonVersion ?? rec(snap?.live).version ?? '1.0.4'))} · 插件 ${esc(String(floating.version ?? '0.3.27'))}</span>`
}

function renderInspectorReopen(): void {
  const body = root?.querySelector<HTMLElement>('.win-body')
  if (!body) return
  const existing = body.querySelector<HTMLElement>('.insp-reopen')
  if (state.inspectorOpen) {
    existing?.remove()
    return
  }
  const button: HTMLButtonElement = (existing as HTMLButtonElement | null) ?? document.createElement('button')
  button.className = 'insp-reopen'
  button.type = 'button'
  button.dataset.act = 'insp-toggle'
  button.title = '展开逐项详情浏览器（i）'
  button.setAttribute('aria-label', '展开逐项详情浏览器')
  button.setAttribute('aria-expanded', 'false')
  button.setAttribute('aria-controls', 'sd-inspector')
  button.innerHTML = `<span class="insp-reopen-ico">${ICONS.chevronLeft}</span><span class="insp-reopen-txt">逐项详情</span><span class="insp-reopen-n">${fmtInt(itemsCache.length)}</span>`
  if (!existing) body.appendChild(button)
}

function renderControlsDisabled(): void {
  const container = root?.querySelector<HTMLElement>('.win')
  if (!container) return
  container.classList.toggle('is-collapsed', state.collapsed)
  container.classList.toggle('is-bench-open', state.benchOpen)
  container.classList.toggle('is-inspector-closed', !state.inspectorOpen)
  const inspector = root?.querySelector<HTMLElement>('#sd-inspector')
  if (inspector) inspector.setAttribute('aria-hidden', String(!state.inspectorOpen))
  renderInspectorReopen()
}

function toggleInspector(): void {
  const opening = !state.inspectorOpen
  state.inspectorOpen = opening
  savePrefs()
  renderControlsDisabled()
  renderInspectorHead()
  const target = opening
    ? root?.querySelector<HTMLElement>('#sd-inspector [data-act="insp-toggle"]')
    : root?.querySelector<HTMLElement>('.insp-reopen')
  if (target && typeof target.focus === 'function') target.focus({ preventScroll: true })
}

function cleanerIsDirty(st: CleaningStatePayload): boolean {
  if (st.lastRun) return !sameCleaningRules(st.draft, st.lastRun.rules)
  return !sameCleaningRules(st.draft, st.defaults)
}

function cleanerStatus(st: CleaningStatePayload): { text: string; tone: 'ok' | 'warn' | 'fail' | 'info' } {
  if (st.cancelling || st.phase === 'cancelling') return { text: '正在取消清洗 · 未生成派生结果', tone: 'warn' }
  if (st.phase === 'baseline' || cleaningBaselineBusy) return { text: '正在保存基线并只读复验 · 不修改原始文件', tone: 'info' }
  if (st.phase === 'validating') return { text: '正在校验门禁 · 请稍候', tone: 'warn' }
  if (st.running || cleaningBusy) return { text: '正在清洗 · 请稍候', tone: 'warn' }
  if (cleaningValidation?.tone === 'fail') return { text: '参数无效 · 请先修正规则', tone: 'fail' }
  if (cleaningError || st.error) return { text: `清洗失败：${cleaningError || st.error}`, tone: 'fail' }
  if (cleanerIsDirty(st)) return { text: '有未确认修改 · 不会自动清洗', tone: 'warn' }
  if (st.lastRun) return { text: '已确认 · 结果已同步两侧', tone: 'ok' }
  return { text: '默认规则 · 未确认不清洗', tone: 'info' }
}

function optionHtml(value: string, label: string, selected: boolean, disabled = false): string {
  return `<option value="${esc(value)}"${selected ? ' selected' : ''}${disabled ? ' disabled' : ''}>${esc(label)}</option>`
}

/**
 * 0.3.23: there is no demo/default data source anymore. Default rules always
 * come from the same built-in defaults as the chat tool (auto-derived config
 * in memory); never show the misleading `configs/demo.yaml` path when binding
 * a real/auto conversation source.
 */
export function cleanerRulesOriginHint(_st: { source?: { kind?: string | null } | null; defaultsConfig?: string | null }): string {
  return '内置默认规则 · 自动派生配置'
}

function renderCleanerRun(run: CleaningRunRecord | null): string {
  if (!run) {
    return '<div class="cl-empty">尚未确认清洗 · 当前展示原始只读审计结果<br>调整规则后点击「确认并清洗」才会生成派生结果</div>'
  }
  const r = run.results
  const overall = String(r.gates?.overall ?? '—')
  const tone = overall.toUpperCase() === 'PASS' ? 'ok' : overall.toUpperCase() === 'FAIL' ? 'fail' : overall === '—' ? 'info' : 'warn'
  // 0.3.38: one compact, clickable summary — no duplicated 4-card KPI block.
  return `<button type="button" class="cl-run-summary" data-act="cleaning-run-detail" data-role="cleaner-run-summary" title="点击定位到右侧质量门禁与逐项详情">
      <span class="cl-run-summary-main">
        <b>保留 ${fmtInt(r.rowsOut)} / ${fmtInt(r.rowsIn)} 行</b>
        <span>缺失 ${fmtInt(r.missingCells)}</span>
        <span>${overall === 'PASS' || overall === 'FAIL' ? '截断' : '异常'} ${fmtInt(r.clipped)}</span>
        <span class="cl-run-gate tone-${tone}">门禁 ${esc(overall)}</span>
      </span>
      <span class="cl-run-summary-rule">${esc(cleaningRuleSummary(run.rules))}</span>
      <span class="cl-run-summary-foot">
        <span class="${run.input.unchanged ? 'cl-ok' : 'cl-bad'}">${run.input.unchanged ? '原始文件未改动 · SHA 前后一致' : '警告：原始文件哈希变化'}</span>
        <em>查看右侧详情 ›</em>
      </span>
    </button>
    <div class="cl-trace-path" title="${esc(run.artifacts.dir)}">run ${esc(run.id)} · ${esc(clockTime(run.createdAt))}<br>${esc(run.artifacts.dir)}</div>`
}

function cleanerFileTime(iso: string): string {
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return iso || '时间未知'
  const d = new Date(ms)
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** 0.3.22: normalize the conversation scope payload (tolerates older server fixtures in tests). */
function cleanerConversation(st: CleaningStatePayload): ConversationScopeInfo {
  const raw = st.conversation
  if (raw && Array.isArray(raw.groups) && Array.isArray(raw.files)) return raw
  return {
    bound: Boolean(st.session?.bound),
    isolated: true,
    label: '当前对话隔离',
    note: '仅展示当前对话内产生的数据，不跨对话扫描',
    createdAt: st.session?.createdAt ?? null,
    workspaceDir: st.session?.workspaceDir ?? st.workspaceDir ?? null,
    mode: st.sourceMode === 'history' ? 'history' : 'latest',
    latestPath: st.source?.kind === 'auto' ? st.input.path : null,
    latestName: st.source?.kind === 'auto' ? st.input.name : null,
    selectedPath: st.source?.bound ? st.input.path : null,
    total: 0,
    rawCount: 0,
    derivedCount: 0,
    groups: [],
    files: [],
  }
}

function fileRoleShort(file: ConversationDataFile): string {
  const derived = file.derived || file.role === 'derived-output'
  const batch = file.runId ? `批次 ${file.runId.slice(-6)}` : derived ? `批次 ${file.batch}` : '原始输入'
  return `${file.roleLabel}${derived ? ` · ${batch}` : ''}`
}

function fileRelativeShort(file: ConversationDataFile): string {
  const rel = file.relativePath || basenameOf(file.path)
  return rel.length > 64 ? `…${rel.slice(-63)}` : rel
}

function conversationSignature(st: CleaningStatePayload): string {
  const conv = st.conversation
  if (!conv) return ''
  const files = (conv.files ?? []).map((file) => [
    file.path, file.role, file.rowCount ?? 'x', file.modifiedMs ?? file.modifiedAt, file.latest ? 'L' : 'H',
    file.selected ? 'S' : '-', file.sourceLabel, file.runId ?? '',
  ].join('~')).join('|')
  return `${st.sourceMode ?? conv.mode ?? ''}#${conv.total ?? 0}#${conv.rawCount ?? 0}#${conv.derivedCount ?? 0}#${conv.selectedPath ?? ''}#${files}`
}

function renderConversationItem(file: ConversationDataFile): string {
  const derived = file.derived === true || file.role === 'derived-output'
  const deletable = derived && file.deletable !== false
  const busy = cleaningSourceBusy || cleaningBusy || cleaningState?.running === true
  const badges = [
    `<span class="cl-src-badge ${file.latest ? 'is-latest' : 'is-history'}">${file.latest ? '最新' : '历史'}</span>`,
    `<span class="cl-src-badge ${derived ? 'is-derived' : 'is-raw'}">${esc(file.roleLabel)}</span>`,
    file.selected ? '<span class="cl-src-badge is-selected">已选择</span>' : '',
    !derived && file.baselineSaved ? `<span class="cl-src-badge is-baseline" title="此原始输入文件已独立保存基线${file.baselineCreatedAt ? ` · ${esc(cleanerFileTime(file.baselineCreatedAt))}` : ''}">基线已存</span>` : '',
  ].join('')
  const rows = file.rowCount !== null && file.rowCount !== undefined ? `${fmtInt(file.rowCount)} 行` : '行数待读取'
  const batchTag = derived && file.runId ? `<span class="cl-src-batch" title="派生批次 ${esc(file.runId)}">批次 ${esc(file.runId.slice(-6))}</span>` : ''
  return `<div class="cl-src-row${file.selected ? ' is-active' : ''}${derived ? ' is-derived' : ' is-raw'}" data-source-row data-path="${esc(file.path)}" data-source-role="${esc(file.role)}" data-deletable="${deletable ? 'true' : 'false'}">
      <button type="button" class="cl-src-item${file.selected ? ' is-active' : ''}${derived ? ' is-derived' : ''}" data-act="cleaning-source-select" data-path="${esc(file.path)}" data-source-role="${esc(file.role)}" aria-pressed="${file.selected ? 'true' : 'false'}" title="${esc(file.path)}"${busy ? ' disabled' : ''}>
        <span class="cl-src-top"><span class="cl-src-name">${esc(file.name)}</span>${badges}</span>
        <span class="cl-src-meta"><span>${esc(file.formatLabel)}</span><span>${rows}</span><span>${esc(cleanerFileTime(file.modifiedAt))}</span>${batchTag}</span>
        <span class="cl-src-path">${esc(file.relativePath)} · ${esc(file.sourceLabel)}</span>
      </button>
      ${deletable
        ? `<span class="cl-src-tools">
            <button type="button" class="cl-src-del" data-act="cleaning-derived-delete" data-path="${esc(file.path)}" title="删除该派生结果（删除前需确认；原始输入受保护）"${busy ? ' disabled' : ''}>删除</button>
          </span>`
        : '<span class="cl-src-tools"><span class="cl-src-protected" title="原始输入文件只读，无删除入口">原始输入 · 受保护</span></span>'}
    </div>`
}

function conversationFileMs(file: ConversationDataFile): number {
  const value = Number(file.modifiedMs)
  if (Number.isFinite(value) && value > 0) return value
  return Date.parse(file.modifiedAt) || 0
}

function conversationBatchKey(file: ConversationDataFile): string {
  const day = Number.isFinite(conversationFileMs(file)) && conversationFileMs(file) > 0
    ? new Date(conversationFileMs(file)).toISOString().slice(0, 10)
    : 'unknown'
  return file.runId ? `run:${file.runId}` : `batch:${file.batch}:${day}`
}

/** 0.3.26/0.3.38: filter/search/sort/grouping for the current-conversation list; derived results default collapsed. */
function renderConversationRows(conversation: ConversationScopeInfo): string {
  const allFiles = conversation.files ?? []
  const isDerived = (file: ConversationDataFile): boolean => file.derived === true || file.role === 'derived-output'
  const allRaw = allFiles.filter((file) => !isDerived(file))
  const allDerived = allFiles.filter(isDerived)
  const query = sourceSearch.trim().toLowerCase()
  const matches = (file: ConversationDataFile): boolean => {
    if (sourceFilter === 'raw' && isDerived(file)) return false
    if (sourceFilter === 'derived' && !isDerived(file)) return false
    if (!query) return true
    const hay = [file.name, file.relativePath, file.batch, file.formatLabel, file.sourceLabel, file.runId ?? '', file.latest ? '最新' : '历史', file.roleLabel].join(' ').toLowerCase()
    return hay.includes(query)
  }
  const sorted = (list: ConversationDataFile[]): ConversationDataFile[] => [...list].sort((a, b) => {
    if (sourceSort === 'name') return a.name.localeCompare(b.name, 'zh-Hans-CN') || a.path.localeCompare(b.path)
    if (sourceSort === 'rows') return (Number(b.rowCount) || 0) - (Number(a.rowCount) || 0) || conversationFileMs(b) - conversationFileMs(a)
    return (conversationFileMs(b) - conversationFileMs(a)) || a.path.localeCompare(b.path)
  })
  const rawFiles = sorted(allFiles.filter((file) => !isDerived(file) && matches(file)))
  const derivedFiles = sorted(allFiles.filter((file) => isDerived(file) && matches(file)))
  if (rawFiles.length === 0 && derivedFiles.length === 0) {
    return `<div class="cl-empty-inline cl-data-empty" data-role="cleaner-filter-empty">没有符合当前筛选/搜索的对话数据。<button type="button" class="cl-link-btn" data-act="source-filter-reset">清除筛选</button></div>`
  }
  const forceExpanded = query !== '' || sourceFilter !== 'all'
  const parts: string[] = []
  const rawCollapsed = collapsedSourceGroups.has('group:raw')
  if (rawFiles.length > 0) {
    if (allDerived.length > 0) {
      parts.push(`<button type="button" class="cl-group-head is-raw${rawCollapsed ? ' is-collapsed' : ''}" data-act="source-group-toggle" data-group-id="group:raw" aria-expanded="${!rawCollapsed}">
        <span class="cl-group-chev">${rawCollapsed ? ICONS.chevronLeft : ICONS.chevron}</span><b>原始输入</b><em>${fmtInt(allRaw.length)} 个 · 只读受保护</em>
      </button>`)
    }
    if (!(rawCollapsed && !forceExpanded)) {
      for (const file of rawFiles) parts.push(renderConversationItem(file))
    }
  }
  if (derivedFiles.length > 0) {
    const derivedCollapsed = !forceExpanded && !derivedSectionExpanded
    const headerNote = forceExpanded
      ? `当前匹配 ${fmtInt(derivedFiles.length)} 个 · 已按筛选展示`
      : derivedCollapsed ? '默认折叠 · 点击展开' : '点击收起'
    parts.push(`<button type="button" class="cl-group-head is-derived cl-derived-section-head${derivedCollapsed ? ' is-collapsed' : ''}" data-act="derived-section-toggle" data-role="derived-section-toggle" aria-expanded="${!derivedCollapsed}" title="当前对话派生结果默认折叠；点击展开/收起，原始输入只读受保护">
      <span class="cl-group-chev">${derivedCollapsed ? ICONS.chevronLeft : ICONS.chevron}</span><b>派生结果</b><em>${fmtInt(allDerived.length)} 个 · ${headerNote}</em>
    </button>`)
    if (!derivedCollapsed) {
      const batchInfo = new Map<string, { label: string; count: number }>()
      for (const batch of conversation.batches ?? []) {
        batchInfo.set(batch.id, { label: batch.label, count: batch.count })
      }
      // Keep per-batch counts accurate even against older server payloads without `batches`.
      for (const file of allDerived) {
        const key = conversationBatchKey(file)
        const prev = batchInfo.get(key)
        if (prev) prev.count = allDerived.filter((item) => conversationBatchKey(item) === key).length
        else batchInfo.set(key, { label: `批次 ${file.runId ? file.runId.slice(-6) : file.batch} · ${cleanerFileTime(file.modifiedAt).slice(0, 10)}`, count: allDerived.filter((item) => conversationBatchKey(item) === key).length })
      }
      const batchOrder: string[] = []
      const batchFiles = new Map<string, ConversationDataFile[]>()
      for (const file of derivedFiles) {
        const key = conversationBatchKey(file)
        if (!batchFiles.has(key)) { batchFiles.set(key, []); batchOrder.push(key) }
        batchFiles.get(key)!.push(file)
      }
      for (const key of batchOrder) {
        const groupId = `batch:${key}`
        const collapsed = collapsedSourceGroups.has(groupId)
        const info = batchInfo.get(key) ?? { label: `批次 ${key.replace(/^.*?[:]/, '')}`, count: batchFiles.get(key)!.length }
        parts.push(`<button type="button" class="cl-group-head is-derived${collapsed ? ' is-collapsed' : ''}" data-act="source-group-toggle" data-group-id="${esc(groupId)}" aria-expanded="${!collapsed}" title="点击折叠/展开该派生批次；可单删/批量删，原始输入不受影响">
          <span class="cl-group-chev">${collapsed ? ICONS.chevronLeft : ICONS.chevron}</span><b>派生批次</b><em>${esc(info.label)} · ${fmtInt(info.count)} 个</em>
        </button>`)
        if (collapsed && !forceExpanded) continue
        for (const file of batchFiles.get(key) ?? []) parts.push(renderConversationItem(file))
      }
    }
  }
  return `<div class="cl-history cl-conversation-list" data-role="cleaner-conversation-history">${parts.join('')}</div>`
}

/** 0.3.23: one unified, time-sorted current-conversation data list (no latest/history split). */
function renderConversationList(conversation: ConversationScopeInfo): string {
  const files = [...(conversation.files ?? [])]
  const rawCount = files.filter((file) => !file.derived && file.role !== 'derived-output').length
  const derivedFiles = files.filter((file) => file.derived || file.role === 'derived-output')
  const derivedCount = derivedFiles.length
  if (files.length === 0) {
    return `<div class="cl-empty-inline cl-data-empty" data-role="cleaner-history-empty">当前对话暂无产出的 CSV / JSONL / Parquet 文件；未使用内置示例 sample_raw.csv（30 行 demo）顶替。请先在当前对话生成或保存数据。</div>`
  }
  const activeChecked = derivedFiles.filter((file) => derivedChecked.has(file.path)).length
  const selectAllChecked = derivedCount > 0 && activeChecked === derivedCount
  const filterChips = (['all', 'raw', 'derived'] as const).map((value) => `<button type="button" class="cl-filter-chip${sourceFilter === value ? ' on' : ''}" data-act="source-filter" data-value="${value}" aria-pressed="${sourceFilter === value}">${value === 'all' ? '全部' : value === 'raw' ? '原始' : '派生'}</button>`).join('')
  return `<div class="cl-data-list" data-role="cleaner-conversation-list">
    <div class="cl-data-toolbar" data-role="derived-toolbar">
      <span class="cl-hint" data-role="conversation-summary">当前对话数据 ${fmtInt(files.length)} 个（原始 ${rawCount} / 派生 ${derivedCount}）· 按时间倒序 · 默认最新原始输入</span>
      <div class="cl-data-controls" data-role="source-controls">
        <div class="cl-src-search-wrap"><input class="cl-input cl-src-search" type="search" data-role="source-search" placeholder="搜索文件名 / 批次 / 路径…" value="${esc(sourceSearch)}" autocomplete="off" aria-label="搜索当前对话数据"></div>
        <div class="cl-filter-chips" role="group" aria-label="按来源筛选">${filterChips}</div>
        <select class="cl-select cl-src-sort" data-role="source-sort" aria-label="排序当前对话数据">
          <option value="time"${sourceSort === 'time' ? ' selected' : ''}>按时间</option>
          <option value="name"${sourceSort === 'name' ? ' selected' : ''}>按文件名</option>
          <option value="rows"${sourceSort === 'rows' ? ' selected' : ''}>按行数</option>
        </select>
      </div>
      ${derivedCount > 0 ? `<div class="cl-batch-actions">
        <label class="cl-select-all" title="勾选全部派生结果（绝不勾选原始输入）"><input type="checkbox" data-clean-field="derived-check-all"${selectAllChecked ? ' checked' : ''} aria-label="全选派生结果"><span>全选派生</span></label>
        <button type="button" class="cl-mini cl-danger" data-act="cleaning-derived-delete-selected"${activeChecked > 0 ? '' : ' disabled'} data-role="delete-selected-btn">删除所选（${activeChecked}）</button>
        <button type="button" class="cl-mini cl-danger-ghost" data-act="cleaning-derived-clear-all" data-role="clear-all-derived-btn" title="清理当前对话全部派生结果与记录（保留原始输入，需二次确认；服务端仍校验原始输入保护）">清理全部派生（保留原始）</button>
        <span class="cl-batch-feedback" data-role="batch-selection-feedback">${activeChecked > 0 ? `已选 ${activeChecked}/${derivedCount} 个派生结果` : '未选择派生结果'}</span>
      </div>` : ''}
    </div>
    <div data-role="conversation-list-wrap">${renderConversationRows(conversation)}</div>
    ${derivedCount > 0 ? '<div class="cl-hint cl-delete-hint">派生结果默认折叠（点击「派生结果」头部按需展开）；可单条删除、全选派生后删除所选，或「清理全部派生（保留原始）」，均需二次确认；原始输入文件只读且受保护，绝不会被删除或误选。</div>' : ''}
  </div>`
}

// 0.3.28: scroll-position guard for live updates. SSE hello/cleaning events,
// polling and forced state re-renders rebuild `[data-region="cleaner"]` (and
// therefore its `.cl-body` scroll container). Capture every user scroll
// position before replacing DOM and restore it synchronously afterwards, so
// only an explicit data-source switch or the user scrolling back to the top
// can move the left panel. No cleaning/audit logic changes here.

function rerenderConversationRowsOnly(): void {
  if (!cleaningState) return
  const conversation = cleanerConversation(cleaningState)
  const wrap = root?.querySelector<HTMLElement>('[data-role="conversation-list-wrap"]')
  if (wrap) wrap.innerHTML = renderConversationRows(conversation)
  syncDerivedToolbar()
}

/** 0.3.38: slider + number input share the same spec (min/max/step) and draft source. */
function cleaningParamInputs(key: CleaningNumericParam, value: number, rangeAria: string, numberAria?: string): string {
  const spec = CLEANING_RULE_PARAM_SPECS[key]
  const attrs = `min="${spec.min}" max="${spec.max}" step="${spec.step}"`
  return `<input class="cl-range" type="range" ${attrs} value="${esc(String(value))}" data-clean-range="${key}" aria-label="${esc(rangeAria)}"><input class="cl-input cl-num" type="number" ${attrs} data-clean-field="${key}" value="${esc(String(value))}"${numberAria ? ` aria-label="${esc(numberAria)}"` : ''}>`
}

function renderCleaner(): void {
  const host = root?.querySelector<HTMLElement>('[data-region="cleaner"]')
  if (!host) return
  const st = cleaningState
  if (!st) {
    const msg = cleaningError || '正在读取同源清洗规则…'
    replaceHtmlPreservingScroll(host, `<div class="cl-head"><div class="cl-title"><span class="cl-ico">✦</span><div><b>数据清洗规则面板</b><span class="cl-sub">只读审计 · 确认后才清洗</span></div></div></div>
      <div class="cl-loading${cleaningError ? ' is-error' : ''}" data-role="cleaner-loading">${cleaningError
        ? `<b>清洗规则服务暂不可用</b><span>${esc(cleaningError)}</span><button type="button" class="cl-mini" data-act="cleaner-retry">重新读取</button>`
        : `<span class="cl-spinner" aria-hidden="true"></span><span>${esc(msg)}</span>`}</div>`)
    cleaningLastRenderKey = `empty:${msg}`
    return
  }
  const draft = st.draft
  const cols = st.availableColumns
  const presetOptions = st.presets.map((preset) => optionHtml(preset.id, `${preset.name}${preset.builtin ? '' : ' · 已保存'}`, st.draftPresetId === preset.id)).join('')
  const selectedPreset = st.presets.find((preset) => preset.id === st.draftPresetId) ?? null
  const canDelete = Boolean(selectedPreset && !selectedPreset.builtin)
  const status = cleanerStatus(st)
  const dirty = cleanerIsDirty(st)
  // 0.3.26 fix: the preset preview badge must track edits against the selected preset, not against the last run/defaults.
  const presetDirty = selectedPreset ? !sameCleaningRules(draft, selectedPreset.rules) : !sameCleaningRules(draft, st.defaults)
  const disabled = cleaningBusy || st.running || !st.input.exists || cols.length === 0 || cleaningValidation?.tone === 'fail'
  const busyPhase = st.phase ?? null
  const confirmLabel = cleaningBusy || st.running
    ? (busyPhase === 'baseline' ? '正在保存基线并复验…' : busyPhase === 'validating' ? '正在只读复验…' : busyPhase === 'cancelling' || st.cancelling ? '正在取消…' : '正在清洗…')
    : '确认并清洗'
  const baselineSuggestion = st.baselineSuggestion ?? null
  const sourceInfo: AnyRec = rec(st.source)
  const sourceBound = Boolean(sourceInfo.bound)
  const sourceBad = !st.input.exists || cols.length === 0
  const sourceKind = String(sourceInfo.kind ?? 'empty')
  const conversation = cleanerConversation(st)
  const sourceChip = sourceKind === 'auto'
    ? '当前对话 · 最新原始输入'
    : sourceKind === 'file'
      ? (sourceInfo.derived === true ? '当前对话 · 派生结果' : '当前对话 · 历史原始输入')
      : '当前对话 · 暂无数据'
  const sourceHint = String(st.sourceHint ?? '')
  const rulesOriginHint = cleanerRulesOriginHint(st)
  const conversationFiles = conversation.files ?? []
  const derivedPaths = new Set(conversationFiles.filter((file) => file.derived || file.role === 'derived-output').map((file) => file.path))
  for (const path of [...derivedChecked]) {
    if (!derivedPaths.has(path)) derivedChecked.delete(path)
  }
  const baseline = st.baseline
  const baselineReady = baseline?.applicable === true
  const baselineStatus = String(baseline?.status ?? 'missing')
  const baselineBusy = cleaningBaselineBusy || cleaningBusy || st.running
  const baselineCanRebuild = Boolean(st.baselineCanRebuild) && !baselineBusy
  const baselineTitle = baselineReady
    ? `已保存当前原始文件独立基线（${baseline?.managed ? '插件派生目录' : '同源契约'} · ${baseline?.rows ?? st.rowCount} 行）· 复验或确认清洗后给出 PASS/FAIL`
    : baselineStatus === 'stale'
      ? '基线过期（STALE_BASELINE）· 需重建 baseline：原始文件 SHA-256 已变化，请为当前原始文件重新保存基线并复验；不会自动清洗、不修改原始文件。'
      : baselineStatus === 'missing'
        ? '无基线（NO_BASELINE）· 需重建 baseline：当前原始文件尚无独立基线；点击下方按钮只读保存并复验，直接给出 PASS/FAIL；不会自动清洗、不修改原始文件。'
        : '跨数据集（CROSS_DATASET）· 需重建 baseline：当前原始文件尚无匹配基线（切换文件不串基线）；点击下方按钮为当前文件独立保存并只读复验，直接给出 PASS/FAIL；不会自动清洗、不修改原始文件。'
  const baselineStateShort = baselineReady ? '基线已就绪' : baselineStatus === 'stale' ? '基线过期 / 需重建 baseline' : baselineStatus === 'missing' ? '无基线 / 需重建 baseline' : '跨数据集 / 需重建 baseline'
  const ruleDiffBase = st.lastRun?.rules ?? st.defaults
  const ruleDiffs = diffCleaningRules(ruleDiffBase, draft)
  const colChecks = cols.map((col) => {
    const action = cleaningRuleColumnAction(col, draft)
    const checked = draft.valueColumns.includes(col)
    return `<label class="cl-check${checked ? ' is-value' : draft.costColumn === col ? ' is-cost' : ''}"><input type="checkbox" data-clean-field="column" value="${esc(col)}" ${checked ? 'checked' : ''}><span class="cl-check-name">${esc(col)}</span><span class="cl-check-colon">：</span><em class="cl-check-act" data-col-act="${esc(col)}">${esc(action)}</em></label>`
  }).join('')
  const fillOptions = FILL_STRATEGIES.map((strategy) => optionHtml(strategy, FILL_LABELS[strategy] ?? strategy, draft.fillStrategy === strategy)).join('')
  const outlierOptions = OUTLIER_METHODS.map((method) => optionHtml(method, OUTLIER_LABELS[method] ?? method, draft.outlierMethod === method)).join('')
  const paramHidden = (method: string): string => (draft.outlierMethod === method ? '' : ' hidden')
  // 0.3.28: never reset the user's scroll position on SSE/polling/state
  // re-renders; the helper only restores what was captured before the DOM swap.
  replaceHtmlPreservingScroll(host, `
    <div class="cl-head">
      <div class="cl-title">
        <span class="cl-ico">✦</span>
        <div><b>数据清洗规则面板</b><span class="cl-sub">只读审计 · 两侧同步 · 确认后才清洗</span></div>
      </div>
      <span class="chip cl-chip" title="${esc(st.defaultsSource)}">${esc(sourceChip)}</span>
    </div>
    <div class="cl-body">
      <section class="cl-sec" data-cleaning-source-kind="${esc(sourceKind)}">
        <div class="cl-label">当前对话数据 <span class="cl-hint">${st.input.exists ? `${esc(st.input.name)} · ${fmtInt(st.rowCount)} 行` : '当前对话暂无数据'}</span></div>
        <div class="cl-source-box${sourceBad ? ' is-bad' : sourceBound ? ' is-bound' : ''}" data-cleaning-source="true">
          <div class="cl-scope" data-role="cleaner-conversation-scope">
            <span class="cl-scope-tag">${esc(conversation.label)}</span>
            <span class="cl-scope-note">${esc(conversation.note)}</span>
          </div>
          ${sourceKind === 'file' ? `<div class="cl-return-row" data-role="return-latest-bar">
            <span class="cl-return-note">当前查看：${sourceInfo.derived === true ? '派生结果' : '历史原始输入'} · 只读</span>
            <button type="button" class="cl-mini cl-return-btn" data-act="cleaning-source-default" ${cleaningSourceBusy || cleaningBusy || st.running ? 'disabled' : ''} title="一键回到当前对话最新原始输入（只读审计，不自动清洗）">回到当前最新原始输入</button>
          </div>` : ''}
          ${renderConversationList(conversation)}
          <details class="cl-advanced" data-role="cleaner-advanced">
            <summary>高级：按路径选择本对话文件</summary>
            <div class="cl-preset-row">
              <input class="cl-input" data-role="cleaner-source-path" type="text" placeholder="仅限当前对话数据列表内文件（相对当前对话目录或绝对路径）" value="${esc(cleaningSourcePath)}" aria-label="选择当前对话数据文件路径">
              <button type="button" class="cl-mini cl-save" data-act="cleaning-source-path" ${cleaningSourceBusy || cleaningBusy || st.running ? 'disabled' : ''}>${cleaningSourceBusy ? '选择中…' : '选择'}</button>
            </div>
            <div class="cl-hint">仅可切换到当前对话数据列表中的原始输入或派生结果；不属于本对话的文件会被拒绝，不跨对话扫描。</div>
          </details>
          ${sourceHint ? `<div class="cl-source-hint${sourceBad ? ' is-bad' : sourceBound ? ' is-ok' : ''}" data-role="cleaner-source-hint">${esc(sourceHint)}</div>` : ''}
        </div>
      </section>

      <section class="cl-sec">
        <div class="cl-label">规则预置 <span class="cl-hint">内置默认与对话调用同源 · 切换仅预览</span></div>
        <div class="cl-preset-row">
          <select class="cl-select" data-clean-field="preset" aria-label="选择清洗规则预置">
            ${st.draftPresetId === null ? '<option value="" selected disabled>自定义（未保存）</option>' : ''}
            ${presetOptions}
          </select>
          <button type="button" class="cl-mini" data-act="cleaning-delete" ${canDelete && !cleaningBusy ? '' : 'disabled'} title="删除当前已保存规则">删除</button>
        </div>
        <div class="cl-save-row">
          <input class="cl-input" data-role="cleaner-name" type="text" maxlength="40" placeholder="命名并保存当前规则…" value="${esc(cleaningName)}" aria-label="清洗规则名称">
          <button type="button" class="cl-mini cl-save" data-act="cleaning-save" ${cleaningBusy ? 'disabled' : ''}>保存规则</button>
        </div>
        <div class="cl-preset-tools" data-role="cleaner-preset-tools">
          <button type="button" class="cl-mini" data-act="preset-rename-open" ${canDelete && !cleaningBusy ? '' : 'disabled'} title="重命名当前已保存规则（不改变规则内容）">重命名</button>
          <button type="button" class="cl-mini" data-act="preset-export-open" title="导出已保存规则为 JSON">导出预设</button>
          <button type="button" class="cl-mini" data-act="preset-import-open" title="从 JSON 导入规则预设">导入预设</button>
        </div>
        <div class="cl-preset-preview${presetDirty ? ' is-dirty' : ''}" data-role="cleaner-preset-preview">
          <span class="cl-preview-tag">${selectedPreset ? `${esc(selectedPreset.name)}${selectedPreset.builtin ? ' · 内置' : ' · 已保存'}` : '自定义规则'}</span>
          <span class="cl-preview-rule">${esc(cleaningRuleSummary(draft))}</span>
          ${presetDirty ? '<em class="cl-dirty-badge" data-role="cleaner-dirty-badge">未保存修改</em>' : '<em class="cl-saved-badge">未改动</em>'}
        </div>
      </section>

      <section class="cl-sec">
        <div class="cl-label">目标列 <span class="cl-hint">勾选=数值化+填充+异常截断；成本列仅数值化/填充统计、不截断 · 至少 1 个${st.input.exists ? ` · ${esc(st.input.name)}` : ' · 当前对话暂无数据'}</span></div>
        <div class="cl-checks" data-role="cleaner-columns">${colChecks || `<span class="cl-empty-inline" data-clean-no-columns="true">${esc(sourceHint || '当前对话暂无可用数值列：请先在当前对话生成或保存包含数值列的 CSV / JSONL / Parquet 数据（未使用内置 demo 顶替）')}</span>`}</div>
      </section>

      <section class="cl-sec cl-fields">
        <label class="cl-field">
          <span>缺失值填充策略</span>
          <select class="cl-select" data-clean-field="fillStrategy">${fillOptions}</select>
        </label>
        <label class="cl-field" data-fill-group="constant"${draft.fillStrategy === 'constant' ? '' : ' hidden'}>
          <span>常数填充值 <em class="cl-field-note">数值，可负小数</em></span>
          <input class="cl-input" type="number" step="any" data-clean-field="fillValue" value="${esc(draft.fillValue)}">
        </label>
        <label class="cl-field">
          <span>异常值处理方法</span>
          <select class="cl-select" data-clean-field="outlierMethod">${outlierOptions}</select>
        </label>
        <div class="cl-field cl-param" data-param-group="iqr"${paramHidden('iqr')}>
          <span>IQR 系数 k <em class="cl-field-note">0.1 – 10 · 步长 0.05 · 默认 1.5 · 越小越严格</em></span>
          <div class="cl-slider-row">
            ${cleaningParamInputs('iqrK', draft.iqrK, 'IQR 系数滑杆')}
          </div>
        </div>
        <div class="cl-field cl-param" data-param-group="mad"${paramHidden('mad')}>
          <span>MAD 系数 k <em class="cl-field-note">0.1 – 10 · 步长 0.05 · 默认 3 · 越小越严格</em></span>
          <div class="cl-slider-row">
            ${cleaningParamInputs('madK', draft.madK, 'MAD 系数滑杆')}
          </div>
        </div>
        <div class="cl-field cl-param" data-param-group="zscore"${paramHidden('zscore')}>
          <span>Z-score 系数 k <em class="cl-field-note">0.1 – 10 · 步长 0.05 · 默认 3 · 越小越严格</em></span>
          <div class="cl-slider-row">
            ${cleaningParamInputs('zscoreK', draft.zscoreK, 'Z-score 系数滑杆')}
          </div>
        </div>
        <div class="cl-field cl-percentile" data-param-group="percentile"${paramHidden('percentile')}>
          <span>分位数范围 (%) <em class="cl-field-note">0 ≤ 低分位 &lt; 高分位 ≤ 100 · 步长 0.5</em></span>
          <div class="cl-percentile-rows">
            <div class="cl-slider-row">
              <span class="cl-range-label">低</span>
              ${cleaningParamInputs('percentileLow', draft.percentileLow, '低分位滑杆', '低分位')}
            </div>
            <div class="cl-slider-row">
              <span class="cl-range-label">高</span>
              ${cleaningParamInputs('percentileHigh', draft.percentileHigh, '高分位滑杆', '高分位')}
            </div>
          </div>
        </div>
        <div class="cl-rule-live" data-role="cleaner-live-summary">当前规则：${esc(cleaningRuleSummary(draft))}</div>
        <div class="cl-diff-box" data-role="rule-diff"${ruleDiffs.length > 0 ? '' : ' hidden'}>
          <div class="cl-diff-title">未确认修改（不会自动清洗）</div>
          <ul class="cl-diff-list">${ruleDiffs.map((item) => `<li>${esc(item)}</li>`).join('')}</ul>
          <button type="button" class="cl-mini cl-restore-btn" data-act="cleaning-restore-confirmed">${st.lastRun ? '恢复上次已确认规则' : '恢复默认规则'}</button>
        </div>
        <div class="cl-validation${cleaningValidation?.tone === 'fail' ? ' is-error' : ''}" data-role="cleaner-validation"${cleaningValidation ? '' : ' hidden'} role="status">${cleaningValidation ? esc(cleaningValidation.text) : ''}</div>
      </section>

      <section class="cl-sec cl-run">
        <div class="cl-label">最近一次确认结果 <span class="cl-hint">${st.input.exists ? `输入 ${fmtInt(st.rowCount)} 行 · ${esc(rulesOriginHint)}` : '当前对话暂无数据'}</span></div>
        ${renderCleanerRun(st.lastRun)}
      </section>
    </div>
    <div class="cl-footer" data-role="cleaner-footer">
      <div class="cl-status-row">
        <span class="pill pill-${status.tone}" data-role="cleaner-pill"><i></i>${esc(status.text)}</span>
        <span class="cl-sync" data-role="cleaner-sync">${dirty ? '未确认 · 结果未刷新' : '两侧面板规则同步'}</span>
      </div>
      <section class="cl-sec cl-baseline" data-role="cleaner-baseline">
        <div class="cl-label">漂移基线（按原始文件独立） <span class="cl-hint">${esc(baselineStateShort)}</span></div>
        <div class="cl-baseline-box">
          <div class="cl-baseline-msg">${esc(baselineTitle)}</div>
          <div class="cl-baseline-row">
            <button type="button" class="cl-mini cl-save" data-act="baseline-rebuild" ${baselineCanRebuild ? '' : 'disabled'} title="按当前原始文件独立保存只读基线并立即只读复验 PASS/FAIL（不重新清洗、不修改原始文件）">${cleaningBaselineBusy ? '正在保存基线并复验…' : '设为当前数据基线并复验'}</button>
            <span class="cl-hint">${st.input.exists ? '只读保存并复验 · 不自动清洗 · 不修改原始文件' : '当前对话暂无数据，无法保存基线'}</span>
          </div>
          ${baselineSuggestion?.needed ? `<div class="cl-baseline-suggest" data-role="baseline-suggestion">${esc(baselineSuggestion.message)}</div>` : ''}
        </div>
      </section>
      ${cleaningOutcome ? `<div class="cl-outcome is-${cleaningOutcome.tone}" data-role="cleaning-outcome" role="status">${esc(cleaningOutcome.text)}</div>` : ''}
      <div class="cl-actions">
        <button type="button" class="cl-btn ghost" data-act="cleaning-reset" ${cleaningBusy ? 'disabled' : ''} title="恢复内置默认规则（仅预览，确认清洗前不会执行）">恢复默认</button>
        <button type="button" class="cl-btn primary${cleaningBusy || st.running ? ' is-busy' : ''}" data-act="cleaning-confirm" ${disabled ? 'disabled' : ''} title="只有点击确认后才触发 Python Core 1.0.4 清洗并刷新两侧面板">${cleaningBusy || st.running ? `<span class="cl-spinner cl-spinner-sm" aria-hidden="true"></span>${esc(confirmLabel)}` : esc(confirmLabel)}</button>
        ${cleaningBusy || st.running ? `<button type="button" class="cl-btn danger" data-act="cleaning-cancel" ${st.cancelling || busyPhase === 'cancelling' ? 'disabled' : ''} title="取消正在执行的清洗，不会生成派生结果">${st.cancelling || busyPhase === 'cancelling' ? '正在取消…' : '取消清洗'}</button>` : ''}
      </div>
      <div class="cl-note">不点「确认」不会自动清洗；原始文件与配置只读不改；结果写入独立派生目录并留痕可追溯。Python 核心 1.0.4。</div>
    </div>`)
  cleaningLastRenderKey = cleaningRenderKey(st)
}

function cleaningRenderKey(st: CleaningStatePayload): string {
  return JSON.stringify({
    presets: st.presets.map((p) => [p.id, p.name, p.updatedAt]),
    draft: st.draft,
    presetId: st.draftPresetId,
    cols: st.availableColumns,
    last: st.lastRun?.id ?? null,
    running: st.running,
    error: st.error,
    inputExists: st.input.exists,
    inputKey: `${st.input.name}|${st.input.path}|${st.input.sha256 ?? ''}|${st.rowCount}|${st.columns?.join(',') ?? ''}`,
    sourceKey: `${st.source?.kind ?? ''}|${st.source?.mode ?? ''}|${st.source?.bound ?? false}|${String(st.source?.role ?? '')}|${String(st.source?.derived ?? false)}|${st.sourceHint ?? ''}`,
    conversationKey: conversationSignature(st),
    baselineKey: `${st.baseline?.status ?? ''}|${st.baseline?.applicable ?? false}|${st.baseline?.managed ?? false}|${st.baseline?.path ?? ''}|${st.baseline?.createdAt ?? ''}|${st.baseline?.message ?? ''}|${st.lastRunNeedsRecheck ?? false}|${st.baselineSuggestion?.message ?? ''}`,
    phase: `${st.phase ?? ''}|${st.cancelling ?? false}|${cleaningValidation?.text ?? ''}|${cleaningOutcome?.text ?? ''}`,
    presetClient: st.draftClientId,
  })
}

function updateRuleDiffUi(host: HTMLElement, st: CleaningStatePayload): void {
  const diffs = diffCleaningRules(st.lastRun?.rules ?? st.defaults, st.draft)
  const box = host.querySelector<HTMLElement>('[data-role="rule-diff"]')
  if (box) {
    box.hidden = diffs.length === 0
    if (diffs.length > 0) {
      const items = diffs.map((item) => `<li>${esc(item)}</li>`).join('')
      const label = st.lastRun ? '恢复上次已确认规则' : '恢复默认规则'
      const nextHtml = `<div class="cl-diff-title">未确认修改（不会自动清洗）</div><ul class="cl-diff-list">${items}</ul><button type="button" class="cl-mini cl-restore-btn" data-act="cleaning-restore-confirmed">${label}</button>`
      // Avoid rebuilding the button while it is focused/clicked; text-only update is enough otherwise.
      if (box.innerHTML !== nextHtml) box.innerHTML = nextHtml
    } else if (box.innerHTML !== '') {
      box.innerHTML = ''
    }
  }
  const liveSummary = host.querySelector<HTMLElement>('[data-role="cleaner-live-summary"]')
  if (liveSummary) liveSummary.textContent = `当前规则：${cleaningRuleSummary(st.draft)}`
  host.querySelectorAll<HTMLElement>('[data-col-act]').forEach((node) => {
    const col = node.dataset.colAct ?? ''
    if (!col) return
    const action = cleaningRuleColumnAction(col, st.draft)
    if (node.textContent !== action) node.textContent = action
    const label = node.closest<HTMLElement>('.cl-check')
    if (label) {
      const checked = st.draft.valueColumns.includes(col)
      label.classList.toggle('is-value', checked)
      label.classList.toggle('is-cost', !checked && st.draft.costColumn === col)
      const input = label.querySelector<HTMLInputElement>('input[data-clean-field="column"]')
      if (input && input.checked !== checked) input.checked = checked
    }
  })
}

function updateCleanerMeta(): void {
  const host = root?.querySelector<HTMLElement>('[data-region="cleaner"]')
  const st = cleaningState
  if (!host || !st) return
  const status = cleanerStatus(st)
  const pill = host.querySelector<HTMLElement>('[data-role="cleaner-pill"]')
  if (pill) {
    pill.className = `pill pill-${status.tone}`
    pill.innerHTML = `<i></i>${esc(status.text)}`
  }
  const sync = host.querySelector<HTMLElement>('[data-role="cleaner-sync"]')
  if (sync) sync.textContent = cleanerIsDirty(st) ? '未确认 · 结果未刷新' : '两侧面板规则同步'
  const confirm = host.querySelector<HTMLButtonElement>('[data-act="cleaning-confirm"]')
  if (confirm) {
    confirm.disabled = cleaningBusy || st.running || !st.input.exists || st.availableColumns.length === 0 || cleaningValidation?.tone === 'fail'
    const phase = st.phase ?? null
    const label = cleaningBusy || st.running
      ? (phase === 'baseline' ? '正在保存基线并复验…' : phase === 'validating' ? '正在只读复验…' : phase === 'cancelling' || st.cancelling ? '正在取消…' : '正在清洗…')
      : '确认并清洗'
    confirm.classList.toggle('is-busy', cleaningBusy || st.running)
    confirm.innerHTML = cleaningBusy || st.running ? `<span class="cl-spinner cl-spinner-sm" aria-hidden="true"></span>${esc(label)}` : esc(label)
  }
  const baselineBusy = cleaningBaselineBusy || cleaningBusy || st.running
  host.querySelectorAll<HTMLButtonElement>('[data-act="baseline-rebuild"]').forEach((button) => {
    button.disabled = baselineBusy || !st.baselineCanRebuild
    const label = cleaningBaselineBusy ? '正在保存基线并复验…' : '设为当前数据基线并复验'
    if (button.textContent !== label) button.textContent = label
    button.title = '按当前原始文件独立保存只读基线并立即只读复验 PASS/FAIL（不重新清洗、不修改原始文件）'
  })
  // 0.3.26/0.3.38: live preset preview + dirty badge + concrete diff + column actions
  // follow every draft edit (single draft source keeps slider/number/summary in sync).
  const preview = host.querySelector<HTMLElement>('[data-role="cleaner-preset-preview"]')
  if (preview) {
    const selectedPreset = st.presets.find((preset) => preset.id === st.draftPresetId) ?? null
    const presetDirty = selectedPreset ? !sameCleaningRules(st.draft, selectedPreset.rules) : !sameCleaningRules(st.draft, st.defaults)
    preview.classList.toggle('is-dirty', presetDirty)
    const rule = preview.querySelector<HTMLElement>('.cl-preview-rule')
    if (rule) rule.textContent = cleaningRuleSummary(st.draft)
    const badge = preview.querySelector<HTMLElement>('.cl-dirty-badge, .cl-saved-badge')
    if (badge) {
      badge.className = presetDirty ? 'cl-dirty-badge' : 'cl-saved-badge'
      badge.setAttribute('data-role', presetDirty ? 'cleaner-dirty-badge' : 'cleaner-saved-badge')
      badge.textContent = presetDirty ? '未保存修改' : '未改动'
    }
  }
  updateRuleDiffUi(host, st)
  const val = host.querySelector<HTMLElement>('[data-role="cleaner-validation"]')
  if (val) {
    val.hidden = !cleaningValidation
    val.classList.toggle('is-error', cleaningValidation?.tone === 'fail')
    val.textContent = cleaningValidation?.text ?? ''
  }
}

function syncCleanerParamVisibility(): void {
  const host = root?.querySelector<HTMLElement>('[data-region="cleaner"]')
  const st = cleaningState
  if (!host || !st) return
  host.querySelectorAll<HTMLElement>('[data-param-group]').forEach((node) => {
    node.hidden = node.dataset.paramGroup !== st.draft.outlierMethod
  })
  host.querySelectorAll<HTMLElement>('[data-fill-group]').forEach((node) => {
    node.hidden = node.dataset.fillGroup !== st.draft.fillStrategy
  })
}

function applyCleaningState(nextInput: CleaningStatePayload | null, options: { force?: boolean } = {}): void {
  if (!nextInput || nextInput.ok !== true || !nextInput.draft || !nextInput.defaults) return
  const prev = cleaningState
  // 0.3.38: never let a stale server/SSE response overwrite an in-flight local
  // draft edit (debounce or request in flight). This is what previously could
  // leave the slider at 0.1 while the rule summary/result reverted to k=1.5.
  const hasPendingDraft = cleaningPendingRules !== null || cleaningDraftTimer !== null
  const next = hasPendingDraft && prev
    ? { ...nextInput, draft: prev.draft, draftPresetId: prev.draftPresetId, draftClientId: CLEANER_CLIENT_ID }
    : nextInput
  const remoteDraft = next.draftClientId !== CLEANER_CLIENT_ID && !hasPendingDraft
  const structural = !prev
    || remoteDraft
    || !sameCleaningRules(next.draft, prev.draft)
    || next.draftPresetId !== prev.draftPresetId
    || next.running !== prev.running
    || next.error !== prev.error
    || next.availableColumns.join('|') !== prev.availableColumns.join('|')
    || next.input.path !== prev.input.path
    || next.input.exists !== prev.input.exists
    || next.rowCount !== prev.rowCount
    || next.source?.kind !== prev.source?.kind
    || next.source?.bound !== prev.source?.bound
    || next.source?.mode !== prev.source?.mode
    || next.sourceMode !== prev.sourceMode
    || conversationSignature(next) !== conversationSignature(prev)
    || next.sourceHint !== prev.sourceHint
    || JSON.stringify(next.lastRun ?? null) !== JSON.stringify(prev.lastRun ?? null)
    || next.baseline?.status !== prev.baseline?.status
    || next.baseline?.applicable !== prev.baseline?.applicable
    || next.baseline?.managed !== prev.baseline?.managed
    || next.baseline?.path !== prev.baseline?.path
    || next.baseline?.createdAt !== prev.baseline?.createdAt
    || next.baselineCanRebuild !== prev.baselineCanRebuild
    || next.phase !== prev.phase
    || next.cancelling !== prev.cancelling
    || next.lastRunNeedsRecheck !== prev.lastRunNeedsRecheck
    || JSON.stringify(next.baselineSuggestion ?? null) !== JSON.stringify(prev.baselineSuggestion ?? null)
    || next.presets.length !== prev.presets.length
    || JSON.stringify(next.presets) !== JSON.stringify(prev.presets)
    || JSON.stringify(next.defaults) !== JSON.stringify(prev.defaults)
  cleaningState = next
  // 0.3.38: derived results start collapsed again after they are fully cleared
  // or when a fresh first derived result appears from an empty derived list.
  const countDerived = (value: CleaningStatePayload | null): number =>
    (value?.conversation?.files ?? []).filter((file) => file.derived || file.role === 'derived-output').length
  const prevDerivedCount = countDerived(prev)
  const nextDerivedCount = countDerived(next)
  if (nextDerivedCount === 0 || (prevDerivedCount === 0 && nextDerivedCount > 0)) derivedSectionExpanded = false
  // 0.3.23: keep batch-delete selections / confirmation dialog consistent with
  // the latest conversation list (raw inputs can never enter this set).
  const validDerived = new Set((next.conversation?.files ?? []).filter((file) => file.derived || file.role === 'derived-output').map((file) => file.path))
  for (const path of [...derivedChecked]) {
    if (!validDerived.has(path)) derivedChecked.delete(path)
  }
  if (derivedDeleteDialog.open) {
    const remaining = derivedDeleteDialog.paths.filter((path) => validDerived.has(path))
    if (remaining.length === 0) derivedDeleteDialog = { open: false, mode: 'selected', paths: [], names: [], busy: false, error: null }
    else derivedDeleteDialog = { ...derivedDeleteDialog, paths: remaining, names: remaining.map((path) => basenameOf(path)) }
    renderDerivedDeleteDialog()
  }
  if (options.force || structural) renderCleaner()
  else {
    cleaningLastRenderKey = cleaningRenderKey(next)
    updateCleanerMeta()
  }
}

async function fetchCleaningState(force = false): Promise<void> {
  if (cleaningFetching) return
  cleaningFetching = true
  try {
    const response = await fetch('/api/cleaning/state', { cache: 'no-store' })
    if (!response.ok) {
      cleaningError = `清洗规则服务不可用 (${response.status})`
      renderCleaner()
      return
    }
    const parsed = (await response.json()) as CleaningStatePayload
    const stateKey = (value: CleaningStatePayload | null): string => value
      ? `${value.input?.path ?? ''}|${value.source?.kind ?? ''}|${value.sourceMode ?? ''}|${value.conversation?.selectedPath ?? ''}|${conversationSignature(value)}|${value.sourceHint ?? ''}`
      : ''
    const prevKey = stateKey(cleaningState)
    const nextKey = stateKey(parsed)
    cleaningError = null
    applyCleaningState(parsed, { force })
    // 0.3.20: when polling detects an auto source change, refresh the snapshot
    // immediately so every chart/detail switches with the cleaner panel.
    if (prevKey && nextKey !== prevKey) void fetchSnapshot()
  } catch {
    cleaningError = '清洗规则服务连接失败'
    if (!cleaningState) renderCleaner()
  } finally {
    cleaningFetching = false
  }
}

async function postCleaning(path: string, body: Record<string, unknown>): Promise<{ ok: boolean; status: number; data: AnyRec }> {
  try {
    const response = await fetch(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    let data: AnyRec = {}
    try { data = rec(await response.json()) } catch { data = {} }
    return { ok: response.ok, status: response.status, data }
  } catch (error) {
    return { ok: false, status: 0, data: { error: error instanceof Error ? error.message : String(error) } }
  }
}

function isDeletableDerived(file: ConversationDataFile): boolean {
  const derived = file.derived === true || file.role === 'derived-output'
  return derived && file.deletable !== false
}

function syncDerivedToolbar(): void {
  const host = root?.querySelector<HTMLElement>('[data-region="cleaner"]')
  if (!host) return
  const derived = (cleaningState?.conversation?.files ?? []).filter(isDeletableDerived)
  const active = derived.filter((file) => derivedChecked.has(file.path)).length
  const all = host.querySelector<HTMLInputElement>('input[data-clean-field="derived-check-all"]')
  if (all) all.checked = derived.length > 0 && active === derived.length
  const button = host.querySelector<HTMLButtonElement>('[data-role="delete-selected-btn"]')
  if (button) {
    button.disabled = active === 0 || derivedDeleteDialog.busy
    button.textContent = `删除所选（${active}）`
  }
  const feedback = host.querySelector<HTMLElement>('[data-role="batch-selection-feedback"]')
  if (feedback) feedback.textContent = active > 0 ? `已选 ${active}/${derived.length} 个派生结果` : '未选择派生结果'
  const clearAll = host.querySelector<HTMLButtonElement>('[data-role="clear-all-derived-btn"]')
  if (clearAll) clearAll.disabled = derived.length === 0 || derivedDeleteDialog.busy || cleaningSourceBusy || cleaningBusy || cleaningState?.running === true
}

function renderDerivedDeleteDialog(): void {
  const host = root?.querySelector<HTMLElement>('[data-region="modal"]')
  if (!host) return
  const dialog = derivedDeleteDialog
  if (!dialog.open) {
    if (!presetDialog.mode && !sourceSwitchDialog.open && !mediaSettingsDialog.open) host.innerHTML = ''
    return
  }
  const isAll = dialog.mode === 'all'
  const allFiles = cleaningState?.conversation?.files ?? []
  const targetFiles = dialog.paths.map((path) => allFiles.find((file) => file.path === path)).filter((file): file is ConversationDataFile => Boolean(file))
  const totalRows = targetFiles.reduce((sum, file) => sum + (Number(file.rowCount) || 0), 0)
  const totalBytes = targetFiles.reduce((sum, file) => sum + (Number(file.bytes) || 0), 0)
  const batchCount = new Set(targetFiles.map((file) => file.runId || file.batch)).size
  const includesSelected = targetFiles.some((file) => file.selected)
  const includesLatestDerived = targetFiles.some((file) => file.latest)
  const items = dialog.paths.map((path, index) => {
    const meta = targetFiles.find((file) => file.path === path)
    const detail = meta ? `${meta.rowCount === null || meta.rowCount === undefined ? '行数未知' : `${fmtInt(meta.rowCount)} 行`} · ${fmtBytes(meta.bytes)} · ${fileRoleShort(meta)} · ${fileRelativeShort(meta)}` : path
    return `<li><b>${esc(dialog.names[index] ?? basenameOf(path))}</b><span>${esc(detail)}</span></li>`
  }).join('')
  const title = isAll ? '确认清理全部派生（保留原始）' : '确认删除派生结果'
  const badge = isAll ? '仅当前对话派生 · 原始受保护' : '仅派生输出 · 删除前确认'
  const warn = isAll
    ? `将清理当前对话全部 <b>${fmtInt(dialog.paths.length)}</b> 个派生结果及对应清理记录（已清洗输出，删除后不可恢复）：`
    : `将删除以下 <b>${fmtInt(dialog.paths.length)}</b> 个派生结果（已清洗输出，删除后不可恢复）：`
  const confirmLabel = dialog.busy
    ? (isAll ? '正在清理全部派生…' : '正在删除…')
    : (isAll ? '确认清理全部派生（保留原始）' : '确认删除派生结果')
  host.innerHTML = `<div class="modal-backdrop" data-role="derived-delete-backdrop">
    <div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="sd-del-title" data-role="derived-delete-dialog" data-mode="${esc(dialog.mode)}">
      <div class="modal-head"><b id="sd-del-title">${title}</b><span class="modal-badge">${badge}</span></div>
      <div class="modal-body">
        <div class="modal-warn">${warn}</div>
        <div class="modal-scope" data-role="delete-impact-scope">
          <b>影响范围：</b>${fmtInt(targetFiles.length)} 个派生文件 · ${fmtInt(batchCount)} 个批次 · 共 ${fmtInt(totalRows)} 行 · ${fmtBytes(totalBytes)}${includesSelected ? ' · 当前审计选中的派生结果将被移除并回退到最新原始输入' : ' · 当前原始输入选择保持有效'}${includesLatestDerived ? ' · 包含最新派生结果' : ''}；对应清洗历史会同步标记/清理，不影响原始输入。
        </div>
        <ul class="modal-list">${items}</ul>
        <div class="modal-protect"><b>原始输入文件受保护：</b>原始 CSV / JSONL / Parquet 只读且不会出现在删除范围；清理全部派生仅作用于当前对话派生结果与记录，服务端仍强制校验原始输入保护，不会自动执行清洗，也不会修改原始文件。</div>
        ${dialog.error ? `<div class="modal-error" data-role="delete-dialog-error">${esc(dialog.error)}</div>` : ''}
      </div>
      <div class="modal-actions">
        <button type="button" class="cl-btn ghost" data-act="delete-dialog-cancel" ${dialog.busy ? 'disabled' : ''}>取消</button>
        <button type="button" class="cl-btn danger" data-act="delete-dialog-confirm" ${dialog.busy ? 'disabled' : ''}>${confirmLabel}</button>
      </div>
    </div>
  </div>`
}

function openDerivedDeleteDialog(paths: string[], mode: 'selected' | 'all' = 'selected'): void {
  if (!cleaningState) return
  const files = cleaningState.conversation?.files ?? []
  const chosen: string[] = []
  for (const path of paths) {
    if (!path || chosen.includes(path)) continue
    const file = files.find((item) => item.path === path)
    if (!file) {
      cleaningError = `未在当前对话数据列表找到要删除的派生结果：${basenameOf(path)}；未删除任何文件。`
      renderCleaner()
      return
    }
    if (!isDeletableDerived(file)) {
      cleaningError = `原始输入文件受保护，禁止删除：${file.name}。未删除任何文件。`
      renderCleaner()
      return
    }
    chosen.push(path)
  }
  if (chosen.length === 0) {
    cleaningError = mode === 'all'
      ? '当前对话没有可清理的派生结果；原始输入受保护。'
      : '请先使用顶部「全选派生」选择要批量删除的派生结果（或用单条「删除」按钮）；原始输入不可删除。'
    renderCleaner()
    return
  }
  derivedDeleteDialog = { open: true, mode, paths: chosen, names: chosen.map((path) => basenameOf(path)), busy: false, error: null }
  renderDerivedDeleteDialog()
}

function closeDerivedDeleteDialog(): void {
  if (derivedDeleteDialog.busy) return
  derivedDeleteDialog = { open: false, mode: 'selected', paths: [], names: [], busy: false, error: null }
  renderDerivedDeleteDialog()
}

async function confirmDerivedDelete(): Promise<void> {
  if (!derivedDeleteDialog.open || derivedDeleteDialog.busy) return
  const mode = derivedDeleteDialog.mode
  const paths = [...derivedDeleteDialog.paths]
  const selectedBefore = (cleaningState?.conversation?.files ?? []).find((file) => file.selected)?.path ?? ''
  derivedDeleteDialog = { ...derivedDeleteDialog, busy: true, error: null }
  renderDerivedDeleteDialog()
  const endpoint = mode === 'all' ? '/api/cleaning/derived/clear' : '/api/cleaning/derived/delete'
  const payload = mode === 'all' ? { clientId: CLEANER_CLIENT_ID } : { paths, clientId: CLEANER_CLIENT_ID }
  const result = await postCleaning(endpoint, payload)
  if (result.ok && result.data?.ok) {
    for (const path of paths) derivedChecked.delete(path)
    const deleted = arr<AnyRec>(result.data.deleted)
    const clearedRuns = num(result.data.clearedRuns, 0)
    derivedDeleteDialog = { open: false, mode: 'selected', paths: [], names: [], busy: false, error: null }
    renderDerivedDeleteDialog()
    cleaningError = null
    if (mode === 'all') derivedSectionExpanded = false
    if (result.data.state) applyCleaningState(result.data.state as unknown as CleaningStatePayload, { force: true })
    await fetchSnapshot()
    renderCleaner()
    const selectedRemoved = Boolean(selectedBefore) && deleted.some((item) => String(item.path ?? '') === selectedBefore)
    const count = deleted.length
    const lead = mode === 'all'
      ? `已清理全部派生（${fmtInt(count)} 个${clearedRuns > 0 ? ` + ${fmtInt(clearedRuns)} 条记录` : ''}）`
      : `已删除 ${fmtInt(count)} 个派生结果`
    const tail = selectedRemoved
      ? '已回退到当前最新原始输入 · 原始输入未改动、未自动清洗'
      : '当前选择保持有效 · 原始输入未改动、未自动清洗'
    flash(`${lead} · ${tail}`, 'ok')
    return
  }
  const message = String(result.data?.error ?? `删除派生结果失败 (${result.status})`)
  derivedDeleteDialog = { ...derivedDeleteDialog, busy: false, error: message }
  if (result.data?.state) applyCleaningState(result.data.state as unknown as CleaningStatePayload, { force: true })
  renderDerivedDeleteDialog()
  renderCleaner()
}

function scheduleCleaningDraft(rules: CleaningRules, presetId: string | null): void {
  if (!cleaningState) return
  cleaningState = { ...cleaningState, draft: rules, draftPresetId: presetId }
  cleaningError = null
  cleaningPendingRules = rules
  cleaningPendingPresetId = presetId
  updateCleanerMeta()
  if (cleaningDraftTimer !== null) window.clearTimeout(cleaningDraftTimer)
  cleaningDraftTimer = window.setTimeout(() => { void flushCleaningDraft() }, 140)
}

async function flushCleaningDraft(): Promise<void> {
  if (cleaningDraftTimer !== null) {
    window.clearTimeout(cleaningDraftTimer)
    cleaningDraftTimer = null
  }
  const rules = cleaningPendingRules
  if (!rules) return
  const presetId = cleaningPendingPresetId
  cleaningPendingRules = null
  cleaningPendingPresetId = null
  const result = await postCleaning('/api/cleaning/draft', { rules, presetId, clientId: CLEANER_CLIENT_ID })
  if (result.ok && result.data?.ok) {
    cleaningError = null
    // A newer edit already queued/in-flight: ignore this response's draft so
    // the local slider/number inputs and summary cannot snap back to old rules.
    if (cleaningPendingRules !== null || cleaningDraftTimer !== null) return
    const nextState = result.data as unknown as CleaningStatePayload
    if (cleaningState && !sameCleaningRules(nextState.draft, cleaningState.draft)) {
      // Preserve the newer local draft while still accepting non-draft server fields.
      applyCleaningState({
        ...nextState,
        draft: cleaningState.draft,
        draftPresetId: cleaningState.draftPresetId,
        draftClientId: CLEANER_CLIENT_ID,
      })
      return
    }
    applyCleaningState(nextState)
  } else {
    cleaningError = String(result.data?.error ?? `同步规则失败 (${result.status})`)
    updateCleanerMeta()
  }
}

async function selectCleaningPreset(presetId: string): Promise<void> {
  if (!cleaningState || !presetId) return
  const result = await postCleaning('/api/cleaning/presets/select', { presetId, clientId: CLEANER_CLIENT_ID })
  if (result.ok && result.data?.ok) {
    cleaningError = null
    applyCleaningState(result.data as unknown as CleaningStatePayload, { force: true })
    flash('已载入清洗规则预置（未执行清洗）')
  } else {
    cleaningError = String(result.data?.error ?? '载入规则失败')
    renderCleaner()
  }
}

async function saveCleaningPreset(): Promise<void> {
  if (!cleaningState) return
  const input = root?.querySelector<HTMLInputElement>('[data-role="cleaner-name"]')
  const name = (input?.value ?? cleaningName).trim()
  cleaningName = name
  if (!name) {
    cleaningError = '请先输入规则名称'
    updateCleanerMeta()
    input?.focus()
    return
  }
  const result = await postCleaning('/api/cleaning/presets', { name, rules: cleaningState.draft, clientId: CLEANER_CLIENT_ID })
  if (result.ok && result.data?.ok) {
    cleaningError = null
    cleaningName = ''
    applyCleaningState(result.data as unknown as CleaningStatePayload, { force: true })
    flash('清洗规则已保存，两侧面板均可选择复用')
  } else {
    cleaningError = String(result.data?.error ?? '保存规则失败')
    renderCleaner()
  }
}

async function deleteCleaningPreset(): Promise<void> {
  if (!cleaningState) return
  const preset = cleaningState.presets.find((item) => item.id === cleaningState?.draftPresetId)
  if (!preset || preset.builtin) return
  const result = await postCleaning('/api/cleaning/presets/delete', { presetId: preset.id })
  if (result.ok && result.data?.ok) {
    cleaningError = null
    applyCleaningState(result.data as unknown as CleaningStatePayload, { force: true })
    flash('已删除保存的规则')
  } else {
    cleaningError = String(result.data?.error ?? '删除规则失败')
    renderCleaner()
  }
}

function resetCleaningDefaults(): void {
  if (!cleaningState) return
  scheduleCleaningDraft(cleaningState.defaults, 'builtin-default')
  renderCleaner()
  updateCleanerMeta()
  toast('已恢复内置默认规则（仅预览，未自动清洗）', 'info')
}

/** 0.3.38: restore the last confirmed rules (or defaults) without auto-cleaning. */
function restoreConfirmedRules(): void {
  if (!cleaningState) return
  const st = cleaningState
  const target = st.lastRun?.rules ?? st.defaults
  const presetId = st.lastRun ? (st.lastRun.presetId ?? null) : 'builtin-default'
  scheduleCleaningDraft(target, presetId)
  renderCleaner()
  updateCleanerMeta()
  toast(st.lastRun ? '已恢复上次已确认规则（仅预览，未自动清洗）' : '已恢复默认规则（仅预览，未自动清洗）', 'info')
}

/** 0.3.38: click the compact confirmed-run summary to locate the right-side gate detail. */
function locateRunDetail(): void {
  const id = 'gate:overall'
  if (itemsCache.some((item) => item.id === id)) {
    state.pinnedId = id
    state.hoverId = null
    savePrefs()
    syncActiveToPinned()
    syncLinkedHighlight()
    renderList()
    renderDetail()
  }
  const card = root?.querySelector<HTMLElement>('[data-card="gates"]')
  if (card && typeof card.scrollIntoView === 'function') {
    card.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    card.classList.add('is-located')
    window.setTimeout(() => card.classList.remove('is-located'), 1200)
  } else {
    toast('最近一次确认结果已固定到右侧逐项详情', 'info')
  }
}

// --- 0.3.26 preset manage / source-switch dialogs ---------------------------

function currentSavedPreset(): { id: string; name: string; builtin?: boolean } | null {
  if (!cleaningState) return null
  const preset = cleaningState.presets.find((item) => item.id === cleaningState?.draftPresetId)
  return preset && !preset.builtin ? preset : null
}

function renderPresetDialog(): void {
  const host = root?.querySelector<HTMLElement>('[data-region="modal"]')
  if (!host) return
  if (!presetDialog.mode) {
    if (!derivedDeleteDialog.open && !sourceSwitchDialog.open && !mediaSettingsDialog.open) host.innerHTML = ''
    return
  }
  const mode = presetDialog.mode
  const title = mode === 'rename' ? '重命名规则预设' : mode === 'export' ? '导出规则预设' : '导入规则预设'
  const badge = mode === 'rename' ? '仅改名称 · 不改规则' : mode === 'export' ? 'JSON · 可迁移复用' : 'JSON · 合并同名预设'
  let body = ''
  let actions = ''
  if (mode === 'rename') {
    body = `<div class="modal-body">
      <label class="cl-field"><span>预设名称</span><input class="cl-input" data-role="preset-dialog-input" type="text" maxlength="40" value="${esc(presetDialog.value)}" placeholder="输入新的规则名称…" autocomplete="off"></label>
      <div class="hint-line">重命名只改显示名称，不改规则内容，也不会触发清洗。</div>
      ${presetDialog.error ? `<div class="modal-error">${esc(presetDialog.error)}</div>` : ''}
    </div>
    <div class="modal-actions">
      <button type="button" class="cl-btn ghost" data-act="preset-dialog-cancel" ${presetDialog.busy ? 'disabled' : ''}>取消</button>
      <button type="button" class="cl-btn primary" data-act="preset-dialog-confirm" ${presetDialog.busy ? 'disabled' : ''}>${presetDialog.busy ? '正在保存…' : '保存新名称'}</button>
    </div>`
  } else if (mode === 'export') {
    body = `<div class="modal-body">
      <div class="hint-line">已保存的自定义规则预设（内置默认规则无需导出）。可复制 JSON 或下载文件，在另一台设备/对话中导入。</div>
      <textarea class="modal-textarea" data-role="preset-dialog-input" readonly rows="12" spellcheck="false">${esc(presetDialog.value)}</textarea>
      ${presetDialog.error ? `<div class="modal-error">${esc(presetDialog.error)}</div>` : ''}
    </div>
    <div class="modal-actions">
      <button type="button" class="cl-btn ghost" data-act="preset-dialog-cancel">关闭</button>
      <button type="button" class="cl-btn ghost" data-act="preset-dialog-copy">复制 JSON</button>
      <button type="button" class="cl-btn primary" data-act="preset-dialog-download">下载 JSON</button>
    </div>`
  } else {
    body = `<div class="modal-body">
      <div class="hint-line">粘贴导出的预设 JSON，或选择 .json 文件。合并时同名自定义预设会被更新，内置默认规则不会被覆盖。</div>
      <input type="file" accept=".json,application/json" data-role="preset-import-file" aria-label="选择规则预设 JSON 文件">
      <textarea class="modal-textarea" data-role="preset-dialog-input" rows="10" spellcheck="false" placeholder='{"schema":"scidata-cleaning-presets-export/v1","presets":[{"name":"…","rules":{…}}]}'>${esc(presetDialog.value)}</textarea>
      ${presetDialog.error ? `<div class="modal-error">${esc(presetDialog.error)}</div>` : ''}
    </div>
    <div class="modal-actions">
      <button type="button" class="cl-btn ghost" data-act="preset-dialog-cancel" ${presetDialog.busy ? 'disabled' : ''}>取消</button>
      <button type="button" class="cl-btn primary" data-act="preset-dialog-confirm" ${presetDialog.busy ? 'disabled' : ''}>${presetDialog.busy ? '正在导入…' : '导入预设'}</button>
    </div>`
  }
  host.innerHTML = `<div class="modal-backdrop" data-role="preset-dialog-backdrop">
    <div class="modal-card is-wide" role="dialog" aria-modal="true" aria-label="${esc(title)}" data-role="preset-dialog" data-mode="${esc(mode)}">
      <div class="modal-head"><b>${esc(title)}</b><span class="modal-badge is-neutral">${esc(badge)}</span></div>
      ${body}
    </div>
  </div>`
}

function closePresetDialog(): void {
  if (presetDialog.busy) return
  presetDialog = { mode: null, title: '', value: '', error: null, busy: false }
  renderPresetDialog()
}

async function openPresetDialog(mode: 'rename' | 'export' | 'import'): Promise<void> {
  if (!cleaningState) return
  if (mode === 'rename') {
    const preset = currentSavedPreset()
    if (!preset) { toast('内置默认规则不可重命名；请先保存自定义规则', 'warn'); return }
    presetDialog = { mode, title: '重命名规则预设', value: preset.name, error: null, busy: false }
    renderPresetDialog()
    root?.querySelector<HTMLInputElement>('[data-role="preset-dialog-input"]')?.focus()
    return
  }
  if (mode === 'export') {
    presetDialog = { mode, title: '导出规则预设', value: '正在生成…', error: null, busy: false }
    renderPresetDialog()
    try {
      const response = await fetch('/api/cleaning/presets/export', { cache: 'no-store' })
      const payload = await response.json()
      if (presetDialog.mode !== 'export') return
      presetDialog = { ...presetDialog, value: JSON.stringify(payload, null, 2) }
    } catch {
      const fallback = { schema: 'scidata-cleaning-presets-export/v1', exportedAt: new Date().toISOString(), presets: cleaningState.presets.filter((p) => !p.builtin) }
      presetDialog = { ...presetDialog, value: JSON.stringify(fallback, null, 2), error: '使用本地快照导出（服务暂不可用）' }
    }
    renderPresetDialog()
    return
  }
  presetDialog = { mode, title: '导入规则预设', value: '', error: null, busy: false }
  renderPresetDialog()
}

async function confirmPresetDialog(): Promise<void> {
  if (!presetDialog.mode || presetDialog.busy) return
  if (presetDialog.mode === 'rename') {
    const preset = currentSavedPreset()
    if (!preset) { closePresetDialog(); return }
    const name = presetDialog.value.trim()
    if (!name) { presetDialog = { ...presetDialog, error: '请输入新的规则名称' }; renderPresetDialog(); return }
    presetDialog = { ...presetDialog, busy: true, error: null }
    renderPresetDialog()
    const result = await postCleaning('/api/cleaning/presets/rename', { presetId: preset.id, name, clientId: CLEANER_CLIENT_ID })
    if (result.ok && result.data?.ok) {
      presetDialog = { mode: null, title: '', value: '', error: null, busy: false }
      renderPresetDialog()
      applyCleaningState(result.data as unknown as CleaningStatePayload, { force: true })
      flash(`已重命名为「${name}」· 规则内容未变、未自动清洗`)
    } else {
      presetDialog = { ...presetDialog, busy: false, error: String(result.data?.error ?? `重命名失败 (${result.status})`) }
      renderPresetDialog()
    }
    return
  }
  if (presetDialog.mode === 'import') {
    let payload: unknown
    try { payload = JSON.parse(presetDialog.value) } catch { presetDialog = { ...presetDialog, error: 'JSON 格式不正确：请粘贴合法 JSON 或选择导出文件' }; renderPresetDialog(); return }
    presetDialog = { ...presetDialog, busy: true, error: null }
    renderPresetDialog()
    const result = await postCleaning('/api/cleaning/presets/import', { payload, clientId: CLEANER_CLIENT_ID })
    if (result.ok && result.data?.ok) {
      presetDialog = { mode: null, title: '', value: '', error: null, busy: false }
      renderPresetDialog()
      if (result.data.state) applyCleaningState(result.data.state as unknown as CleaningStatePayload, { force: true })
      flash(`预设导入完成 · 新增 ${fmtInt(result.data.imported)} · 更新 ${fmtInt(result.data.updated)}${num(result.data.skipped) > 0 ? ` · 跳过 ${fmtInt(result.data.skipped)}` : ''}`)
    } else {
      presetDialog = { ...presetDialog, busy: false, error: String(result.data?.error ?? `导入失败 (${result.status})`) }
      renderPresetDialog()
    }
  }
}

function downloadPresetExport(): void {
  const blob = new Blob([presetDialog.value], { type: 'application/json;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = `scidata-cleaning-presets-${new Date().toISOString().slice(0, 10)}.json`
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1500)
  toast('已下载规则预设 JSON', 'ok')
}

async function copyPresetExport(): Promise<void> {
  try {
    await navigator.clipboard.writeText(presetDialog.value)
    toast('已复制规则预设 JSON', 'ok')
  } catch {
    const area = root?.querySelector<HTMLTextAreaElement>('[data-role="preset-dialog-input"]')
    area?.select()
    try { document.execCommand('copy'); toast('已复制规则预设 JSON', 'ok') } catch { toast('复制失败，请手动全选复制', 'warn') }
  }
}

function renderSourceSwitchDialog(): void {
  const host = root?.querySelector<HTMLElement>('[data-region="modal"]')
  if (!host) return
  if (!sourceSwitchDialog.open) {
    if (!derivedDeleteDialog.open && !presetDialog.mode && !mediaSettingsDialog.open) host.innerHTML = ''
    return
  }
  host.innerHTML = `<div class="modal-backdrop" data-role="source-switch-backdrop">
    <div class="modal-card is-warn" role="dialog" aria-modal="true" aria-label="切换数据源" data-role="source-switch-dialog">
      <div class="modal-head"><b>当前规则存在未保存或未确认修改</b><span class="modal-badge is-neutral">切换前确认</span></div>
      <div class="modal-body">
        <div class="modal-warn">切换到「${esc(sourceSwitchDialog.name || '所选数据')}」会重新读取该文件的列画像与规则草稿，当前未保存/未确认的规则修改将被替换（已保存预设仍保留在预设列表中）。</div>
        <div class="modal-protect"><b>只读与不清洗保证：</b>切换只更新只读审计与可用列识别，不会自动执行清洗，也不会修改任何原始文件。</div>
      </div>
      <div class="modal-actions">
        <button type="button" class="cl-btn ghost" data-act="source-switch-cancel" ${sourceSwitchDialog.busy ? 'disabled' : ''}>保留当前修改，取消切换</button>
        <button type="button" class="cl-btn primary" data-act="source-switch-confirm" ${sourceSwitchDialog.busy ? 'disabled' : ''}>放弃修改并切换</button>
      </div>
    </div>
  </div>`
}

function closeSourceSwitchDialog(): void {
  if (sourceSwitchDialog.busy) return
  sourceSwitchDialog = { open: false, path: '', latest: false, name: '', busy: false }
  renderSourceSwitchDialog()
}

// ---------------------------------------------------------------------------
// 0.3.39 media & cache settings dialog (panel settings)
// ---------------------------------------------------------------------------

function renderMediaSettingsDialog(): void {
  const host = root?.querySelector<HTMLElement>('[data-region="modal"]')
  if (!host) return
  const dialog = mediaSettingsDialog
  if (!dialog.open) {
    if (!derivedDeleteDialog.open && !presetDialog.mode && !sourceSwitchDialog.open) host.innerHTML = ''
    return
  }
  const model = dialog.model
  const busy = dialog.busy || dialog.loading
  let body = ''
  if (dialog.loading && !model) {
    body = '<div class="modal-warn" data-role="media-settings-loading">正在读取媒体与缓存设置…</div>'
  } else if (!model) {
    body = `<div class="modal-error" data-role="media-settings-error">${esc(dialog.error ?? '媒体与缓存设置暂不可用')}</div>
      <div class="modal-actions"><button type="button" class="cl-btn ghost" data-act="media-settings-refresh">重新读取</button></div>`
  } else {
    const concurrencyOptions = [...new Set([1, 2, 3, 4, 6, 8, 12, 16, model.settings.concurrency])].sort((a, b) => a - b)
    body = `
      <div class="ms-status-row">
        <span class="ms-status-main"><i class="ms-dot ${model.settings.backgroundPaused ? 'is-paused' : model.phaseLabel === '已全部缓存' ? 'is-ready' : ''}"></i><b data-role="media-settings-status">${esc(model.statusLabel)}</b></span>
        <span class="ms-cached" data-role="media-settings-cached">${esc(model.cachedText)}</span>
      </div>
      ${!model.managed ? '<div class="modal-warn">当前使用本地目录媒体模式，仅支持只读播放，不支持后台缓存设置或清理。</div>' : `
      <div class="ms-action-row">
        <button type="button" class="cl-btn primary" data-act="media-settings-toggle-pause" ${busy ? 'disabled' : ''}>${esc(model.toggleLabel)}</button>
        ${model.showRetry ? `<button type="button" class="cl-btn ghost" data-act="media-settings-retry" ${busy ? 'disabled' : ''}>${esc(model.retryLabel)}</button>` : ''}
        <span class="ms-action-hint">播放画面与缓存提示不显示任何体积数值</span>
      </div>
      <div class="ms-form">
        <label class="ms-field">
          <span class="ms-label">并发连接数</span>
          <select class="ms-input" data-role="media-setting-concurrency" ${busy ? 'disabled' : ''}>
            ${concurrencyOptions.map((n) => `<option value="${n}" ${n === model.settings.concurrency ? 'selected' : ''}>${n}</option>`).join('')}
          </select>
          <span class="ms-hint">后台多连接 Range 分片并发上限（1–16），修改即时生效。</span>
        </label>
        <label class="ms-field">
          <span class="ms-label">后台限速</span>
          <span class="ms-inline">
            <input class="ms-input" type="number" min="0" max="102400" step="64" inputmode="numeric" data-role="media-setting-rate" value="${model.settings.rateLimitKBps}" ${busy ? 'disabled' : ''}>
            <span class="ms-unit">KB/s</span>
          </span>
          <span class="ms-hint">0 表示不限速；当前：${esc(model.rateLimitText)}。修改后对进行中的下载即时生效。</span>
        </label>
        <label class="ms-field">
          <span class="ms-label">镜像源策略</span>
          <select class="ms-input" data-role="media-setting-mirror-mode" ${busy ? 'disabled' : ''}>
            ${MEDIA_MIRROR_MODE_OPTIONS.map((opt) => `<option value="${opt.value}" ${opt.value === model.settings.mirrorMode ? 'selected' : ''}>${esc(opt.label)}</option>`).join('')}
          </select>
          <span class="ms-hint" data-role="media-settings-mirror-hint">${esc(model.mirrorModeHint)}</span>
        </label>
        <label class="ms-field">
          <span class="ms-label">镜像源地址（每行一个，支持 {name} 模板）</span>
          <textarea class="modal-textarea ms-textarea" rows="3" data-role="media-setting-mirrors" placeholder="https://mirror.example.com/media&#10;https://mirror.example.com/{name}" ${busy ? 'disabled' : ''}>${esc(model.mirrorText)}</textarea>
          <span class="ms-hint">仅接受 http(s) 地址；失败自动回退，不硬编码第三方源；也支持环境变量 SCIDATA_MEDIA_MIRRORS。</span>
          <span><button type="button" class="cl-btn ghost" data-act="media-settings-save-mirrors" ${busy ? 'disabled' : ''}>保存并应用镜像源</button></span>
        </label>
      </div>
      <div class="ms-clear-zone">
        ${dialog.clearConfirm ? `
          <div class="ms-confirm" data-role="media-settings-clear-confirm">
            <span>仅清理本地已缓存视频、断点与缓存清单；不删除设置、原始数据或派生结果，也不停止当前播放。</span>
            <span class="ms-confirm-actions">
              <button type="button" class="cl-btn ghost" data-act="media-settings-clear-cancel" ${busy ? 'disabled' : ''}>取消</button>
              <button type="button" class="cl-btn danger" data-act="media-settings-clear-confirm" ${busy ? 'disabled' : ''}>确认清理本地缓存</button>
            </span>
          </div>` : `
          <button type="button" class="cl-btn ghost" data-act="media-settings-clear" ${busy || model.clearDisabled ? 'disabled' : ''}>清理本地缓存</button>
          <span class="ms-hint">只清理本插件托管缓存，释放本地空间；不影响设置与原始数据。</span>`}
      </div>`}
      ${dialog.error ? `<div class="modal-error" data-role="media-settings-error">${esc(dialog.error)}</div>` : ''}
      <div class="modal-protect"><b>持久化与解耦：</b>设置保存后立即生效并写入插件状态目录；媒体层与规则/审计/图表互不影响，只读审计、确认后才清洗等规则不变。</div>`
    if (!model.managed) {
      // Local-directory mode has no settings form; still show status + refresh.
      body += '<div class="modal-actions"><button type="button" class="cl-btn ghost" data-act="media-settings-refresh">刷新状态</button></div>'
    }
  }
  host.innerHTML = `<div class="modal-backdrop" data-role="media-settings-backdrop">
    <div class="modal-card is-wide ms-card" role="dialog" aria-modal="true" aria-label="设置 · 媒体与缓存" data-role="media-settings-dialog">
      <div class="modal-head">
        <b>设置 · 媒体与缓存</b>
        <span class="modal-badge is-neutral">即时生效 · 持久化</span>
      </div>
      <div class="modal-body">${body}</div>
      <div class="modal-actions">
        <button type="button" class="cl-btn ghost" data-act="media-settings-refresh" ${dialog.loading ? 'disabled' : ''}>刷新状态</button>
        <button type="button" class="cl-btn" data-act="media-settings-close">关闭</button>
      </div>
    </div>
  </div>`
}

async function readMediaSettingsPayload(response: Response): Promise<MediaSettingsDialogModel> {
  let payload: unknown = null
  try { payload = await response.json() } catch { payload = null }
  if (!response.ok) {
    const recPayload = payload && typeof payload === 'object' && !Array.isArray(payload) ? payload as Record<string, unknown> : {}
    throw new Error(String(recPayload.error ?? `媒体设置接口返回 HTTP ${response.status}`))
  }
  return buildMediaSettingsDialogModel(payload)
}

async function loadMediaSettingsDialogModel(): Promise<MediaSettingsDialogModel> {
  const response = await fetch('/api/media/settings', { cache: 'no-store' })
  return await readMediaSettingsPayload(response)
}

function closeMediaSettingsDialog(): void {
  if (mediaSettingsDialog.busy) return
  mediaSettingsDialog = { open: false, loading: false, busy: false, error: null, model: null, clearConfirm: false }
  renderMediaSettingsDialog()
}

async function openMediaSettingsDialog(): Promise<void> {
  if (mediaSettingsDialog.open) return
  if (presetDialog.mode) closePresetDialog()
  if (sourceSwitchDialog.open) closeSourceSwitchDialog()
  if (derivedDeleteDialog.open) closeDerivedDeleteDialog()
  mediaSettingsDialog = { open: true, loading: true, busy: false, error: null, model: null, clearConfirm: false }
  renderMediaSettingsDialog()
  try {
    const model = await loadMediaSettingsDialogModel()
    if (!mediaSettingsDialog.open) return
    mediaSettingsDialog = { ...mediaSettingsDialog, loading: false, model, error: null }
  } catch (error) {
    if (!mediaSettingsDialog.open) return
    mediaSettingsDialog = { ...mediaSettingsDialog, loading: false, error: error instanceof Error ? error.message : '媒体与缓存设置暂不可用' }
  }
  renderMediaSettingsDialog()
}

async function refreshMediaSettingsDialog(): Promise<void> {
  if (!mediaSettingsDialog.open || mediaSettingsDialog.busy) return
  mediaSettingsDialog = { ...mediaSettingsDialog, loading: true, error: null }
  renderMediaSettingsDialog()
  try {
    const model = await loadMediaSettingsDialogModel()
    if (!mediaSettingsDialog.open) return
    mediaSettingsDialog = { ...mediaSettingsDialog, loading: false, model, error: null }
  } catch (error) {
    if (!mediaSettingsDialog.open) return
    mediaSettingsDialog = { ...mediaSettingsDialog, loading: false, error: error instanceof Error ? error.message : '读取设置失败' }
  }
  renderMediaSettingsDialog()
}

async function postMediaSettings(patch: Record<string, unknown>, successText: string): Promise<void> {
  if (!mediaSettingsDialog.open || mediaSettingsDialog.busy) return
  mediaSettingsDialog = { ...mediaSettingsDialog, busy: true, error: null, clearConfirm: false }
  renderMediaSettingsDialog()
  try {
    const response = await fetch('/api/media/settings', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(patch),
    })
    const model = await readMediaSettingsPayload(response)
    if (!mediaSettingsDialog.open) return
    mediaSettingsDialog = { ...mediaSettingsDialog, busy: false, loading: false, model, error: null, clearConfirm: false }
    renderMediaSettingsDialog()
    toast(successText, 'ok')
  } catch (error) {
    if (!mediaSettingsDialog.open) return
    const message = error instanceof Error ? error.message : '保存设置失败'
    mediaSettingsDialog = { ...mediaSettingsDialog, busy: false, loading: false, error: message }
    renderMediaSettingsDialog()
    toast(`设置保存失败：${message}`, 'fail')
  }
}

async function toggleMediaBackgroundPaused(): Promise<void> {
  const model = mediaSettingsDialog.model
  if (!model || mediaSettingsDialog.busy) return
  const nextPaused = !model.settings.backgroundPaused
  await postMediaSettings(
    { backgroundPaused: nextPaused },
    nextPaused ? '已暂停后台缓存（已缓存视频仍可正常播放）' : '已继续后台缓存',
  )
}

async function saveMediaMirrorBases(): Promise<void> {
  const model = mediaSettingsDialog.model
  if (!model || mediaSettingsDialog.busy) return
  const textarea = root?.querySelector<HTMLTextAreaElement>('[data-role="media-setting-mirrors"]')
  const bases = parseMirrorLines(textarea?.value ?? model.mirrorText)
  await postMediaSettings({ mirrorBases: bases }, `镜像源已保存并应用（${bases.length} 个）`)
}

async function retryMediaCacheFromSettings(): Promise<void> {
  if (!mediaSettingsDialog.open || mediaSettingsDialog.busy) return
  const model = mediaSettingsDialog.model
  if (!model) return
  mediaSettingsDialog = { ...mediaSettingsDialog, busy: true, error: null }
  renderMediaSettingsDialog()
  try {
    const response = await fetch('/api/media/retry', { method: 'POST' })
    let payload: unknown = null
    try { payload = await response.json() } catch { payload = null }
    if (!response.ok) {
      const recPayload = payload && typeof payload === 'object' && !Array.isArray(payload) ? payload as Record<string, unknown> : {}
      throw new Error(String(recPayload.error ?? `重试接口返回 HTTP ${response.status}`))
    }
    const recPayload = payload && typeof payload === 'object' && !Array.isArray(payload) ? payload as Record<string, unknown> : {}
    const nextModel = buildMediaSettingsDialogModel({
      managed: model.managed,
      settings: model.settings,
      status: recPayload,
    })
    if (!mediaSettingsDialog.open) return
    mediaSettingsDialog = { ...mediaSettingsDialog, busy: false, loading: false, model: nextModel, error: null }
    renderMediaSettingsDialog()
    toast('已开始后台缓存任务', 'ok')
  } catch (error) {
    if (!mediaSettingsDialog.open) return
    const message = error instanceof Error ? error.message : '重试失败'
    mediaSettingsDialog = { ...mediaSettingsDialog, busy: false, loading: false, error: message }
    renderMediaSettingsDialog()
    toast(`重试失败：${message}`, 'fail')
  }
}

async function clearMediaCacheFromSettings(): Promise<void> {
  if (!mediaSettingsDialog.open || mediaSettingsDialog.busy) return
  const model = mediaSettingsDialog.model
  if (!model) return
  mediaSettingsDialog = { ...mediaSettingsDialog, busy: true, error: null, clearConfirm: false }
  renderMediaSettingsDialog()
  try {
    const response = await fetch('/api/media/cache/clear', { method: 'POST' })
    const nextModel = await readMediaSettingsPayload(response)
    if (!mediaSettingsDialog.open) return
    mediaSettingsDialog = { ...mediaSettingsDialog, busy: false, loading: false, model: nextModel, error: null, clearConfirm: false }
    renderMediaSettingsDialog()
    toast('已清理本地缓存（设置与原始数据未受影响）', 'ok')
  } catch (error) {
    if (!mediaSettingsDialog.open) return
    const message = error instanceof Error ? error.message : '清理缓存失败'
    mediaSettingsDialog = { ...mediaSettingsDialog, busy: false, loading: false, error: message }
    renderMediaSettingsDialog()
    toast(`清理缓存失败：${message}`, 'fail')
  }
}

async function performSourceSelect(path: string, latest: boolean): Promise<void> {
  if (latest) await bindCleaningSource('latest')
  else await selectCleaningHistoryFile(path)
}

async function bindCleaningSource(kind: 'latest' | 'history' | 'path' | 'default', selectedPath?: string): Promise<void> {
  if (!cleaningState || cleaningSourceBusy || cleaningBusy) return
  const body: Record<string, unknown> = { clientId: CLEANER_CLIENT_ID }
  if (kind === 'path') {
    const path = (selectedPath ?? cleaningSourcePath).trim()
    if (!path) {
      cleaningError = '请输入要选择的当前对话数据文件路径（可相对当前对话目录）'
      renderCleaner()
      return
    }
    body.kind = 'path'
    body.path = path
  } else if (kind === 'history') {
    body.kind = 'history'
    if (selectedPath && selectedPath.trim()) body.path = selectedPath.trim()
  } else {
    body.kind = 'latest'
  }
  cleaningSourceBusy = true
  cleaningError = null
  cleaningValidation = null
  cleaningOutcome = null
  renderCleaner()
  const result = await postCleaning('/api/cleaning/source', body)
  cleaningSourceBusy = false
  if (result.ok && result.data?.ok) {
    cleaningError = null
    if (kind === 'path') cleaningSourcePath = ''
    const state = result.data as unknown as CleaningStatePayload
    applyCleaningState(state, { force: true })
    // 0.3.28: explicit data-source switch is the only non-manual action that
    // resets the left scroll area back to the top.
    scrollCleanerToTop()
    // 0.3.22: switching range/file only refreshes read-only audit + charts;
    // never runs cleaning (confirm remains the only trigger).
    await fetchSnapshot()
    const cols = state.availableColumns?.length ?? 0
    const action = !state.input.exists
      ? '当前对话暂无数据'
      : state.source?.kind === 'file'
        ? '已选择当前对话文件'
        : '已回到最新原始输入'
    flash(`${action}${state.input.name ? ` · ${state.input.name} · ${fmtInt(state.rowCount)} 行 · ${cols} 个可用数值列` : ''} · 只读审计未清洗`)
  } else {
    cleaningError = String(result.data?.error ?? `切换数据源失败 (${result.status})`)
    renderCleaner()
  }
}

async function selectCleaningHistoryFile(path: string): Promise<void> {
  if (!path) return
  await bindCleaningSource('history', path)
}

async function confirmCleaning(overrideRules?: CleaningRules, overridePresetId?: string | null): Promise<void> {
  if (!cleaningState || cleaningBusy || cleaningState.running) return
  if (!overrideRules && cleaningValidation?.tone === 'fail') {
    toast('规则参数无效：请先修正标红字段再确认清洗', 'fail')
    return
  }
  if (!overrideRules) await flushCleaningDraft()
  if (!cleaningState) return
  const draft = overrideRules ?? cleaningState.draft
  const presetId = overridePresetId !== undefined ? overridePresetId : cleaningState.draftPresetId
  cleaningBusy = true
  cleaningError = null
  cleaningOutcome = null
  renderCleaner()
  const result = await postCleaning('/api/cleaning/confirm', {
    rules: draft,
    presetId,
    clientId: CLEANER_CLIENT_ID,
  })
  cleaningBusy = false
  if (result.ok && result.data?.ok) {
    cleaningError = null
    if (result.data.state) applyCleaningState(result.data.state as unknown as CleaningStatePayload, { force: true })
    await fetchSnapshot()
    const run = rec(result.data.run)
    const r = rec(run.results)
    const gates = rec(r.gates)
    const overall = String(gates.overall ?? '—')
    const summary = `保留 ${fmtInt(r.rowsOut)} 行 · 填充 ${fmtInt(r.filled)} · 截断 ${fmtInt(r.clipped)} · 门禁 ${overall}`
    cleaningOutcome = { tone: overall.toUpperCase() === 'PASS' ? 'ok' : overall.toUpperCase() === 'FAIL' ? 'fail' : 'info', text: `清洗完成 · ${summary}${overall.toUpperCase() === 'PASS' || overall.toUpperCase() === 'FAIL' ? '' : ' · 可设为当前数据基线并复验'}`, at: Date.now() }
    flash(`已确认清洗 · ${summary}`)
    renderCleaner()
    if (cleaningState?.lastRunNeedsRecheck || cleaningState?.baselineSuggestion?.afterFirstRun) {
      toast('门禁尚未按当前数据基线判定：可点击「设为当前数据基线并复验」一步完成只读复验', 'warn')
    }
  } else {
    const code = String(result.data?.code ?? '')
    const message = String(result.data?.error ?? `清洗失败 (${result.status})`)
    if (code === 'CLEANING_CANCELLED' || message.includes('已取消清洗')) {
      cleaningError = null
      cleaningOutcome = { tone: 'info', text: '已取消清洗 · 未生成派生结果，原始文件未改动', at: Date.now() }
      if (result.data?.state) applyCleaningState(result.data.state as unknown as CleaningStatePayload, { force: true })
      renderCleaner()
      toast('已取消清洗 · 原始文件未改动', 'info')
      return
    }
    cleaningError = message
    cleaningOutcome = { tone: 'fail', text: `清洗失败：${message}`, at: Date.now() }
    if (result.data?.state) cleaningState = result.data.state as unknown as CleaningStatePayload
    renderCleaner()
  }
}

async function cancelCleaning(): Promise<void> {
  if (!cleaningState || (!cleaningBusy && !cleaningState.running)) return
  cleaningOutcome = null
  cleaningState = { ...cleaningState, phase: 'cancelling', cancelling: true }
  renderCleaner()
  toast('正在取消清洗：等待 Python 子进程结束…', 'warn')
  const result = await postCleaning('/api/cleaning/cancel', { clientId: CLEANER_CLIENT_ID })
  if (result.ok && result.data?.state) applyCleaningState(result.data.state as unknown as CleaningStatePayload, { force: true })
  else if (!result.ok) toast('取消失败：请稍后重试', 'fail')
}

async function rebuildBaseline(): Promise<void> {
  if (cleaningBaselineBusy || cleaningBusy || !cleaningState || cleaningState.running) return
  if (!cleaningState.baselineCanRebuild) {
    cleaningError = '当前没有可读取的数据输入，无法保存基线'
    renderCleaner()
    return
  }
  cleaningBaselineBusy = true
  cleaningError = null
  cleaningOutcome = null
  renderCleaner()
  void renderCards()
  // 0.3.38: single one-step action — save this raw input's own baseline and
  // immediately re-validate the last confirmed run read-only (PASS/FAIL).
  // Never re-runs Python clean, never modifies the original input.
  const result = await postCleaning('/api/cleaning/baseline', { clientId: CLEANER_CLIENT_ID, recheck: true })
  cleaningBaselineBusy = false
  if (result.ok && result.data?.ok) {
    cleaningError = null
    if (result.data.state) applyCleaningState(result.data.state as unknown as CleaningStatePayload, { force: true })
    const baseline = rec(result.data.baseline)
    const recheck = rec(result.data.recheck)
    const status = String(recheck.status ?? 'NO_RUN')
    await fetchSnapshot()
    let outcomeText = ''
    let tone: 'ok' | 'fail' | 'info' | 'warn' = 'info'
    if (status === 'PASS') {
      outcomeText = '已设为当前数据基线并只读复验：PASS · 未重新清洗、原始文件未改动'
      tone = 'ok'
    } else if (status === 'FAIL') {
      outcomeText = `${String(recheck.message ?? '只读复验 FAIL')} · 已保存当前原始文件独立基线（未重新清洗、原始文件未改动）`
      tone = 'fail'
    } else if (status === 'ERROR') {
      outcomeText = `基线已保存，但只读复验异常：${String(recheck.message ?? '未知错误')}`
      tone = 'fail'
    } else {
      outcomeText = `已保存当前原始文件独立基线（${String(baseline.source ?? 'contract.yaml')} · ${fmtInt(baseline.rows)} 行）· 尚无已确认清洗结果可复验（未自动清洗、未修改原始文件）`
      tone = 'info'
    }
    cleaningOutcome = { tone: tone === 'ok' ? 'ok' : tone === 'fail' ? 'fail' : 'info', text: outcomeText, at: Date.now() }
    renderCleaner()
    flash(outcomeText, tone)
  } else {
    cleaningError = String(result.data?.error ?? `保存基线失败 (${result.status})`)
    if (result.data?.state) cleaningState = result.data.state as unknown as CleaningStatePayload
    renderCleaner()
    void renderCards()
  }
}

function requestSourceSelection(path: string, latest: boolean): void {
  if (!cleaningState || cleaningSourceBusy || cleaningBusy || cleaningState.running) return
  if (cleaningValidation?.tone === 'fail') {
    toast('规则参数无效：请先修正标红字段再切换数据源', 'fail')
    return
  }
  const picked = path ? (cleaningState.conversation?.files ?? []).find((file) => file.path === path) : null
  if (cleanerIsDirty(cleaningState)) {
    sourceSwitchDialog = { open: true, path, latest, name: picked?.name ?? (latest ? '最新原始输入' : basenameOf(path)), busy: false }
    renderSourceSwitchDialog()
    return
  }
  void performSourceSelect(path, latest)
}

function onCleaningChange(event: Event): void {
  const target = event.target as HTMLInputElement | HTMLSelectElement | null
  if (!target || !cleaningState) return
  if (target.dataset.role === 'source-sort') {
    sourceSort = target.value === 'name' || target.value === 'rows' ? target.value : 'time'
    rerenderConversationRowsOnly()
    return
  }
  const field = target.dataset.cleanField
  if (!field) return
  if (field === 'derived-check-all') {
    const input = target as HTMLInputElement
    const derived = (cleaningState.conversation?.files ?? []).filter(isDeletableDerived)
    derivedChecked = new Set(input.checked ? derived.map((file) => file.path) : [])
    cleaningError = null
    syncDerivedToolbar()
    return
  }
  if (field === 'preset') {
    if (target.value) void selectCleaningPreset(target.value)
    return
  }
  const st = cleaningState
  if (field in CLEANING_RULE_PARAM_SPECS) {
    // 0.3.38: slider/number inputs all write through this single path so
    // range, numeric box, live summary, diff box and confirmed result agree.
    applyCleaningParamValue(field as CleaningNumericParam, target.value, target as HTMLInputElement)
    return
  }
  let draft: CleaningRules = st.draft
  if (field === 'column') {
    const input = target as HTMLInputElement
    const col = input.value
    const current = [...draft.valueColumns]
    const next = input.checked ? [...current.filter((c) => c !== col), col] : current.filter((c) => c !== col)
    // Keep the canonical dataset column order for stable sync/hash comparison.
    const ordered = st.availableColumns.filter((name) => next.includes(name))
    if (ordered.length === 0) {
      input.checked = true
      cleaningError = '至少选择 1 个目标列'
      updateCleanerMeta()
      return
    }
    draft = { ...draft, valueColumns: ordered }
  } else if (field === 'fillStrategy') {
    draft = { ...draft, fillStrategy: target.value as CleaningRules['fillStrategy'] }
  } else if (field === 'outlierMethod') {
    draft = { ...draft, outlierMethod: target.value as CleaningRules['outlierMethod'] }
  } else if (field === 'fillValue') {
    const value = Number(target.value)
    if (target.value.trim() === '' || !Number.isFinite(value)) {
      setCleaningValidation('fail', 'fillValue 需要填写有效数值（当前为空或不是数字）', target)
      return
    }
    const parsed = parseCleaningRules({ ...draft, fillValue: value }, { availableColumns: st.availableColumns })
    if (!parsed.ok || !parsed.rules) {
      setCleaningValidation('fail', parsed.error ?? '参数无效', target)
      return
    }
    draft = parsed.rules
    setCleaningValidation(null, '', target)
  } else {
    return
  }
  cleaningError = null
  scheduleCleaningDraft(draft, null)
  syncCleanerParamVisibility()
}

/** 0.3.26: inline real-time rule validation (bad value never reaches the server or confirm). */
function setCleaningValidation(tone: 'info' | 'warn' | 'fail' | null, text: string, target?: HTMLElement | null): void {
  cleaningValidation = tone && text ? { tone, text } : null
  const host = root?.querySelector<HTMLElement>('[data-region="cleaner"]')
  if (target) {
    target.classList.toggle('is-invalid', tone === 'fail')
    if (tone === 'fail') target.setAttribute('aria-invalid', 'true')
    else target.removeAttribute('aria-invalid')
  }
  const hint = host?.querySelector<HTMLElement>('[data-role="cleaner-validation"]')
  if (hint) {
    hint.hidden = !cleaningValidation
    hint.classList.toggle('is-error', tone === 'fail')
    hint.textContent = text
  }
  if (!tone) {
    host?.querySelectorAll<HTMLElement>('.is-invalid').forEach((node) => {
      node.classList.remove('is-invalid')
      node.removeAttribute('aria-invalid')
    })
  }
  updateCleanerMeta()
}

function syncCleaningParamControls(field: CleaningNumericParam, value: number): void {
  const host = root?.querySelector<HTMLElement>('[data-region="cleaner"]')
  if (!host) return
  const text = String(value)
  host.querySelectorAll<HTMLInputElement>(`[data-clean-field="${field}"]`).forEach((input) => {
    if (input.value !== text) input.value = text
  })
  host.querySelectorAll<HTMLInputElement>(`[data-clean-range="${field}"]`).forEach((input) => {
    if (input.value !== text) input.value = text
  })
}

/**
 * 0.3.38: the single write path for every slider/number rule parameter.
 * Reads from the shared draft, validates via parseCleaningRules, syncs BOTH
 * controls to the accepted value, updates summary/diff and schedules the
 * debounced draft sync — eliminating slider 0.1 vs summary k=1.5 divergence.
 */
function applyCleaningParamValue(field: CleaningNumericParam, rawValue: string, target?: HTMLInputElement | null): boolean {
  if (!cleaningState) return false
  const st = cleaningState
  const value = Number(rawValue)
  if (rawValue.trim() === '' || !Number.isFinite(value)) {
    setCleaningValidation('fail', `${field} 需要填写有效数值（当前为空或不是数字）`, target)
    return false
  }
  const spec = CLEANING_RULE_PARAM_SPECS[field]
  const factor = 10 ** spec.digits
  const normalized = Math.round(value * factor) / factor
  const candidate = { ...st.draft, [field]: normalized } as CleaningRules
  const parsed = parseCleaningRules(candidate, { availableColumns: st.availableColumns })
  if (!parsed.ok || !parsed.rules) {
    const message = (field === 'percentileLow' || field === 'percentileHigh') && normalized >= 0 && normalized <= 100
      ? `分位数范围无效：低分位 (${num(candidate.percentileLow)}) 必须小于高分位 (${num(candidate.percentileHigh)})，且都在 0–100 之间`
      : (parsed.error ?? '参数无效')
    setCleaningValidation('fail', message, target)
    return false
  }
  setCleaningValidation(null, '', target)
  syncCleaningParamControls(field, parsed.rules[field])
  cleaningError = null
  scheduleCleaningDraft(parsed.rules, null)
  syncCleanerParamVisibility()
  return true
}

function handleRangeInput(target: HTMLInputElement): void {
  const field = target.dataset.cleanRange
  if (!field || !(field in CLEANING_RULE_PARAM_SPECS) || !cleaningState) return
  applyCleaningParamValue(field as CleaningNumericParam, target.value, target)
}

function renderAll(): void {
  if (!root) return
  renderControlsDisabled()
  renderTitlebar()
  renderKpis()
  renderCards()
  renderInspectorHead()
  renderInspectorTools()
  renderList()
  renderDetail()
  renderStatusbar()
}

function refreshCaches(): void {
  const snap = snapshot()
  itemsCache = snap ? buildItems(snap) : []
  visibleCache = filterItems(itemsCache, state.filter, state.query, state.sort)
}

function syncActiveToPinned(): void {
  if (!state.pinnedId) return
  const index = visibleCache.findIndex((i) => i.id === state.pinnedId)
  if (index >= 0) state.activeIndex = index
}

function applySnapshot(snap: FloatingSnapshot, options: { first?: boolean } = {}): void {
  state.snapshot = snap
  refreshCaches()
  // First paint lands on a complete panel: pin the first live KPI so the
  // inspector is never an empty column on open. Esc / × unpins as usual.
  if (options.first && state.pinnedId === null) {
    const firstKpi = liveKpis(snap)[0]
    if (firstKpi && itemsCache.some((i) => i.id === firstKpi.id)) state.pinnedId = firstKpi.id
  }
  syncActiveToPinned()
  renderAll()
  if (options.first) {
    // A fresh window always starts at the top of the real-time overview.
    const scroll = root?.querySelector<HTMLElement>('[data-role="scroll"]')
    if (scroll) scroll.scrollTop = 0
    const firstPaintMs = Math.round(performance.now())
    sendToHost({ type: 'ready', firstPaintMs, version: snap.floating.version })
  }
}

// ---------------------------------------------------------------------------
// network / lifecycle
// ---------------------------------------------------------------------------

async function fetchSnapshot(options: { first?: boolean } = {}): Promise<void> {
  if (snapshotFetching) return
  snapshotFetching = true
  try {
    const response = await fetch('/api/snapshot', { cache: 'no-store' })
    if (!response.ok) return
    const parsed = parseSnapshot(await response.json())
    if (parsed) applySnapshot(parsed, options)
  } catch {
    if (state.sse !== 'paused') { state.sse = 'offline'; renderTitlebar(); renderStatusbar() }
  } finally {
    snapshotFetching = false
  }
}

function closeEvents(): void {
  if (eventSource) {
    try { eventSource.close() } catch { /* already closed */ }
    eventSource = null
  }
}

// 0.3.19: while the panel is visible, metadata-only poll picks up workspace
// outputs written after the panel opened (server re-scans auto source).
function startAutoScanPolling(): void {
  if (autoScanTimer !== null || typeof window === 'undefined' || typeof window.setInterval !== 'function') return
  autoScanTimer = window.setInterval(() => {
    if (document.visibilityState === 'hidden' || state.collapsed) return
    if (cleaningFetching || cleaningPendingRules !== null || cleaningDraftTimer !== null) return
    void fetchCleaningState(false)
  }, 4000)
}

function stopAutoScanPolling(): void {
  if (autoScanTimer !== null && typeof window !== 'undefined' && typeof window.clearInterval === 'function') {
    window.clearInterval(autoScanTimer)
  }
  autoScanTimer = null
}

function connectEvents(): void {
  if (state.collapsed || document.visibilityState === 'hidden') {
    state.sse = 'paused'
    closeEvents()
    renderTitlebar()
    renderStatusbar()
    return
  }
  if (eventSource) return
  if (typeof EventSource === 'undefined') { state.sse = 'offline'; return }
  state.sse = 'connecting'
  const source = new EventSource('/api/events')
  eventSource = source
  source.onopen = () => { state.sse = 'live'; renderTitlebar(); renderStatusbar() }
  source.addEventListener('hello', () => { state.sse = 'live'; renderTitlebar(); renderStatusbar(); void fetchCleaningState(true) })
  source.addEventListener('update', () => {
    state.sse = 'live'
    void fetchSnapshot()
  })
  source.addEventListener('cleaning', (event: MessageEvent) => {
    state.sse = 'live'
    let payload: AnyRec = {}
    try { payload = rec(JSON.parse(String(event.data ?? '{}'))) } catch { payload = {} }
    if (payload.action === 'draft' && payload.clientId === CLEANER_CLIENT_ID) return
    void fetchCleaningState(true)
    if (payload.action === 'confirmed') void fetchSnapshot()
  })
  source.onerror = () => {
    state.sse = 'offline'
    renderTitlebar()
    renderStatusbar()
  }
  renderTitlebar()
  renderStatusbar()
}

async function manualRefresh(): Promise<void> {
  const now = Date.now()
  if (state.refreshing || now - lastRefreshAt < 1200) return
  lastRefreshAt = now
  state.refreshing = true
  renderTitlebar()
  try {
    const response = await fetch('/api/refresh', { method: 'POST' })
    if (response.ok) {
      await fetchSnapshot()
      await fetchCleaningState(false)
      flash('已只读重读审计产物')
    } else {
      flash('刷新失败：审计产物暂不可用（保留当前快照）')
    }
  } catch {
    flash('刷新失败：服务未响应')
  } finally {
    state.refreshing = false
    renderTitlebar()
  }
}

function setCollapsed(collapsed: boolean): void {
  if (state.collapsed === collapsed) return
  state.collapsed = collapsed
  sendToHost({ type: 'ctl', action: 'collapse', collapsed })
  if (collapsed) {
    state.sse = 'paused'
    closeEvents()
  } else {
    connectEvents()
    void fetchSnapshot()
    void fetchCleaningState(true)
  }
  renderControlsDisabled()
  renderTitlebar()
  renderStatusbar()
}

function handleHostMessage(data: unknown): void {
  let parsed: unknown = data
  if (typeof data === 'string') {
    try { parsed = JSON.parse(data) } catch { return }
  }
  if (!isRec(parsed)) return
  if (parsed.type === 'state') {
    if (typeof parsed.topmost === 'boolean') state.topmost = parsed.topmost
    if (typeof parsed.maximized === 'boolean') state.maximized = parsed.maximized
    if (typeof parsed.collapsed === 'boolean' && parsed.collapsed !== state.collapsed) {
      state.collapsed = parsed.collapsed
      if (state.collapsed) { state.sse = 'paused'; closeEvents() } else { connectEvents(); void fetchSnapshot() }
    }
    renderTitlebar()
  }
}

function toggleTheme(): void {
  state.theme = state.theme === 'dark' ? 'light' : 'dark'
  document.documentElement.setAttribute('data-theme', state.theme)
  savePrefs()
  sendToHost({ type: 'theme', theme: state.theme })
  toast(`已切换${state.theme === 'light' ? '浅色' : '深色'}主题`, 'info')
}

/** 0.3.26: O(active) DOM class linkage instead of rebuilding all charts on every hover/pin. */
function syncLinkedHighlight(): void {
  if (!root) return
  const activeIds = new Set<string>()
  if (state.pinnedId) activeIds.add(state.pinnedId)
  if (state.hoverId) activeIds.add(state.hoverId)
  root.querySelectorAll<HTMLElement>('[data-item-id]').forEach((node) => {
    const id = node.dataset.itemId ?? ''
    const active = activeIds.has(id)
    const pinned = id === state.pinnedId && state.pinnedId !== null
    node.classList.toggle('is-active', active)
    node.classList.toggle('is-pinned', pinned)
    if (node.classList.contains('it')) node.setAttribute('aria-selected', String(pinned))
  })
  root.querySelectorAll<HTMLElement>('.it').forEach((row, index) => {
    row.classList.toggle('is-active', index === state.activeIndex)
  })
  root.querySelectorAll<HTMLElement>('.card[data-card]').forEach((card) => {
    card.classList.toggle('is-linked', Boolean(card.querySelector('[data-item-id].is-active')))
  })
}

function pinItem(id: string): void {
  state.pinnedId = state.pinnedId === id ? null : id
  savePrefs()
  syncActiveToPinned()
  // 0.3.26: pin/unpin only toggles linkage classes + list/detail (charts are not rebuilt).
  syncLinkedHighlight()
  renderList()
  renderDetail()
  if (state.pinnedId) toast('已固定到逐项详情 · Esc 取消', 'info')
}

function setFilter(filter: ItemType | 'all'): void {
  state.filter = filter
  state.activeIndex = 0
  refreshCaches()
  syncActiveToPinned()
  savePrefs()
  renderInspectorHead()
  renderInspectorTools()
  renderList()
  syncLinkedHighlight()
  toast(`已筛选：${TYPE_LABEL[filter].zh}`, 'info')
}

function setSort(sort: 'type' | 'name' | 'status'): void {
  state.sort = sort
  refreshCaches()
  syncActiveToPinned()
  savePrefs()
  renderInspectorTools()
  renderList()
  syncLinkedHighlight()
}

function moveActive(delta: number): void {
  if (visibleCache.length === 0) return
  state.activeIndex = (state.activeIndex + delta + visibleCache.length) % visibleCache.length
  const rows = root?.querySelectorAll<HTMLElement>('.it')
  rows?.forEach((row, index) => {
    row.classList.toggle('is-active', index === state.activeIndex)
    if (index === state.activeIndex) row.scrollIntoView({ block: 'nearest' })
  })
  state.hoverId = visibleCache[state.activeIndex]?.id ?? null
  syncLinkedHighlight()
  renderDetail()
}

function pinActive(): void {
  const item = visibleCache[state.activeIndex]
  if (item) pinItem(item.id)
}

// ---------------------------------------------------------------------------
// events
// ---------------------------------------------------------------------------

function onClick(event: Event): void {
  const target = event.target as HTMLElement | null
  if (!target) return
  // 0.3.26: clicking any modal backdrop closes that dialog (busy dialogs stay locked).
  if (target.classList?.contains('modal-backdrop')) {
    if (derivedDeleteDialog.open) closeDerivedDeleteDialog()
    else if (presetDialog.mode) closePresetDialog()
    else if (sourceSwitchDialog.open) closeSourceSwitchDialog()
    else if (mediaSettingsDialog.open) closeMediaSettingsDialog()
    return
  }
  if (state.dockOpen && !target.closest('.dock-wrap')) {
    state.dockOpen = false
    renderTitlebar()
    return
  }
  if (!target.closest('.chart-tools')) closeChartMenus()
  const node = target.closest<HTMLElement>('[data-act]')
  if (!node) return
  const act = node.dataset.act
  if (act === 'chart-menu-toggle') {
    toggleChartMenu(node.dataset.chartId ?? '')
    return
  }
  if (act === 'chart-act') {
    const chartId = node.dataset.chartId ?? ''
    const chartAct = node.dataset.chartAct ?? ''
    if (!chartId) return
    closeChartMenus()
    if (chartAct === 'export-png') exportChartPng(chartId)
    else if (chartAct === 'export-csv') exportChartCsv(chartId)
    return
  }
  if (act === 'audit-copy-summary') { void copyReadonlyAuditSummaryAction(); return }
  if (act === 'audit-export-md') { exportReadonlyAuditReportAction('markdown'); return }
  if (act === 'audit-export-json') { exportReadonlyAuditReportAction('json'); return }
  if (act === 'media-settings') { void openMediaSettingsDialog(); return }
  if (act === 'media-settings-close') { closeMediaSettingsDialog(); return }
  if (act === 'media-settings-refresh') { void refreshMediaSettingsDialog(); return }
  if (act === 'media-settings-toggle-pause') { void toggleMediaBackgroundPaused(); return }
  if (act === 'media-settings-save-mirrors') { void saveMediaMirrorBases(); return }
  if (act === 'media-settings-retry') { void retryMediaCacheFromSettings(); return }
  if (act === 'media-settings-clear') {
    mediaSettingsDialog = { ...mediaSettingsDialog, clearConfirm: true, error: null }
    renderMediaSettingsDialog()
    return
  }
  if (act === 'media-settings-clear-cancel') {
    mediaSettingsDialog = { ...mediaSettingsDialog, clearConfirm: false }
    renderMediaSettingsDialog()
    return
  }
  if (act === 'media-settings-clear-confirm') { void clearMediaCacheFromSettings(); return }
  if (act === 'cleaning-run-detail') { locateRunDetail(); return }
  if (act === 'cleaning-restore-confirmed') { restoreConfirmedRules(); return }
  if (act === 'cleaner-retry') { cleaningError = null; renderCleaner(); void fetchCleaningState(true); return }
  if (act === 'preset-rename-open') { void openPresetDialog('rename'); return }
  if (act === 'preset-export-open') { void openPresetDialog('export'); return }
  if (act === 'preset-import-open') { void openPresetDialog('import'); return }
  if (act === 'preset-dialog-cancel') { closePresetDialog(); return }
  if (act === 'preset-dialog-confirm') { void confirmPresetDialog(); return }
  if (act === 'preset-dialog-copy') { void copyPresetExport(); return }
  if (act === 'preset-dialog-download') { downloadPresetExport(); return }
  if (act === 'source-switch-cancel') { closeSourceSwitchDialog(); return }
  if (act === 'source-switch-confirm') {
    const pending = { ...sourceSwitchDialog }
    sourceSwitchDialog = { open: false, path: '', latest: false, name: '', busy: false }
    renderSourceSwitchDialog()
    void performSourceSelect(pending.path, pending.latest)
    return
  }
  if (act === 'source-filter') {
    const value = String(node.dataset.value ?? 'all')
    sourceFilter = value === 'raw' || value === 'derived' ? value : 'all'
    root?.querySelectorAll<HTMLElement>('[data-act="source-filter"]').forEach((chip) => {
      const on = chip.dataset.value === sourceFilter
      chip.classList.toggle('on', on)
      chip.setAttribute('aria-pressed', String(on))
    })
    rerenderConversationRowsOnly()
    return
  }
  if (act === 'source-filter-reset') {
    sourceFilter = 'all'
    sourceSearch = ''
    const search = root?.querySelector<HTMLInputElement>('[data-role="source-search"]')
    if (search) search.value = ''
    root?.querySelectorAll<HTMLElement>('[data-act="source-filter"]').forEach((chip) => {
      const on = chip.dataset.value === 'all'
      chip.classList.toggle('on', on)
      chip.setAttribute('aria-pressed', String(on))
    })
    rerenderConversationRowsOnly()
    return
  }
  if (act === 'derived-section-toggle') {
    derivedSectionExpanded = !derivedSectionExpanded
    rerenderConversationRowsOnly()
    return
  }
  if (act === 'source-group-toggle') {
    const groupId = node.dataset.groupId ?? ''
    if (!groupId) return
    if (collapsedSourceGroups.has(groupId)) collapsedSourceGroups.delete(groupId)
    else collapsedSourceGroups.add(groupId)
    rerenderConversationRowsOnly()
    return
  }
  if (act === 'refresh') { void manualRefresh(); return }
  if (act === 'theme') { toggleTheme(); return }
  if (act === 'pin') {
    state.topmost = !state.topmost
    sendToHost({ type: 'ctl', action: 'pin', value: state.topmost })
    renderTitlebar()
    return
  }
  if (act === 'dock-toggle') { state.dockOpen = !state.dockOpen; renderTitlebar(); return }
  if (act === 'dock') {
    state.dockOpen = false
    sendToHost({ type: 'ctl', action: 'dock', value: node.dataset.value })
    renderTitlebar()
    return
  }
  if (act === 'collapse') { setCollapsed(!state.collapsed); return }
  if (act === 'minimize') { sendToHost({ type: 'ctl', action: 'minimize' }); return }
  if (act === 'maximize') {
    state.maximized = !state.maximized
    sendToHost({ type: 'ctl', action: 'maximize', value: state.maximized })
    renderTitlebar()
    return
  }
  if (act === 'close') { sendToHost({ type: 'ctl', action: 'close' }); return }
  if (act === 'bench-toggle') {
    state.benchOpen = !state.benchOpen
    savePrefs()
    renderCards()
    return
  }
  if (act === 'cleaning-save') { void saveCleaningPreset(); return }
  if (act === 'cleaning-delete') { void deleteCleaningPreset(); return }
  if (act === 'cleaning-reset') { resetCleaningDefaults(); return }
  if (act === 'cleaning-confirm') { void confirmCleaning(); return }
  if (act === 'cleaning-cancel') { void cancelCleaning(); return }
  if (act === 'baseline-rebuild' || act === 'baseline-recheck' || act === 'baseline-save-recheck') { void rebuildBaseline(); return }
  if (act === 'cleaning-source-path') { void bindCleaningSource('path'); return }
  if (act === 'cleaning-source-default') { void bindCleaningSource('latest'); return }
  if (act === 'cleaning-source-select') {
    const path = node.dataset.path ?? ''
    if (path) {
      // 0.3.23: clicking the item marked 最新 returns to follow-latest instead
      // of pinning an explicit historical selection.
      const picked = (cleaningState?.conversation?.files ?? []).find((file) => file.path === path)
      requestSourceSelection(path, Boolean(picked?.latest))
    }
    return
  }
  if (act === 'cleaning-derived-delete') {
    openDerivedDeleteDialog([node.dataset.path ?? ''])
    return
  }
  if (act === 'cleaning-derived-delete-selected') {
    const derived = (cleaningState?.conversation?.files ?? []).filter(isDeletableDerived)
    openDerivedDeleteDialog(derived.filter((file) => derivedChecked.has(file.path)).map((file) => file.path))
    return
  }
  if (act === 'cleaning-derived-clear-all') {
    const derived = (cleaningState?.conversation?.files ?? []).filter(isDeletableDerived)
    openDerivedDeleteDialog(derived.map((file) => file.path), 'all')
    return
  }
  if (act === 'delete-dialog-cancel') { closeDerivedDeleteDialog(); return }
  if (act === 'delete-dialog-confirm') { void confirmDerivedDelete(); return }
  if (act === 'insp-toggle') { toggleInspector(); return }
  if (act === 'filter') { setFilter(String(node.dataset.value ?? 'all') as ItemType | 'all'); return }
  if (act === 'sort') { setSort(String(node.dataset.value ?? 'type') as 'type' | 'name' | 'status'); return }
  if (act === 'unpin') { state.pinnedId = null; state.hoverId = null; savePrefs(); syncLinkedHighlight(); renderList(); renderDetail(); return }
  if (act === 'item') {
    const id = node.dataset.itemId ?? ''
    if (id && itemsCache.some((i) => i.id === id)) pinItem(id)
  }
}

function onPointerOver(event: Event): void {
  const target = event.target as HTMLElement | null
  const node = target?.closest<HTMLElement>('[data-item-id]')
  const id = node?.dataset.itemId ?? null
  if (id === state.hoverId) return
  state.hoverId = id
  syncLinkedHighlight()
  renderDetail()
}

function onPointerOut(event: Event): void {
  const target = event.target as HTMLElement | null
  const node = target?.closest<HTMLElement>('[data-item-id]')
  if (!node) return
  const related = (event as MouseEvent).relatedTarget as Node | null
  if (related && node.contains(related)) return
  if (state.hoverId !== null) {
    state.hoverId = null
    syncLinkedHighlight()
    renderDetail()
  }
}

function onInput(event: Event): void {
  const target = event.target as HTMLInputElement | null
  if (!target) return
  if (target.dataset.role === 'cleaner-name') {
    cleaningName = target.value
    return
  }
  if (target.dataset.role === 'cleaner-source-path') {
    cleaningSourcePath = target.value
    return
  }
  if (target.dataset.role === 'source-search') {
    sourceSearch = target.value
    rerenderConversationRowsOnly()
    return
  }
  if (target.dataset.cleanRange) {
    handleRangeInput(target)
    return
  }
  if (target.dataset.role === 'preset-dialog-input') {
    presetDialog.value = target.value
    if (presetDialog.error) {
      presetDialog.error = null
      renderPresetDialog()
    }
    return
  }
  if (target.dataset.role !== 'search') return
  state.query = target.value
  state.activeIndex = 0
  refreshCaches()
  syncActiveToPinned()
  renderInspectorHead()
  renderList()
}

function onChange(event: Event): void {
  const target = event.target as HTMLElement | null
  if (!target) return
  if (target.dataset?.role === 'preset-import-file') {
    const input = target as HTMLInputElement
    const file = input.files?.[0]
    if (!file) return
    void file.text().then((text) => {
      presetDialog.value = text
      presetDialog.error = null
      renderPresetDialog()
      toast(`已读取 ${file.name} · 点击「导入预设」确认`, 'info')
    }).catch(() => {
      presetDialog.error = `无法读取文件：${file.name}`
      renderPresetDialog()
    })
    return
  }
  if (target.dataset?.role === 'media-setting-concurrency') {
    const value = Number((target as HTMLSelectElement).value)
    if (Number.isFinite(value)) void postMediaSettings({ concurrency: Math.trunc(value) }, `并发连接数已更新为 ${Math.trunc(value)}`)
    return
  }
  if (target.dataset?.role === 'media-setting-rate') {
    const input = target as HTMLInputElement
    const value = Number(input.value)
    if (!Number.isFinite(value) || value < 0 || value > 102400) {
      toast('限速请输入 0–102400 KB/s 之间的数字（0 = 不限速）', 'warn')
      input.value = String(mediaSettingsDialog.model?.settings.rateLimitKBps ?? 0)
      return
    }
    const rounded = Math.round(value)
    void postMediaSettings(
      { rateLimitKBps: rounded },
      rounded === 0 ? '已取消限速' : `后台限速已更新为 ${rounded} KB/s`,
    )
    return
  }
  if (target.dataset?.role === 'media-setting-mirror-mode') {
    const value = (target as HTMLSelectElement).value
    if (value === 'supplement' || value === 'replace') {
      void postMediaSettings(
        { mirrorMode: value },
        value === 'replace' ? '镜像源已设为「替代默认源」（失败仍回退默认源）' : '镜像源已设为「补充默认源」',
      )
    }
    return
  }
  if (typeof target.closest !== 'function' || !target.closest('[data-region="cleaner"]')) return
  onCleaningChange(event)
}

function onKeyDown(event: KeyboardEvent): void {
  if (mediaSettingsDialog.open) {
    if (event.key === 'Escape') {
      event.preventDefault()
      if (mediaSettingsDialog.clearConfirm) {
        mediaSettingsDialog = { ...mediaSettingsDialog, clearConfirm: false }
        renderMediaSettingsDialog()
      } else {
        closeMediaSettingsDialog()
      }
    }
    return
  }
  if (presetDialog.mode) {
    if (event.key === 'Escape') {
      event.preventDefault()
      closePresetDialog()
    }
    return
  }
  if (sourceSwitchDialog.open) {
    if (event.key === 'Escape') {
      event.preventDefault()
      closeSourceSwitchDialog()
    }
    return
  }
  if (derivedDeleteDialog.open) {
    if (event.key === 'Escape') {
      event.preventDefault()
      closeDerivedDeleteDialog()
    }
    return
  }
  const target = event.target as HTMLElement | null
  const active = document.activeElement as HTMLElement | null
  const insideCleaner = (node: HTMLElement | null): boolean => Boolean(node && typeof node.closest === 'function' && node.closest('[data-region="cleaner"]'))
  if (insideCleaner(target) || insideCleaner(active)) return
  const inSearch = target?.id === 'sd-search'
  if (event.key === 'Escape') {
    if (inSearch && state.query !== '') {
      state.query = ''
      refreshCaches()
      renderInspectorTools()
      renderInspectorHead()
      renderList()
      ;(root?.querySelector<HTMLInputElement>('#sd-search'))?.focus()
      return
    }
    if (state.pinnedId || state.hoverId) {
      state.pinnedId = null
      state.hoverId = null
      savePrefs()
      syncLinkedHighlight()
      renderList()
      renderDetail()
      return
    }
    return
  }
  if (inSearch && event.key !== 'ArrowDown' && event.key !== 'ArrowUp' && event.key !== 'Enter') return
  if (event.key === 'ArrowDown') { event.preventDefault(); moveActive(1); return }
  if (event.key === 'ArrowUp') { event.preventDefault(); moveActive(-1); return }
  if (event.key === 'Enter') {
    const active = document.activeElement as HTMLElement | null
    if (active && active.dataset.act === 'item') return
    event.preventDefault()
    pinActive()
    return
  }
  if (event.ctrlKey || event.metaKey || event.altKey) return
  if (event.key === '/') {
    event.preventDefault()
    root?.querySelector<HTMLInputElement>('#sd-search')?.focus()
    return
  }
  if (event.key === 'r' || event.key === 'R') { void manualRefresh(); return }
  if (event.key === 't' || event.key === 'T') { toggleTheme(); return }
  if (event.key === 'i' || event.key === 'I') { toggleInspector(); return }
  if (event.key === 'f' || event.key === 'F') {
    const order: Array<ItemType | 'all'> = ['all', ...ITEM_TYPES]
    const next = order[(order.indexOf(state.filter) + 1) % order.length]
    setFilter(next)
    return
  }
  if (event.key === 'c' || event.key === 'C') { setCollapsed(!state.collapsed) }
}

// ---------------------------------------------------------------------------
// boot
// ---------------------------------------------------------------------------

function shellHtml(): string {
  return `<div class="win" data-role="win">
    <header class="titlebar" data-region="titlebar" data-act="drag"></header>
    <div class="win-body">
      <aside class="cleaner" id="sd-cleaner" data-region="cleaner" aria-label="数据清洗规则面板"></aside>
      <main class="content" data-role="scroll">
        <div class="audit-actions" data-region="audit-actions" aria-label="只读审计摘要与导出">
          <span class="audit-actions-label">只读审计</span>
          <button type="button" class="cl-mini audit-action" data-act="audit-copy-summary" title="复制当前数据源、规则、指标、门禁/基线、SHA-256 指纹与版本摘要">复制只读审计摘要</button>
          <button type="button" class="cl-mini audit-action" data-act="audit-export-md" title="导出 Markdown 只读审计报告（不修改任何数据）">导出只读审计报告（Markdown）</button>
          <button type="button" class="cl-mini audit-action" data-act="audit-export-json" title="导出 JSON 只读审计报告（不修改任何数据）">导出只读审计报告（JSON）</button>
        </div>
        <section class="kpis" data-region="kpis" aria-label="实时只读审计 KPI"></section>
        <section class="cards" data-region="cards"></section>
      </main>
      <aside class="inspector" id="sd-inspector" aria-label="逐项详情浏览器" aria-hidden="false">
        <div class="insp-head" data-region="insp-head"></div>
        <div class="insp-tools" data-region="insp-tools"></div>
        <div class="insp-detail" data-region="detail"></div>
        <ul class="insp-list" data-region="list" role="listbox" aria-label="指标列表"></ul>
      </aside>
    </div>
    <footer class="statusbar" data-region="statusbar"></footer>
    <div class="modal-root" data-region="modal"></div>
    <div class="toast-root" data-region="toast" aria-live="polite"></div>
  </div>`
}

export function bootFloatingApp(container?: HTMLElement): void {
  if (root) return
  root = container ?? document.getElementById('app')
  if (!root) return
  loadPrefs()
  state.native = webview() !== null
  document.documentElement.setAttribute('data-theme', state.theme)
  root.classList.add('sd-root')
  root.innerHTML = shellHtml()
  renderAll()
  renderCleaner()
  void fetchCleaningState(true)
  startAutoScanPolling()

  const view = webview()
  view?.addEventListener('message', (event) => handleHostMessage(event.data))

  document.addEventListener('click', onClick)
  document.addEventListener('mouseover', onPointerOver)
  document.addEventListener('mouseout', onPointerOut)
  document.addEventListener('input', onInput)
  document.addEventListener('change', onChange)
  document.addEventListener('keydown', onKeyDown)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      closeEvents()
      state.sse = 'paused'
    } else {
      connectEvents()
      if (state.snapshot) void fetchSnapshot()
      void fetchCleaningState(true)
    }
    renderTitlebar()
    renderStatusbar()
  })
  window.addEventListener('beforeunload', () => { stopAutoScanPolling(); closeEvents() })
  const titlebar = root.querySelector<HTMLElement>('[data-region="titlebar"]')
  titlebar?.addEventListener('dblclick', (event) => {
    if ((event.target as HTMLElement).closest('button')) return
    state.maximized = !state.maximized
    sendToHost({ type: 'ctl', action: 'maximize', value: state.maximized })
    renderTitlebar()
  })
  titlebar?.addEventListener('mousedown', (event) => {
    if (event.button !== 0) return
    const target = event.target as HTMLElement
    if (target.closest('button') || state.dockOpen) return
    sendToHost({ type: 'ctl', action: 'drag' })
  })

  void fetchSnapshot({ first: true }).then(() => {
    if (!state.snapshot) {
      // retry once after the server has finished binding (e.g. manual reload)
      window.setTimeout(() => { void fetchSnapshot({ first: true }) }, 600)
    }
  })
  connectEvents()
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => bootFloatingApp())
  } else {
    bootFloatingApp()
  }
}

export { isValidFloatingSnapshot }
