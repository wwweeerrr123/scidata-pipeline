import type { CommandDefinition, CommandInvocation, CommandResult } from '@deepseek-ai/dsh-commands'
import { PYTHON_CORE_VERSION } from '../version.ts'
import { buildAuditCard } from './audit-card.ts'

// Node builtins (`node:crypto`, `node:fs/promises`, `node:path`) are loaded
// lazily inside the async loaders below: `buildAuditFromArtifacts` stays a pure
// synchronous function and importing the plugin never pays for those modules.

/**
 * Read-only audit snapshot shared with the Python core (schema
 * `scidata-audit/v1`, see `src/scidata_pipeline/audit.py`).
 *
 * The host command `/scidata-audit` only reads JSON artifacts that a real run
 * already wrote to disk (summary / manifest / validation / contract). It never
 * runs cleaning, never writes files and never calls a model; the dashboard
 * merges the snapshot into its embedded (build-time) real-run snapshot when a
 * refresh succeeds and silently keeps the embedded one otherwise.
 */
export const AUDIT_SCHEMA = 'scidata-audit/v1'
export const AUDIT_DIR_ENV = 'SCIDATA_AUDIT_DIR'
export const AUDIT_FILES = {
  manifest: 'demo-run-manifest.json',
  summary: 'demo-summary.json',
  validation: 'validation-demo.json',
  contract: 'contract-demo.yaml',
} as const

export type JsonObject = Record<string, unknown>

export interface AuditArtifacts {
  readonly summary?: JsonObject | null
  readonly manifest?: JsonObject | null
  readonly validation?: JsonObject | null
  readonly contractSha256?: string | null
}

export interface AuditSnapshot extends JsonObject {
  readonly schema: string
  readonly readonly: true
  readonly available: boolean
  readonly checkedAt?: string
  readonly dir?: string
  readonly source?: string
}

function asRecord(value: unknown): JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as JsonObject) : {}
}

function toInt(value: unknown): number {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? Math.trunc(parsed) : 0
}

function round6(value: number): number {
  return Math.round(value * 1e6) / 1e6
}

function ratio(part: number, whole: number): number {
  if (!whole) return 0
  return round6(part / whole)
}

function fillCounts(cleaning: JsonObject): Record<string, number> {
  const filled = asRecord(cleaning.filled)
  const out: Record<string, number> = {}
  for (const [name, count] of Object.entries(filled)) out[name] = toInt(count)
  return out
}

function clipDetails(cleaning: JsonObject): Record<string, JsonObject> {
  const clip = asRecord(cleaning.clip)
  const out: Record<string, JsonObject> = {}
  for (const [name, item] of Object.entries(clip)) {
    const info = asRecord(item)
    out[name] = {
      clipped: toInt(info.clipped),
      low: info.low ?? null,
      high: info.high ?? null,
      method: info.method ?? null,
    }
  }
  return out
}

function gateOk(value: unknown, fallback: boolean): boolean {
  if (value === undefined || value === null) return fallback
  if (typeof value === 'object' && !Array.isArray(value)) {
    const record = value as JsonObject
    return record.ok === undefined ? fallback : Boolean(record.ok)
  }
  return Boolean(value)
}

export function auditGates(validation: JsonObject | null | undefined): Record<string, string> {
  if (!validation || Object.keys(validation).length === 0) {
    return { schema: 'UNKNOWN', quality: 'UNKNOWN', drift: 'UNKNOWN', overall: 'UNKNOWN' }
  }
  const schemaOk = gateOk(validation.schema, true)
  const driftOk = validation.drift === undefined || validation.drift === null ? true : gateOk(validation.drift, true)
  const qualityOk = gateOk(validation.quality, true)
  const declared = validation.ok === undefined ? schemaOk && driftOk && qualityOk : Boolean(validation.ok)
  const overall = declared && schemaOk && driftOk && qualityOk
  return {
    schema: schemaOk ? 'OK' : 'FAIL',
    quality: qualityOk ? 'OK' : 'FAIL',
    drift: driftOk ? 'OK' : 'FAIL',
    overall: overall ? 'PASS' : 'FAIL',
  }
}

function driftColumns(validation: JsonObject | null | undefined): JsonObject[] {
  if (!validation) return []
  const columns = asRecord(asRecord(validation.drift).columns)
  return Object.keys(columns)
    .sort()
    .map(name => {
      const item = asRecord(columns[name])
      const reasons = Array.isArray(item.reasons) ? item.reasons.map(String) : []
      return {
        name,
        type: typeof item.type === 'string' && item.type ? item.type : 'unknown',
        count: item.count ?? null,
        missingRatio: item.missing_ratio ?? null,
        psi: item.psi ?? null,
        ks: item.ks ?? null,
        js: item.js ?? null,
        status: typeof item.status === 'string' && item.status ? item.status : 'ok',
        reasons,
      } as JsonObject
    })
}

/** Same derivation as `scidata_pipeline.audit.build_audit` (parity-tested). */
export function buildAuditFromArtifacts(input: AuditArtifacts = {}): AuditSnapshot {
  const summary = asRecord(input.summary ?? {})
  const manifest = asRecord(input.manifest ?? {})
  const validation = input.validation && typeof input.validation === 'object' ? input.validation : null
  const summaryHas = Object.keys(summary).length > 0
  const manifestHas = Object.keys(manifest).length > 0
  const validationHas = validation !== null && Object.keys(validation).length > 0

  const summaryCleaning = asRecord(summary.cleaning)
  const cleaning = Object.keys(summaryCleaning).length > 0 ? summaryCleaning : asRecord(manifest.cleaning)
  const fill = fillCounts(cleaning)
  const clip = clipDetails(cleaning)
  const filledTotal = Object.values(fill).reduce((sum, value) => sum + value, 0)
  const clippedTotal = Object.values(clip).reduce((sum, item) => sum + toInt(item.clipped), 0)
  const rowsIn = toInt(cleaning.rows_in)
  const rowsOut = toInt(cleaning.rows_out)
  const rowsDropped = toInt(cleaning.rows_dropped)
  const summarySamples = summary.samples
  const rawSamples = summarySamples === undefined || summarySamples === null ? rowsOut || rowsIn : summarySamples
  const samples = toInt(rawSamples)

  const columns = driftColumns(validation)
  for (const column of columns) {
    const name = String(column.name)
    column.filled = fill[name] ?? 0
    column.clipped = toInt(asRecord(clip[name]).clipped)
  }

  const firstInput = Array.isArray(manifest.inputs) && manifest.inputs.length > 0 ? asRecord(manifest.inputs[0]) : {}
  const manifestCleaning = Object.keys(asRecord(manifest.cleaning)).length > 0 ? asRecord(manifest.cleaning) : cleaning
  const gates = auditGates(validation)
  const driftSummary = asRecord(asRecord(validation?.drift).summary)

  const metrics: Record<string, JsonObject> = {}
  for (const [name, stats] of Object.entries(asRecord(summary.metrics))) {
    const record = asRecord(stats)
    metrics[name] = {
      count: record.count ?? null,
      mean: record.mean ?? null,
      std: record.std ?? null,
      min: record.min ?? null,
      max: record.max ?? null,
    }
  }
  const cost = asRecord(summary.cost_ms)
  const runtime = asRecord(manifest.runtime)
  const git = asRecord(manifest.git)
  const groupsSrc = asRecord(summary.groups)
  const idColumns = Array.isArray(groupsSrc.id_columns) ? groupsSrc.id_columns.map(String) : []
  const groupUnique: Record<string, unknown> = {}
  for (const name of Object.keys(groupsSrc).sort()) {
    if (name !== 'id_columns') groupUnique[name] = groupsSrc[name]
  }

  return {
    schema: AUDIT_SCHEMA,
    readonly: true,
    available: summaryHas || manifestHas || validationHas,
    generatedAt: manifest.generated_at || (validationHas ? validation?.generated_at : undefined) || null,
    tool: manifest.tool || 'scidata-pipeline',
    version: manifest.version || PYTHON_CORE_VERSION,
    rows: samples,
    cleaning: {
      rowsIn,
      rowsOut,
      rowsDropped,
      missingCells: filledTotal,
      missingRate: ratio(filledTotal, rowsIn),
      retainedRatio: ratio(rowsOut, rowsIn),
      filled: filledTotal,
      clipped: clippedTotal,
      fillStrategy: manifestCleaning.fill_strategy ?? null,
      outlierMethod: manifestCleaning.outlier_method ?? null,
      fill,
      clip,
    },
    columns,
    gates,
    drift: {
      checked: toInt(driftSummary.checked) || columns.length,
      passed: toInt(driftSummary.passed),
      warned: toInt(driftSummary.warned),
      failed: toInt(driftSummary.failed),
      maxPsi: driftSummary.max_psi ?? null,
    },
    fingerprint: manifest.fingerprint ?? null,
    input: {
      name: firstInput.name ?? null,
      sha256: firstInput.sha256 ?? null,
      bytes: firstInput.bytes ?? null,
    },
    contract: { sha256: input.contractSha256 ?? null },
    runtime: {
      python: runtime.python ?? null,
      pandas: runtime.pandas ?? null,
      platform: runtime.platform ?? null,
    },
    git: {
      commit: git.commit ?? null,
      dirty: git.dirty ?? null,
    },
    summary: {
      samples,
      primaryMetric: summary.primary_metric ?? null,
      mean: summary.mean ?? null,
      std: summary.std ?? null,
      metrics,
      groups: {
        idColumns,
        unique: groupUnique,
      },
      cost: {
        count: cost.count ?? null,
        mean: cost.mean ?? null,
        p50: cost.p50 ?? null,
        max: cost.max ?? null,
        total: cost.total ?? null,
      },
    },
  }
}

async function readJsonFile(path: string): Promise<JsonObject | null> {
  try {
    const { readFile } = await import('node:fs/promises')
    const text = await readFile(path, 'utf8')
    const parsed: unknown = JSON.parse(text)
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? (parsed as JsonObject) : null
  } catch {
    return null
  }
}

async function sha256File(path: string): Promise<string | null> {
  try {
    const { createHash } = await import('node:crypto')
    const { readFile } = await import('node:fs/promises')
    const bytes = await readFile(path)
    return `sha256:${createHash('sha256').update(bytes).digest('hex')}`
  } catch {
    return null
  }
}

export interface AuditSnapshotOptions {
  readonly projectRoot?: string
  readonly env?: NodeJS.ProcessEnv
  readonly dir?: string
  readonly checkedAt?: string
}

/** Read the four artifacts from disk (read-only) and build the snapshot. */
export async function loadAuditSnapshot(options: AuditSnapshotOptions = {}): Promise<AuditSnapshot> {
  const env = options.env ?? process.env
  const { join, resolve } = await import('node:path')
  const dir = options.dir ?? env[AUDIT_DIR_ENV] ?? resolve(options.projectRoot ?? process.cwd(), 'bench', 'quality')
  const manifest = await readJsonFile(join(dir, AUDIT_FILES.manifest))
  const summary = await readJsonFile(join(dir, AUDIT_FILES.summary))
  const validation = await readJsonFile(join(dir, AUDIT_FILES.validation))
  const contractSha256 = await sha256File(join(dir, AUDIT_FILES.contract))
  const snapshot = buildAuditFromArtifacts({ summary, manifest, validation, contractSha256 })
  const checkedAt = options.checkedAt ?? new Date().toISOString()
  if (!snapshot.available) {
    return { ...snapshot, checkedAt, dir, source: 'host-files', reason: 'summary / manifest / validation 产物均不存在或不可读' }
  }
  return { ...snapshot, checkedAt, dir, source: 'host-files' }
}

/** Compact human-readable text for the non-UI `/scidata-audit text` form. */
export function formatAuditText(snapshot: JsonObject): string {
  const cleaning = asRecord(snapshot.cleaning)
  const gates = asRecord(snapshot.gates)
  const drift = asRecord(snapshot.drift)
  const input = asRecord(snapshot.input)
  const contract = asRecord(snapshot.contract)
  const missingRate = (Number(cleaning.missingRate) || 0) * 100
  const retained = (Number(cleaning.retainedRatio) || 0) * 100
  return [
    `[audit] schema=${String(snapshot.schema)} readonly=true version=${String(snapshot.version)}`,
    `[audit] 样本数=${String(snapshot.rows)} 行数 ${String(cleaning.rowsIn)}->${String(cleaning.rowsOut)} 丢弃=${String(cleaning.rowsDropped)} 填充=${String(cleaning.filled)} 截断=${String(cleaning.clipped)} 缺失率=${missingRate.toFixed(2)}% 保留率=${retained.toFixed(1)}%`,
    `[audit] gates: schema=${String(gates.schema)} quality=${String(gates.quality)} drift=${String(gates.drift)} overall=${String(gates.overall)} columns=${String(drift.checked)} failed=${String(drift.failed)} max_psi=${String(drift.maxPsi)}`,
    `[audit] fingerprint=${String(snapshot.fingerprint)} input_sha256=${String(input.sha256)}`,
    `[audit] contract=${String(contract.sha256)}`,
  ].join('\n')
}

export interface AuditCommandOptions extends AuditSnapshotOptions {}

/**
 * `/scidata-audit [snapshot|text|card]` — read-only host command used by the
 * dashboard's live adapter and reusable by other DSH plugins/commands.
 * `snapshot` (default) returns the JSON envelope the client merges; `text`
 * prints the compact summary; `card` (0.3.40) returns the structured
 * `scidata-audit-card/v1` JSON card for report generators / ecosystem reuse.
 */
export function createAuditCommand(options: AuditCommandOptions = {}): CommandDefinition {
  return {
    name: 'scidata-audit',
    description: 'Read-only SciData audit snapshot (summary/manifest/validate artifacts). Never modifies data.',
    input: {
      hint: 'snapshot (JSON envelope for the dashboard), text (compact summary), or card (structured audit card)',
    },
    recordInput: false,
    handler: async (invocation: CommandInvocation): Promise<CommandResult> => {
      const raw = invocation.rawInput.trim()
      const mode = raw === '' ? 'snapshot' : raw
      if (mode !== 'snapshot' && mode !== 'text' && mode !== 'card') {
        return { kind: 'error', text: `Unknown scidata-audit mode "${raw}" (expected: snapshot | text | card)` }
      }
      try {
        const snapshot = await loadAuditSnapshot(options)
        if (mode === 'text') return { kind: 'success', text: formatAuditText(snapshot) }
        if (mode === 'card') {
          const card = buildAuditCard(snapshot, {
            checkedAt: typeof snapshot.checkedAt === 'string' ? snapshot.checkedAt : null,
          })
          return { kind: 'success', text: JSON.stringify(card) }
        }
        return { kind: 'success', text: JSON.stringify(snapshot) }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        return { kind: 'error', text: `scidata-audit failed: ${message}` }
      }
    },
  }
}

/** `stat`-based existence probe kept for tests/diagnostics (read-only). */
export async function auditArtifactExists(path: string): Promise<boolean> {
  try {
    const { stat } = await import('node:fs/promises')
    return (await stat(path)).isFile()
  } catch {
    return false
  }
}