/**
 * 0.3.20: read-only audit view of the currently bound raw input.
 *
 * The floating panel used to show the newest workspace output only in the
 * cleaning panel while every chart / detail item kept the build-time demo
 * snapshot (30 rows, S02·step3 missing, 9999 outlier). When the newest output
 * was itself `cleaned.csv`, the panel also audited already-cleaned data and
 * showed 0 missing / 0 clipped. This module derives a complete
 * `scidata-audit/v1`-shaped snapshot and raw row series in TypeScript from the
 * active source file without running Python or modifying any file.
 */
import { readFile } from 'node:fs/promises'
import { basename, isAbsolute, resolve } from 'node:path'
import { parse as parseYaml } from 'yaml'
import type { JsonRecord } from '../core/contracts.ts'
import { PYTHON_CORE_VERSION } from '../version.ts'

export type { JsonRecord } from '../core/contracts.ts'

export interface DatasetFormatInfo {
  readonly format: 'csv' | 'jsonl' | 'json' | 'parquet' | 'unknown'
  readonly columns: readonly string[]
  readonly numericColumns: readonly string[]
  readonly idColumns: readonly string[]
  readonly rowCount: number
  readonly input: { path: string; name: string; exists: boolean; bytes: number; sha256: string | null }
}

export interface BaselineCompatibility {
  readonly applicable: boolean
  readonly status: 'applicable' | 'cross-dataset' | 'missing' | 'stale'
  readonly path: string | null
  readonly source: string | null
  readonly rows: number | null
  readonly message: string
  /** 0.3.21: true when this contract was explicitly generated from the current input data. */
  readonly managed?: boolean
  readonly createdAt?: string | null
  readonly inputSha256?: string | null
  readonly contractSha256?: string | null
}

export interface SourceReadonlyView {
  readonly key: string
  readonly live: JsonRecord
  readonly series: JsonRecord | null
  readonly audit: JsonRecord
  readonly baseline: BaselineCompatibility
}

const MISSING_TOKENS = new Set(['', 'na', 'n/a', 'nan', 'null', 'none', '--', '?'])

export function isMissingToken(raw: string): boolean {
  return MISSING_TOKENS.has(raw.trim().toLowerCase())
}

export function numericText(raw: string): boolean {
  const text = raw.trim()
  if (text === '') return true
  return /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(text)
}

/** Split one CSV record (respecting double quotes). */
export function parseCsvRecord(line: string): string[] {
  const out: string[] = []
  let cell = ''
  let inQuotes = false
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') { cell += '"'; i += 1 } else { inQuotes = false }
      } else {
        cell += ch
      }
    } else if (ch === '"') {
      inQuotes = true
    } else if (ch === ',') {
      out.push(cell)
      cell = ''
    } else {
      cell += ch
    }
  }
  out.push(cell)
  return out.map((value) => value.trim())
}

function normalizePathForCompare(path: string): string {
  const resolved = resolve(path)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

function samePath(a: string, b: string): boolean {
  return normalizePathForCompare(a) === normalizePathForCompare(b)
}

/**
 * Distinguish original raw inputs from pipeline-derived outputs such as
 * `cleaned.csv`, `drift_cleaned.csv`, `foo-cleaned.csv` or files under a
 * `cleaning-runs/` directory. Used by auto-discovery to avoid auditing an
 * already-cleaned result, and to label manual bindings honestly.
 */
export function isDerivedOutputPath(inputPath: string): boolean {
  const normalized = inputPath.replace(/\\/g, '/').toLowerCase()
  if (/\/cleaning-runs\//.test(normalized) || /\/cleaned\//.test(normalized)) return true
  const name = basename(normalized)
  if (!/\.(csv|jsonl|ndjson|parquet)$/.test(name)) return false
  const stem = name.replace(/\.(csv|jsonl|ndjson|parquet)$/, '')
  if (/^cleaned([._-]|$)/.test(stem)) return true
  if (/[._-]cleaned([._-]|$)/.test(stem)) return true
  if (/^clean([._-]output)?$/.test(stem)) return true
  return false
}

function numberValue(raw: string): number | null {
  if (isMissingToken(raw)) return null
  const parsed = Number(raw.trim())
  return Number.isFinite(parsed) ? parsed : null
}

function jsonCell(value: unknown): string | number | boolean | null {
  if (value === null || value === undefined) return null
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'boolean') return value
  if (typeof value === 'string') {
    if (isMissingToken(value)) return null
    if (numericText(value)) {
      const parsed = Number(value.trim())
      if (Number.isFinite(parsed)) return parsed
    }
    return value
  }
  try { return JSON.stringify(value) } catch { return String(value) }
}

interface ParsedRows {
  readonly columns: string[]
  readonly rows: Array<Array<string | number | boolean | null>>
  readonly totalRows: number
  readonly sampled: boolean
}

async function parseSourceRows(format: DatasetFormatInfo['format'], inputPath: string, columns: readonly string[], rowCount: number): Promise<ParsedRows | null> {
  const maxRows = 500
  if (format === 'csv') {
    const text = (await readFile(inputPath, 'utf8')).replace(/^\uFEFF/, '')
    const lines = text.split(/\r?\n/).filter((line) => line.trim() !== '')
    if (lines.length === 0) return null
    const header = parseCsvRecord(lines[0])
    const body = lines.slice(1)
    const rows = body.slice(0, maxRows).map((line) => {
      const cells = parseCsvRecord(line)
      return header.map((_, index) => {
        const raw = cells[index] ?? ''
        if (isMissingToken(raw)) return null
        if (numericText(raw)) {
          const parsed = Number(raw.trim())
          if (Number.isFinite(parsed)) return parsed
        }
        return raw
      })
    })
    return { columns: [...header], rows, totalRows: Math.max(rowCount, body.length), sampled: body.length > maxRows }
  }
  if (format === 'jsonl' || format === 'json') {
    const text = (await readFile(inputPath, 'utf8')).replace(/^\uFEFF/, '')
    let records: unknown[] = []
    if (format === 'jsonl') {
      const lines = text.split(/\r?\n/)
      for (const line of lines) {
        const trimmed = line.trim()
        if (!trimmed) continue
        records.push(JSON.parse(trimmed))
        if (records.length >= maxRows) break
      }
    } else {
      const parsed: unknown = JSON.parse(text)
      if (Array.isArray(parsed)) records = parsed.slice(0, maxRows)
      else if (typeof parsed === 'object' && parsed !== null && Array.isArray((parsed as { records?: unknown }).records)) {
        records = ((parsed as { records: unknown[] }).records).slice(0, maxRows)
      } else records = [parsed]
    }
    const cols = columns.length > 0 ? [...columns] : Array.from(new Set(records.flatMap((record) => (record && typeof record === 'object' && !Array.isArray(record) ? Object.keys(record as Record<string, unknown>) : []))))
    const rows = records.map((record) => {
      const rec = record && typeof record === 'object' && !Array.isArray(record) ? (record as Record<string, unknown>) : {}
      return cols.map((col) => jsonCell(rec[col]))
    })
    return { columns: cols, rows, totalRows: Math.max(rowCount, records.length), sampled: rowCount > maxRows }
  }
  return null
}

function finiteNumbers(values: ReadonlyArray<string | number | boolean | null>): number[] {
  const out: number[] = []
  for (const value of values) {
    if (typeof value === 'number' && Number.isFinite(value)) out.push(value)
  }
  return out
}

function quantile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0
  const pos = (sorted.length - 1) * p
  const lo = Math.floor(pos)
  const hi = Math.ceil(pos)
  if (lo === hi) return sorted[lo] ?? 0
  const a = sorted[lo] ?? 0
  const b = sorted[hi] ?? 0
  return a + (b - a) * (pos - lo)
}

function isOutlierValue(value: number, sorted: readonly number[]): boolean {
  if (sorted.length < 4) return false
  const q1 = quantile(sorted, 0.25)
  const q3 = quantile(sorted, 0.75)
  const iqr = q3 - q1
  if (!(iqr > 0)) return false
  return value < q1 - 1.5 * iqr || value > q3 + 1.5 * iqr
}

function displaySourcePath(inputPath: string, projectRoot: string): string {
  const rel = inputPath.startsWith(projectRoot) ? inputPath.slice(projectRoot.length).replace(/^[\\/]+/, '') : ''
  return rel ? rel.replace(/\\/g, '/') : basename(inputPath)
}

export function defaultBaselineMessage(baseline: Omit<BaselineCompatibility, 'message'>, inputName: string, inputRows: number): string {
  if (baseline.applicable) {
    if (baseline.managed) {
      return `已保存当前数据基线（${baseline.source ?? 'contract.yaml'}，${baseline.rows ?? inputRows} 行${baseline.createdAt ? `，${baseline.createdAt}` : ''}）；确认清洗后按该基线给出 PASS/FAIL，不误报跨数据集。`
    }
    return `当前数据源 ${inputName}（${inputRows} 行）与基线契约 ${baseline.source ?? 'contract-demo.yaml'} 同源，可执行基线漂移比对。`
  }
  if (baseline.status === 'stale') {
    return `已保存基线对应输入 ${baseline.source ?? inputName}（${baseline.rows ?? '—'} 行），但当前 ${inputName}（${inputRows} 行）的 SHA-256 已变化：旧基线已过期，需重新保存当前基线后再判定漂移。`
  }
  if (baseline.status === 'missing' || !baseline.source) {
    return `未找到与当前数据 ${inputName}（${inputRows} 行）匹配的 baseline 契约；已跳过漂移判定，需重建 baseline（不误报 FAIL）。`
  }
  return `当前数据源 ${inputName}（${inputRows} 行）与已保存基线（${baseline.source}，${baseline.rows ?? '—'} 行）不是同一数据集：标记为跨数据集，已跳过旧 baseline 漂移比对；需重建 baseline 后再判定漂移，不误报 FAIL。`
}

export async function readBaselineCompatibility(args: {
  contractPath: string | null
  projectRoot: string
  inputPath: string
  inputName: string
  inputRows: number
  inputSha256?: string | null
  /** 0.3.21: expected SHA-256 recorded when a managed baseline was saved. */
  expectedInputSha256?: string | null
  managed?: { createdAt?: string | null; contractSha256?: string | null } | null
  fallbackSource?: string | null
  fallbackRows?: number | null
}): Promise<BaselineCompatibility> {
  const managedMeta = args.managed
    ? {
        managed: true,
        createdAt: args.managed.createdAt ?? null,
        contractSha256: args.managed.contractSha256 ?? null,
        inputSha256: args.expectedInputSha256 ?? null,
      }
    : {}
  if (!args.contractPath) {
    const base = { applicable: false, status: 'missing' as const, path: null, source: null, rows: null, ...managedMeta }
    return { ...base, message: defaultBaselineMessage(base, args.inputName, args.inputRows) }
  }
  let source: string | null = args.fallbackSource ?? null
  let rows: number | null = args.fallbackRows ?? null
  let contractInputPath: string | null = null
  let contractReadable = false
  try {
    const parsed = parseYaml(await readFile(args.contractPath, 'utf8')) as unknown
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
      const record = parsed as Record<string, unknown>
      if (typeof record.source === 'string' && record.source.trim() !== '') {
        source = record.source.trim()
        contractInputPath = isAbsolute(source) ? resolve(source) : resolve(args.projectRoot, source)
      }
      if (record.rows !== undefined && Number.isFinite(Number(record.rows))) rows = Math.trunc(Number(record.rows))
      contractReadable = contractInputPath !== null
    }
  } catch { /* missing/invalid contract -> baseline unavailable */ }
  const shaMismatch = Boolean(args.expectedInputSha256 && args.inputSha256 && args.expectedInputSha256 !== args.inputSha256)
  const pathMatches = Boolean(contractInputPath && samePath(contractInputPath, args.inputPath))
  const fingerprintMatches = !args.expectedInputSha256 || !args.inputSha256 || args.expectedInputSha256 === args.inputSha256
  const applicable = contractReadable && pathMatches && fingerprintMatches
  const status: BaselineCompatibility['status'] = applicable ? 'applicable' : (shaMismatch ? 'stale' : (contractReadable && !pathMatches ? 'cross-dataset' : 'missing'))
  const base: Omit<BaselineCompatibility, 'message'> = {
    applicable,
    status,
    path: args.contractPath,
    source,
    rows,
    ...managedMeta,
  }
  return { ...base, message: defaultBaselineMessage(base, args.inputName, args.inputRows) }
}

function auditProvenance(input: DatasetFormatInfo['input'], nowIso: string): JsonRecord {
  const hash = input.sha256 ?? null
  return {
    checked: input.exists && hash ? 1 : 0,
    total: 1,
    algorithm: 'sha256',
    generatedAt: nowIso,
    note: '当前绑定数据源的只读溯源（仅校验原始输入文件的 SHA-256）；不包含构建期 demo 产物，不修改任何文件。',
    files: input.exists && hash ? [{
      path: input.path,
      label: `只读输入 ${input.name}（当前数据源原始采样/原始输入，不审计已清洗派生输出）`,
      sha256: hash.replace(/^sha256:/, ''),
      bytes: input.bytes,
      verified: true,
    }] : [],
  }
}

/**
 * Build a complete read-only live audit + row series from the active source
 * file. Works for CSV / JSONL / JSON in pure TS; Parquet gets the metadata
 * profile (columns/rows) and an explicit "no series preview" state so stale
 * demo charts can never leak through.
 */
export async function buildSourceReadonlyView(args: {
  dataset: DatasetFormatInfo
  primaryColumn: string
  costColumn: string
  projectRoot: string
  baseline: BaselineCompatibility
  nowIso: string
}): Promise<SourceReadonlyView> {
  const { dataset, baseline, nowIso } = args
  const input = dataset.input
  const { format, columns, numericColumns, rowCount, idColumns } = dataset
  const parsed = input.exists && !datasetExistsReadError(dataset)
    ? await parseSourceRows(format, input.path, columns, rowCount).catch(() => null)
    : null
  const actualRows = parsed?.totalRows ?? rowCount
  const rows = parsed?.rows ?? []
  const sampleCols = parsed?.columns ?? [...columns]
  const sourceLabel = displaySourcePath(input.path, args.projectRoot)
  const primary = sampleCols.includes(args.primaryColumn)
    ? args.primaryColumn
    : (sampleCols.includes('value') ? 'value' : (numericColumns[0] ?? sampleCols[0] ?? ''))
  const cost = sampleCols.includes(args.costColumn)
    ? args.costColumn
    : (sampleCols.includes('cost_ms') ? 'cost_ms' : (numericColumns.find((c) => c !== primary) ?? sampleCols.find((c) => c !== primary) ?? ''))
  const primaryIdx = sampleCols.indexOf(primary)
  const primaryValues = rows.map((row) => (primaryIdx >= 0 ? row[primaryIdx] ?? null : null))
  const sortedPrimary = finiteNumbers(primaryValues).sort((a, b) => a - b)
  let missingIndex = -1
  let outlierIndex = -1
  const missingIndices: number[] = []
  const outlierIndices: number[] = []
  for (let i = 0; i < primaryValues.length; i += 1) {
    const v = primaryValues[i]
    if (v === null || v === undefined) {
      missingIndices.push(i)
      if (missingIndex < 0) missingIndex = i
    } else if (typeof v === 'number' && isOutlierValue(v, sortedPrimary)) {
      outlierIndices.push(i)
      if (outlierIndex < 0) outlierIndex = i
    }
  }
  const validCount = Math.max(0, rows.length - missingIndices.length - outlierIndices.length)

  const missingByColumn: Record<string, number> = {}
  const metrics: Record<string, JsonRecord> = {}
  const liveColumns: JsonRecord[] = []
  const columnTypes: Record<string, string> = {}
  const numericSet = new Set(numericColumns)
  for (const name of columns) {
    const idx = sampleCols.indexOf(name)
    const values = rows.map((row) => (idx >= 0 ? row[idx] ?? null : null))
    const missing = values.filter((v) => v === null || v === undefined || (typeof v === 'string' && isMissingToken(v))).length
    const ratio = rows.length > 0 ? Math.round((missing / rows.length) * 1e6) / 1e6 : 0
    missingByColumn[name] = missing
    const nums = finiteNumbers(values)
    const isNumeric = numericSet.has(name) || (nums.length > 0 && values.every((v) => v === null || typeof v === 'number'))
    const type = isNumeric ? 'numeric' : (idColumns.includes(name) ? 'categorical' : 'text')
    columnTypes[name] = type
    if (nums.length > 0) {
      const mean = nums.reduce((sum, v) => sum + v, 0) / nums.length
      const variance = nums.length > 1 ? nums.reduce((sum, v) => sum + (v - mean) ** 2, 0) / (nums.length - 1) : 0
      const sorted = [...nums].sort((a, b) => a - b)
      metrics[name] = {
        count: nums.length,
        mean: Math.round(mean * 1e6) / 1e6,
        std: Math.round(Math.sqrt(variance) * 1e6) / 1e6,
        min: sorted[0],
        max: sorted[sorted.length - 1],
      }
    }
    liveColumns.push({
      name,
      type,
      count: actualRows,
      missingRatio: ratio,
      filled: 0,
      clipped: 0,
      psi: null,
      ks: null,
      js: null,
      status: 'PENDING',
      reasons: ['只读原始输入画像（尚未确认清洗，不应用清洗规则）'],
    })
  }
  const missingCells = Object.values(missingByColumn).reduce((sum, n) => sum + n, 0)
  const cellTotal = Math.max(0, actualRows * columns.length)
  const groupsUnique: Record<string, number> = {}
  for (const idColumn of idColumns) {
    const idx = sampleCols.indexOf(idColumn)
    if (idx < 0) continue
    const unique = new Set(rows.map((row) => String(row[idx] ?? '')).filter((v) => v !== ''))
    groupsUnique[`unique_${idColumn}`] = unique.size
  }
  const primaryMetric = primary || null
  const primaryStats = primary ? metrics[primary] : undefined
  const costStats = cost ? metrics[cost] : undefined
  const outlierCandidates = rows.length > 0
    ? rows.filter((row) => {
        const idx = primaryIdx
        if (idx < 0) return false
        const value = row[idx]
        return typeof value === 'number' && isOutlierValue(value, sortedPrimary)
      }).length
    : 0
  const crossDataset = !baseline.applicable
  const driftStatus = crossDataset
    ? (baseline.status === 'stale' ? 'STALE_BASELINE' : baseline.status === 'missing' ? 'NO_BASELINE' : 'CROSS_DATASET')
    : 'PENDING'
  const fingerprint = input.sha256 ? `sha256:${input.sha256}` : null
  const series = parsed && rows.length > 0 && sampleCols.length > 0 ? {
    source: sourceLabel,
    sha256: input.sha256 ?? '',
    bytes: input.bytes,
    columns: sampleCols,
    rows,
    rowsCount: actualRows,
    missingIndex,
    outlierIndex,
    missingIndices,
    outlierIndices,
    validCount,
    primaryColumn: primary,
    costColumn: cost,
    note: parsed.sampled ? `只读原始输入前 ${rows.length} 行预览（共 ${actualRows} 行）` : '只读原始输入样本 · 前端不改数',
  } : null

  const live: JsonRecord = {
    schema: 'scidata-audit/v1',
    readonly: true,
    available: true,
    auditMode: 'source-readonly',
    generatedAt: nowIso,
    tool: 'scidata-pipeline',
    version: PYTHON_CORE_VERSION,
    rows: actualRows,
    cleaning: {
      rowsIn: actualRows,
      rowsOut: actualRows,
      rowsDropped: 0,
      missingCells,
      missingRate: cellTotal > 0 ? Math.round((missingCells / cellTotal) * 1e6) / 1e6 : 0,
      retainedRatio: 1,
      filled: 0,
      clipped: 0,
      outlierCandidates,
      fillStrategy: null,
      outlierMethod: null,
      pending: true,
      fill: missingByColumn,
      clip: {},
    },
    columns: liveColumns,
    columnTypes,
    gates: {
      schema: 'PENDING',
      quality: 'PENDING',
      drift: driftStatus,
      overall: 'PENDING',
    },
    drift: {
      checked: 0,
      passed: 0,
      warned: 0,
      failed: 0,
      maxPsi: null,
      baselineApplicable: baseline.applicable,
      baselineStatus: baseline.status,
      baselineSource: baseline.source,
      baselineRows: baseline.rows,
      baselineManaged: baseline.managed === true,
      baselineCreatedAt: baseline.createdAt ?? null,
      baselineInputSha256: baseline.inputSha256 ?? null,
      baselineContractSha256: baseline.contractSha256 ?? null,
      needsRebuild: crossDataset,
      message: baseline.message,
    },
    baseline,
    fingerprint,
    input: {
      path: input.path,
      name: input.name,
      sha256: input.sha256,
      bytes: input.bytes,
    },
    contract: {
      sha256: baseline.applicable && baseline.contractSha256 ? `sha256:${baseline.contractSha256}` : null,
      baselineSource: baseline.source,
      baselineApplicable: baseline.applicable,
      baselineStatus: baseline.status,
      baselineManaged: baseline.managed === true,
      baselineCreatedAt: baseline.createdAt ?? null,
      needsRebuild: crossDataset,
      message: baseline.message,
    },
    runtime: {
      python: null,
      pandas: null,
      platform: null,
    },
    git: { commit: null, dirty: null },
    summary: {
      samples: actualRows,
      primaryMetric,
      mean: primaryStats?.mean ?? null,
      std: primaryStats?.std ?? null,
      metrics,
      groups: { idColumns: [...idColumns], unique: groupsUnique },
      cost: {
        count: costStats?.count ?? null,
        mean: costStats?.mean ?? null,
        p50: null,
        max: costStats?.max ?? null,
        total: null,
      },
    },
    sourceNote: '只读原始输入画像（未确认清洗）：缺失与异常候选仅统计原始值，不修改数据；确认清洗后才展示清洗结果。',
  }
  return {
    key: `${input.path}|${input.sha256 ?? ''}|${input.bytes}|${actualRows}|${columns.join(',')}`,
    live,
    series,
    audit: auditProvenance(input, nowIso),
    baseline,
  }
}

/**
 * 0.3.23: explicit empty read-only view for a conversation that has produced
 * no real CSV / JSONL / Parquet data. It never falls back to the bundled
 * 30-row demo (`examples/sample_raw.csv`) and never reports a false FAIL.
 */
export function buildEmptyReadonlyView(args: {
  projectRoot: string
  baseline: BaselineCompatibility
  nowIso: string
  message?: string
}): SourceReadonlyView {
  const baseline = args.baseline
  const message = args.message ?? '当前对话暂无产出数据；未使用内置示例/默认 demo 顶替，暂不判定漂移门禁。'
  const live: JsonRecord = {
    schema: 'scidata-audit/v1',
    readonly: true,
    available: true,
    empty: true,
    auditMode: 'empty-conversation',
    generatedAt: args.nowIso,
    tool: 'scidata-pipeline',
    version: PYTHON_CORE_VERSION,
    rows: 0,
    cleaning: {
      rowsIn: 0,
      rowsOut: 0,
      rowsDropped: 0,
      missingCells: 0,
      missingRate: 0,
      retainedRatio: 1,
      filled: 0,
      clipped: 0,
      outlierCandidates: 0,
      fillStrategy: null,
      outlierMethod: null,
      pending: true,
      fill: {},
      clip: {},
    },
    columns: [],
    columnTypes: {},
    gates: { schema: 'EMPTY', quality: 'EMPTY', drift: 'EMPTY', overall: 'EMPTY' },
    drift: {
      checked: 0,
      passed: 0,
      warned: 0,
      failed: 0,
      maxPsi: null,
      baselineApplicable: false,
      baselineStatus: 'missing',
      baselineSource: null,
      baselineRows: null,
      baselineManaged: false,
      baselineCreatedAt: null,
      baselineInputSha256: null,
      baselineContractSha256: null,
      needsRebuild: false,
      message,
    },
    baseline: {
      ...baseline,
      applicable: false,
      status: 'missing',
      path: null,
      source: null,
      rows: null,
      managed: false,
      message,
    },
    fingerprint: null,
    input: { path: '', name: '', sha256: null, bytes: 0 },
    contract: {
      sha256: null,
      baselineSource: null,
      baselineApplicable: false,
      baselineStatus: 'missing',
      baselineManaged: false,
      baselineCreatedAt: null,
      needsRebuild: false,
      message,
    },
    runtime: { python: null, pandas: null, platform: null },
    git: { commit: null, dirty: null },
    summary: {
      samples: 0,
      primaryMetric: null,
      mean: null,
      std: null,
      metrics: {},
      groups: { idColumns: [], unique: {} },
      cost: { count: null, mean: null, p50: null, max: null, total: null },
    },
    sourceNote: '当前对话暂无产出数据：未使用内置示例/默认 demo 顶替；只读审计为空，不执行清洗。',
    emptyReason: message,
  }
  const audit: JsonRecord = {
    checked: 0,
    total: 0,
    algorithm: 'sha256',
    generatedAt: args.nowIso,
    note: '当前对话暂无数据，未校验任何文件，也未使用构建期 demo 产物。',
    files: [],
  }
  return { key: `empty|${args.projectRoot}`, live, series: null, audit, baseline }
}

function datasetExistsReadError(dataset: DatasetFormatInfo): boolean {
  return !dataset.input.exists || (dataset.columns.length === 0 && dataset.input.bytes > 0)
}