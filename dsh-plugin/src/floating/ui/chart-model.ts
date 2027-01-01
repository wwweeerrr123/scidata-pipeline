/** Pure chart data models (series / composition / treemap / bubbles / compare). */
import type { FloatingSnapshot } from '../types.ts'
import type { AnyRec } from './types.ts'
import { arr, fmtBytes, fmtInt, fmtMb, fmtMs, fmtPct, num, rec } from './format.ts'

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
