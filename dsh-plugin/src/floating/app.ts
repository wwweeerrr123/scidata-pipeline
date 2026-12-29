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
  FILL_STRATEGIES,
  OUTLIER_METHODS,
  cleaningRuleSummary,
  parseCleaningRules,
  sameCleaningRules,
  type CleaningRules,
} from '../cleaning/rules.ts'
import type { CleaningRunRecord, CleaningStatePayload, ConversationDataFile, ConversationScopeInfo } from './cleaning.ts'

type AnyRec = Record<string, any>

export type ItemType = 'clean' | 'gate' | 'column' | 'drift' | 'perf' | 'fingerprint' | 'audit' | 'bench'
export type ItemStatus = 'ok' | 'warn' | 'fail' | 'info'

export interface BrowserItem {
  readonly id: string
  readonly type: ItemType
  readonly title: string
  readonly subtitle: string
  readonly value: string
  readonly status: ItemStatus
  readonly detail: ReadonlyArray<readonly [string, string]>
  readonly raw: unknown
}

export interface FloatingUiState {
  snapshot: FloatingSnapshot | null
  theme: 'dark' | 'light'
  filter: ItemType | 'all'
  query: string
  sort: 'type' | 'name' | 'status'
  pinnedId: string | null
  hoverId: string | null
  activeIndex: number
  benchOpen: boolean
  sse: 'connecting' | 'live' | 'offline' | 'paused'
  refreshing: boolean
  native: boolean
  collapsed: boolean
  topmost: boolean
  maximized: boolean
  dockOpen: boolean
  inspectorOpen: boolean
  flash: string | null
  flashUntil: number
}

export const ITEM_TYPES: readonly ItemType[] = ['clean', 'gate', 'column', 'drift', 'perf', 'fingerprint', 'audit', 'bench']
export const TYPE_LABEL: Record<ItemType | 'all', { zh: string; en: string }> = {
  all: { zh: '全部', en: 'All' },
  clean: { zh: '清洗', en: 'Cleaning' },
  gate: { zh: '门禁', en: 'Gates' },
  column: { zh: '列画像', en: 'Columns' },
  drift: { zh: '漂移', en: 'Drift' },
  perf: { zh: '性能', en: 'Perf' },
  fingerprint: { zh: '指纹', en: 'Fingerprint' },
  audit: { zh: '审计文件', en: 'Audit files' },
  bench: { zh: '离线基准', en: 'Offline bench' },
}
const TYPE_ORDER: Record<ItemType, number> = { clean: 0, gate: 1, column: 2, drift: 3, perf: 4, fingerprint: 5, audit: 6, bench: 7 }
const STATUS_ORDER: Record<ItemStatus, number> = { fail: 0, warn: 1, info: 2, ok: 3 }
const PREFS_KEY = 'scidata.floating.ui.v1'

// ---------------------------------------------------------------------------
// pure helpers
// ---------------------------------------------------------------------------

export function esc(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function basenameOf(path: unknown): string {
  const text = String(path ?? '').replace(/[\\/]+$/, '')
  const parts = text.split(/[\\/]/)
  return parts[parts.length - 1] || text
}

function isRec(value: unknown): value is AnyRec {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function rec(value: unknown): AnyRec {
  return isRec(value) ? value : {}
}

function arr<T = AnyRec>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : []
}

export function num(value: unknown, fallback = 0): number {
  const n = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(n) ? n : fallback
}

export function fmtInt(value: unknown): string {
  return Math.round(num(value)).toLocaleString('en-US')
}

export function fmtPct(ratio: unknown, digits = 1): string {
  return `${(num(ratio) * 100).toFixed(digits)}%`
}

export function fmtMs(value: unknown, digits = 1): string {
  const n = num(value)
  return `${n.toFixed(digits)} ms`
}

export function fmtBytes(value: unknown): string {
  const n = num(value)
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(2)} MB`
  if (n >= 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${Math.round(n)} B`
}

export function fmtMb(value: unknown, digits = 2): string {
  return `${num(value).toFixed(digits)} MB`
}

export function shortHash(value: unknown, head = 12): string {
  const text = String(value ?? '')
  const raw = text.replace(/^sha256:/, '')
  if (raw.length <= head) return raw
  return `${raw.slice(0, head)}…`
}

export function clockTime(iso: unknown): string {
  if (typeof iso !== 'string' || iso === '') return '—'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso.slice(11, 19) || '—'
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

export function parseSnapshot(raw: unknown): FloatingSnapshot | null {
  if (!isRec(raw)) return null
  const candidate = raw as FloatingSnapshot
  if (!isRec(candidate.live) || !isRec(candidate.floating)) return null
  if (candidate.floating.schema !== FLOATING_SCHEMA) return null
  return candidate
}

/** 0.3.23: true for the explicit empty-conversation read-only view (never a demo fallback). */
export function isEmptySnapshot(snapshot: FloatingSnapshot | null | undefined): boolean {
  if (!snapshot) return false
  return snapshot.mode === 'empty' || rec(snapshot.live).empty === true
}

export const EMPTY_CONVERSATION_TITLE = '当前对话暂无产出数据'
export const EMPTY_CONVERSATION_HINT = '未使用内置示例 sample_raw.csv（30 行 demo）或默认 demo 顶替，也未跨对话扫描。请先在当前对话生成或保存 CSV / JSONL / Parquet 数据；原始文件只读，确认后才清洗。'

/** Compact KPI definitions shown first — real-time read-only audit metrics only. */
export interface KpiDef {
  readonly id: string
  readonly label: string
  readonly sub: string
  readonly value: string
  readonly unit: string
  readonly foot: string
  readonly bar: number
  readonly tone: ItemStatus
  readonly hue: 'emerald' | 'blue' | 'amber' | 'violet' | 'cyan' | 'pink'
}

export function liveKpis(snapshot: FloatingSnapshot): KpiDef[] {
  // 0.3.23: an empty conversation shows an explicit empty state, never demo KPIs.
  if (isEmptySnapshot(snapshot)) return []
  const live = rec(snapshot.live)
  const cleaning = rec(live.cleaning)
  const gates = rec(live.gates)
  const drift = rec(live.drift)
  const rowsOut = num(cleaning.rowsOut)
  const rowsIn = num(cleaning.rowsIn)
  const missingCells = num(cleaning.missingCells)
  const filled = num(cleaning.filled)
  const clipped = num(cleaning.clipped)
  const retained = num(cleaning.retainedRatio, rowsIn > 0 ? rowsOut / rowsIn : 0)
  const gateTotal = 3
  const gatePass = ['schema', 'quality', 'drift'].filter((key) => String(gates[key] ?? '').toUpperCase() === 'OK').length
  const driftChecked = num(drift.checked)
  const driftPassed = num(drift.passed)
  const maxPsi = num(drift.maxPsi)
  const pending = cleaning.pending === true
  const baselineNA = drift.baselineApplicable === false
  const baselineStatus = String(drift.baselineStatus ?? '')
  const baselineReady = !baselineNA && pending
  const baselineLabel = baselineStatus === 'missing' ? '无基线' : baselineStatus === 'stale' ? '基线过期' : '跨数据集'
  const overallUpper = String(gates.overall ?? '').toUpperCase()
  const gateValue = overallUpper === 'CROSS_DATASET'
    ? '跨数据集'
    : overallUpper === 'NO_BASELINE'
      ? '无基线'
      : overallUpper === 'STALE_BASELINE'
        ? '基线过期'
        : overallUpper === 'PENDING'
          ? (baselineReady ? '待清洗' : '待校验')
          : String(gates.overall ?? '—')
  const gateTone: KpiDef['tone'] = overallUpper === 'PASS' ? 'ok' : overallUpper === 'FAIL' ? 'fail' : overallUpper === 'WARN' ? 'warn' : 'info'
  const outlierCandidates = num(cleaning.outlierCandidates)
  const gateFoot = baselineNA
    ? `${baselineLabel} · 需重建 baseline`
    : baselineReady
      ? '基线已就绪 · 确认清洗后给出 PASS/FAIL'
      : `Schema ${gates.schema ?? '—'} · 质量 ${gates.quality ?? '—'} · 漂移 ${gates.drift ?? '—'}`
  return [
    {
      id: 'clean:rows',
      label: '保留行数',
      sub: 'Rows retained',
      value: fmtInt(rowsOut),
      unit: `/ ${fmtInt(rowsIn)}`,
      foot: `丢弃 ${fmtInt(cleaning.rowsDropped)} · 保留率 ${fmtPct(retained)}`,
      bar: Math.max(0, Math.min(1, retained)),
      tone: retained >= 0.99 ? 'ok' : 'warn',
      hue: 'emerald',
    },
    {
      id: 'clean:fill',
      label: '缺失填充',
      sub: 'Missing filled',
      value: fmtInt(filled),
      unit: '格',
      foot: pending
        ? `待确认清洗 · 全表缺失 ${fmtInt(missingCells)} 格 · ${fmtPct(cleaning.missingRate, 2)}`
        : `填充 ${fmtInt(filled)}/${fmtInt(missingCells)} 格 · 缺失率 ${fmtPct(cleaning.missingRate, 2)}`,
      bar: pending ? 0 : (missingCells > 0 ? Math.max(0.04, Math.min(1, filled / missingCells)) : 0),
      tone: pending ? 'info' : (filled === missingCells ? 'ok' : 'warn'),
      hue: 'blue',
    },
    {
      id: 'clean:clip',
      label: '异常截断',
      sub: 'Outliers clipped',
      value: fmtInt(clipped),
      unit: '处',
      foot: pending ? `待确认清洗 · 异常候选 ${fmtInt(outlierCandidates)} 处` : `方法 ${String(cleaning.outlierMethod ?? '—').toUpperCase()} · 填充 ${String(cleaning.fillStrategy ?? '—')}`,
      bar: pending ? 0 : (clipped > 0 ? Math.min(1, clipped / Math.max(1, rowsOut)) * 4 : 0),
      tone: 'info',
      hue: 'amber',
    },
    {
      id: 'gate:overall',
      label: '质量门禁',
      sub: 'Quality gates',
      value: gateValue,
      unit: `${gatePass}/${gateTotal}`,
      foot: gateFoot,
      bar: gatePass / gateTotal,
      tone: gateTone,
      hue: 'violet',
    },
    {
      id: 'drift:summary',
      label: '漂移校验',
      sub: 'Drift checks',
      value: baselineNA ? baselineLabel : baselineReady ? '基线已保存' : `${fmtInt(driftPassed)}/${fmtInt(driftChecked)}`,
      unit: baselineNA || baselineReady ? '' : '列',
      foot: baselineNA
        ? '需重建 baseline · 不误报 FAIL'
        : baselineReady
          ? '已保存当前基线 · 确认清洗后比对'
          : `告警 ${fmtInt(drift.warned)} · 失败 ${fmtInt(drift.failed)} · max PSI ${maxPsi.toFixed(3)}`,
      bar: baselineNA ? 0 : (baselineReady ? 1 : (driftChecked > 0 ? driftPassed / driftChecked : 0)),
      tone: baselineNA ? 'info' : (baselineReady ? 'info' : (num(drift.failed) > 0 ? 'fail' : num(drift.warned) > 0 ? 'warn' : 'ok')),
      hue: 'cyan',
    },
    {
      id: 'fingerprint:run',
      label: '运行指纹',
      sub: 'Run fingerprint',
      value: shortHash(live.fingerprint, 10),
      unit: '',
      foot: `SHA-256 · ${live.version ? `核心 ${live.version}` : 'scidata-audit/v1'}`,
      bar: 1,
      tone: 'info',
      hue: 'pink',
    },
  ]
}

function gateStatus(value: unknown): ItemStatus {
  const upper = String(value ?? '').toUpperCase()
  if (upper === 'OK' || upper === 'PASS') return 'ok'
  if (upper === 'WARN' || upper === 'WARNING') return 'warn'
  if (upper === 'FAIL' || upper === 'ERROR') return 'fail'
  // CROSS_DATASET / NO_BASELINE / NEEDS_BASELINE / PENDING: informational, never a false failure.
  return 'info'
}

/** Flatten every real metric/artifact into a filterable, inspectable item. */
export function buildItems(snapshot: FloatingSnapshot): BrowserItem[] {
  const items: BrowserItem[] = []
  // 0.3.23: no fake/zero metric rows and no demo artifacts for an empty conversation.
  if (isEmptySnapshot(snapshot)) return items
  const live = rec(snapshot.live)
  const cleaning = rec(live.cleaning)
  const gates = rec(live.gates)
  const drift = rec(live.drift)
  const summary = rec(live.summary)
  const metrics = rec(summary.metrics)
  const input = rec(live.input)
  const contract = rec(live.contract)
  const runtime = rec(live.runtime)
  const git = rec(live.git)
  const benchmark = rec(snapshot.benchmark)
  const performance = rec(snapshot.performance)
  const audit = rec(snapshot.audit)
  const pending = cleaning.pending === true
  const baselineNA = drift.baselineApplicable === false
  const baselineStatus = String(drift.baselineStatus ?? '')
  const baselineReady = !baselineNA && pending
  const series = sampleSeries(snapshot)
  const inputName = String(input.name ?? '')

  const push = (item: BrowserItem): void => { items.push(item) }

  // --- cleaning (real-time audit) ---
  push({
    id: 'clean:rows', type: 'clean', title: '行保留 / 丢弃', subtitle: 'Row retention',
    value: `${fmtInt(cleaning.rowsOut)} / ${fmtInt(cleaning.rowsIn)}`,
    status: num(cleaning.rowsDropped) === 0 ? 'ok' : 'warn',
    detail: [
      ['输入行 rowsIn', fmtInt(cleaning.rowsIn)],
      ['输出行 rowsOut', fmtInt(cleaning.rowsOut)],
      ['丢弃行 rowsDropped', fmtInt(cleaning.rowsDropped)],
      ['保留率 retainedRatio', fmtPct(cleaning.retainedRatio)],
      ['口径', '只读清洗审计（显式配置驱动 Python 核心）'],
    ],
    raw: { rowsIn: cleaning.rowsIn, rowsOut: cleaning.rowsOut, rowsDropped: cleaning.rowsDropped, retainedRatio: cleaning.retainedRatio },
  })
  push({
    id: 'clean:fill', type: 'clean', title: '缺失填充', subtitle: 'Missing cells filled (median)',
    value: `${fmtInt(cleaning.filled)} 格`,
    status: pending ? 'info' : (num(cleaning.filled) === num(cleaning.missingCells) ? 'ok' : 'warn'),
    detail: (() => {
      const fillMap = rec(cleaning.fill)
      const missingDist = Object.entries(fillMap)
        .map(([name, count]) => [name, num(count)] as const)
        .filter(([, count]) => count > 0)
        .map(([name, count]) => `${name} ${fmtInt(count)} 格`)
        .join(' · ') || '—'
      const rows: Array<readonly [string, string]> = [
        ['缺失格 missingCells', `${fmtInt(cleaning.missingCells)} 格（全表 ${fmtInt(cleaning.rowsIn)} 行 × ${fmtInt(arr(rec(live.columns)).length)} 列）`],
        ['缺失分布（按列）', missingDist],
        ['缺失率 missingRate', fmtPct(cleaning.missingRate, 3)],
        ['填充数 filled', fmtInt(cleaning.filled)],
        ['填充策略 fillStrategy', String(cleaning.fillStrategy ?? '—')],
      ]
      if (series) {
        rows.push(['主序列口径', `${series.primaryColumn}：有效 ${fmtInt(series.validCount)}/${fmtInt(series.rows.length)} 行 = ${fmtInt(series.rows.length)} − 缺失 ${fmtInt(series.missingIndices.length)} − 异常候选 ${fmtInt(series.outlierIndices.length)}`])
      }
      rows.push(['说明', pending ? `只读原始输入画像（${inputName}）：全表缺失 ${fmtInt(cleaning.missingCells)} 格 ≠ 主序列缺失行；尚未确认清洗，未填充任何缺失值` : '真实运行数据的缺失修复结果，不是合成基准准确率'])
      return rows
    })(),
    raw: { missingCells: cleaning.missingCells, missingRate: cleaning.missingRate, filled: cleaning.filled, fillStrategy: cleaning.fillStrategy, fill: cleaning.fill },
  })
  push({
    id: 'clean:clip', type: 'clean', title: '异常截断', subtitle: 'Outliers clipped (IQR)',
    value: `${fmtInt(cleaning.clipped)} 处`,
    status: 'info',
    detail: [
      ['截断数 clipped', fmtInt(cleaning.clipped)],
      ['异常候选 outlierCandidates', fmtInt(cleaning.outlierCandidates)],
      ['检测方法 outlierMethod', String(cleaning.outlierMethod ?? '—')],
      ['说明', pending ? '只读原始输入画像：尚未确认清洗，仅统计异常候选，不修改数据' : '只读审计：记录清洗阶段被截断/保留的异常点，不自动改数'],
    ],
    raw: { clipped: cleaning.clipped, outlierMethod: cleaning.outlierMethod, clip: cleaning.clip },
  })
  for (const [metricName, metric] of Object.entries(metrics)) {
    const m = rec(metric)
    push({
      id: `clean:metric:${metricName}`, type: 'clean', title: `指标分布 · ${metricName}`, subtitle: 'Post-cleaning summary',
      value: `x̄ ${num(m.mean).toFixed(3)} ± ${num(m.std).toFixed(3)}`,
      status: 'info',
      detail: [
        ['count', fmtInt(m.count)],
        ['mean', num(m.mean).toFixed(4)],
        ['std', num(m.std).toFixed(4)],
        ['min / max', `${num(m.min).toFixed(3)} / ${num(m.max).toFixed(3)}`],
        ['来源', 'scidata-audit/v1 · summary.metrics'],
      ],
      raw: m,
    })
  }

  // --- gates ---
  const validationDetails = rec(live.validationDetails)
  const schemaDetails = rec(validationDetails.schema)
  const schemaErrors = arr(schemaDetails.errors).map((entry) => String(entry)).filter((entry) => entry.trim() !== '')
  const schemaWarnings = arr(schemaDetails.warnings).map((entry) => String(entry)).filter((entry) => entry.trim() !== '')
  for (const key of ['schema', 'quality', 'drift', 'overall'] as const) {
    const label = key === 'overall' ? '总判定 overall' : `${key} 门禁`
    const detailRows: Array<readonly [string, string]> = [
      ['门禁', key],
      ['结果', String(gates[key] ?? '—')],
      ['说明', String(contract.message ?? (pending ? '只读原始输入画像（待确认清洗），未执行基线漂移比对' : '只读校验；门禁不通过不会自动修改数据'))],
    ]
    if (schemaErrors.length > 0 && (key === 'schema' || key === 'overall')) {
      detailRows.push(['schema 失败原因', schemaErrors.join('；')])
    }
    if (schemaWarnings.length > 0 && (key === 'schema' || key === 'overall')) {
      detailRows.push(['schema 告警', schemaWarnings.join('；')])
    }
    if (key === 'overall' && validationDetails.driftSummary && typeof validationDetails.driftSummary === 'object') {
      const driftSummary = rec(validationDetails.driftSummary)
      detailRows.push(['drift 摘要', `${fmtInt(driftSummary.passed)}/${fmtInt(driftSummary.checked)} 列通过 · failed ${fmtInt(driftSummary.failed)} · warned ${fmtInt(driftSummary.warned)} · max PSI ${num(driftSummary.max_psi).toFixed(3)}`])
    }
    if (key === 'overall' && String(gates.overall ?? '').toUpperCase() === 'FAIL') {
      detailRows.push(['说明', '门禁 FAIL 来自当前数据相对已保存基线的真实校验结果；不会自动修改原始数据，可修正数据后重建基线再确认清洗'])
    }
    push({
      id: `gate:${key}`, type: 'gate', title: label, subtitle: 'Quality gate',
      value: String(gates[key] ?? '—'),
      status: gateStatus(gates[key]),
      detail: detailRows,
      raw: { [key]: gates[key], gates, validationDetails },
    })
  }

  // --- columns (live profile) ---
  const liveColumns = arr<AnyRec>(live.columns)
  for (const column of liveColumns) {
    const name = String(column.name ?? '—')
    const status = gateStatus(column.status)
    const psiText = (v: unknown): string => (v === null || v === undefined ? '—' : num(v).toFixed(4))
    push({
      id: `column:${name}`, type: 'column', title: `列 · ${name}`, subtitle: `${String(column.type ?? '—')} · ${fmtInt(column.count)} 行`,
      value: `缺失 ${fmtPct(column.missingRatio, 2)} · PSI ${column.psi === null || column.psi === undefined ? '—' : num(column.psi).toFixed(3)}`,
      status,
      detail: [
        ['name', name],
        ['type', String(column.type ?? '—')],
        ['count', fmtInt(column.count)],
        ['missingRatio', fmtPct(column.missingRatio, 3)],
        ['filled / clipped', `${fmtInt(column.filled)} / ${fmtInt(column.clipped)}`],
        ['psi / ks / js', `${psiText(column.psi)} / ${psiText(column.ks)} / ${psiText(column.js)}`],
        ['status', String(column.status ?? '—')],
        ['reasons', arr(column.reasons).join(' · ') || '—'],
      ],
      raw: column,
    })
  }

  // --- drift (real-time) ---
  push({
    id: 'drift:summary', type: 'drift', title: '实时漂移校验',
    subtitle: baselineNA ? 'Baseline needs rebuild' : baselineReady ? 'Baseline saved · pending confirm' : 'Live drift check (contract baseline)',
    value: baselineNA
      ? (baselineStatus === 'missing' ? '无对应 baseline' : baselineStatus === 'stale' ? '基线过期 · 需重建 baseline' : '跨数据集 · 需重建 baseline')
      : baselineReady
        ? '基线已保存 · 待确认清洗'
        : `${fmtInt(drift.passed)}/${fmtInt(drift.checked)} 列通过`,
    status: baselineNA ? 'info' : baselineReady ? 'info' : (num(drift.failed) > 0 ? 'fail' : num(drift.warned) > 0 ? 'warn' : 'ok'),
    detail: baselineNA ? [
      ['baselineStatus', String(drift.baselineStatus ?? '—')],
      ['当前输入', `${inputName}（${fmtInt(cleaning.rowsIn)} 行）`],
      ['已有基线来源', `${String(drift.baselineSource ?? '—')}（${drift.baselineRows === null || drift.baselineRows === undefined ? '—' : fmtInt(drift.baselineRows)} 行）`],
      ['needsRebuild', 'true · 需重建 baseline 后再比对漂移'],
      ['说明', String(drift.message ?? '当前数据源与已有基线不是同一数据集，跳过旧基线比对，不误报 FAIL')],
      ['操作', '点击「重建/保存当前基线」为当前输入生成只读基线（不自动清洗）'],
    ] : baselineReady ? [
      ['baselineStatus', 'applicable · 已保存当前数据基线'],
      ['当前输入', `${inputName}（${fmtInt(cleaning.rowsIn)} 行）`],
      ['基线来源', `${String(drift.baselineSource ?? '—')}（${drift.baselineRows === null || drift.baselineRows === undefined ? '—' : fmtInt(drift.baselineRows)} 行）`],
      ['baselineManaged / createdAt', `${drift.baselineManaged === true ? 'true · 插件派生目录' : 'false'} / ${String(drift.baselineCreatedAt ?? '—')}`],
      ['needsRebuild', 'false · 基线已就绪'],
      ['说明', String(drift.message ?? '当前数据基线已保存；确认清洗后执行真实校验')],
      ['口径', '确认清洗后由 Python Core 1.0.4 输出 PASS/FAIL；未确认前不自动清洗'],
    ] : [
      ['checked', fmtInt(drift.checked)],
      ['passed / warned / failed', `${fmtInt(drift.passed)} / ${fmtInt(drift.warned)} / ${fmtInt(drift.failed)}`],
      ['maxPsi', num(drift.maxPsi).toFixed(4)],
      ['baselineStatus', `${String(drift.baselineStatus ?? 'applicable')} · ${String(drift.baselineSource ?? '—')}`],
      ['baselineManaged / createdAt', `${drift.baselineManaged === true ? 'true' : 'false'} / ${String(drift.baselineCreatedAt ?? '—')}`],
      ['口径', '实时数据相对当前已保存基线的漂移检查（PSI/KS/JS），可复现'],
    ],
    raw: drift,
  })

  // --- performance / package / consistency (real benchmarks on this build) ---
  const benchConsistency = rec(performance.benchmarkConsistency)
  const qualityConsistency = rec(performance.qualityConsistency)
  const coreCli = rec(performance.coreCli)
  const latency = rec(performance.latency)
  const load = rec(performance.load)
  const size = rec(performance.size)
  const interaction = rec(performance.interaction)
  const after = rec(interaction.after)
  const floating = rec(performance.floating)
  push({
    id: 'perf:consistency', type: 'perf', title: '插件 / CLI 一致性', subtitle: 'Plugin vs CLI parity',
    value: `${fmtInt(qualityConsistency.matched)}/${fmtInt(qualityConsistency.total)} · ${fmtInt(benchConsistency.matched)}/${fmtInt(benchConsistency.total)}`,
    status: num(qualityConsistency.matched) === num(qualityConsistency.total) ? 'ok' : 'warn',
    detail: [
      ['质量门禁一致', `${fmtInt(qualityConsistency.matched)}/${fmtInt(qualityConsistency.total)}`],
      ['合成基准一致', `${fmtInt(benchConsistency.matched)}/${fmtInt(benchConsistency.total)}`],
      ['核心 CLI 一致', `${fmtInt(coreCli.matched)}/${fmtInt(coreCli.total)}`],
    ],
    raw: { benchmarkConsistency: performance.benchmarkConsistency, qualityConsistency: performance.qualityConsistency, coreCli: performance.coreCli },
  })
  push({
    id: 'perf:latency', type: 'perf', title: '调用延迟 · 插件 vs CLI', subtitle: 'Plugin warm latency overhead',
    value: fmtMs(latency.pluginWarmMean),
    status: num(latency.overheadMs) <= 40 ? 'ok' : 'warn',
    detail: [
      ['插件热调用均值', fmtMs(latency.pluginWarmMean)],
      ['插件冷调用均值', fmtMs(latency.pluginColdMean)],
      ['CLI 基线均值', fmtMs(latency.baselineMean)],
      ['开销', `${num(latency.overheadMs).toFixed(2)} ms · ${num(latency.overheadPct).toFixed(2)}%`],
    ],
    raw: latency,
  })
  push({
    id: 'perf:load', type: 'perf', title: '插件加载开销', subtitle: 'Import / create / heap',
    value: fmtMs(load.importMs, 2),
    status: 'info',
    detail: [
      ['import', fmtMs(load.importMs, 2)],
      ['create', fmtMs(load.createMs, 2)],
      ['堆增 heapImportMB', fmtMb(load.heapImportMB, 3)],
      ['RSS rssImportMB', fmtMb(load.rssImportMB, 3)],
    ],
    raw: { load, loadPrevious: performance.loadPrevious },
  })
  push({
    id: 'perf:size', type: 'perf', title: '包体 · Tarball', subtitle: `npm pack · ${fmtInt(size.files)} files`,
    value: fmtBytes(size.tarballBytes),
    status: 'info',
    detail: [
      ['tarballBytes', `${fmtInt(size.tarballBytes)} B`],
      ['上一版本', `${fmtBytes(size.previousTarballBytes)} (${String(size.previousVersion ?? '—')})`],
      ['lib / client', `${fmtBytes(size.libBytes)} / ${fmtBytes(size.clientBytes)}`],
      ['依赖数', fmtInt(size.dependencies)],
    ],
    raw: size,
  })
  push({
    id: 'perf:interaction', type: 'perf', title: '面板交互基准', subtitle: String(interaction.environment ?? 'Chrome headless CDP'),
    value: `${fmtMs(after.openMs)} · ${fmtInt(after.domNodes)} DOM`,
    status: 'info',
    detail: [
      ['当前版本', String(after.version ?? '—')],
      ['打开耗时 openMs', fmtMs(after.openMs)],
      ['DOM 节点 domNodes', fmtInt(after.domNodes)],
      ['筛选 / 拖动 / 缩放', `${fmtMs(after.filterSwitchMs)} · ${fmtMs(after.dragMoveMs)} · ${fmtMs(after.resizeMoveMs)}`],
      ['基线', `v${String(rec(interaction.before).version ?? '—')} ${fmtMs(rec(interaction.before).openMs)} / ${fmtInt(rec(interaction.before).domNodes)} DOM`],
    ],
    raw: interaction,
  })
  if (Object.keys(floating).length > 0) {
    const timing = rec(floating.timings)
    push({
      id: 'perf:floating', type: 'perf', title: '系统浮窗基准', subtitle: 'Native window host (this release)',
      value: `${fmtMs(timing.firstPaintMs ?? floating.firstPaintMs)} 首屏`,
      status: 'info',
      detail: [
        ['exe 体积', fmtBytes(floating.exeBytes ?? rec(floating.size).exeBytes)],
        ['服务驻留内存', fmtMb(floating.serverRssMB ?? rec(floating.memory).serverRssMB)],
        ['窗口进程内存', fmtMb(floating.windowRssMB ?? rec(floating.memory).windowRssMB)],
        ['首屏', fmtMs(timing.firstPaintMs ?? floating.firstPaintMs)],
        ['启动耗时', fmtMs(timing.serverStartMs ?? rec(floating.timings).serverStartMs)],
      ],
      raw: floating,
    })
  }

  // --- fingerprint & provenance ---
  push({
    id: 'fingerprint:run', type: 'fingerprint', title: '运行指纹', subtitle: 'Run fingerprint (SHA-256)',
    value: shortHash(live.fingerprint, 16),
    status: 'info',
    detail: [
      ['fingerprint', String(live.fingerprint ?? '—')],
      ['输入文件', `${String(input.name ?? '—')} · ${fmtInt(input.bytes)} B`],
      ['输入 SHA-256', String(input.sha256 ?? '—')],
      ['contract SHA-256', String(contract.sha256 ?? '—')],
      ['git commit', `${String(git.commit ?? '—').slice(0, 12)}${git.dirty ? ' (dirty)' : ''}`],
      ['runtime', `Python ${String(runtime.python ?? '—')} · pandas ${String(runtime.pandas ?? '—')} · ${String(runtime.platform ?? '—')}`],
      ['generatedAt', String(live.generatedAt ?? '—')],
    ],
    raw: { fingerprint: live.fingerprint, input: live.input, contract: live.contract, runtime: live.runtime, git: live.git, generatedAt: live.generatedAt },
  })

  // --- audit manifest files ---
  for (const file of arr<AnyRec>(audit.files)) {
    const path = String(file.path ?? '—')
    push({
      id: `audit:${path}`, type: 'audit', title: String(file.label ?? path), subtitle: path,
      value: shortHash(file.sha256, 12),
      status: file.verified === false ? 'fail' : 'ok',
      detail: [
        ['path', path],
        ['label', String(file.label ?? '—')],
        ['sha256', String(file.sha256 ?? '—')],
        ['bytes', `${fmtInt(file.bytes)} B`],
        ['verified', file.verified === false ? 'false' : 'true'],
        ['algorithm', String(audit.algorithm ?? 'sha256')],
      ],
      raw: file,
    })
  }
  push({
    id: 'audit:summary', type: 'audit', title: '审计清单完整性', subtitle: 'Audit manifest',
    value: `${fmtInt(audit.checked)}/${fmtInt(audit.total)} verified`,
    status: num(audit.checked) === num(audit.total) ? 'ok' : 'fail',
    detail: [
      ['checked / total', `${fmtInt(audit.checked)} / ${fmtInt(audit.total)}`],
      ['algorithm', String(audit.algorithm ?? 'sha256')],
      ['generatedAt', String(audit.generatedAt ?? '—')],
      ['note', String(audit.note ?? '—')],
      ['provenance', String(snapshot.provenance ?? '—')],
    ],
    raw: audit,
  })

  // --- offline synthetic benchmark (clearly separated) ---
  push({
    id: 'bench:overall', type: 'bench', title: '离线合成基准 · 综合分', subtitle: 'synthetic / offline · 注入错误',
    value: num(benchmark.overall).toFixed(3),
    status: 'info',
    detail: [
      ['kind', String(benchmark.kind ?? 'synthetic-offline')],
      ['overall', num(benchmark.overall).toFixed(4)],
      ['口径', '离线合成基准（向真实数据注入已知错误后评测），不是实时数据审计指标'],
      ['说明', '实时首屏 KPI 不包含本区域任何准确率/F1'],
    ],
    raw: { kind: benchmark.kind, overall: benchmark.overall, kpis: benchmark.kpis },
  })
  for (const kpi of arr<AnyRec>(benchmark.kpis)) {
    push({
      id: `bench:${String(kpi.key ?? 'kpi')}`, type: 'bench', title: `基准 · ${String(kpi.label ?? kpi.key ?? '—')}`, subtitle: `${String(kpi.sub ?? '')} · synthetic/offline`,
      value: String(kpi.display ?? num(kpi.value).toFixed(3)),
      status: 'info',
      detail: [
        ['key', String(kpi.key ?? '—')],
        ['label', String(kpi.label ?? '—')],
        ['value', num(kpi.value).toFixed(4)],
        ['hint', String(kpi.hint ?? '—')],
        ['口径', '离线合成基准 · synthetic/offline · 注入错误'],
      ],
      raw: kpi,
    })
  }
  for (const row of arr<AnyRec>(rec(benchmark.quality).rows)) {
    push({
      id: `bench:row:${String(row.id ?? '')}`, type: 'bench', title: `基准场景 ${String(row.id ?? '')} · ${String(row.scenario ?? '')}`, subtitle: 'synthetic / offline',
      value: `acc ${fmtPct(row.accuracy, 1)}${row.f1 === null || row.f1 === undefined ? '' : ` · F1 ${num(row.f1).toFixed(3)}`}`,
      status: 'info',
      detail: [
        ['scenario', String(row.scenario ?? '—')],
        ['injected', String(row.injected ?? '—')],
        ['accuracy', fmtPct(row.accuracy, 2)],
        ['f1', row.f1 === null || row.f1 === undefined ? '—' : num(row.f1).toFixed(4)],
        ['error', String(row.error ?? '—')],
        ['consistency', String(row.consistency ?? '—')],
        ['口径', '离线合成基准 · synthetic/offline'],
      ],
      raw: row,
    })
  }
  for (const column of arr<AnyRec>(rec(benchmark.drift).columns)) {
    const name = String(column.name ?? '—')
    push({
      id: `bench:drift:${name}`, type: 'bench', title: `基准漂移列 · ${name}`, subtitle: 'synthetic / offline · injected drift',
      value: `PSI ${num(column.psi).toFixed(3)} · ${String(column.status ?? '—')}`,
      status: column.drifted === true ? (String(column.status) === 'fail' ? 'fail' : 'warn') : 'ok',
      detail: [
        ['name', name],
        ['type', String(column.type ?? '—')],
        ['psi / ks / js', `${num(column.psi).toFixed(4)} / ${num(column.ks).toFixed(4)} / ${num(column.js).toFixed(4)}`],
        ['drifted', String(column.drifted ?? false)],
        ['status', String(column.status ?? '—')],
        ['reasons', arr(column.reasons).join(' · ') || '—'],
        ['口径', '离线合成基准 · synthetic/offline'],
      ],
      raw: column,
    })
  }

  // --- chart-backed items (real read-only data only) ---
  const comp = cellComposition(snapshot)
  if (comp) {
    push({
      id: 'cells:composition', type: 'clean', title: '单元格构成 · 扇形图', subtitle: 'Rows × columns cell audit',
      value: `${fmtInt(comp.total)} 格`,
      status: 'ok',
      detail: [
        ['rows × columns', `${fmtInt(comp.rows)} × ${fmtInt(comp.columns)} = ${fmtInt(comp.total)} 格`],
        ['正常值', `${fmtInt(comp.clean)} 格 · ${fmtPct(comp.clean / comp.total, 1)}`],
        ['缺失 → 填充', pending ? `${fmtInt(comp.missing)} 格 · 待确认清洗（尚未填充）` : `${fmtInt(comp.filled)} 格 · 填充策略 ${String(cleaning.fillStrategy ?? '—')}`],
        ['异常 → 截断', `${fmtInt(comp.clipped)} 格 · 方法 ${String(cleaning.outlierMethod ?? '—').toUpperCase()}`],
        ['丢弃行', fmtInt(comp.droppedRows)],
        ['口径', '只读审计 · 不自动修改数据'],
      ],
      raw: { total: comp.total, clean: comp.clean, filled: comp.filled, clipped: comp.clipped, droppedRows: comp.droppedRows },
    })
  }
  if (series) {
    const valueCol = series.primaryColumn || 'value'
    const costCol = series.costColumn || 'cost_ms'
    const valueIdx = series.columns.indexOf(valueCol)
    const costIdx = series.columns.indexOf(costCol)
    const rawValues = valueIdx >= 0 ? series.rows.map((row) => row[valueIdx]) : []
    const costs = costIdx >= 0 ? series.rows.map((row) => row[costIdx]).filter((v): v is number => typeof v === 'number') : []
    const outlierSet = new Set(series.outlierIndices)
    const validValues = rawValues.filter((v, index): v is number => typeof v === 'number' && !outlierSet.has(index))
    const inputSha = String(rec(live.input).sha256 ?? '')
    const hashNote = inputSha && inputSha === series.sha256 ? `${shortHash(series.sha256, 16)} · 与实时审计输入一致` : `${shortHash(series.sha256, 16)} · 当前数据源输入`
    const clipValue = rec(rec(cleaning.clip)[valueCol])
    const rowRef = (idx: number, withStepSpace: boolean): string => {
      const row = series.rows[idx]
      if (!row) return '—'
      const simIdx = series.columns.indexOf('sim_id')
      const stepIdx = series.columns.indexOf('step')
      if (simIdx >= 0 && stepIdx >= 0) return `${String(row[simIdx] ?? '')}·step${withStepSpace ? ' ' : ''}${String(row[stepIdx] ?? '')}`
      if (simIdx >= 0) return String(row[simIdx] ?? `#${idx + 1}`)
      return `#${idx + 1}`
    }
    const joinLimited = (lines: string[]): string => {
      if (lines.length === 0) return '—'
      return lines.length > 6 ? `${lines.slice(0, 6).join('；')}；… 共 ${lines.length} 行` : lines.join('；')
    }
    const missingLines = series.missingIndices.map((idx) => `#${idx + 1} ${rowRef(idx, true)}`)
    const outlierLines = series.outlierIndices.map((idx) => `#${idx + 1} ${rowRef(idx, true)} = ${fmtNum(rawValues[idx], 2)}`)
    if (valueIdx >= 0) push({
      id: 'series:value', type: 'clean', title: `样本序列 · ${valueCol} 折线`, subtitle: `Original sample rows · ${valueCol}（只读输入）`,
      value: `${validValues.length} 有效 / ${fmtInt(series.rows.length)} 行`,
      status: series.missingIndices.length > 0 || series.outlierIndices.length > 0 ? 'warn' : 'ok',
      detail: [
        ['source', `${series.source} · ${fmtInt(series.rows.length)} 行`],
        ['有效序列 / 原始行', `${validValues.length} / ${fmtInt(series.rows.length)}（= ${fmtInt(series.rows.length)} 行 − 缺失 ${fmtInt(series.missingIndices.length)} − 异常候选 ${fmtInt(series.outlierIndices.length)}）`],
        [`缺失行（${fmtInt(series.missingIndices.length)}）`, joinLimited(missingLines) + (series.missingIndices.length > 0 ? `（原始值为空 → ${pending ? '待确认清洗后按所选策略填充' : `审计以 ${String(cleaning.fillStrategy ?? '—')} 填充`}）` : '')],
        [`异常候选（${fmtInt(series.outlierIndices.length)}）`, joinLimited(outlierLines) + (series.outlierIndices.length > 0 && pending ? '（待确认清洗）' : '')],
        ['截断区间（实时审计）', `${String(clipValue.low ?? '—')} … ${String(clipValue.high ?? '—')}`],
        ['输入 SHA-256', hashNote],
        ['口径', `折线仅绘制 ${validValues.length} 个有效点；缺失断线，异常候选不参与常规折线/均值带，但仍保留在原始审计；全表缺失格 ${fmtInt(cleaning.missingCells)} 含所有列，与主列缺失行数分开统计`],
      ],
      raw: {
        source: series.source, sha256: series.sha256,
        missingIndex: series.missingIndex, outlierIndex: series.outlierIndex,
        missingIndices: series.missingIndices, outlierIndices: series.outlierIndices,
        validCount: validValues.length, clip: clipValue,
      },
    })
    if (costIdx >= 0) push({
      id: 'series:cost', type: 'clean', title: `样本序列 · ${costCol} 折线`, subtitle: `Original sample rows · ${costCol}（只读输入）`,
      value: `${costs.length} 有效 / ${fmtInt(series.rows.length)} 行`,
      status: 'ok',
      detail: [
        ['source', `${series.source} · ${fmtInt(series.rows.length)} 行`],
        ['range', costs.length > 0 ? `${Math.min(...costs)} … ${Math.max(...costs)}` : '—'],
        ['mean', costs.length > 0 ? (costs.reduce((s, v) => s + v, 0) / costs.length).toFixed(3) : '—'],
        ['输入 SHA-256', hashNote],
        ['口径', '只读输入样本 · 前端不改数'],
      ],
      raw: { source: series.source, sha256: series.sha256, count: costs.length },
    })
  }
  const cmp = compareRows(snapshot)
  if (cmp.length > 0) {
    push({
      id: 'compare:versions', type: 'perf', title: '对比 · 基线与版本', subtitle: 'Real benchmarks · Δ% comparison',
      value: `${cmp.length} 组对比`,
      status: 'info',
      detail: cmp.map((row): [string, string] => [row.label, `${row.beforeText} (${row.beforeLabel}) → ${row.afterText} (${row.afterLabel}) · ${row.deltaText}${row.good ? ' · 改善' : ' · 回退/开销'}`]),
      raw: cmp.map((row) => ({ key: row.key, before: row.before, after: row.after, deltaPct: Number(row.deltaPct.toFixed(2)) })),
    })
  }
  return items
}

export function filterItems(items: readonly BrowserItem[], filter: ItemType | 'all', query: string, sort: 'type' | 'name' | 'status'): BrowserItem[] {
  const q = query.trim().toLowerCase()
  const filtered = items.filter((item) => {
    if (filter !== 'all' && item.type !== filter) return false
    if (q === '') return true
    const haystack = `${item.title} ${item.subtitle} ${item.value} ${item.id} ${TYPE_LABEL[item.type].zh} ${TYPE_LABEL[item.type].en}`.toLowerCase()
    return haystack.includes(q)
  })
  const sorted = [...filtered]
  sorted.sort((a, b) => {
    if (sort === 'name') return a.title.localeCompare(b.title, 'zh-Hans-CN')
    if (sort === 'status') return STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || TYPE_ORDER[a.type] - TYPE_ORDER[b.type] || a.title.localeCompare(b.title, 'zh-Hans-CN')
    return TYPE_ORDER[a.type] - TYPE_ORDER[b.type] || a.title.localeCompare(b.title, 'zh-Hans-CN')
  })
  return sorted
}

const RING_GRADIENTS: Record<ItemStatus | 'bench', [string, string]> = {
  ok: ['#34d399', '#22d3ee'],
  warn: ['#fbbf24', '#fb7185'],
  fail: ['#fb7185', '#fb923c'],
  info: ['#60a5fa', '#a78bfa'],
  bench: ['#a78bfa', '#f472b6'],
}

export function ringSvg(ratio: number, size = 64, stroke = 7, tone: ItemStatus | 'bench' = 'ok'): string {
  const clamped = Math.max(0, Math.min(1, Number.isFinite(ratio) ? ratio : 0))
  const r = (size - stroke) / 2
  const c = 2 * Math.PI * r
  const dash = clamped * c
  const half = size / 2
  const [from, to] = RING_GRADIENTS[tone] ?? RING_GRADIENTS.ok
  const gradientId = `sd-rg-${tone}`
  return `<svg class="ring ring-${tone}" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" aria-hidden="true">`
    + `<defs><linearGradient id="${gradientId}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient></defs>`
    + `<circle class="ring-track" cx="${half}" cy="${half}" r="${r}" fill="none" stroke-width="${stroke}"/>`
    + `<circle class="ring-val" cx="${half}" cy="${half}" r="${r}" fill="none" stroke="url(#${gradientId})" stroke-width="${stroke}" stroke-linecap="round" stroke-dasharray="${dash.toFixed(2)} ${c.toFixed(2)}" transform="rotate(-90 ${half} ${half})"/>`
    + `<text class="ring-text" x="${half}" y="${half + 4}" text-anchor="middle">${Math.round(clamped * 100)}%</text>`
    + '</svg>'
}

// ---------------------------------------------------------------------------
// real-data chart builders (pure, SVG strings) — pie / treemap / bubble /
// line / comparison. Every number comes from the read-only snapshot; nothing
// is invented or resampled.
// ---------------------------------------------------------------------------

export type Tone = 'emerald' | 'teal' | 'cyan' | 'sky' | 'blue' | 'indigo' | 'violet' | 'fuchsia' | 'pink' | 'rose' | 'orange' | 'amber' | 'lime'

/** Compact number formatting: drops trailing zeros ("100.00" → "100"). */
export function fmtNum(value: unknown, digits = 2): string {
  const n = num(value)
  const text = n.toFixed(digits)
  return text.includes('.') ? text.replace(/\.?0+$/, '') : text
}

export interface SampleSeries {
  readonly source: string
  readonly sha256: string
  readonly bytes: number
  readonly columns: string[]
  readonly rows: Array<Array<string | number | null>>
  readonly rowsCount: number
  /** First missing row (kept for backwards compatibility); use missingIndices for the full set. */
  readonly missingIndex: number
  /** First outlier row (kept for backwards compatibility); use outlierIndices for the full set. */
  readonly outlierIndex: number
  /** 0.3.21: every primary-column missing row index so counts/charts/details agree. */
  readonly missingIndices: number[]
  readonly outlierIndices: number[]
  /** 0.3.21: drawable normal values (rows minus missing minus outlier candidates). */
  readonly validCount: number
  readonly note: string
  /** 0.3.20: dynamic primary/cost column of the active source (defaults to value/cost_ms for the demo). */
  readonly primaryColumn: string
  readonly costColumn: string
}

/**
 * Read-only row series of the active source: the embedded demo input
 * (`examples/sample_raw.csv`) for the default source, or the live raw rows of
 * the currently bound workspace CSV/JSONL file (0.3.20 — no stale demo rows).
 */
export function sampleSeries(snap: FloatingSnapshot | null): SampleSeries | null {
  if (!snap) return null
  const raw = rec(snap.series)
  const columns = arr<string>(raw.columns)
  const rows = arr<Array<string | number | null>>(raw.rows)
  if (rows.length === 0 || columns.length === 0) return null
  const valueFallback = columns.includes('value')
    ? 'value'
    : (columns.find((col) => col !== 'sim_id' && col !== 'step') ?? columns[0] ?? '')
  const costFallback = columns.includes('cost_ms')
    ? 'cost_ms'
    : (columns.find((col) => col !== 'sim_id' && col !== 'step' && col !== valueFallback) ?? '')
  const primaryColumn = typeof raw.primaryColumn === 'string' && columns.includes(raw.primaryColumn) ? raw.primaryColumn : valueFallback
  const costColumn = typeof raw.costColumn === 'string' && columns.includes(raw.costColumn) ? raw.costColumn : costFallback
  const missingIndex = num(raw.missingIndex, -1)
  const outlierIndex = num(raw.outlierIndex, -1)
  const indexList = (value: unknown, fallback: number): number[] => {
    const parsed = Array.isArray(value)
      ? value.map((item) => Math.trunc(num(item, -1))).filter((item) => item >= 0)
      : []
    const unique = [...new Set(parsed)].sort((a, b) => a - b)
    if (unique.length > 0) return unique
    return fallback >= 0 ? [Math.trunc(fallback)] : []
  }
  const missingIndices = indexList(raw.missingIndices, missingIndex)
  const outlierIndices = indexList(raw.outlierIndices, outlierIndex)
  const rawValidCount = num(raw.validCount, -1)
  const validCount = rawValidCount >= 0
    ? Math.max(0, Math.trunc(rawValidCount))
    : Math.max(0, rows.length - missingIndices.length - outlierIndices.length)
  return {
    source: String(raw.source ?? '—'),
    sha256: String(raw.sha256 ?? ''),
    bytes: num(raw.bytes),
    columns,
    rows,
    rowsCount: num(raw.rowsCount, rows.length),
    missingIndex: missingIndices[0] ?? -1,
    outlierIndex: outlierIndices[0] ?? -1,
    missingIndices,
    outlierIndices,
    validCount,
    note: String(raw.note ?? ''),
    primaryColumn,
    costColumn,
  }
}

export function seriesLabels(snap: FloatingSnapshot | null): string[] {
  const series = sampleSeries(snap)
  if (!series) return []
  const sim = series.columns.indexOf('sim_id')
  const step = series.columns.indexOf('step')
  return series.rows.map((row, i) => {
    if (sim >= 0 && step >= 0) return `${String(row[sim] ?? `#${i + 1}`)}·${String(row[step] ?? '')}`
    if (sim >= 0) return String(row[sim] ?? `#${i + 1}`)
    if (step >= 0) return `step ${String(row[step] ?? '')}`
    return `#${i + 1}`
  })
}

// --- cell composition (donut / pie) ----------------------------------------

export interface CellSlice {
  readonly key: 'clean' | 'filled' | 'clipped'
  readonly label: string
  readonly count: number
  readonly ratio: number
  readonly tone: Tone
}

export interface CellComposition {
  readonly total: number
  readonly rows: number
  readonly columns: number
  readonly clean: number
  readonly filled: number
  readonly clipped: number
  readonly missing: number
  readonly droppedRows: number
  readonly slices: CellSlice[]
}

export function cellComposition(snap: FloatingSnapshot | null): CellComposition | null {
  if (!snap) return null
  const live = rec(snap.live)
  const cleaning = rec(live.cleaning)
  const columns = arr<AnyRec>(live.columns).length
  const rows = num(cleaning.rowsIn, num(live.rows))
  const total = rows * columns
  if (total <= 0 || columns <= 0) return null
  const missing = num(cleaning.missingCells)
  const pending = cleaning.pending === true && num(cleaning.filled) === 0
  const filled = num(cleaning.filled)
  const clipped = num(cleaning.clipped)
  const clean = Math.max(0, total - missing - clipped)
  const filledCount = pending ? missing : filled
  const slices: CellSlice[] = [
    { key: 'clean', label: '正常值', count: clean, ratio: clean / total, tone: 'emerald' },
    { key: 'filled', label: pending ? '缺失（待确认清洗）' : '缺失 → 填充', count: filledCount, ratio: filledCount / total, tone: 'blue' },
    { key: 'clipped', label: pending ? '异常候选（待清洗）' : '异常 → 截断', count: clipped, ratio: clipped / total, tone: 'amber' },
  ]
  return { total, rows, columns, clean, filled, clipped, missing, droppedRows: num(cleaning.rowsDropped), slices }
}

export function donutSvg(
  slices: readonly CellSlice[],
  opts: { size?: number; thickness?: number; center?: string; centerSub?: string } = {},
): string {
  const size = opts.size ?? 118
  const thickness = opts.thickness ?? 14
  const r = (size - thickness) / 2 - 2
  const cx = size / 2
  const c = 2 * Math.PI * r
  const total = slices.reduce((sum, s) => sum + Math.max(0, s.count), 0)
  if (total <= 0) return ''
  let offset = 0
  const segs = slices.filter((s) => s.count > 0).map((s) => {
    const frac = s.count / total
    const len = frac * c
    const visible = Math.max(0.8, len - 1.6)
    const dash = `${visible.toFixed(2)} ${(c - visible).toFixed(2)}`
    const seg = `<circle class="dn-seg t-${s.tone}" cx="${cx}" cy="${cx}" r="${r.toFixed(2)}" fill="none" stroke-width="${thickness}" stroke-dasharray="${dash}" stroke-dashoffset="${(-offset).toFixed(2)}" transform="rotate(-90 ${cx} ${cx})"><title>${esc(s.label)} ${fmtInt(s.count)} 格 · ${fmtPct(frac, 1)}</title></circle>`
    offset += len
    return seg
  }).join('')
  return `<svg class="chart-svg donut" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" role="img" aria-label="单元格构成扇形图">`
    + `<circle class="dn-track" cx="${cx}" cy="${cx}" r="${r.toFixed(2)}" fill="none" stroke-width="${thickness}"/>${segs}`
    + `<text class="dn-big" x="${cx}" y="${cx - 1}" text-anchor="middle">${esc(opts.center ?? fmtInt(total))}</text>`
    + `<text class="dn-sub" x="${cx}" y="${cx + 12}" text-anchor="middle">${esc(opts.centerSub ?? '单元格')}</text></svg>`
}

// --- squarified treemap ----------------------------------------------------

export interface TreemapRect { key: string; x: number; y: number; w: number; h: number }

function worstRatio(row: readonly number[], side: number): number {
  let sum = 0
  let max = 0
  let min = Infinity
  for (const v of row) { sum += v; if (v > max) max = v; if (v < min) min = v }
  if (sum <= 0 || side <= 0) return Infinity
  return Math.max((side * side * max) / (sum * sum), (sum * sum) / (side * side * min))
}

/** Squarified treemap: positive values → packed rects inside (x, y, w, h). */
export function squarify(values: readonly number[], x: number, y: number, w: number, h: number): TreemapRect[] {
  const items = values.map((v, i) => ({ i, v: Math.max(0, v) })).filter((it) => it.v > 0)
  const out: TreemapRect[] = []
  if (items.length === 0 || w <= 0 || h <= 0) return out
  const total = items.reduce((sum, it) => sum + it.v, 0)
  const areaScale = (w * h) / total
  const sized = items.map((it) => ({ i: it.i, area: it.v * areaScale }))
  let rx = x
  let ry = y
  let rw = w
  let rh = h
  let pos = 0
  while (pos < sized.length) {
    const vertical = rw >= rh
    const side = vertical ? rh : rw
    const row = [sized[pos]]
    let best = worstRatio([row[0].area], side)
    let next = pos + 1
    while (next < sized.length) {
      const candidate = [...row.map((r) => r.area), sized[next].area]
      const ratio = worstRatio(candidate, side)
      if (ratio > best) break
      row.push(sized[next])
      best = ratio
      next += 1
    }
    const rowArea = row.reduce((sum, r) => sum + r.area, 0)
    if (vertical) {
      const stripW = rw > 0 && rh > 0 ? rowArea / rh : 0
      let cy = ry
      for (const r of row) {
        const cellH = stripW > 0 ? r.area / stripW : 0
        out.push({ key: String(r.i), x: rx, y: cy, w: stripW, h: cellH })
        cy += cellH
      }
      rx += stripW
      rw -= stripW
    } else {
      const stripH = rw > 0 && rh > 0 ? rowArea / rw : 0
      let cx = rx
      for (const r of row) {
        const cellW = stripH > 0 ? r.area / stripH : 0
        out.push({ key: String(r.i), x: cx, y: ry, w: cellW, h: stripH })
        cx += cellW
      }
      ry += stripH
      rh -= stripH
    }
    pos = next
  }
  return out
}

export interface TreemapCell { key: 'normal' | 'filled' | 'clipped'; count: number; label: string; x: number; y: number; w: number; h: number; tone: Tone }
export interface TreemapGroup { name: string; type: string; tone: Tone; x: number; y: number; w: number; h: number; total: number; cells: TreemapCell[] }
export interface TreemapModel { width: number; height: number; groups: TreemapGroup[] }

const COLUMN_TONE: Record<string, Tone> = { numeric: 'blue', categorical: 'pink', datetime: 'cyan', boolean: 'amber', text: 'emerald' }

export function columnTreemap(snap: FloatingSnapshot | null, opts: { width?: number; height?: number } = {}): TreemapModel | null {
  if (!snap) return null
  const live = rec(snap.live)
  const cleaning = rec(live.cleaning)
  const cols = arr<AnyRec>(live.columns)
  const rows = num(cleaning.rowsIn, num(live.rows))
  const width = opts.width ?? 320
  const height = opts.height ?? 168
  if (cols.length === 0 || rows <= 0) return null
  const pending = cleaning.pending === true
  const outer = squarify(cols.map(() => rows), 0, 0, width, height)
  const groups: TreemapGroup[] = []
  for (const rect of outer) {
    const column = cols[Number(rect.key)]
    if (!column) continue
    const name = String(column.name ?? '—')
    const type = String(column.type ?? 'unknown')
    const filled = pending ? Math.min(rows, Math.round(num(column.missingRatio) * rows)) : num(column.filled)
    const clipped = num(column.clipped)
    const normal = Math.max(0, rows - filled - clipped)
    const rawParts: Array<{ key: TreemapCell['key']; count: number; label: string; tone: Tone }> = [
      { key: 'normal', count: normal, label: '正常', tone: 'emerald' },
      { key: 'filled', count: filled, label: pending ? '缺失（待清洗）' : '缺失→填充', tone: 'blue' },
      { key: 'clipped', count: clipped, label: '异常→截断', tone: 'amber' },
    ]
    const parts = rawParts.filter((p) => p.count > 0)
    const pad = 1.5
    const inner = squarify(parts.map((p) => p.count), rect.x + pad, rect.y + pad, Math.max(0, rect.w - pad * 2), Math.max(0, rect.h - pad * 2))
    const cells: TreemapCell[] = []
    for (const r of inner) {
      const part = parts[Number(r.key)]
      if (!part) continue
      cells.push({ key: part.key, count: part.count, label: part.label, x: r.x, y: r.y, w: r.w, h: r.h, tone: part.tone })
    }
    groups.push({ name, type, tone: COLUMN_TONE[type] ?? 'violet', x: rect.x, y: rect.y, w: rect.w, h: rect.h, total: rows, cells })
  }
  return { width, height, groups }
}

export function treemapSvg(model: TreemapModel): string {
  const { width, height, groups } = model
  const body = groups.map((g) => {
    const cells = g.cells.map((c) => `<rect class="tm-cell t-${c.tone}" x="${c.x.toFixed(1)}" y="${c.y.toFixed(1)}" width="${Math.max(0, c.w).toFixed(1)}" height="${Math.max(0, c.h).toFixed(1)}" rx="4"><title>${esc(g.name)} · ${esc(c.label)} ${fmtInt(c.count)} 格</title></rect>`).join('')
    const showLabel = g.w >= 56 && g.h >= 34
    const label = showLabel
      ? `<text class="tm-name" x="${(g.x + 6).toFixed(1)}" y="${(g.y + 14).toFixed(1)}">${esc(g.name)}</text><text class="tm-sub" x="${(g.x + 6).toFixed(1)}" y="${(g.y + 25).toFixed(1)}">${fmtInt(g.total)} 行 · ${esc(g.type)}</text>`
      : ''
    return `<g class="tm-group t-${g.tone}" data-act="item" data-item-id="column:${esc(g.name)}" role="button" tabindex="0"><title>${esc(g.name)} · ${esc(g.type)} · ${fmtInt(g.total)} 格（点击固定详情）</title><rect class="tm-outer" x="${g.x.toFixed(1)}" y="${g.y.toFixed(1)}" width="${g.w.toFixed(1)}" height="${g.h.toFixed(1)}" rx="6"/>${cells}${label}</g>`
  }).join('')
  return `<svg class="chart-svg treemap" viewBox="0 0 ${width} ${height}" role="img" aria-label="列 × 质量树状图">${body}</svg>`
}

// --- line chart (multi series, thresholds, markers) ------------------------

export interface LineSeriesDef { values: ReadonlyArray<number | null>; tone: Tone; label?: string; area?: boolean; dotted?: boolean }
export interface LineMarker { index: number; kind: 'missing' | 'outlier' | 'fail' | 'warn' | 'ok'; label?: string }
export interface LineThreshold { value: number; tone: Tone; label: string }

export interface LineChartOptions {
  width: number
  height: number
  series: ReadonlyArray<LineSeriesDef>
  yMin?: number
  yMax?: number
  yTicks?: number[]
  xLabels?: ReadonlyArray<string>
  xStride?: number
  thresholds?: ReadonlyArray<LineThreshold>
  /** Shaded reference band around a centre value (e.g. mean ± σ). */
  band?: { center: number; radius: number; tone: Tone }
  markers?: ReadonlyArray<LineMarker>
  /** Annotate the highest / lowest finite point of the first series. */
  extremeLabels?: boolean
  /** Annotate the last finite value of the first series. */
  endLabel?: boolean
  ariaLabel?: string
}

let lineChartSeq = 0

function lnTick(v: number, span: number): string {
  if (Math.abs(v - Math.round(v)) < 1e-6 && span >= 3) return v.toFixed(0)
  if (span >= 50) return v.toFixed(0)
  if (span >= 5) return v.toFixed(1)
  if (span >= 0.5) return v.toFixed(2)
  return v.toFixed(3)
}

export function lineChartSvg(opts: LineChartOptions): string {
  const { width, height, series } = opts
  const padL = 30
  const padR = 10
  const padT = 14
  const padB = 16
  const innerW = Math.max(1, width - padL - padR)
  const innerH = Math.max(1, height - padT - padB)
  const finite = series.flatMap((s) => s.values.filter((v): v is number => typeof v === 'number' && Number.isFinite(v)))
  if (finite.length === 0 || series.length === 0) return ''
  let lo = opts.yMin ?? Math.min(...finite)
  let hi = opts.yMax ?? Math.max(...finite)
  if (opts.band) {
    lo = Math.min(lo, opts.band.center - opts.band.radius)
    hi = Math.max(hi, opts.band.center + opts.band.radius)
  }
  if (hi - lo < 1e-9) { hi += 1; lo -= 1 }
  const span = hi - lo
  const n = Math.max(...series.map((s) => s.values.length))
  const xAt = (i: number): number => padL + (n <= 1 ? innerW / 2 : (i / (n - 1)) * innerW)
  const yAt = (v: number): number => padT + (1 - (v - lo) / span) * innerH
  const out: string[] = []
  const late: string[] = []
  const defs: string[] = []
  const ticks = opts.yTicks && opts.yTicks.length > 0 ? opts.yTicks : [lo, lo + span / 2, hi]
  if (opts.band && opts.band.radius > 0) {
    const top = yAt(opts.band.center + opts.band.radius)
    const bottom = yAt(opts.band.center - opts.band.radius)
    out.push(`<rect class="ln-band t-${opts.band.tone}" x="${padL}" y="${top.toFixed(1)}" width="${innerW}" height="${Math.max(0, bottom - top).toFixed(1)}" rx="3"><title>${esc(`均值带 ±σ：${fmtNum(opts.band.center - opts.band.radius)} – ${fmtNum(opts.band.center + opts.band.radius)}`)}</title></rect>`)
  }
  out.push('<g class="ln-grid-g">')
  for (const tick of ticks) {
    if (tick < lo - 1e-9 || tick > hi + 1e-9) continue
    const y = yAt(tick)
    out.push(`<line class="ln-grid" x1="${padL}" y1="${y.toFixed(1)}" x2="${width - padR}" y2="${y.toFixed(1)}"/>`)
    out.push(`<text class="ln-tick" x="${padL - 4}" y="${(y + 3).toFixed(1)}" text-anchor="end">${lnTick(tick, span)}</text>`)
  }
  out.push('</g>')
  for (const t of opts.thresholds ?? []) {
    if (t.value < lo || t.value > hi) continue
    const y = yAt(t.value)
    out.push(`<line class="ln-thr t-${t.tone}" x1="${padL}" y1="${y.toFixed(1)}" x2="${width - padR}" y2="${y.toFixed(1)}"/>`)
    // label stays above the data layer so the series never strikes it through
    const labelW = 10 + [...t.label].reduce((s, ch) => s + (/[\u2e80-\u9fff\uff00-\uffef]/.test(ch) ? 9.2 : 5.4), 0)
    late.push(`<rect class="ln-thr-bg" x="${padL + 1}" y="${(y - 14.5).toFixed(1)}" width="${labelW.toFixed(1)}" height="12" rx="3"/><text class="ln-thr-t t-${t.tone}" x="${padL + 4}" y="${(y - 4.5).toFixed(1)}" text-anchor="start">${esc(t.label)}</text>`)
  }
  const baseY = padT + innerH
  for (const s of series) {
    const pts = s.values.map((v, i) => (typeof v === 'number' && Number.isFinite(v) ? { i, x: xAt(i), y: yAt(v), v } : null))
    const segs: Array<Array<{ i: number; x: number; y: number; v: number }>> = []
    let cur: Array<{ i: number; x: number; y: number; v: number }> = []
    for (const p of pts) {
      if (p) cur.push(p)
      else if (cur.length > 0) { segs.push(cur); cur = [] }
    }
    if (cur.length > 0) segs.push(cur)
    let gradId = ''
    if (s.area) {
      gradId = `ln-g${++lineChartSeq}`
      defs.push(`<linearGradient id="${gradId}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:var(--c-${s.tone});stop-opacity:.5"/><stop offset=".7" style="stop-color:var(--c-${s.tone});stop-opacity:.12"/><stop offset="1" style="stop-color:var(--c-${s.tone});stop-opacity:0"/></linearGradient>`)
    }
    for (const seg of segs) {
      const line = seg.map((p, k) => `${k === 0 ? 'M' : 'L'}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ')
      if (s.area && seg.length > 1 && gradId) {
        const area = `${line} L${seg[seg.length - 1].x.toFixed(1)} ${baseY.toFixed(1)} L${seg[0].x.toFixed(1)} ${baseY.toFixed(1)} Z`
        out.push(`<path class="ln-area-g" d="${area}" fill="url(#${gradId})"/>`)
      }
      out.push(`<path class="ln-line t-${s.tone}${s.dotted ? ' is-dotted' : ''}" d="${line}" fill="none"/>`)
    }
    for (let k = 0; k < pts.length; k += 1) {
      const p = pts[k]
      if (!p) continue
      const atMarker = (opts.markers ?? []).some((m) => m.index === p.i && m.kind !== 'missing')
      const r = atMarker ? 2.5 : 2.2
      out.push(`<circle class="ln-dot t-${s.tone}" cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${r}"><title>${esc(`${s.label ?? ''} ${opts.xLabels?.[p.i] ?? `#${p.i + 1}`}: ${fmtNum(p.v, 3)}`)}</title></circle>`)
    }
  }
  for (const m of opts.markers ?? []) {
    const x = xAt(m.index)
    if (m.kind === 'missing') {
      const y = padT + innerH - 5
      out.push(`<line class="ln-mk-missing" x1="${x.toFixed(1)}" y1="${padT}" x2="${x.toFixed(1)}" y2="${(padT + innerH).toFixed(1)}"/><circle class="ln-mk-ring" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3.2"><title>${esc(m.label ?? '缺失')}</title></circle><text class="ln-mk-t" x="${x.toFixed(1)}" y="${(padT - 1).toFixed(1)}" text-anchor="middle">${esc(m.label ?? '缺失')}</text>`)
    } else if (m.kind === 'outlier') {
      const y = padT + 2
      out.push(`<path class="ln-mk-outlier" d="M${x.toFixed(1)} ${(y + 7).toFixed(1)} L${(x - 4.2).toFixed(1)} ${y.toFixed(1)} L${(x + 4.2).toFixed(1)} ${y.toFixed(1)} Z"><title>${esc(m.label ?? '异常')}</title></path><text class="ln-mk-t t-amber" x="${x.toFixed(1)}" y="${(y + 19).toFixed(1)}" text-anchor="middle">${esc(m.label ?? '异常')}</text>`)
    } else {
      const v = series[0]?.values[m.index]
      if (typeof v === 'number' && Number.isFinite(v)) {
        out.push(`<circle class="ln-mk-${m.kind}" cx="${x.toFixed(1)}" cy="${yAt(v).toFixed(1)}" r="3.6"><title>${esc(m.label ?? m.kind)}</title></circle>`)
      }
    }
  }
  const firstPts = series[0].values
    .map((v, i) => (typeof v === 'number' && Number.isFinite(v) ? { i, x: xAt(i), y: yAt(v), v } : null))
    .filter((p): p is { i: number; x: number; y: number; v: number } => p !== null)
  if (firstPts.length > 0) {
    const tone0 = series[0].tone
    const nearMarker = (index: number): boolean => (opts.markers ?? []).some((m) => m.kind !== 'missing' && Math.abs(m.index - index) <= 2)
    if (opts.extremeLabels) {
      let maxP = firstPts[0]
      let minP = firstPts[0]
      for (const p of firstPts) {
        if (p.v > maxP.v) maxP = p
        if (p.v < minP.v) minP = p
      }
      const fmtv = (v: number): string => fmtNum(v, span >= 20 ? 0 : 2)
      if (maxP.i !== minP.i) {
        if (!nearMarker(maxP.i)) {
          const maxTy = maxP.y - padT < 13 ? maxP.y + 12 : maxP.y - 6
          out.push(`<text class="ln-peak t-${tone0}" x="${maxP.x.toFixed(1)}" y="${maxTy.toFixed(1)}" text-anchor="middle">高 ${fmtv(maxP.v)}</text>`)
        }
        if (!nearMarker(minP.i)) {
          const minTy = minP.y > padT + innerH - 13 ? minP.y - 7 : minP.y + 13
          out.push(`<text class="ln-peak t-${tone0}" x="${minP.x.toFixed(1)}" y="${minTy.toFixed(1)}" text-anchor="middle">低 ${fmtv(minP.v)}</text>`)
        }
      }
    }
    if (opts.endLabel) {
      const last = firstPts[firstPts.length - 1]
      const anchor = last.x > width - padR - 32 ? 'end' : 'middle'
      const endTy = last.y - padT < 13 ? last.y + 12 : last.y - 6
      out.push(`<text class="ln-end t-${tone0}" x="${last.x.toFixed(1)}" y="${endTy.toFixed(1)}" text-anchor="${anchor}">末值 ${fmtNum(last.v, 2)}</text>`)
    }
  }
  const labels = opts.xLabels ?? []
  if (labels.length > 0) {
    const stride = opts.xStride && opts.xStride > 0 ? opts.xStride : Math.max(1, Math.ceil(n / 7))
    for (let i = 0; i < n; i += stride) {
      const text = labels[i]
      if (!text) continue
      const x = xAt(i)
      out.push(`<line class="ln-xtick" x1="${x.toFixed(1)}" y1="${baseY.toFixed(1)}" x2="${x.toFixed(1)}" y2="${(baseY + 3).toFixed(1)}"/>`)
      out.push(`<text class="ln-xl" x="${x.toFixed(1)}" y="${(height - 3).toFixed(1)}" text-anchor="middle">${esc(text)}</text>`)
    }
  }
  const defsHtml = defs.length > 0 ? `<defs>${defs.join('')}</defs>` : ''
  return `<svg class="chart-svg linechart" viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(opts.ariaLabel ?? '折线图')}">${defsHtml}${out.join('')}${late.join('')}</svg>`
}

// --- bubble chart (numeric columns: mean ± σ, min–max whiskers) -----------

export interface BubbleMetric { name: string; mean: number; std: number; min: number; max: number; tone: Tone; itemId: string }

export function bubbleMetrics(snap: FloatingSnapshot | null): BubbleMetric[] {
  if (!snap) return []
  const metrics = rec(rec(rec(snap.live).summary).metrics)
  const tones: Tone[] = ['blue', 'emerald', 'violet', 'amber', 'pink', 'cyan']
  return Object.entries(metrics)
    .map(([name, m], i) => {
      const r = rec(m)
      return { name, mean: num(r.mean), std: num(r.std), min: num(r.min), max: num(r.max), tone: tones[i % tones.length], itemId: `clean:metric:${name}` }
    })
    .filter((m) => m.max > m.min)
}

export function bubbleChartSvg(metrics: readonly BubbleMetric[], opts: { width?: number; height?: number } = {}): string {
  if (metrics.length === 0) return ''
  const width = opts.width ?? 320
  const height = opts.height ?? 150
  const padL = 12
  const padR = 12
  const padT = 8
  const padB = 22
  const lo = Math.min(...metrics.map((m) => m.min))
  const hi = Math.max(...metrics.map((m) => m.max))
  const span = hi - lo || 1
  const innerW = width - padL - padR
  const xAt = (v: number): number => padL + ((v - lo) / span) * innerW
  const laneH = (height - padT - padB) / metrics.length
  const maxStd = Math.max(...metrics.map((m) => m.std), 1e-6)
  const out: string[] = []
  // axis
  const axisY = height - padB
  out.push(`<line class="bb-axis" x1="${padL}" y1="${axisY.toFixed(1)}" x2="${width - padR}" y2="${axisY.toFixed(1)}"/>`)
  for (const tick of [lo, lo + span / 2, hi]) {
    const x = xAt(tick)
    out.push(`<line class="bb-tickline" x1="${x.toFixed(1)}" y1="${axisY.toFixed(1)}" x2="${x.toFixed(1)}" y2="${(axisY + 4).toFixed(1)}"/><text class="ln-tick" x="${x.toFixed(1)}" y="${(axisY + 14).toFixed(1)}" text-anchor="middle">${fmtNum(tick, span >= 20 ? 0 : 1)}</text>`)
  }
  metrics.forEach((m, i) => {
    const cy = padT + laneH * (i + 0.5)
    const r = Math.max(11, Math.min(laneH * 0.34, 10 + (m.std / maxStd) * 22))
    const x = xAt(m.mean)
    const xmin = xAt(m.min)
    const xmax = xAt(m.max)
    out.push(`<g class="bb-row t-${m.tone}" data-act="item" data-item-id="${esc(m.itemId)}" role="button" tabindex="0">`
      + `<title>${esc(`${m.name} · 均值 ${m.mean} ± ${m.std} · 范围 [${m.min}, ${m.max}]（点击固定详情）`)}</title>`
      + `<line class="bb-wire" x1="${xmin.toFixed(1)}" y1="${cy.toFixed(1)}" x2="${xmax.toFixed(1)}" y2="${cy.toFixed(1)}"/>`
      + `<line class="bb-cap" x1="${xmin.toFixed(1)}" y1="${(cy - 5).toFixed(1)}" x2="${xmin.toFixed(1)}" y2="${(cy + 5).toFixed(1)}"/>`
      + `<line class="bb-cap" x1="${xmax.toFixed(1)}" y1="${(cy - 5).toFixed(1)}" x2="${xmax.toFixed(1)}" y2="${(cy + 5).toFixed(1)}"/>`
      + `<circle class="bb-bub" cx="${x.toFixed(1)}" cy="${cy.toFixed(1)}" r="${r.toFixed(1)}"/>`
      + `<circle class="bb-mean" cx="${x.toFixed(1)}" cy="${cy.toFixed(1)}" r="2.4"/>`
      + `<text class="bb-name" x="${x.toFixed(1)}" y="${(cy - r - 3).toFixed(1)}" text-anchor="middle">${esc(m.name)}</text>`
      + `<text class="bb-val" x="${x.toFixed(1)}" y="${(cy + r + 9).toFixed(1)}" text-anchor="middle">x̄ ${m.mean.toFixed(3)} ± ${m.std.toFixed(3)}</text>`
      + '</g>')
  })
  return `<svg class="chart-svg bubble" viewBox="0 0 ${width} ${height}" role="img" aria-label="数值列分布圆圈图">${out.join('')}</svg>`
}

// --- comparison rows (real benchmarks: baseline / previous vs current) -----

export interface CompareRow {
  readonly key: string
  readonly label: string
  readonly before: number
  readonly after: number
  readonly beforeText: string
  readonly afterText: string
  readonly beforeLabel: string
  readonly afterLabel: string
  readonly deltaPct: number
  readonly deltaText: string
  readonly good: boolean
  readonly neutral?: boolean
  readonly tone: Tone
  readonly itemId: string
}

export function compareRows(snap: FloatingSnapshot | null): CompareRow[] {
  if (!snap) return []
  const p = rec(snap.performance)
  const rows: CompareRow[] = []
  const push = (row: { key: string; label: string; before: number; after: number; beforeText: string; afterText: string; beforeLabel: string; afterLabel: string; lowerIsBetter?: boolean; neutral?: boolean; tone: Tone; itemId: string }): void => {
    const { lowerIsBetter = true, neutral = false, ...rest } = row
    if (neutral) {
      // Different surface (e.g. v0.3.3 in-tab panel vs v0.3.4 floating window): showing a
      // percentage would be misleading, so the row keeps both real values and says so.
      rows.push({ ...rest, deltaPct: 0, deltaText: '新表面', good: true, neutral: true })
      return
    }
    const pct = rest.before !== 0 ? ((rest.after - rest.before) / Math.abs(rest.before)) * 100 : 0
    const good = lowerIsBetter ? rest.after <= rest.before : rest.after >= rest.before
    rows.push({ ...rest, deltaPct: pct, deltaText: `${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%`, good })
  }
  const latency = rec(p.latency)
  if (num(latency.baselineMean) > 0 && num(latency.pluginWarmMean) > 0) {
    push({ key: 'latency', label: '调用延迟（热）', before: num(latency.baselineMean), after: num(latency.pluginWarmMean), beforeText: fmtMs(latency.baselineMean), afterText: fmtMs(latency.pluginWarmMean), beforeLabel: 'CLI', afterLabel: '插件', tone: 'violet', itemId: 'perf:latency' })
  }
  const load = rec(p.load)
  const prev = rec(p.loadPrevious)
  const prevVer = `v${String(prev.version ?? 'prev')}`
  if (num(prev.importMs) > 0 && num(load.importMs) > 0) {
    push({ key: 'import', label: '加载 import', before: num(prev.importMs), after: num(load.importMs), beforeText: fmtMs(prev.importMs, 1), afterText: fmtMs(load.importMs, 1), beforeLabel: prevVer, afterLabel: '当前', tone: 'cyan', itemId: 'perf:load' })
  }
  if (num(prev.heapImportMB) > 0 && num(load.heapImportMB) > 0) {
    push({ key: 'heap', label: '堆增 heap', before: num(prev.heapImportMB), after: num(load.heapImportMB), beforeText: fmtMb(prev.heapImportMB), afterText: fmtMb(load.heapImportMB), beforeLabel: prevVer, afterLabel: '当前', tone: 'teal', itemId: 'perf:load' })
  }
  const size = rec(p.size)
  if (num(size.previousTarballBytes) > 0 && num(size.tarballBytes) > 0) {
    push({ key: 'tarball', label: 'Tarball 包体', before: num(size.previousTarballBytes), after: num(size.tarballBytes), beforeText: fmtBytes(size.previousTarballBytes), afterText: fmtBytes(size.tarballBytes), beforeLabel: `v${String(size.previousVersion ?? 'prev')}`, afterLabel: '当前', tone: 'amber', itemId: 'perf:size' })
  }
  const inter = rec(p.interaction)
  const before = rec(inter.before)
  const after = rec(inter.after)
  const surfaceChanged = typeof before.surface === 'string' && typeof after.surface === 'string' && before.surface !== after.surface
  if (num(before.openMs) > 0 && num(after.openMs) > 0) {
    push({ key: 'openMs', label: '面板打开', before: num(before.openMs), after: num(after.openMs), beforeText: fmtMs(before.openMs), afterText: fmtMs(after.openMs, 0), beforeLabel: `v${String(before.version ?? 'prev')}`, afterLabel: `v${String(after.version ?? 'cur')}`, neutral: surfaceChanged, tone: 'pink', itemId: 'perf:interaction' })
  }
  if (num(before.domNodes) > 0 && num(after.domNodes) > 0) {
    push({ key: 'domNodes', label: 'DOM 节点', before: num(before.domNodes), after: num(after.domNodes), beforeText: fmtInt(before.domNodes), afterText: fmtInt(after.domNodes), beforeLabel: `v${String(before.version ?? 'prev')}`, afterLabel: `v${String(after.version ?? 'cur')}`, neutral: surfaceChanged, tone: 'indigo', itemId: 'perf:interaction' })
  }
  return rows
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
let derivedDeleteDialog: { open: boolean; paths: string[]; names: string[]; busy: boolean; error: string | null } = {
  open: false,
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
let presetDialog: { mode: 'rename' | 'export' | 'import' | null; title: string; value: string; error: string | null; busy: boolean } = {
  mode: null, title: '', value: '', error: null, busy: false,
}
let sourceSwitchDialog: { open: boolean; path: string; latest: boolean; name: string; busy: boolean } = {
  open: false, path: '', latest: false, name: '', busy: false,
}
let chartZoom: Record<string, number> = {}
let chartDragged = false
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

function flash(text: string): void {
  state.flash = text
  state.flashUntil = Date.now() + 1800
  renderStatusbar()
  toast(text, 'info')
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
  const version = String(snap?.floating.version ?? snap?.pluginVersion ?? '0.3.26')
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
  const baselineNA = drift.baselineApplicable === false
  const pending = rec(rec(snap.live).cleaning).pending === true
  const baselineReady = !baselineNA && pending
  const baselineStatus = String(drift.baselineStatus ?? '')
  const baselineLabel = baselineStatus === 'missing' ? '无基线' : baselineStatus === 'stale' ? '基线过期' : '跨数据集'
  const baselineSaved = cleaningState?.baseline?.applicable === true
  const baselineSavedSinceRun = baselineNA && baselineSaved
  const contract = rec(rec(snap.live).contract)
  const baselineSource = String(drift.baselineSource ?? cleaningState?.baseline?.source ?? '—')
  const baselineRows = drift.baselineRows === null || drift.baselineRows === undefined
    ? (cleaningState?.baseline?.rows ?? null)
    : drift.baselineRows
  const contractLine = baselineNA
    ? baselineSavedSinceRun
      ? `当前数据基线已保存（${esc(baselineSource)}，${baselineRows === null ? '—' : fmtInt(baselineRows)} 行）；最近一次清洗结果尚未按新基线复验，请再次点击「确认并清洗」获得 PASS/FAIL（不会自动清洗）`
      : `${baselineLabel} / 需重建 baseline：${esc(String(drift.message ?? '当前数据源与已有基线不是同一数据集，已跳过旧基线漂移比对（不误报 FAIL）'))}`
    : baselineReady
      ? `当前数据基线已保存（${esc(baselineSource)}，${baselineRows === null ? '—' : fmtInt(baselineRows)} 行）· 确认清洗后按基线校验并给出 PASS/FAIL（不自动修改数据）`
      : `契约基线：${esc(shortHash(contract.sha256, 18))} · 只读校验，不自动修改数据`
  const baselineBusy = cleaningBaselineBusy || cleaningBusy || cleaningState?.running === true
  const baselineCanRebuild = Boolean(cleaningState?.baselineCanRebuild) && !baselineBusy
  const lastRunNeedsRecheck = cleaningState?.lastRunNeedsRecheck === true
  const recheckAction = lastRunNeedsRecheck && !baselineBusy
    ? `<button type="button" class="btn-baseline btn-recheck" data-act="baseline-recheck" title="按已保存的当前数据基线重新确认清洗并给出 PASS/FAIL（不会修改原始文件）">重新校验门禁</button>`
    : ''
  const baselineAction = `<div class="baseline-actions">
      <button type="button" class="btn-baseline" data-act="baseline-rebuild" ${baselineCanRebuild ? '' : 'disabled'} title="为当前绑定数据生成只读 baseline contract（写入插件派生目录，不修改原始文件，不自动清洗）">${cleaningBaselineBusy ? '正在生成基线…' : '重建/保存当前基线'}</button>
      ${recheckAction}
      <span class="baseline-state">${baselineReady || (baselineSaved && !baselineNA) ? (lastRunNeedsRecheck ? '基线已保存 · 待重新校验' : '基线已就绪') : baselineSavedSinceRun ? '基线已保存 · 待重新确认' : (cleaningState?.baselineManaged ? '已保存当前数据基线' : '当前为 ' + baselineLabel)}</span>
    </div>`
  return `<div class="gates-layout">
    <div class="gates">${gateItem('schema', String(gates.schema ?? '—'))}${gateItem('quality', String(gates.quality ?? '—'))}${gateItem('drift', String(gates.drift ?? '—'))}${gateItem('overall', String(gates.overall ?? '—'))}</div>
    <div class="drift-line"><div class="drift-ring">${ringSvg(pass, 56, 6, baselineNA ? 'info' : (num(drift.failed) > 0 ? 'fail' : 'ok'))}</div>
      <div class="drift-facts">
        <div class="fact"><b>${baselineNA ? (baselineSavedSinceRun ? '待复验' : '—') : baselineReady ? '—' : `${fmtInt(drift.passed)}/${fmtInt(drift.checked)}`}</b><span>${baselineNA ? baselineLabel : baselineReady ? '待判定' : '列通过'}</span></div>
        <div class="fact"><b>${drift.maxPsi === null || drift.maxPsi === undefined || baselineReady ? '—' : num(drift.maxPsi).toFixed(3)}</b><span>max PSI</span></div>
        <div class="fact"><b>${baselineNA ? (baselineSavedSinceRun ? '已保存' : '需重建') : baselineReady ? '基线就绪' : `${fmtInt(drift.warned)} / ${fmtInt(drift.failed)}`}</b><span>${baselineNA ? 'baseline' : baselineReady ? '待清洗' : '告警/失败'}</span></div>
      </div>
    </div>
    <div class="baseline-panel" data-role="gate-baseline-panel">
      <div class="baseline-head"><b>漂移基线</b><span class="baseline-pill">${baselineNA ? (baselineSavedSinceRun ? '已保存 · 待复验' : baselineLabel) : baselineReady ? '基线已就绪' : '只读校验'}</span></div>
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

/** 0.3.26: chart actions (zoom / drag-to-pan / export PNG or CSV) without touching visuals at 100%. */
function chartTools(id: string, label: string, opts: { zoom?: boolean; csv?: boolean } = {}): string {
  const zoom = opts.zoom !== false
  const csv = opts.csv !== false
  const z = chartZoom[id] ?? 1
  return `<div class="chart-tools" data-role="chart-tools">
    ${zoom ? `<div class="chart-zoom-group">
      <button type="button" class="chart-tool" data-act="chart-act" data-chart-act="zoom-out" data-chart-id="${esc(id)}" title="缩小图表" aria-label="缩小${esc(label)}">−</button>
      <button type="button" class="chart-zoom-read" data-act="chart-act" data-chart-act="zoom-reset" data-chart-id="${esc(id)}" title="重置缩放（点击恢复 100%）">${Math.round(z * 100)}%</button>
      <button type="button" class="chart-tool" data-act="chart-act" data-chart-act="zoom-in" data-chart-id="${esc(id)}" title="放大图表（可拖拽平移）" aria-label="放大${esc(label)}">＋</button>
    </div>` : ''}
    <div class="chart-export-group">
      <button type="button" class="chart-tool chart-tool-text" data-act="chart-act" data-chart-act="export-png" data-chart-id="${esc(id)}" title="导出图表为 PNG 图片">PNG</button>
      ${csv ? `<button type="button" class="chart-tool chart-tool-text" data-act="chart-act" data-chart-act="export-csv" data-chart-id="${esc(id)}" title="导出图表数据为 CSV">CSV</button>` : ''}
    </div>
  </div>`
}

function chartShell(
  id: string,
  label: string,
  inner: string,
  options: { itemId?: string; zoom?: boolean; csv?: boolean; className?: string } = {},
): string {
  const z = chartZoom[id] ?? 1
  const itemAttrs = options.itemId
    ? ` data-act="item" data-item-id="${esc(options.itemId)}" role="button" tabindex="0" title="点击固定 · ${esc(label)}"`
    : ''
  return `<div class="chart-shell${z > 1 ? ' is-zoomed' : ''}${options.className ? ` ${options.className}` : ''}" data-chart-shell="${esc(id)}">
    ${chartTools(id, label, options)}
    <div class="chart-viewport${options.itemId ? ' chart-pannable' : ''}" data-chart-viewport="${esc(id)}"${itemAttrs}>
      <div class="chart-zoom-inner" data-chart-zoom="${esc(id)}" style="width:${Math.round(z * 100)}%">${inner}</div>
    </div>
  </div>`
}

export function chartCsvRows(snap: FloatingSnapshot, chartId: string): string[][] {
  const live = rec(snap.live)
  if (chartId === 'cells:composition') {
    const comp = cellComposition(snap)
    if (!comp) return []
    return [['label', 'count', 'ratio'], ...comp.slices.map((s) => [s.label, String(s.count), s.ratio.toFixed(6)])]
  }
  if (chartId === 'treemap') {
    const columns = arr<AnyRec>(live.columns)
    return [['name', 'type', 'count', 'missingRatio', 'psi', 'filled', 'clipped'], ...columns.map((c) => [
      String(c.name ?? ''), String(c.type ?? ''), String(num(c.count)), num(c.missingRatio).toFixed(6),
      c.psi === null || c.psi === undefined ? '' : num(c.psi).toFixed(6), String(num(c.filled)), String(num(c.clipped)),
    ])]
  }
  if (chartId === 'bubble') {
    const metrics = bubbleMetrics(snap)
    return [['metric', 'min', 'max', 'mean', 'std'], ...metrics.map((m) => [m.name, String(m.min), String(m.max), String(m.mean), String(m.std)])]
  }
  if (chartId === 'series:value' || chartId === 'series:cost') {
    const series = sampleSeries(snap)
    if (!series) return []
    const colName = chartId === 'series:value' ? (series.primaryColumn || 'value') : (series.costColumn || '')
    const idx = series.columns.indexOf(colName)
    if (idx < 0) return []
    const header = ['row', ...series.columns]
    const rows = series.rows.map((row, i) => [String(i + 1), ...row.map((v) => (v === null || v === undefined ? '' : String(v)))])
    return [header, ...rows]
  }
  if (chartId.startsWith('bench:')) {
    const rows = arr<AnyRec>(rec(rec(snap.benchmark).quality).rows)
    if (chartId === 'bench:accuracy') {
      return [['id', 'scenario', 'accuracy', 'f1'], ...rows.map((r) => [String(r.id ?? ''), String(r.scenario ?? ''), String(r.accuracy ?? ''), r.f1 === null || r.f1 === undefined ? '' : String(r.f1)])]
    }
    const cols = arr<AnyRec>(rec(rec(snap.benchmark).drift).columns)
    return [['column', 'psi', 'status', 'drifted'], ...cols.map((c) => [String(c.name ?? ''), String(c.psi ?? ''), String(c.status ?? ''), String(c.drifted === true)])]
  }
  return []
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

function applyChartZoom(chartId: string, nextZoom: number): void {
  const clamped = Math.max(0.75, Math.min(2.5, Math.round(nextZoom * 100) / 100))
  if (Math.abs(clamped - 1) < 0.001) delete chartZoom[chartId]
  else chartZoom[chartId] = clamped
  const shell = root?.querySelector<HTMLElement>(`[data-chart-shell="${chartId}"]`)
  if (shell) {
    const inner = shell.querySelector<HTMLElement>(`[data-chart-zoom="${chartId}"]`)
    if (inner) inner.style.width = `${Math.round(clamped * 100)}%`
    shell.classList.toggle('is-zoomed', clamped > 1)
    const readout = shell.querySelector<HTMLElement>('[data-chart-act="zoom-reset"]')
    if (readout) readout.textContent = `${Math.round(clamped * 100)}%`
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
  return `${chartShell('treemap', '列×质量树状图', treemapSvg(model), { csv: true })}${legend}`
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
  return `${chartShell('bubble', '数值列分布·圆圈图', svg, { csv: true })}<div class="bb-legend">${legend}</div><div class="hint-line">圆圈半径 ∝ 标准差 σ · 须线为 min–max 值域 · summary.metrics（清洗后只读汇总）</div>`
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
    <span class="sb-item">Python ${esc(String(snap?.pythonVersion ?? rec(snap?.live).version ?? '1.0.4'))} · 插件 ${esc(String(floating.version ?? '0.3.26'))}</span>`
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
  if (st.phase === 'baseline' || cleaningBaselineBusy) return { text: '正在生成基线 · 只读不修改原始文件', tone: 'info' }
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
  const tone = overall.toUpperCase() === 'PASS' ? 'ok' : overall === '—' ? 'info' : 'warn'
  return `<div class="cl-run-grid">
      <div><span>保留行</span><b>${fmtInt(r.rowsOut)} / ${fmtInt(r.rowsIn)}</b></div>
      <div><span>填充缺失</span><b>${fmtInt(r.filled)}</b></div>
      <div><span>异常截断</span><b>${fmtInt(r.clipped)}</b></div>
      <div><span>质量门禁</span><b class="tone-${tone}">${esc(overall)}</b></div>
    </div>
    <div class="cl-run-rule">${esc(cleaningRuleSummary(run.rules))}</div>
    <div class="cl-trace-line"><span class="${run.input.unchanged ? 'cl-ok' : 'cl-bad'}">${run.input.unchanged ? '原始文件未改动 · SHA 前后一致' : '警告：原始文件哈希变化'}</span></div>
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

/** 0.3.26: filter/search/sort/collapse grouping for the current-conversation list (raw inputs never disappear silently). */
function renderConversationRows(conversation: ConversationScopeInfo): string {
  const allRaw = (conversation.files ?? []).filter((file) => !(file.derived || file.role === 'derived-output'))
  const allDerived = (conversation.files ?? []).filter((file) => file.derived || file.role === 'derived-output')
  const query = sourceSearch.trim().toLowerCase()
  const matches = (file: ConversationDataFile): boolean => {
    if (sourceFilter === 'raw' && (file.derived || file.role === 'derived-output')) return false
    if (sourceFilter === 'derived' && !(file.derived || file.role === 'derived-output')) return false
    if (!query) return true
    const hay = [file.name, file.relativePath, file.batch, file.formatLabel, file.sourceLabel, file.runId ?? '', file.latest ? '最新' : '历史', file.roleLabel].join(' ').toLowerCase()
    return hay.includes(query)
  }
  const files = [...(conversation.files ?? [])].filter(matches).sort((a, b) => {
    if (sourceSort === 'name') return a.name.localeCompare(b.name, 'zh-Hans-CN') || a.path.localeCompare(b.path)
    if (sourceSort === 'rows') return (Number(b.rowCount) || 0) - (Number(a.rowCount) || 0) || conversationFileMs(b) - conversationFileMs(a)
    return (conversationFileMs(b) - conversationFileMs(a)) || a.path.localeCompare(b.path)
  })
  if (files.length === 0) {
    return `<div class="cl-empty-inline cl-data-empty" data-role="cleaner-filter-empty">没有符合当前筛选/搜索的对话数据。<button type="button" class="cl-link-btn" data-act="source-filter-reset">清除筛选</button></div>`
  }
  const forceExpanded = query !== '' || sourceFilter !== 'all'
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
  const parts: string[] = []
  let lastBatchKey: string | null = null
  let rawHeaderShown = false
  const rawCollapsed = collapsedSourceGroups.has('group:raw')
  for (const file of files) {
    const derived = file.derived || file.role === 'derived-output'
    if (!derived) {
      if (!rawHeaderShown) {
        rawHeaderShown = true
        if (allDerived.length > 0) {
          parts.push(`<button type="button" class="cl-group-head is-raw${rawCollapsed ? ' is-collapsed' : ''}" data-act="source-group-toggle" data-group-id="group:raw" aria-expanded="${!rawCollapsed}">
            <span class="cl-group-chev">${rawCollapsed ? ICONS.chevronLeft : ICONS.chevron}</span><b>原始输入</b><em>${fmtInt(allRaw.length)} 个 · 只读受保护</em>
          </button>`)
        }
      }
      // 0.3.26 fix: collapsed groups must hide EVERY row in the group, not only the first one.
      if (rawCollapsed && !forceExpanded) continue
      parts.push(renderConversationItem(file))
      continue
    }
    const key = conversationBatchKey(file)
    const groupId = `batch:${key}`
    const collapsed = collapsedSourceGroups.has(groupId)
    if (key !== lastBatchKey) {
      lastBatchKey = key
      const info = batchInfo.get(key) ?? { label: `批次 ${file.runId ? file.runId.slice(-6) : file.batch}`, count: 1 }
      parts.push(`<button type="button" class="cl-group-head is-derived${collapsed ? ' is-collapsed' : ''}" data-act="source-group-toggle" data-group-id="${esc(groupId)}" aria-expanded="${!collapsed}" title="点击折叠/展开该派生批次；可单删/批量删，原始输入不受影响">
        <span class="cl-group-chev">${collapsed ? ICONS.chevronLeft : ICONS.chevron}</span><b>派生批次</b><em>${esc(info.label)} · ${fmtInt(info.count)} 个</em>
      </button>`)
    }
    if (collapsed && !forceExpanded) continue
    parts.push(renderConversationItem(file))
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
        <span class="cl-batch-feedback" data-role="batch-selection-feedback">${activeChecked > 0 ? `已选 ${activeChecked}/${derivedCount} 个派生结果` : '未选择派生结果'}</span>
      </div>` : ''}
    </div>
    <div data-role="conversation-list-wrap">${renderConversationRows(conversation)}</div>
    ${derivedCount > 0 ? '<div class="cl-hint cl-delete-hint">派生结果（cleaned.csv 等）可单条删除，或用顶部「全选派生 → 删除所选」批量删除（删除前二次确认）；原始输入文件只读且受保护，绝不会被删除或误选。</div>' : ''}
  </div>`
}

function rerenderConversationRowsOnly(): void {
  if (!cleaningState) return
  const conversation = cleanerConversation(cleaningState)
  const wrap = root?.querySelector<HTMLElement>('[data-role="conversation-list-wrap"]')
  if (wrap) wrap.innerHTML = renderConversationRows(conversation)
  syncDerivedToolbar()
}

function renderCleaner(): void {
  const host = root?.querySelector<HTMLElement>('[data-region="cleaner"]')
  if (!host) return
  const st = cleaningState
  if (!st) {
    const msg = cleaningError || '正在读取同源清洗规则…'
    host.innerHTML = `<div class="cl-head"><div class="cl-title"><span class="cl-ico">✦</span><div><b>数据清洗规则面板</b><span class="cl-sub">只读审计 · 确认后才清洗</span></div></div></div>
      <div class="cl-loading${cleaningError ? ' is-error' : ''}" data-role="cleaner-loading">${cleaningError
        ? `<b>清洗规则服务暂不可用</b><span>${esc(cleaningError)}</span><button type="button" class="cl-mini" data-act="cleaner-retry">重新读取</button>`
        : `<span class="cl-spinner" aria-hidden="true"></span><span>${esc(msg)}</span>`}</div>`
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
    ? (busyPhase === 'baseline' ? '正在生成基线…' : busyPhase === 'validating' ? '正在校验门禁…' : busyPhase === 'cancelling' || st.cancelling ? '正在取消…' : '正在清洗…')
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
    ? `已保存当前数据基线（${baseline?.managed ? '插件派生目录' : '同源契约'} · ${baseline?.rows ?? st.rowCount} 行）· 确认清洗后给出 PASS/FAIL`
    : baselineStatus === 'stale'
      ? '已保存基线与当前输入 SHA-256 不一致（已过期）· 请重建/保存当前基线'
      : '当前数据与已有基线不是同一数据集或缺少基线 · 重建/保存后确认清洗可给出 PASS/FAIL'
  const baselineStateShort = baselineReady ? '基线已就绪' : baselineStatus === 'stale' ? '基线已过期' : baselineStatus === 'missing' ? '缺少基线' : '跨数据集'
  const colChecks = cols.map((col) => `<label class="cl-check"><input type="checkbox" data-clean-field="column" value="${esc(col)}" ${draft.valueColumns.includes(col) ? 'checked' : ''}><span>${esc(col)}</span></label>`).join('')
  const fillOptions = FILL_STRATEGIES.map((strategy) => optionHtml(strategy, FILL_LABELS[strategy] ?? strategy, draft.fillStrategy === strategy)).join('')
  const outlierOptions = OUTLIER_METHODS.map((method) => optionHtml(method, OUTLIER_LABELS[method] ?? method, draft.outlierMethod === method)).join('')
  const paramHidden = (method: string): string => (draft.outlierMethod === method ? '' : ' hidden')
  host.innerHTML = `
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
          ${renderConversationList(conversation)}
          ${sourceKind === 'file' ? `<div class="cl-source-actions"><button type="button" class="cl-mini" data-act="cleaning-source-default" ${cleaningSourceBusy || cleaningBusy || st.running ? 'disabled' : ''}>回到最新原始输入</button></div>` : ''}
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
        <div class="cl-label">目标列 <span class="cl-hint">数值列 · 至少 1 个${st.input.exists ? ` · ${esc(st.input.name)}` : ' · 当前对话暂无数据'}</span></div>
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
          <span>IQR 系数 k <em class="cl-field-note">0.1 – 10 · 默认 1.5 · 越小越严格</em></span>
          <div class="cl-slider-row">
            <input class="cl-range" type="range" min="0.1" max="10" step="0.05" value="${esc(draft.iqrK)}" data-clean-range="iqrK" aria-label="IQR 系数滑杆">
            <input class="cl-input cl-num" type="number" step="0.1" min="0.1" max="10" data-clean-field="iqrK" value="${esc(draft.iqrK)}">
          </div>
        </div>
        <div class="cl-field cl-param" data-param-group="mad"${paramHidden('mad')}>
          <span>MAD 系数 k <em class="cl-field-note">0.1 – 10 · 默认 3 · 越小越严格</em></span>
          <div class="cl-slider-row">
            <input class="cl-range" type="range" min="0.1" max="10" step="0.05" value="${esc(draft.madK)}" data-clean-range="madK" aria-label="MAD 系数滑杆">
            <input class="cl-input cl-num" type="number" step="0.1" min="0.1" max="10" data-clean-field="madK" value="${esc(draft.madK)}">
          </div>
        </div>
        <div class="cl-field cl-param" data-param-group="zscore"${paramHidden('zscore')}>
          <span>Z-score 系数 k <em class="cl-field-note">0.1 – 10 · 默认 3 · 越小越严格</em></span>
          <div class="cl-slider-row">
            <input class="cl-range" type="range" min="0.1" max="10" step="0.05" value="${esc(draft.zscoreK)}" data-clean-range="zscoreK" aria-label="Z-score 系数滑杆">
            <input class="cl-input cl-num" type="number" step="0.1" min="0.1" max="10" data-clean-field="zscoreK" value="${esc(draft.zscoreK)}">
          </div>
        </div>
        <div class="cl-field cl-percentile" data-param-group="percentile"${paramHidden('percentile')}>
          <span>分位数范围 (%) <em class="cl-field-note">0 ≤ 低分位 &lt; 高分位 ≤ 100</em></span>
          <div class="cl-percentile-rows">
            <div class="cl-slider-row">
              <span class="cl-range-label">低</span>
              <input class="cl-range" type="range" min="0" max="100" step="0.5" value="${esc(draft.percentileLow)}" data-clean-range="percentileLow" aria-label="低分位滑杆">
              <input class="cl-input cl-num" type="number" step="0.5" min="0" max="100" data-clean-field="percentileLow" value="${esc(draft.percentileLow)}" aria-label="低分位">
            </div>
            <div class="cl-slider-row">
              <span class="cl-range-label">高</span>
              <input class="cl-range" type="range" min="0" max="100" step="0.5" value="${esc(draft.percentileHigh)}" data-clean-range="percentileHigh" aria-label="高分位滑杆">
              <input class="cl-input cl-num" type="number" step="0.5" min="0" max="100" data-clean-field="percentileHigh" value="${esc(draft.percentileHigh)}" aria-label="高分位">
            </div>
          </div>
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
        <div class="cl-label">漂移基线 <span class="cl-hint">${esc(baselineStateShort)}</span></div>
        <div class="cl-baseline-box">
          <div class="cl-baseline-msg">${esc(baselineTitle)}</div>
          <div class="cl-baseline-row">
            <button type="button" class="cl-mini cl-save" data-act="baseline-rebuild" ${baselineCanRebuild ? '' : 'disabled'} title="为当前绑定数据生成只读 baseline contract（写入插件派生目录，不修改原始文件，不自动清洗）">${cleaningBaselineBusy ? '正在生成基线…' : '重建/保存当前基线'}</button>
            ${!baselineReady && baselineSuggestion?.afterFirstRun ? `<button type="button" class="cl-mini cl-save cl-recheck" data-act="baseline-save-recheck" ${baselineBusy ? 'disabled' : ''} title="保存当前输入基线后，按上次已确认规则重新校验门禁（不修改原始文件）">保存基线并复验</button>` : ''}
            ${st.lastRunNeedsRecheck ? `<button type="button" class="cl-mini cl-save cl-recheck" data-act="baseline-recheck" ${baselineBusy ? 'disabled' : ''} title="按已保存的当前输入基线重新确认清洗，得到 PASS/FAIL（不修改原始文件）">应用基线重新校验</button>` : ''}
            <span class="cl-hint">${st.input.exists ? '只读生成 · 不修改原始文件 · 不自动清洗' : '当前对话暂无数据，无法保存基线'}</span>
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
    </div>`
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
      ? (phase === 'baseline' ? '正在生成基线…' : phase === 'validating' ? '正在校验门禁…' : phase === 'cancelling' || st.cancelling ? '正在取消…' : '正在清洗…')
      : '确认并清洗'
    confirm.classList.toggle('is-busy', cleaningBusy || st.running)
    confirm.innerHTML = cleaningBusy || st.running ? `<span class="cl-spinner cl-spinner-sm" aria-hidden="true"></span>${esc(label)}` : esc(label)
  }
  const baselineBusy = cleaningBaselineBusy || cleaningBusy || st.running
  host.querySelectorAll<HTMLButtonElement>('[data-act="baseline-rebuild"]').forEach((button) => {
    button.disabled = baselineBusy || !st.baselineCanRebuild
    button.textContent = cleaningBaselineBusy ? '正在生成基线…' : '重建/保存当前基线'
  })
  host.querySelectorAll<HTMLButtonElement>('[data-act="baseline-recheck"], [data-act="baseline-save-recheck"]').forEach((button) => {
    button.disabled = baselineBusy
  })
  // 0.3.26: live preset preview + dirty badge follow every draft edit.
  const preview = host.querySelector<HTMLElement>('[data-role="cleaner-preset-preview"]')
  if (preview) {
    const dirty = cleanerIsDirty(st)
    preview.classList.toggle('is-dirty', dirty)
    const rule = preview.querySelector<HTMLElement>('.cl-preview-rule')
    if (rule) rule.textContent = cleaningRuleSummary(st.draft)
    const badge = preview.querySelector<HTMLElement>('.cl-dirty-badge, .cl-saved-badge')
    if (badge) {
      badge.className = dirty ? 'cl-dirty-badge' : 'cl-saved-badge'
      badge.setAttribute('data-role', dirty ? 'cleaner-dirty-badge' : 'cleaner-saved-badge')
      badge.textContent = dirty ? '未保存修改' : '未改动'
    }
  }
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

function applyCleaningState(next: CleaningStatePayload | null, options: { force?: boolean } = {}): void {
  if (!next || next.ok !== true || !next.draft || !next.defaults) return
  const prev = cleaningState
  const remoteDraft = next.draftClientId !== CLEANER_CLIENT_ID
  const structural = !prev
    || remoteDraft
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
    || next.lastRun?.id !== prev.lastRun?.id
    || next.lastRun?.createdAt !== prev.lastRun?.createdAt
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
  // 0.3.23: keep batch-delete selections / confirmation dialog consistent with
  // the latest conversation list (raw inputs can never enter this set).
  const validDerived = new Set((next.conversation?.files ?? []).filter((file) => file.derived || file.role === 'derived-output').map((file) => file.path))
  for (const path of [...derivedChecked]) {
    if (!validDerived.has(path)) derivedChecked.delete(path)
  }
  if (derivedDeleteDialog.open) {
    const remaining = derivedDeleteDialog.paths.filter((path) => validDerived.has(path))
    if (remaining.length === 0) derivedDeleteDialog = { open: false, paths: [], names: [], busy: false, error: null }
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
}

function renderDerivedDeleteDialog(): void {
  const host = root?.querySelector<HTMLElement>('[data-region="modal"]')
  if (!host) return
  const dialog = derivedDeleteDialog
  if (!dialog.open) {
    if (!presetDialog.mode && !sourceSwitchDialog.open) host.innerHTML = ''
    return
  }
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
  host.innerHTML = `<div class="modal-backdrop" data-role="derived-delete-backdrop">
    <div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="sd-del-title" data-role="derived-delete-dialog">
      <div class="modal-head"><b id="sd-del-title">确认删除派生结果</b><span class="modal-badge">仅派生输出 · 删除前确认</span></div>
      <div class="modal-body">
        <div class="modal-warn">将删除以下 <b>${fmtInt(dialog.paths.length)}</b> 个派生结果（已清洗输出，删除后不可恢复）：</div>
        <div class="modal-scope" data-role="delete-impact-scope">
          <b>影响范围：</b>${fmtInt(targetFiles.length)} 个派生文件 · ${fmtInt(batchCount)} 个批次 · 共 ${fmtInt(totalRows)} 行 · ${fmtBytes(totalBytes)}${includesSelected ? ' · 当前审计选中的派生结果将被移除并回退到最新原始输入' : ''}${includesLatestDerived ? ' · 包含最新派生结果' : ''}；对应清洗历史会同步标记/清理，不影响原始输入。
        </div>
        <ul class="modal-list">${items}</ul>
        <div class="modal-protect"><b>原始输入文件受保护：</b>原始 CSV / JSONL / Parquet 只读且不会出现在删除范围；删除只刷新列表与只读审计，不会自动执行清洗，也不会修改原始文件。</div>
        ${dialog.error ? `<div class="modal-error" data-role="delete-dialog-error">${esc(dialog.error)}</div>` : ''}
      </div>
      <div class="modal-actions">
        <button type="button" class="cl-btn ghost" data-act="delete-dialog-cancel" ${dialog.busy ? 'disabled' : ''}>取消</button>
        <button type="button" class="cl-btn danger" data-act="delete-dialog-confirm" ${dialog.busy ? 'disabled' : ''}>${dialog.busy ? '正在删除…' : '确认删除派生结果'}</button>
      </div>
    </div>
  </div>`
}

function openDerivedDeleteDialog(paths: string[]): void {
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
    cleaningError = '请先使用顶部「全选派生」选择要批量删除的派生结果（或用单条「删除」按钮）；原始输入不可删除。'
    renderCleaner()
    return
  }
  derivedDeleteDialog = { open: true, paths: chosen, names: chosen.map((path) => basenameOf(path)), busy: false, error: null }
  renderDerivedDeleteDialog()
}

function closeDerivedDeleteDialog(): void {
  if (derivedDeleteDialog.busy) return
  derivedDeleteDialog = { open: false, paths: [], names: [], busy: false, error: null }
  renderDerivedDeleteDialog()
}

async function confirmDerivedDelete(): Promise<void> {
  if (!derivedDeleteDialog.open || derivedDeleteDialog.busy) return
  const paths = [...derivedDeleteDialog.paths]
  derivedDeleteDialog = { ...derivedDeleteDialog, busy: true, error: null }
  renderDerivedDeleteDialog()
  const result = await postCleaning('/api/cleaning/derived/delete', { paths, clientId: CLEANER_CLIENT_ID })
  if (result.ok && result.data?.ok) {
    for (const path of paths) derivedChecked.delete(path)
    const deleted = arr<AnyRec>(result.data.deleted)
    derivedDeleteDialog = { open: false, paths: [], names: [], busy: false, error: null }
    renderDerivedDeleteDialog()
    cleaningError = null
    if (result.data.state) applyCleaningState(result.data.state as unknown as CleaningStatePayload, { force: true })
    await fetchSnapshot()
    renderCleaner()
    flash(`已删除 ${fmtInt(deleted.length)} 个派生结果 · 原始输入未改动、未自动清洗`)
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
    applyCleaningState(result.data as unknown as CleaningStatePayload)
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
    if (!derivedDeleteDialog.open && !sourceSwitchDialog.open) host.innerHTML = ''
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
    if (!derivedDeleteDialog.open && !presetDialog.mode) host.innerHTML = ''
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
    cleaningOutcome = { tone: overall.toUpperCase() === 'PASS' ? 'ok' : 'info', text: `清洗完成 · ${summary}${overall.toUpperCase() === 'PASS' || overall.toUpperCase() === 'FAIL' ? '' : ' · 可保存当前基线后重新校验'}`, at: Date.now() }
    flash(`已确认清洗 · ${summary}`)
    renderCleaner()
    if (cleaningState?.lastRunNeedsRecheck || cleaningState?.baselineSuggestion?.afterFirstRun) {
      toast('门禁尚未按当前数据基线判定：可点击「保存基线并复验」完成闭环', 'warn')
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

async function rebuildBaseline(recheck = false): Promise<void> {
  if (cleaningBaselineBusy || cleaningBusy || !cleaningState || cleaningState.running) return
  if (!cleaningState.baselineCanRebuild) {
    cleaningError = '当前没有可读取的数据输入，无法保存基线'
    renderCleaner()
    return
  }
  const runToRecheck = recheck ? cleaningState.lastRun : null
  cleaningBaselineBusy = true
  cleaningError = null
  cleaningOutcome = null
  renderCleaner()
  void renderCards()
  const result = await postCleaning('/api/cleaning/baseline', { clientId: CLEANER_CLIENT_ID })
  cleaningBaselineBusy = false
  if (result.ok && result.data?.ok) {
    cleaningError = null
    if (result.data.state) applyCleaningState(result.data.state as unknown as CleaningStatePayload, { force: true })
    const baseline = rec(result.data.baseline)
    await fetchSnapshot()
    renderCleaner()
    flash(`已保存当前数据基线 · ${String(baseline.source ?? 'contract.yaml')} · ${fmtInt(baseline.rows)} 行${runToRecheck ? ' · 正在复验门禁…' : ' · 重新确认清洗后按 PASS/FAIL 判定（未自动清洗）'}`)
    if (runToRecheck) {
      // 0.3.26: explicit one-click closure — save this input's own baseline, then
      // re-run the last confirmed rules so gates can yield PASS/FAIL immediately.
      await confirmCleaning(runToRecheck.rules, runToRecheck.presetId ?? null)
    } else if (cleaningState?.lastRunNeedsRecheck) {
      cleaningOutcome = { tone: 'info', text: '基线已保存 · 点击「应用基线重新校验」重新确认当前规则，即可得到 PASS/FAIL（不修改原始文件）', at: Date.now() }
      renderCleaner()
    }
  } else {
    cleaningError = String(result.data?.error ?? `保存基线失败 (${result.status})`)
    if (result.data?.state) cleaningState = result.data.state as unknown as CleaningStatePayload
    renderCleaner()
    void renderCards()
  }
}

async function recheckBaselineGate(): Promise<void> {
  if (!cleaningState || cleaningBusy || cleaningState.running) return
  const run = cleaningState.lastRun
  if (run) await confirmCleaning(run.rules, run.presetId ?? null)
  else await confirmCleaning()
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
  } else {
    const value = Number(target.value)
    const candidate: Record<string, unknown> = { ...draft }
    const map: Record<string, keyof CleaningRules> = {
      fillValue: 'fillValue', iqrK: 'iqrK', madK: 'madK', zscoreK: 'zscoreK',
      percentileLow: 'percentileLow', percentileHigh: 'percentileHigh',
    }
    const key = map[field]
    if (!key) return
    if (target.value.trim() === '' || !Number.isFinite(value)) {
      setCleaningValidation('fail', `${field} 需要填写有效数值（当前为空或不是数字）`, target)
      return
    }
    ;(candidate as AnyRec)[key] = value
    const parsed = parseCleaningRules(candidate, { availableColumns: st.availableColumns })
    if (!parsed.ok || !parsed.rules) {
      const message = (field === 'percentileLow' || field === 'percentileHigh') && value >= 0 && value <= 100
        ? `分位数范围无效：低分位 (${num(candidate.percentileLow)}) 必须小于高分位 (${num(candidate.percentileHigh)})，且都在 0–100 之间`
        : (parsed.error ?? '参数无效')
      setCleaningValidation('fail', message, target)
      return
    }
    draft = parsed.rules
    setCleaningValidation(null, '', target)
    const range = root?.querySelector<HTMLInputElement>(`[data-clean-range="${field}"]`)
    if (range && Number.isFinite(value)) range.value = String(value)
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

function handleRangeInput(target: HTMLInputElement): void {
  const field = target.dataset.cleanRange
  if (!field || !cleaningState) return
  const host = root?.querySelector<HTMLElement>('[data-region="cleaner"]')
  const numberInput = host?.querySelector<HTMLInputElement>(`[data-clean-field="${field}"]`)
  if (!numberInput) return
  numberInput.value = target.value
  const event = new Event('change', { bubbles: true })
  numberInput.dispatchEvent(event)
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
    return
  }
  // chart drag suppresses the synthetic click that follows pointerup.
  if (chartDragged) { chartDragged = false; return }
  if (state.dockOpen && !target.closest('.dock-wrap')) {
    state.dockOpen = false
    renderTitlebar()
    return
  }
  const node = target.closest<HTMLElement>('[data-act]')
  if (!node) return
  const act = node.dataset.act
  if (act === 'chart-act') {
    const chartId = node.dataset.chartId ?? ''
    const chartAct = node.dataset.chartAct ?? ''
    if (!chartId) return
    if (chartAct === 'zoom-in') applyChartZoom(chartId, (chartZoom[chartId] ?? 1) + 0.25)
    else if (chartAct === 'zoom-out') applyChartZoom(chartId, (chartZoom[chartId] ?? 1) - 0.25)
    else if (chartAct === 'zoom-reset') applyChartZoom(chartId, 1)
    else if (chartAct === 'export-png') exportChartPng(chartId)
    else if (chartAct === 'export-csv') exportChartCsv(chartId)
    return
  }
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
  if (act === 'baseline-rebuild') { void rebuildBaseline(false); return }
  if (act === 'baseline-recheck') { void recheckBaselineGate(); return }
  if (act === 'baseline-save-recheck') { void rebuildBaseline(true); return }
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

// 0.3.26: drag-to-pan zoomed charts (pointer capture on the chart viewport).
let chartPan: { viewport: HTMLElement; startX: number; startY: number; left: number; top: number; moved: boolean } | null = null

function onPointerDown(event: PointerEvent): void {
  const target = event.target as HTMLElement | null
  const viewport = target?.closest<HTMLElement>('[data-chart-viewport]')
  if (!viewport || event.button !== 0) return
  const id = viewport.dataset.chartViewport ?? ''
  const zoomed = (chartZoom[id] ?? 1) > 1 || viewport.scrollWidth > viewport.clientWidth + 2
  if (!zoomed) return
  chartPan = { viewport, startX: event.clientX, startY: event.clientY, left: viewport.scrollLeft, top: viewport.scrollTop, moved: false }
  viewport.classList.add('is-panning')
}

function onPointerMove(event: PointerEvent): void {
  if (!chartPan) return
  const dx = event.clientX - chartPan.startX
  const dy = event.clientY - chartPan.startY
  if (!chartPan.moved && Math.abs(dx) + Math.abs(dy) > 3) {
    chartPan.moved = true
    chartDragged = true
  }
  if (chartPan.moved) {
    chartPan.viewport.scrollLeft = chartPan.left - dx
    chartPan.viewport.scrollTop = chartPan.top - dy
    event.preventDefault()
  }
}

function onPointerUp(): void {
  if (!chartPan) return
  chartPan.viewport.classList.remove('is-panning')
  const moved = chartPan.moved
  chartPan = null
  if (moved) window.setTimeout(() => { chartDragged = false }, 60)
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
  if (typeof target.closest !== 'function' || !target.closest('[data-region="cleaner"]')) return
  onCleaningChange(event)
}

function onKeyDown(event: KeyboardEvent): void {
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
  root.addEventListener('pointerdown', (event) => onPointerDown(event as PointerEvent))
  document.addEventListener('pointermove', (event) => onPointerMove(event as PointerEvent))
  document.addEventListener('pointerup', onPointerUp)
  document.addEventListener('pointercancel', onPointerUp)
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
