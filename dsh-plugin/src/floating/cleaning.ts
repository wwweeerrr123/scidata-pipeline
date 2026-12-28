/**
 * Explicit, confirm-gated cleaning runs behind both data panels (0.3.15).
 *
 * Read-only boundary:
 *   - Loading defaults, columns, presets and history never runs Python and
 *     never modifies any source file.
 *   - Only `confirm()` (POST /api/cleaning/confirm, i.e. a human clicking the
 *     「确认并清洗」 button in a panel) invokes the existing Python Core 1.0.4
 *     CLI on a derived config written inside the plugin state dir.
 *   - Original input / config / audit artifacts are only read; SHA-256 before
 *     and after proves the original file stayed unchanged. Outputs live in a
 *     per-run directory (`cleaning-runs/<runId>/`) with a `trace.json`, so
 *     every confirmed result is reproducible and traceable.
 */
import { spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, rename, stat, writeFile } from 'node:fs/promises'
import { basename, delimiter, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml'
import { auditGates, buildAuditFromArtifacts, type JsonObject } from '../scidata/audit.ts'
import { resolveScidataProjectRootSync } from '../scidata/projectRoot.ts'
import { PYTHON_CORE_VERSION } from '../version.ts'
import { buildSourceReadonlyView, isDerivedOutputPath, isMissingToken, readBaselineCompatibility, type BaselineCompatibility, type SourceReadonlyView } from './sourceAudit.ts'
import {
  CLEANING_PRESETS_SCHEMA,
  CLEANING_TRACE_SCHEMA,
  DEFAULT_CLEANING_RULES,
  DEFAULT_CLEANING_SOURCE,
  FILL_STRATEGIES,
  OUTLIER_METHODS,
  cleaningRuleSummary,
  parseCleaningRules,
  rulesFromConfig,
  rulesToConfigFields,
  sameCleaningRules,
  type CleaningPreset,
  type CleaningRules,
} from '../cleaning/rules.ts'

export const CLEANING_STATE_SCHEMA = 'scidata-cleaning-state/v1'

export type PythonRunnerImpl = (command: {
  readonly python: string
  readonly args: readonly string[]
  readonly cwd: string
  readonly env: NodeJS.ProcessEnv
  readonly timeoutMs: number
}) => Promise<{ exitCode: number; stdout: string; stderr: string }>

export interface CleaningRunResults {
  readonly rowsIn: number
  readonly rowsOut: number
  readonly rowsDropped: number
  readonly missingCells: number
  readonly missingRate: number
  readonly retainedRatio: number
  readonly filled: number
  readonly clipped: number
  readonly fillStrategy: string | null
  readonly outlierMethod: string | null
  readonly gates: Record<string, string>
  readonly fingerprint: string | null
  readonly samples: number
  readonly primaryMetric: string | null
  readonly primaryMean: number | null
}

export interface CleaningRunRecord {
  readonly id: string
  readonly schema: typeof CLEANING_TRACE_SCHEMA
  readonly createdAt: string
  readonly triggeredBy: 'explicit-confirm'
  readonly rules: CleaningRules
  readonly presetId: string | null
  readonly presetName: string | null
  readonly input: {
    readonly path: string
    readonly name: string
    readonly sha256Before: string
    readonly sha256After: string
    readonly bytesBefore: number
    readonly bytesAfter: number
    readonly unchanged: boolean
  }
  readonly config: { readonly path: string; readonly sha256: string }
  /** 0.3.21: derived copy used only for Python validate when CSV used non-pandas missing markers (e.g. `--` / `?`). */
  readonly validationInput?: {
    readonly path: string
    readonly sourcePath: string
    readonly normalized: boolean
    readonly normalizedCells: number
    readonly sha256: string
    readonly bytes: number
  }
  readonly artifacts: {
    readonly dir: string
    readonly config: string
    readonly cleaned: string
    readonly summary: string
    readonly manifest: string
    readonly validation: string | null
    readonly trace: string
  }
  readonly python: { readonly executable: string; readonly exitCode: number }
  readonly validationExitCode: number | null
  readonly durationMs: number
  readonly results: CleaningRunResults
}

export interface CleaningSourceInfo {
  /** `default` = configs/demo.yaml + its input; `auto` = newest workspace/session CSV/JSONL/Parquet output; `file` = user-bound path; `pasted` = derived copy of pasted CSV. */
  readonly kind: 'default' | 'auto' | 'file' | 'pasted'
  readonly label: string
  readonly path: string
  readonly exists: boolean
  readonly bytes: number
  readonly sha256: string | null
  readonly bound: boolean
  /** True when the source was auto-discovered from the current workspace/session. */
  readonly auto: boolean
  /** Data format detected from the path suffix: csv / jsonl / json / parquet / unknown. */
  readonly format: string
  /** 0.3.20: true when a manually bound path looks like a cleaned/derived output. */
  readonly derived: boolean
  /** 0.3.20: explicit distinction between original inputs and derived outputs. */
  readonly role: 'raw-input' | 'derived-output' | 'default-demo' | 'pasted-input'
}

export interface CleaningStatePayload {
  readonly ok: true
  readonly schema: typeof CLEANING_STATE_SCHEMA
  readonly pluginVersion: string
  readonly readonly: true
  readonly defaults: CleaningRules
  readonly defaultsSource: string
  readonly defaultsConfig: string
  readonly defaultsConfigSha256: string | null
  readonly projectRoot: string
  readonly workspaceDir: string | null
  readonly columns: string[]
  readonly availableColumns: string[]
  readonly numericColumns: string[]
  readonly idColumns: string[]
  readonly rowCount: number
  readonly format: string
  readonly readError: string | null
  readonly input: { readonly path: string; readonly name: string; readonly exists: boolean; readonly bytes: number; readonly sha256: string | null }
  readonly source: CleaningSourceInfo
  /** Actionable explanation when data/columns are unavailable (never a bare "data unavailable"). */
  readonly sourceHint: string
  readonly presets: CleaningPreset[]
  readonly draft: CleaningRules
  readonly draftPresetId: string | null
  readonly draftClientId: string | null
  readonly draftUpdatedAt: string | null
  readonly running: boolean
  readonly error: string | null
  readonly lastRun: CleaningRunRecord | null
  readonly history: CleaningRunRecord[]
  /** 0.3.21: saved/rebuilt current-dataset baseline status (never auto-cleans). */
  readonly baseline: BaselineCompatibility
  readonly baselineManaged: boolean
  readonly baselineCreatedAt: string | null
  readonly baselineInputSha256: string | null
  readonly baselineCanRebuild: boolean
}

export class CleaningError extends Error {
  readonly status: number
  readonly code: string
  constructor(status: number, code: string, message: string) {
    super(message)
    this.name = 'CleaningError'
    this.status = status
    this.code = code
  }
}

export interface CleaningManagerOptions {
  readonly stateDir: string
  readonly projectRoot?: string | null
  /** Session workspace directory used to locate the real repository / bound CSV files. */
  readonly workspaceDir?: string | null
  readonly auditDir?: string | null
  readonly env?: NodeJS.ProcessEnv
  readonly pythonPath?: string | null
  readonly pluginVersion: string
  readonly runPython?: PythonRunnerImpl
  readonly timeoutMs?: number
  readonly now?: () => Date
}

interface SourceOverride {
  readonly kind: 'file' | 'pasted'
  readonly path: string
  readonly name?: string
}

/** 0.3.21: index entry for an explicitly rebuilt baseline contract stored under stateDir/baselines. */
interface CleaningBaselineRecord {
  readonly id: string
  readonly inputPath: string
  readonly inputName: string
  readonly inputSha256: string
  readonly inputBytes: number
  readonly inputRows: number
  readonly source: string
  readonly rows: number
  readonly contractPath: string
  readonly contractSha256: string
  readonly profileConfigPath: string
  readonly createdAt: string
  readonly python: string
  readonly pluginVersion: string
  readonly pythonCoreVersion: string
  /** 0.3.21: profile ran on a derived CSV copy where `--` / `?` cells were normalized to empty. */
  readonly inputNormalization?: { readonly cells: number; readonly derivedFile: string }
}

interface PersistedState {
  schema: string
  presets: CleaningPreset[]
  draft: CleaningRules
  draftPresetId: string | null
  draftClientId: string | null
  draftUpdatedAt: string | null
  history: CleaningRunRecord[]
  sourceOverride?: SourceOverride | null
  baselines?: CleaningBaselineRecord[]
}

interface BaseConfigInfo {
  readonly path: string
  readonly text: string
  readonly sha256: string
  readonly raw: Record<string, unknown>
  readonly rules: CleaningRules
  readonly inputPath: string
}

type DatasetFormat = 'csv' | 'jsonl' | 'json' | 'parquet' | 'unknown'

interface DatasetInfo {
  readonly columns: string[]
  readonly numericColumns: string[]
  readonly availableColumns: string[]
  readonly idColumns: string[]
  readonly rowCount: number
  readonly format: DatasetFormat
  readonly readError: string | null
  readonly input: { path: string; name: string; exists: boolean; bytes: number; sha256: string | null }
}

const MAX_PASTED_CSV_BYTES = 5 * 1024 * 1024
const SUPPORTED_DATA_SUFFIXES = new Set(['.csv', '.jsonl', '.ndjson', '.json', '.parquet'])
// Auto-discovery only considers tabular data formats (never arbitrary .json
// manifests such as package.json / tsconfig.json / summaries); manual path
// binding still accepts .json as before.
const AUTO_DATA_SUFFIXES = new Set(['.csv', '.jsonl', '.ndjson', '.parquet'])
// Workspace auto-discovery skips dependency/VCS/build/scratch folders and the
// plugin's own derived state; user-facing output dirs (output/outputs/exports/
// results/out) are deliberately NOT skipped.
const AUTO_SKIP_DIRS = new Set([
  '.git', '.hg', '.svn', '.dsh', '.venv', 'venv', 'env', '.pydeps', '.pnpm-store',
  '__pycache__', '.pytest_cache', '.mypy_cache', '.ruff_cache', 'site-packages',
  'node_modules', 'dist', 'build', 'coverage', '.next', '.cache', 'wheels', 'worktrees',
  'tmp', 'temp', 'publish', 'screenshots',
])
// Inside the scidata-pipeline checkout (also when the session workspace is its
// parent folder), skip bundled fixtures/examples/source dirs but keep walking
// output dirs such as out/outputs/exports/results where sessions write new data.
const REPO_SKIP_DIRS = new Set([
  'examples', 'scidata-demo', 'tests', 'test', '__tests__', 'bench', 'benchmarks',
  'fixtures', 'testdata', 'test-data', 'configs', 'src', 'scripts', 'docs',
  '.github', 'locale', 'floating', 'lib', 'assets',
])
const PARQUET_INSPECT_SCRIPT = [
  'import json, sys',
  'from pathlib import Path',
  'p = Path(sys.argv[1])',
  'try:',
  '    import pyarrow as pa',
  '    import pyarrow.parquet as pq',
  'except Exception as exc:',
  "    raise SystemExit(\"读取 Parquet 需要额外依赖 pyarrow（pip install 'scidata-pipeline[parquet]'）：\" + str(exc))",
  'pf = pq.ParquetFile(str(p))',
  'schema = pf.schema_arrow',
  'cols = [str(f.name) for f in schema]',
  'numeric = []',
  'for f in schema:',
  '    t = f.type',
  '    if pa.types.is_integer(t) or pa.types.is_floating(t) or pa.types.is_decimal(t):',
  '        numeric.append(str(f.name))',
  'if not numeric:',
  '    try:',
  '        import pandas as pd',
  '        sample = next(pf.iter_batches(batch_size=200), None)',
  '        if sample is not None:',
  '            df = sample.to_pandas()',
  '            for c in df.columns:',
  '                s = df[c].dropna()',
  '                if len(s) == 0 or pd.api.types.is_bool_dtype(s):',
  '                    continue',
  '                try:',
  '                    conv = pd.to_numeric(s, errors="coerce")',
  '                    if int(conv.notna().sum()) == len(s) and len(s) > 0:',
  '                        numeric.append(str(c))',
  '                except Exception:',
  '                    pass',
  '    except Exception:',
  '        pass',
  'print(json.dumps({"columns": cols, "numericColumns": numeric, "rowCount": int(pf.metadata.num_rows)}, ensure_ascii=False))',
].join('\n')

function detectDataFormat(inputPath: string): DatasetFormat {
  const lower = inputPath.toLowerCase()
  if (lower.endsWith('.csv')) return 'csv'
  if (lower.endsWith('.jsonl') || lower.endsWith('.ndjson')) return 'jsonl'
  if (lower.endsWith('.json')) return 'json'
  if (lower.endsWith('.parquet')) return 'parquet'
  return 'unknown'
}

function formatLabel(format: DatasetFormat): string {
  if (format === 'csv') return 'CSV'
  if (format === 'jsonl') return 'JSONL'
  if (format === 'json') return 'JSON'
  if (format === 'parquet') return 'Parquet'
  return '数据文件'
}

function isWithinDir(candidate: string, parent: string): boolean {
  const c = resolve(candidate)
  const p = resolve(parent)
  if (process.platform === 'win32') {
    const cl = c.toLowerCase()
    const pl = p.toLowerCase()
    return cl === pl || cl.startsWith(pl.endsWith('\\') ? pl : `${pl}\\`)
  }
  return c === p || c.startsWith(p.endsWith('/') ? p : `${p}/`)
}

/**
 * 0.3.18: locate the newest conversation/workspace-produced tabular data file
 * (CSV / JSONL / NDJSON / JSON / Parquet). Metadata-only (stat) read; the
 * chosen file is inspected read-only by `readDatasetInfo`, never modified.
 */
async function discoverLatestWorkspaceData(workspaceDir: string, projectRoot: string, stateDir: string): Promise<{ pick: { path: string; mtimeMs: number; size: number } | null; skippedDerived: string[] }> {
  const root = resolve(workspaceDir)
  const rootInfo = await stat(root).catch(() => null)
  if (!rootInfo?.isDirectory()) return { pick: null, skippedDerived: [] }
  const candidates: Array<{ path: string; mtimeMs: number; size: number }> = []
  const skippedDerived: string[] = []
  let visitedDirs = 0
  let visitedEntries = 0
  const MAX_DEPTH = 6
  const MAX_DIRS = 900
  const MAX_ENTRIES = 6000
  async function walk(dir: string, depth: number): Promise<void> {
    if (depth > MAX_DEPTH || visitedDirs >= MAX_DIRS || visitedEntries >= MAX_ENTRIES) return
    visitedDirs += 1
    let entries
    try { entries = await readdir(dir, { withFileTypes: true }) } catch { return }
    for (const entry of entries) {
      if (visitedEntries >= MAX_ENTRIES) return
      visitedEntries += 1
      const full = join(dir, entry.name)
      if (entry.isDirectory()) {
        if (entry.name.startsWith('.') || AUTO_SKIP_DIRS.has(entry.name.toLowerCase())) continue
        // Skip bundled fixtures/examples only inside the scidata-pipeline checkout;
        // its out/outputs/exports/results dirs remain discoverable.
        if (isWithinDir(full, projectRoot) && REPO_SKIP_DIRS.has(entry.name.toLowerCase())) continue
        if (isWithinDir(full, stateDir)) continue
        await walk(full, depth + 1)
        continue
      }
      if (!entry.isFile()) continue
      if (entry.name.startsWith('.')) continue
      const lower = entry.name.toLowerCase()
      const dot = lower.lastIndexOf('.')
      if (dot < 0 || !AUTO_DATA_SUFFIXES.has(lower.slice(dot))) continue
      if (stateDir && isWithinDir(full, stateDir)) continue
      let info
      try { info = await stat(full) } catch { continue }
      if (!info.isFile() || info.size <= 0) continue
      const resolved = resolve(full)
      // 0.3.20: never auto-bind pipeline-derived outputs (e.g. cleaned.csv):
      // auditing an already-cleaned result shows 0 missing / 0 clipped and
      // hides the raw input's real state. Manual path binding still works and
      // is labeled as a derived output.
      if (isDerivedOutputPath(resolved)) {
        skippedDerived.push(resolved)
        continue
      }
      candidates.push({ path: resolved, mtimeMs: info.mtimeMs, size: Number(info.size) })
    }
  }
  await walk(root, 0)
  if (candidates.length === 0) return { pick: null, skippedDerived }
  // Derived outputs (cleaned.csv etc.) were already excluded above, so the
  // newest remaining candidate is the newest raw/original table; a sibling
  // raw.csv therefore wins over the newer cleaned.csv produced from it.
  candidates.sort((a, b) => (b.mtimeMs - a.mtimeMs) || a.path.localeCompare(b.path))
  return { pick: candidates[0], skippedDerived }
}

const MAX_HISTORY = 20
const MAX_BASELINES = 64
const MAX_PYTHON_OUTPUT = 16 * 1024
const DEFAULT_TIMEOUT_MS = 120_000

function sha256Text(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

async function sha256File(path: string): Promise<string | null> {
  try {
    return createHash('sha256').update(await readFile(path)).digest('hex')
  } catch {
    return null
  }
}

async function fileBytes(path: string): Promise<number> {
  try {
    const info = await stat(path)
    return info.isFile() ? Number(info.size) : 0
  } catch {
    return 0
  }
}

async function readJsonRecord(path: string): Promise<JsonObject | null> {
  try {
    const parsed: unknown = JSON.parse(await readFile(path, 'utf8'))
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? (parsed as JsonObject) : null
  } catch {
    return null
  }
}

async function writeFileAtomic(path: string, text: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  const temp = `${path}.${process.pid}.${Date.now()}.tmp`
  await writeFile(temp, text, 'utf8')
  await rename(temp, path)
}

async function readTextOrNull(path: string): Promise<string | null> {
  try {
    return await readFile(path, 'utf8')
  } catch {
    return null
  }
}

/** Split one CSV record (respecting double quotes); enough for headers + numeric inference. */
function parseCsvLine(line: string): string[] {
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

function encodeCsvCell(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value
}

/**
 * 0.3.21: Python Core 1.0.4 `profile`/`validate` read CSV with pandas' default
 * NA list, which recognizes `N/A` / empty but not `--` / `?` — even though the
 * plugin's read-only audit and cleaning numeric inference already treat both
 * as missing. Normalize only those non-pandas missing markers in a derived
 * copy used by profile/validate so baseline and gate compare like-for-like
 * without touching the original input or Python core 1.0.4.
 */
function normalizeCoreCsvText(text: string): { text: string; cells: number } {
  const eol = text.includes('\r\n') ? '\r\n' : '\n'
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/)
  let cells = 0
  const out = lines.map((line, index) => {
    if (index === 0 || line === '') return line
    const parsed = parseCsvLine(line)
    let changed = false
    const next = parsed.map((cell) => {
      const lower = cell.trim().toLowerCase()
      if (lower === '--' || lower === '?') {
        cells += 1
        changed = true
        return ''
      }
      return cell
    })
    return changed ? next.map(encodeCsvCell).join(',') : line
  })
  return { text: out.join(eol), cells }
}

function numericLike(raw: string): boolean {
  const text = raw.trim()
  if (text === '') return true
  return /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(text)
}

function toFiniteInt(value: unknown): number {
  const n = Number(value)
  return Number.isFinite(n) ? Math.trunc(n) : 0
}

function toFiniteOrNull(value: unknown): number | null {
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

function cleanSpawnText(value: string): string {
  return value.length > MAX_PYTHON_OUTPUT ? `${value.slice(0, MAX_PYTHON_OUTPUT)}…` : value
}

function defaultRunPython(command: {
  python: string
  args: readonly string[]
  cwd: string
  env: NodeJS.ProcessEnv
  timeoutMs: number
}): Promise<{ exitCode: number; stdout: string; stderr: string }> {
  return new Promise((resolvePromise, reject) => {
    let child
    try {
      child = spawn(command.python, [...command.args], {
        cwd: command.cwd,
        env: command.env,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
    } catch (error) {
      reject(error)
      return
    }
    let stdout = ''
    let stderr = ''
    let settled = false
    const finish = (result: { exitCode: number; stdout: string; stderr: string }): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolvePromise(result)
    }
    const fail = (error: Error): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      reject(error)
    }
    const timer = setTimeout(() => {
      try { child.kill() } catch { /* already gone */ }
      fail(new Error(`Python 清洗超时（${Math.round(command.timeoutMs / 1000)}s）`))
    }, command.timeoutMs)
    timer.unref?.()
    child.stdout?.on('data', (chunk: Buffer) => {
      if (stdout.length < MAX_PYTHON_OUTPUT) stdout += chunk.toString('utf8')
    })
    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderr.length < MAX_PYTHON_OUTPUT) stderr += chunk.toString('utf8')
    })
    child.on('error', (error) => fail(error))
    child.on('close', (code) => finish({ exitCode: code === null ? -1 : code, stdout: cleanSpawnText(stdout), stderr: cleanSpawnText(stderr) }))
  })
}

function normalizePresetName(input: unknown): string {
  const name = typeof input === 'string' ? input.replace(/\s+/g, ' ').trim() : ''
  if (name.length < 1 || name.length > 40) throw new CleaningError(400, 'INVALID_PRESET_NAME', '规则名称需为 1–40 个字符')
  return name
}

function availableRulesMatch(rules: CleaningRules, draft: CleaningRules, availableColumns: readonly string[]): boolean {
  if (!sameCleaningRules(rules, draft)) return false
  return rules.valueColumns.every((col) => availableColumns.includes(col))
}


function numericCellKind(value: unknown): 'missing' | 'numeric' | 'text' {
  if (value === null || value === undefined) return 'missing'
  if (typeof value === 'number') return Number.isFinite(value) ? 'numeric' : 'text'
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (isMissingToken(trimmed)) return 'missing'
    return numericLike(trimmed) ? 'numeric' : 'text'
  }
  return 'text'
}

function inferJsonNumericColumns(columns: readonly string[], sample: readonly Record<string, unknown>[]): string[] {
  return columns.filter((col) => {
    let seen = false
    for (const row of sample) {
      const kind = numericCellKind(row[col])
      if (kind === 'missing') continue
      seen = true
      if (kind !== 'numeric') return false
    }
    return seen
  })
}

/** Read-only TS inspection of JSONL/NDJSON/JSON tabular records (no Python, no writes). */
function inspectJsonTable(text: string, format: 'jsonl' | 'json'): { columns: string[]; numericColumns: string[]; rowCount: number } {
  const records: Record<string, unknown>[] = []
  let rowCount = 0
  if (format === 'jsonl') {
    const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/)
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index].trim()
      if (!line) continue
      let parsed: unknown
      try { parsed = JSON.parse(line) } catch { throw new Error(`JSONL 第 ${index + 1} 行不是有效 JSON`) }
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        throw new Error(`JSONL 第 ${index + 1} 行不是 JSON 对象记录`)
      }
      rowCount += 1
      if (records.length < 200) records.push(parsed as Record<string, unknown>)
    }
    if (rowCount === 0) throw new Error('JSONL 文件为空')
  } else {
    let parsed: unknown
    try { parsed = JSON.parse(text.replace(/^\uFEFF/, '')) } catch { throw new Error('JSON 文件不是有效 JSON') }
    let items: unknown
    if (Array.isArray(parsed)) items = parsed
    else if (typeof parsed === 'object' && parsed !== null && Array.isArray((parsed as { records?: unknown }).records)) items = (parsed as { records: unknown[] }).records
    else if (typeof parsed === 'object' && parsed !== null) items = [parsed]
    else throw new Error('JSON 文件需要记录数组或 {"records": [...]}')
    for (const item of items as unknown[]) {
      if (typeof item !== 'object' || item === null || Array.isArray(item)) continue
      rowCount += 1
      if (records.length < 200) records.push(item as Record<string, unknown>)
    }
    if (rowCount === 0) throw new Error('JSON 文件中没有对象记录')
  }
  const columns: string[] = []
  for (const row of records) {
    for (const key of Object.keys(row)) if (!columns.includes(key)) columns.push(key)
  }
  return { columns, numericColumns: inferJsonNumericColumns(columns, records), rowCount }
}

export class CleaningManager {
  private readonly stateDir: string
  private readonly explicitProjectRoot: string
  private projectRoot: string
  private workspaceDir: string | null
  private readonly auditDir: string | null
  private readonly env: NodeJS.ProcessEnv
  private readonly explicitPython: string | null
  private readonly pluginVersion: string
  private readonly runPythonImpl: PythonRunnerImpl
  private readonly timeoutMs: number
  private readonly now: () => Date
  private readonly stateFile: string
  private readonly runsDir: string
  private readonly sourcesDir: string
  private readonly baselinesDir: string
  private defaultsConfigPath: string
  private sourceOverride: SourceOverride | null = null
  private autoSource: SourceOverride | null = null
  private autoStamp: string | null = null
  private skippedDerived: string[] = []
  private autoRescanInFlight: Promise<boolean> | null = null
  private baseConfigFound = false
  private baselines: CleaningBaselineRecord[] = []
  private baselineInfo: BaselineCompatibility = {
    applicable: false, status: 'missing', path: null, source: null, rows: null, message: '',
  }

  private defaults: CleaningRules = DEFAULT_CLEANING_RULES
  private defaultsConfigSha256: string | null = null
  private baseConfig: BaseConfigInfo | null = null
  private dataset: DatasetInfo = {
    columns: [], numericColumns: [], availableColumns: [], idColumns: [], rowCount: 0,
    format: 'unknown', readError: null,
    input: { path: '', name: '', exists: false, bytes: 0, sha256: null },
  }
  private presets: CleaningPreset[] = []
  private draft: CleaningRules = DEFAULT_CLEANING_RULES
  private draftPresetId: string | null = null
  private draftClientId: string | null = null
  private draftUpdatedAt: string | null = null
  private history: CleaningRunRecord[] = []
  private lastRun: CleaningRunRecord | null = null
  private lastRunLive: JsonObject | null = null
  private running = false
  private lastError: string | null = null
  private resolvedPython: string | null = null

  constructor(options: CleaningManagerOptions) {
    this.stateDir = options.stateDir
    this.env = { ...(options.env ?? process.env) }
    this.workspaceDir = typeof options.workspaceDir === 'string' && options.workspaceDir.trim() !== ''
      ? resolve(options.workspaceDir.trim())
      : null
    this.explicitProjectRoot = resolve(options.projectRoot ?? process.cwd())
    this.projectRoot = resolveScidataProjectRootSync({
      explicit: this.explicitProjectRoot,
      env: this.env,
      cwd: process.cwd(),
      workspaceDir: this.workspaceDir,
    })
    this.auditDir = options.auditDir ? resolve(options.auditDir) : null
    this.explicitPython = options.pythonPath?.trim() || this.env.SCIDATA_PYTHON?.trim() || null
    this.pluginVersion = options.pluginVersion
    this.runPythonImpl = options.runPython ?? defaultRunPython
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
    this.now = options.now ?? (() => new Date())
    this.stateFile = join(this.stateDir, 'cleaning-state.json')
    this.runsDir = join(this.stateDir, 'cleaning-runs')
    this.sourcesDir = join(this.stateDir, 'cleaning-sources')
    this.baselinesDir = join(this.stateDir, 'baselines')
    this.defaultsConfigPath = join(this.projectRoot, 'configs', 'demo.yaml')
  }

  /** Load defaults, dataset metadata, presets and the last confirmed run (read-only; never runs Python). */
  async init(): Promise<void> {
    await mkdir(this.runsDir, { recursive: true })
    await this.restoreSourceOverride()
    await this.refreshAutoSource()
    await this.loadSources(true)
    await this.loadPersistedState()
    // When the panel opened on an auto-bound workspace output (or a restored
    // manual file binding), keep the draft's columns valid for that dataset.
    this.normalizeDraftForDataset()
  }

  /** Re-scan the current workspace/session for its newest produced data file (metadata-only). */
  private async refreshAutoSource(): Promise<boolean> {
    if (this.sourceOverride || !this.workspaceDir) {
      const had = this.autoSource !== null || this.autoStamp !== null
      this.autoSource = null
      this.autoStamp = null
      return had
    }
    const discovered = await discoverLatestWorkspaceData(this.workspaceDir, this.projectRoot, this.stateDir)
    this.skippedDerived = discovered.skippedDerived
    const found = discovered.pick
    if (!found) {
      const had = this.autoSource !== null || this.autoStamp !== null
      this.autoSource = null
      this.autoStamp = null
      return had
    }
    const nextStamp = `${found.path}|${found.mtimeMs}|${found.size}`
    const changed = this.autoSource?.path !== found.path || this.autoStamp !== nextStamp
    this.autoSource = { kind: 'file', path: found.path, name: basename(found.path) }
    this.autoStamp = nextStamp
    return changed
  }

  /**
   * 0.3.19: re-discover the newest workspace/session output and reload the
   * read-only dataset metadata when the auto-bound file appeared, was updated
   * or disappeared. No-op while a manual path/pasted-CSV override is active.
   * Never runs cleaning.
   */
  async rescanAutoSource(): Promise<boolean> {
    if (this.sourceOverride || !this.workspaceDir) return false
    if (this.autoRescanInFlight) return this.autoRescanInFlight
    this.autoRescanInFlight = (async () => {
      const changed = await this.refreshAutoSource()
      if (!changed) return false
      await this.loadSources(false)
      this.normalizeDraftForDataset()
      this.lastError = null
      await this.persist()
      return true
    })().finally(() => { this.autoRescanInFlight = null })
    return this.autoRescanInFlight
  }

  /** Re-resolve the repository/workspace when the host opens a session from another folder. */
  async setWorkspace(workspaceDir: string | null, projectRoot?: string | null): Promise<CleaningStatePayload> {
    const nextWorkspace = typeof workspaceDir === 'string' && workspaceDir.trim() !== '' ? resolve(workspaceDir.trim()) : null
    const explicitRoot = typeof projectRoot === 'string' && projectRoot.trim() !== '' ? resolve(projectRoot.trim()) : this.explicitProjectRoot
    const nextRoot = resolveScidataProjectRootSync({
      explicit: explicitRoot,
      env: this.env,
      cwd: process.cwd(),
      workspaceDir: nextWorkspace,
    })
    if (nextRoot === this.projectRoot && nextWorkspace === this.workspaceDir) {
      // Same workspace/session reopen: re-scan for the newest produced output
      // unless the user explicitly bound a file/pasted CSV override.
      await this.rescanAutoSource()
      return this.getState()
    }
    this.workspaceDir = nextWorkspace
    this.projectRoot = nextRoot
    this.defaultsConfigPath = join(this.projectRoot, 'configs', 'demo.yaml')
    this.autoSource = null
    this.autoStamp = null
    await this.refreshAutoSource()
    await this.loadSources(false)
    this.normalizeDraftForDataset()
    await this.persist()
    return this.getState()
  }

  private async restoreSourceOverride(): Promise<void> {
    const raw = await readJsonRecord(this.stateFile)
    const candidate = raw && typeof raw.sourceOverride === 'object' && raw.sourceOverride !== null && !Array.isArray(raw.sourceOverride)
      ? (raw.sourceOverride as Record<string, unknown>)
      : null
    if (!candidate) { this.sourceOverride = null; return }
    const kind = candidate.kind === 'pasted' ? 'pasted' : candidate.kind === 'file' ? 'file' : null
    const path = typeof candidate.path === 'string' && candidate.path.trim() !== '' ? candidate.path.trim() : ''
    if (!kind || !path) { this.sourceOverride = null; return }
    this.sourceOverride = {
      kind,
      path: isAbsolute(path) ? path : resolve(this.projectRoot, path),
      name: typeof candidate.name === 'string' ? candidate.name : undefined,
    }
  }

  private async loadSources(initializePanels: boolean): Promise<void> {
    // Same source as conversation calls: `configs/demo.yaml` read by Python
    // Core 1.0.4 (`scidata_demo` / `scidata_run` default config path).
    this.baseConfig = null
    this.baseConfigFound = false
    const configText = await readTextOrNull(this.defaultsConfigPath)
    if (configText !== null) {
      try {
        const parsed = parseYaml(configText) as unknown
        if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
          const raw = parsed as Record<string, unknown>
          this.baseConfigFound = true
          this.baseConfig = {
            path: this.defaultsConfigPath,
            text: configText,
            sha256: sha256Text(configText),
            raw,
            rules: rulesFromConfig(raw, DEFAULT_CLEANING_RULES),
            inputPath: this.resolveInputPath(raw.input),
          }
        }
      } catch { /* invalid base config; defaults remain */ }
    }
    if (this.baseConfig) {
      this.defaults = this.baseConfig.rules
      this.defaultsConfigSha256 = this.baseConfig.sha256
    } else {
      // The installed plugin package does not ship configs/demo.yaml itself;
      // keep the exact same default rules and build a derived config from them
      // when a user binds a CSV (or the repo could not be located).
      this.defaults = {
        ...DEFAULT_CLEANING_RULES,
        valueColumns: [...DEFAULT_CLEANING_RULES.valueColumns],
        idColumns: [...DEFAULT_CLEANING_RULES.idColumns],
      }
      this.defaultsConfigSha256 = null
    }
    const defaultInputPath = this.baseConfig?.inputPath ?? join(this.projectRoot, 'examples', 'sample_raw.csv')
    const activeInputPath = this.sourceOverride?.path ?? this.autoSource?.path ?? defaultInputPath
    // Every explicit confirm still derives from configs/demo.yaml-shaped fields;
    // when the file is absent we synthesize those same default fields in memory.
    this.baseConfig = {
      path: this.defaultsConfigPath,
      text: this.baseConfig?.text ?? stringifyYaml({ input: defaultInputPath, ...rulesToConfigFields(this.defaults) }),
      sha256: this.baseConfig?.sha256 ?? sha256Text(stringifyYaml({ input: defaultInputPath, ...rulesToConfigFields(this.defaults) })),
      raw: this.baseConfig?.raw ?? { input: defaultInputPath, ...rulesToConfigFields(this.defaults) },
      rules: this.baseConfig?.rules ?? this.defaults,
      inputPath: activeInputPath,
    }
    this.dataset = await this.readDatasetInfo(activeInputPath, this.defaults.idColumns)
    await this.refreshBaselineInfo()
    // The built-in default preset must always exist and point at the same rules.
    const builtin = this.builtinPreset()
    this.presets = this.presets.some((preset) => preset.builtin)
      ? this.presets.map((preset) => (preset.builtin ? builtin : preset))
      : [builtin]
    if (initializePanels) {
      this.draft = this.defaults
      this.draftPresetId = 'builtin-default'
    }
  }

  private resolveInputPath(raw: unknown): string {
    if (typeof raw !== 'string' || raw.trim() === '') return join(this.projectRoot, 'examples', 'sample_raw.csv')
    const candidate = raw.trim()
    return isAbsolute(candidate) ? candidate : resolve(this.projectRoot, candidate)
  }

  private async inspectParquet(inputPath: string): Promise<{ columns: string[]; numericColumns: string[]; rowCount: number }> {
    const python = await this.resolvePython()
    const result = await this.runPythonImpl({
      python,
      args: ['-c', PARQUET_INSPECT_SCRIPT, inputPath],
      cwd: this.projectRoot,
      env: this.pythonEnv(),
      timeoutMs: 30_000,
    })
    if (result.exitCode !== 0) {
      const detail = (result.stderr || result.stdout || `exit ${result.exitCode}`).trim()
      throw new Error(detail.slice(0, 400))
    }
    const lines = result.stdout.trim().split(/\r?\n/).filter((line) => line.trim() !== '')
    let parsed: unknown = null
    try { parsed = JSON.parse(lines[lines.length - 1] ?? '') } catch { /* handled below */ }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      throw new Error('Parquet 只读列识别未返回有效 JSON')
    }
    const record = parsed as Record<string, unknown>
    const columns = Array.isArray(record.columns) ? record.columns.map(String) : []
    const numericColumns = Array.isArray(record.numericColumns) ? record.numericColumns.map(String).filter((col) => columns.includes(col)) : []
    const rowCount = toFiniteInt(record.rowCount)
    if (columns.length === 0) throw new Error('Parquet 文件没有可读取的列')
    return { columns, numericColumns, rowCount }
  }

  private async readDatasetInfo(inputPath: string, idColumns: readonly string[]): Promise<DatasetInfo> {
    const format = detectDataFormat(inputPath)
    const info = await stat(inputPath).catch(() => null)
    if (!info?.isFile()) {
      return {
        columns: [], numericColumns: [], availableColumns: [], idColumns: [...idColumns], rowCount: 0,
        format, readError: null,
        input: { path: inputPath, name: basename(inputPath), exists: false, bytes: 0, sha256: null },
      }
    }
    const bytes = await fileBytes(inputPath)
    const sha256 = await sha256File(inputPath)
    const baseInput = { path: inputPath, name: basename(inputPath), exists: true, bytes, sha256 }
    const failed = (readError: string, columns: string[] = [], rowCount = 0): DatasetInfo => ({
      columns, numericColumns: [], availableColumns: [], idColumns: [...idColumns], rowCount, format, readError, input: baseInput,
    })
    try {
      let columns: string[] = []
      let numericColumns: string[] = []
      let rowCount = 0
      if (format === 'csv') {
        const text = await readFile(inputPath, 'utf8')
        const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((line) => line.trim() !== '')
        if (lines.length === 0) return failed('CSV 文件为空（缺少表头）')
        columns = parseCsvLine(lines[0])
        const rows = lines.slice(1, 201).map((line) => parseCsvLine(line))
        numericColumns = columns.filter((_, index) => {
          let seen = false
          for (const row of rows) {
            const cell = row[index] ?? ''
            // Missing placeholders (``'' / N/A / -- / null``) do not disqualify a numeric column:
            // raw inputs commonly encode missing cells as N/A or -- (cleaned outputs fill them).
            if (isMissingToken(cell)) continue
            seen = true
            if (!numericLike(cell)) return false
          }
          return seen
        })
        rowCount = Math.max(0, lines.length - 1)
      } else if (format === 'jsonl' || format === 'json') {
        const text = await readFile(inputPath, 'utf8')
        const inspected = inspectJsonTable(text, format)
        columns = inspected.columns
        numericColumns = inspected.numericColumns
        rowCount = inspected.rowCount
      } else if (format === 'parquet') {
        const inspected = await this.inspectParquet(inputPath)
        columns = inspected.columns
        numericColumns = inspected.numericColumns
        rowCount = inspected.rowCount
      } else {
        return failed(`不支持的数据格式：${baseInput.name}（支持 CSV / JSONL / Parquet）`)
      }
      const availableColumns = numericColumns.filter((name) => !idColumns.includes(name))
      return {
        columns,
        numericColumns,
        availableColumns: availableColumns.length > 0 ? availableColumns : numericColumns,
        idColumns: [...idColumns],
        rowCount,
        format,
        readError: null,
        input: baseInput,
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return failed(message.slice(0, 400))
    }
  }

  private async loadPersistedState(): Promise<void> {
    const raw = await readJsonRecord(this.stateFile)
    if (!raw) return
    const loadedBaselines: CleaningBaselineRecord[] = []
    if (Array.isArray(raw.baselines)) {
      for (const entry of raw.baselines) {
        const record = this.parseBaselineRecord(entry)
        if (record) loadedBaselines.push(record)
      }
    }
    this.baselines = loadedBaselines.slice(0, MAX_BASELINES)
    await this.refreshBaselineInfo()
    const loadedPresets: CleaningPreset[] = []
    if (Array.isArray(raw.presets)) {
      for (const entry of raw.presets) {
        if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) continue
        const item = entry as Record<string, unknown>
        const id = typeof item.id === 'string' ? item.id.trim() : ''
        const name = typeof item.name === 'string' ? item.name.trim() : ''
        if (!id || !name || id === 'builtin-default' || loadedPresets.some((p) => p.id === id || p.name === name)) continue
        // Saved presets stay available across data-source switches: validate
        // their structure, and enforce current numeric columns only on use.
        const parsed = parseCleaningRules(item.rules)
        if (!parsed.ok || !parsed.rules) continue
        loadedPresets.push({
          id,
          name: name.slice(0, 40),
          builtin: false,
          rules: parsed.rules,
          createdAt: typeof item.createdAt === 'string' ? item.createdAt : null,
          updatedAt: typeof item.updatedAt === 'string' ? item.updatedAt : null,
        })
      }
    }
    this.presets = [this.builtinPreset(), ...loadedPresets]

    const draftParsed = parseCleaningRules(raw.draft, { availableColumns: this.availableColumns() })
    if (draftParsed.ok && draftParsed.rules) {
      this.draft = draftParsed.rules
      const wantedPreset = typeof raw.draftPresetId === 'string' ? raw.draftPresetId : null
      const preset = wantedPreset ? this.presets.find((p) => p.id === wantedPreset && sameCleaningRules(p.rules, this.draft)) : null
      this.draftPresetId = preset ? preset.id : (sameCleaningRules(this.draft, this.defaults) ? 'builtin-default' : null)
    } else {
      // Bound source or dataset changed since the draft was persisted: keep
      // the persisted draft values that still apply and normalize columns for
      // the current dataset (never silently runs cleaning).
      const structural = parseCleaningRules(raw.draft, { base: this.defaults })
      this.draft = structural.ok && structural.rules ? structural.rules : this.defaults
      this.draftPresetId = null
      this.normalizeDraftForDataset()
    }
    this.draftClientId = typeof raw.draftClientId === 'string' ? raw.draftClientId : null
    this.draftUpdatedAt = typeof raw.draftUpdatedAt === 'string' ? raw.draftUpdatedAt : null

    const history: CleaningRunRecord[] = []
    if (Array.isArray(raw.history)) {
      for (const entry of raw.history) {
        const record = this.parseRunRecord(entry)
        if (record) history.push(record)
      }
    }
    this.history = history.slice(0, MAX_HISTORY)
    this.lastRun = this.history[0] ?? null
    if (this.lastRun) {
      const live = await this.loadLiveForRun(this.lastRun)
      if (live) this.lastRunLive = live
    }
  }

  private parseBaselineRecord(value: unknown): CleaningBaselineRecord | null {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
    const record = value as Record<string, unknown>
    const text = (key: string): string => typeof record[key] === 'string' ? String(record[key]).trim() : ''
    const id = text('id')
    const inputPath = text('inputPath')
    const inputSha256 = text('inputSha256')
    const contractPath = text('contractPath')
    const profileConfigPath = text('profileConfigPath')
    if (!id || !inputPath || !inputSha256 || !contractPath) return null
    const rows = toFiniteInt(record.rows)
    return {
      id,
      inputPath,
      inputName: text('inputName') || basename(inputPath),
      inputSha256,
      inputBytes: toFiniteInt(record.inputBytes),
      inputRows: toFiniteInt(record.inputRows) || rows,
      source: text('source'),
      rows,
      contractPath,
      contractSha256: text('contractSha256'),
      profileConfigPath,
      createdAt: text('createdAt'),
      python: text('python'),
      pluginVersion: text('pluginVersion'),
      pythonCoreVersion: text('pythonCoreVersion') || PYTHON_CORE_VERSION,
    }
  }

  private parseRunRecord(value: unknown): CleaningRunRecord | null {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
    const record = value as Record<string, unknown>
    if (typeof record.id !== 'string' || !record.id.trim()) return null
    const rulesParsed = parseCleaningRules(record.rules)
    if (!rulesParsed.ok || !rulesParsed.rules) return null
    const artifacts = (typeof record.artifacts === 'object' && record.artifacts !== null ? record.artifacts : {}) as Record<string, unknown>
    if (typeof artifacts.dir !== 'string' || typeof artifacts.summary !== 'string' || typeof artifacts.manifest !== 'string') return null
    const input = (typeof record.input === 'object' && record.input !== null ? record.input : {}) as Record<string, unknown>
    const result = (typeof record.results === 'object' && record.results !== null ? record.results : {}) as Record<string, unknown>
    const python = (typeof record.python === 'object' && record.python !== null ? record.python : {}) as Record<string, unknown>
    const config = (typeof record.config === 'object' && record.config !== null ? record.config : {}) as Record<string, unknown>
    return {
      id: record.id,
      schema: CLEANING_TRACE_SCHEMA,
      createdAt: typeof record.createdAt === 'string' ? record.createdAt : '',
      triggeredBy: 'explicit-confirm',
      rules: rulesParsed.rules,
      presetId: typeof record.presetId === 'string' ? record.presetId : null,
      presetName: typeof record.presetName === 'string' ? record.presetName : null,
      input: {
        path: typeof input.path === 'string' ? input.path : '',
        name: typeof input.name === 'string' ? input.name : '',
        sha256Before: typeof input.sha256Before === 'string' ? input.sha256Before : '',
        sha256After: typeof input.sha256After === 'string' ? input.sha256After : '',
        bytesBefore: toFiniteInt(input.bytesBefore),
        bytesAfter: toFiniteInt(input.bytesAfter),
        unchanged: Boolean(input.unchanged),
      },
      config: {
        path: typeof config.path === 'string' ? config.path : String(artifacts.config ?? ''),
        sha256: typeof config.sha256 === 'string' ? config.sha256 : '',
      },
      artifacts: {
        dir: artifacts.dir,
        config: String(artifacts.config ?? join(artifacts.dir, 'config.yaml')),
        cleaned: String(artifacts.cleaned ?? join(artifacts.dir, 'cleaned.csv')),
        summary: artifacts.summary,
        manifest: artifacts.manifest,
        validation: typeof artifacts.validation === 'string' ? artifacts.validation : null,
        trace: String(artifacts.trace ?? join(artifacts.dir, 'trace.json')),
      },
      python: {
        executable: typeof python.executable === 'string' ? python.executable : '',
        exitCode: toFiniteInt(python.exitCode),
      },
      validationExitCode: record.validationExitCode === null || record.validationExitCode === undefined ? null : toFiniteInt(record.validationExitCode),
      durationMs: toFiniteInt(record.durationMs),
      results: {
        rowsIn: toFiniteInt(result.rowsIn),
        rowsOut: toFiniteInt(result.rowsOut),
        rowsDropped: toFiniteInt(result.rowsDropped),
        missingCells: toFiniteInt(result.missingCells),
        missingRate: toFiniteOrNull(result.missingRate) ?? 0,
        retainedRatio: toFiniteOrNull(result.retainedRatio) ?? 0,
        filled: toFiniteInt(result.filled),
        clipped: toFiniteInt(result.clipped),
        fillStrategy: typeof result.fillStrategy === 'string' ? result.fillStrategy : null,
        outlierMethod: typeof result.outlierMethod === 'string' ? result.outlierMethod : null,
        gates: (typeof result.gates === 'object' && result.gates !== null ? result.gates : {}) as Record<string, string>,
        fingerprint: typeof result.fingerprint === 'string' ? result.fingerprint : null,
        samples: toFiniteInt(result.samples),
        primaryMetric: typeof result.primaryMetric === 'string' ? result.primaryMetric : null,
        primaryMean: toFiniteOrNull(result.primaryMean),
      },
    }
  }

  private async persist(): Promise<void> {
    const persisted: PersistedState = {
      schema: CLEANING_PRESETS_SCHEMA,
      presets: this.presets.filter((preset) => !preset.builtin),
      draft: this.draft,
      draftPresetId: this.draftPresetId,
      draftClientId: this.draftClientId,
      draftUpdatedAt: this.draftUpdatedAt,
      history: this.history,
      sourceOverride: this.sourceOverride,
      baselines: this.baselines,
    }
    await writeFileAtomic(this.stateFile, `${JSON.stringify(persisted, null, 2)}\n`)
  }

  private builtinPreset(): CleaningPreset {
    return {
      id: 'builtin-default',
      name: '内置默认（与对话同源）',
      builtin: true,
      rules: this.defaults,
      createdAt: null,
      updatedAt: null,
    }
  }

  private availableColumns(): string[] {
    return this.dataset.availableColumns
  }

  getDefaults(): CleaningRules {
    return this.defaults
  }

  /** Keep the draft valid for the currently bound dataset after a source/workspace change. */
  private normalizeDraftForDataset(): void {
    const avail = this.dataset.availableColumns
    const current = this.draft
    const nextCols = current.valueColumns.filter((col) => avail.includes(col))
    const valueColumns = nextCols.length > 0 ? nextCols : (avail.length > 0 ? [avail[0]] : [])
    const columnsSet = new Set(this.dataset.columns)
    let costColumn = current.costColumn
    if (costColumn && !columnsSet.has(costColumn)) {
      costColumn = avail.find((col) => !valueColumns.includes(col)) ?? ''
    }
    const idColumns = current.idColumns.filter((col) => columnsSet.has(col))
    const candidate = parseCleaningRules({
      ...current,
      valueColumns: valueColumns.length > 0 ? valueColumns : current.valueColumns,
      costColumn,
      idColumns,
    }, { availableColumns: avail.length > 0 ? avail : undefined })
    if (candidate.ok && candidate.rules) {
      this.draft = candidate.rules
    } else {
      this.draft = {
        ...this.defaults,
        valueColumns: valueColumns.length > 0 ? valueColumns : this.defaults.valueColumns,
        costColumn,
        idColumns,
      }
    }
    const match = this.presets.find((preset) => availableRulesMatch(preset.rules, this.draft, avail))
    this.draftPresetId = match ? match.id : (sameCleaningRules(this.draft, this.defaults) && avail.length > 0 ? 'builtin-default' : null)
    if (this.draftClientId === null) this.draftClientId = null
  }

  private currentSourceInfo(): CleaningSourceInfo {
    const autoKind = !this.sourceOverride && this.autoSource ? true : false
    const kind: CleaningSourceInfo['kind'] = this.sourceOverride
      ? this.sourceOverride.kind === 'pasted' ? 'pasted' : 'file'
      : autoKind ? 'auto' : 'default'
    const derived = kind === 'file' ? isDerivedOutputPath(this.dataset.input.path) : false
    const role: CleaningSourceInfo['role'] = kind === 'pasted'
      ? 'pasted-input'
      : kind === 'file'
        ? (derived ? 'derived-output' : 'raw-input')
        : kind === 'auto'
          ? 'raw-input'
          : 'default-demo'
    const label = kind === 'pasted'
      ? `粘贴 CSV（${this.sourceOverride?.name || this.dataset.input.name}）`
      : kind === 'file'
        ? (derived ? `派生输出（${this.dataset.input.name}）` : `当前原始数据文件（${this.dataset.input.name}）`)
        : kind === 'auto'
          ? `自动绑定最新原始输入（${this.dataset.input.name}）`
          : this.baseConfigFound
            ? `默认数据源（${this.dataset.input.name}）`
            : `内置默认数据源（${this.dataset.input.name}）`
    return {
      kind,
      label,
      path: this.dataset.input.path,
      exists: this.dataset.input.exists,
      bytes: this.dataset.input.bytes,
      sha256: this.dataset.input.sha256,
      bound: Boolean(this.sourceOverride || this.autoSource),
      auto: kind === 'auto',
      format: this.dataset.format === 'unknown' ? detectDataFormat(this.dataset.input.path) : this.dataset.format,
      derived,
      role,
    }
  }

  private currentSourceHint(): string {
    if (!this.dataset.input.exists) {
      const where = this.workspaceDir ? `当前会话目录：${this.workspaceDir}` : `当前项目目录：${this.projectRoot}`
      return `未找到输入数据文件（${this.dataset.input.path || '未配置'}）。请在下方绑定当前数据文件路径（CSV / JSONL / Parquet）或粘贴 CSV 内容；${where}。原始文件只读，不会自动修改。`
    }
    const fmt = formatLabel(detectDataFormat(this.dataset.input.path))
    if (this.dataset.readError) {
      return `已绑定${fmt}数据文件：${this.dataset.input.name}（${this.dataset.input.bytes} B），但只读审计读取失败：${this.dataset.readError}。原始文件只读未改动；可修正文件或绑定其他 CSV / JSONL / Parquet 文件。`
    }
    if (this.dataset.availableColumns.length === 0) {
      const cols = this.dataset.columns.length > 0 ? this.dataset.columns.join('、') : '（未解析到表头）'
      return `已读取 ${fmt} 数据 ${this.dataset.input.name}（${this.dataset.rowCount} 行，列：${cols}），但未识别到可用数值列。请确认目标列包含数值，或绑定包含数值列的 CSV / JSONL / Parquet 文件。`
    }
    if (this.sourceOverride) {
      if (this.sourceOverride.kind === 'file' && isDerivedOutputPath(this.dataset.input.path)) {
        return `已手动绑定派生输出（已清洗文件）：${this.dataset.input.name}（${this.dataset.rowCount} 行，${this.dataset.input.bytes} B）。该文件看起来是已清洗结果，缺失/截断可能全为 0；建议改绑原始输入文件，或点击“恢复自动/默认源”自动绑定最新原始输入。原始文件只读未改动。`
      }
      return `已绑定${this.sourceOverride.kind === 'pasted' ? '粘贴 CSV' : `当前${fmt}原始数据文件`}：${this.dataset.input.name}（${this.dataset.rowCount} 行，${this.dataset.input.bytes} B）；只读审计已识别列，未执行清洗；原始文件只读未改动。`
    }
    if (this.autoSource) {
      return `已自动绑定当前工作区/会话最新产出的原始输入（${fmt}）：${this.dataset.input.name}（${this.dataset.rowCount} 行，${this.dataset.input.bytes} B）；已自动跳过 cleaned 等已清洗派生输出，只读审计已识别列，未执行清洗；原始文件只读未改动。可在下方绑定路径或粘贴 CSV 覆盖。`
    }
    if (this.skippedDerived.length > 0) {
      return `当前工作区只发现已清洗派生输出（${this.skippedDerived.map((item) => basename(item)).slice(0, 3).join('、')}），已跳过并回退默认数据源（configs/demo.yaml）：${this.dataset.input.name}（${this.dataset.rowCount} 行）。如需清洗后的原始输入，请产出原始数据文件或手动绑定原始输入路径。`
    }
    return `默认数据源与对话调用同源（configs/demo.yaml）：${this.dataset.input.name}（${this.dataset.rowCount} 行）。`
  }

  /**
   * Explicitly bind a data source to the cleaning panel (never runs cleaning).
   * - `default`: clear the manual override; return to the newest workspace
   *   output when one exists, otherwise configs/demo.yaml + its input file.
   * - `path`: bind an existing CSV / JSONL / Parquet (or JSON/NDJSON) file
   *   (relative paths resolve against the session workspace first, then the
   *   project root); the file is read-only.
   * - `csv`: write a derived read-only copy under `<stateDir>/cleaning-sources/`
   *   for CSV text pasted in the conversation, then bind that copy.
   */
  async bindSource(
    input: { kind?: unknown; path?: unknown; csvText?: unknown; name?: unknown },
    clientId?: string | null,
  ): Promise<CleaningStatePayload> {
    const kind = typeof input.kind === 'string' ? input.kind.trim().toLowerCase() : ''
    if (kind === 'default') {
      this.sourceOverride = null
      await this.refreshAutoSource()
      await this.loadSources(false)
      this.normalizeDraftForDataset()
      this.lastError = null
      this.draftClientId = typeof clientId === 'string' && clientId ? clientId.slice(0, 80) : this.draftClientId
      this.draftUpdatedAt = this.now().toISOString()
      await this.persist()
      return this.getState()
    }
    if (kind === 'path') {
      const rawPath = typeof input.path === 'string' ? input.path.trim().replace(/^["']|["']$/g, '') : ''
      if (!rawPath) throw new CleaningError(400, 'INVALID_SOURCE_PATH', '请输入要绑定的数据文件路径（CSV / JSONL / Parquet）')
      const candidates: string[] = []
      if (isAbsolute(rawPath)) candidates.push(resolve(rawPath))
      else {
        if (this.workspaceDir) candidates.push(resolve(this.workspaceDir, rawPath))
        candidates.push(resolve(this.projectRoot, rawPath))
      }
      let found: string | null = null
      for (const candidate of candidates) {
        const info = await stat(candidate).catch(() => null)
        if (info?.isFile()) { found = candidate; break }
      }
      if (!found) {
        throw new CleaningError(404, 'SOURCE_NOT_FOUND', `未找到数据文件：${rawPath}${this.workspaceDir ? `（已尝试会话目录 ${this.workspaceDir} 与项目目录 ${this.projectRoot}）` : ''}`)
      }
      const boundFormat = detectDataFormat(found)
      if (boundFormat === 'unknown') {
        throw new CleaningError(400, 'UNSUPPORTED_SOURCE_FORMAT', `不支持的数据格式：${rawPath}（支持 CSV / JSONL / Parquet）`)
      }
      const size = await fileBytes(found)
      if (size === 0) throw new CleaningError(400, 'SOURCE_EMPTY', `数据文件为空：${found}`)
      const previous = this.sourceOverride
      this.sourceOverride = { kind: 'file', path: found, name: basename(found) }
      await this.loadSources(false)
      if (!this.dataset.input.exists) {
        this.sourceOverride = previous
        await this.loadSources(false)
        throw new CleaningError(400, 'SOURCE_UNREADABLE', `无法读取数据文件：${found}`)
      }
      this.normalizeDraftForDataset()
      this.lastError = null
      this.draftClientId = typeof clientId === 'string' && clientId ? clientId.slice(0, 80) : this.draftClientId
      this.draftUpdatedAt = this.now().toISOString()
      await this.persist()
      return this.getState()
    }
    if (kind === 'csv') {
      const rawText = typeof input.csvText === 'string' ? input.csvText.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim() : ''
      if (!rawText) throw new CleaningError(400, 'INVALID_SOURCE_CSV', '请粘贴包含表头和数据的 CSV 内容')
      if (Buffer.byteLength(rawText, 'utf8') > MAX_PASTED_CSV_BYTES) {
        throw new CleaningError(413, 'SOURCE_TOO_LARGE', '粘贴的 CSV 超过 5 MB 上限，请保存为文件后使用路径绑定')
      }
      const lines = rawText.split('\n').filter((line) => line.trim() !== '')
      if (lines.length < 2) throw new CleaningError(400, 'INVALID_SOURCE_CSV', 'CSV 至少需要表头行和 1 行数据')
      const header = parseCsvLine(lines[0])
      if (header.length === 0 || header.every((col) => col === '')) throw new CleaningError(400, 'INVALID_SOURCE_CSV', 'CSV 表头为空')
      const baseNameRaw = typeof input.name === 'string' && input.name.trim() ? input.name.trim() : 'pasted.csv'
      const safeName = basename(baseNameRaw).replace(/[^\w.\-\u4e00-\u9fff]+/g, '-').replace(/^-+|-+$/g, '') || 'pasted'
      const storedName = `${safeName.toLowerCase().endsWith('.csv') ? safeName : `${safeName}.csv`}`
      const storedPath = join(this.sourcesDir, `pasted-${Date.now().toString(36)}-${randomBytes(3).toString('hex')}-${storedName}`)
      await mkdir(this.sourcesDir, { recursive: true })
      await writeFile(storedPath, `${rawText}\n`, 'utf8')
      this.sourceOverride = { kind: 'pasted', path: storedPath, name: safeName }
      await this.loadSources(false)
      this.normalizeDraftForDataset()
      this.lastError = null
      this.draftClientId = typeof clientId === 'string' && clientId ? clientId.slice(0, 80) : this.draftClientId
      this.draftUpdatedAt = this.now().toISOString()
      await this.persist()
      return this.getState()
    }
    throw new CleaningError(400, 'INVALID_SOURCE_KIND', '未知的数据源绑定方式（支持 default / path / csv）')
  }

  getState(): CleaningStatePayload {
    return {
      ok: true,
      schema: CLEANING_STATE_SCHEMA,
      pluginVersion: this.pluginVersion,
      readonly: true,
      defaults: this.defaults,
      defaultsSource: DEFAULT_CLEANING_SOURCE,
      defaultsConfig: 'configs/demo.yaml',
      defaultsConfigSha256: this.defaultsConfigSha256,
      projectRoot: this.projectRoot,
      workspaceDir: this.workspaceDir,
      columns: this.dataset.columns,
      availableColumns: this.dataset.availableColumns,
      numericColumns: this.dataset.numericColumns,
      idColumns: this.dataset.idColumns,
      rowCount: this.dataset.rowCount,
      format: this.dataset.format,
      readError: this.dataset.readError,
      input: this.dataset.input,
      source: this.currentSourceInfo(),
      sourceHint: this.currentSourceHint(),
      presets: this.presets,
      draft: this.draft,
      draftPresetId: this.draftPresetId,
      draftClientId: this.draftClientId,
      draftUpdatedAt: this.draftUpdatedAt,
      running: this.running,
      error: this.lastError,
      lastRun: this.lastRun,
      history: this.history,
      baseline: this.baselineInfo,
      baselineManaged: this.baselineInfo.managed === true,
      baselineCreatedAt: this.baselineInfo.createdAt ?? null,
      baselineInputSha256: this.baselineInfo.inputSha256 ?? null,
      baselineCanRebuild: Boolean(this.dataset.input.exists && !this.dataset.readError),
    }
  }

  /** 0.3.20: true only when the last confirmed run belongs to the active input file. */
  private lastRunMatchesDataset(): boolean {
    if (!this.lastRun || !this.dataset.input.exists) return false
    const runPath = this.lastRun.input?.path ? resolve(this.lastRun.input.path) : ''
    const activePath = resolve(this.dataset.input.path)
    const same = process.platform === 'win32' ? runPath.toLowerCase() === activePath.toLowerCase() : runPath === activePath
    if (!same) return false
    const activeSha = this.dataset.input.sha256
    return !activeSha || !this.lastRun.input.sha256Before || activeSha === this.lastRun.input.sha256Before
  }

  getLastRunLive(): JsonObject | null {
    if (!this.lastRunMatchesDataset()) return null
    return this.lastRunLive
  }

  /** Re-read the last confirmed run artifacts from disk (read-only; never runs Python). */
  async refreshConfirmedLive(): Promise<JsonObject | null> {
    if (!this.lastRun || !this.lastRunMatchesDataset()) return null
    const live = await this.loadLiveForRun(this.lastRun)
    if (live) this.lastRunLive = live
    return live ?? this.lastRunLive
  }

  private normalizeComparePath(inputPath: string): string {
    const value = resolve(inputPath)
    return process.platform === 'win32' ? value.toLowerCase() : value
  }

  /**
   * Pick the managed baseline for an input path. When several SHA snapshots
   * exist for the same path, prefer the exact current SHA; otherwise return
   * the newest record for that path so an input change is reported as stale
   * instead of silently falling back to the demo contract.
   */
  private findBaselineRecord(inputPath: string, inputSha256?: string | null): CleaningBaselineRecord | null {
    const target = this.normalizeComparePath(inputPath)
    const matches = this.baselines.filter((record) => this.normalizeComparePath(record.inputPath) === target)
    if (matches.length === 0) return null
    if (inputSha256) {
      const exact = matches.find((record) => record.inputSha256 === inputSha256)
      if (exact) return exact
    }
    return matches[0] ?? null
  }

  private async baselineForInput(args: {
    inputPath: string
    inputName: string
    inputRows: number
    inputSha256?: string | null
  }): Promise<BaselineCompatibility> {
    const record = this.findBaselineRecord(args.inputPath, args.inputSha256 ?? null)
    if (record) {
      return readBaselineCompatibility({
        contractPath: record.contractPath,
        projectRoot: this.projectRoot,
        inputPath: args.inputPath,
        inputName: args.inputName,
        inputRows: args.inputRows,
        inputSha256: args.inputSha256 ?? null,
        expectedInputSha256: record.inputSha256,
        managed: { createdAt: record.createdAt, contractSha256: record.contractSha256 },
        fallbackSource: record.source || null,
        fallbackRows: record.rows > 0 ? record.rows : null,
      })
    }
    return readBaselineCompatibility({
      contractPath: this.resolveContractPath(),
      projectRoot: this.projectRoot,
      inputPath: args.inputPath,
      inputName: args.inputName,
      inputRows: args.inputRows,
      inputSha256: args.inputSha256 ?? null,
    })
  }

  async currentBaseline(): Promise<BaselineCompatibility> {
    return this.baselineForInput({
      inputPath: this.dataset.input.path,
      inputName: this.dataset.input.name,
      inputRows: this.dataset.rowCount,
      inputSha256: this.dataset.input.sha256,
    })
  }

  private async refreshBaselineInfo(): Promise<BaselineCompatibility> {
    this.baselineInfo = await this.currentBaseline()
    return this.baselineInfo
  }

  private async prepareCoreInputCopy(
    dir: string,
    fileName: string,
    inputPath: string,
    sha256Fallback: string,
    bytesFallback: number,
  ): Promise<{ path: string; sourcePath: string; normalized: boolean; normalizedCells: number; sha256: string; bytes: number }> {
    if (this.dataset.format !== 'csv') {
      return { path: inputPath, sourcePath: inputPath, normalized: false, normalizedCells: 0, sha256: sha256Fallback, bytes: bytesFallback }
    }
    const rawText = await readFile(inputPath, 'utf8')
    const normalized = normalizeCoreCsvText(rawText)
    if (normalized.cells === 0) {
      return { path: inputPath, sourcePath: inputPath, normalized: false, normalizedCells: 0, sha256: sha256Fallback, bytes: bytesFallback }
    }
    const target = join(dir, fileName)
    await writeFileAtomic(target, normalized.text)
    return {
      path: target,
      sourcePath: inputPath,
      normalized: true,
      normalizedCells: normalized.cells,
      sha256: sha256Text(normalized.text),
      bytes: Buffer.byteLength(normalized.text, 'utf8'),
    }
  }

  /**
   * 0.3.21: explicitly rebuild and save a managed baseline contract for the
   * active input. Writes only to stateDir/baselines (never to the original
   * input/config or repository files) and runs only the read-only Python
   * `profile` CLI. The resulting contract is reused by confirm/validate so
   * drift gates return real PASS/FAIL instead of staying CROSS_DATASET.
   */
  async rebuildBaseline(): Promise<{ state: CleaningStatePayload; baseline: BaselineCompatibility; record: CleaningBaselineRecord }> {
    if (this.running) throw new CleaningError(409, 'CLEANING_RUNNING', '已有清洗正在执行，请稍候')
    if (!this.sourceOverride && this.workspaceDir) await this.rescanAutoSource()
    await this.loadSources(false)
    this.ensureDatasetReady()
    const inputPath = this.dataset.input.path
    const inputName = this.dataset.input.name
    const beforeSha = await sha256File(inputPath)
    const beforeBytes = await fileBytes(inputPath)
    if (!beforeSha) throw new CleaningError(409, 'INPUT_UNREADABLE', `无法读取输入文件：${inputPath}`)
    this.running = true
    this.lastError = null
    try {
      const safeStem = basename(inputPath).replace(/\.[^.]+$/, '').replace(/[^A-Za-z0-9._-]+/g, '-').slice(0, 40) || 'dataset'
      const targetDir = join(this.baselinesDir, `${safeStem}-${beforeSha.slice(0, 12)}`)
      await mkdir(targetDir, { recursive: true })
      const profileConfigPath = join(targetDir, 'profile-config.yaml')
      const contractPath = join(targetDir, 'contract.yaml')
      const profileInput = await this.prepareCoreInputCopy(targetDir, 'baseline-input.csv', inputPath, beforeSha, beforeBytes)
      const base = this.baseConfig!
      const derived: Record<string, unknown> = {
        ...base.raw,
        input: profileInput.path,
        output_cleaned: join(targetDir, 'profile-cleaned.csv'),
        output_summary: join(targetDir, 'profile-summary.json'),
        output_manifest: join(targetDir, 'profile-manifest.json'),
        output_report: null,
        output_html: null,
        ...rulesToConfigFields(this.draft),
      }
      const configText = stringifyYaml(derived)
      await writeFileAtomic(profileConfigPath, configText)
      const python = await this.resolvePython()
      const env = this.pythonEnv()
      const profileResult = await this.runPythonImpl({
        python,
        args: ['-m', 'scidata_pipeline', 'profile', '--config', profileConfigPath, '--output', contractPath],
        cwd: this.projectRoot,
        env,
        timeoutMs: this.timeoutMs,
      })
      if (profileResult.exitCode !== 0) {
        const detail = profileResult.stderr.trim() || profileResult.stdout.trim() || `exit ${profileResult.exitCode}`
        throw new CleaningError(500, 'BASELINE_PROFILE_FAILED', `Python profile 生成基线失败：${detail.slice(0, 500)}`)
      }
      if (!existsSync(contractPath)) {
        throw new CleaningError(500, 'BASELINE_CONTRACT_MISSING', 'Python profile 未生成 contract.yaml')
      }
      const rawContract = await readFile(contractPath, 'utf8')
      let parsedContract: Record<string, unknown> = {}
      try {
        const parsed = parseYaml(rawContract) as unknown
        if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) parsedContract = parsed as Record<string, unknown>
      } catch { /* handled below */ }
      if (Object.keys(parsedContract).length === 0) {
        throw new CleaningError(500, 'BASELINE_CONTRACT_INVALID', 'Python profile 生成的 contract.yaml 无法解析')
      }
      const rel = relative(this.projectRoot, inputPath)
      const sourceForBaseline = rel && !rel.startsWith('..') && !isAbsolute(rel)
        ? rel.replace(/\\/g, '/')
        : inputPath.replace(/\\/g, '/')
      const contractText = stringifyYaml({ ...parsedContract, source: sourceForBaseline })
      const contractSha = sha256Text(contractText)
      await writeFileAtomic(contractPath, contractText)
      const afterSha = await sha256File(inputPath)
      const afterBytes = await fileBytes(inputPath)
      if (!beforeSha || afterSha !== beforeSha || beforeBytes !== afterBytes) {
        throw new CleaningError(500, 'INPUT_CHANGED', '生成基线期间检测到原始输入文件发生变化，已中止并保留现场供排查')
      }
      const parsedRows = Number(parsedContract.rows)
      const rows = Number.isFinite(parsedRows) && parsedRows > 0 ? Math.trunc(parsedRows) : this.dataset.rowCount
      const createdAt = this.now().toISOString()
      const id = `baseline-${safeStem}-${beforeSha.slice(0, 12)}`
      const record: CleaningBaselineRecord = {
        id,
        inputPath,
        inputName,
        inputSha256: beforeSha,
        inputBytes: beforeBytes,
        inputRows: this.dataset.rowCount,
        source: sourceForBaseline,
        rows,
        contractPath,
        contractSha256: contractSha,
        profileConfigPath,
        createdAt,
        python,
        pluginVersion: this.pluginVersion,
        pythonCoreVersion: PYTHON_CORE_VERSION,
        ...(profileInput.normalized
          ? { inputNormalization: { cells: profileInput.normalizedCells, derivedFile: basename(profileInput.path) } }
          : {}),
      }
      const sameDataset = (item: CleaningBaselineRecord): boolean =>
        this.normalizeComparePath(item.inputPath) === this.normalizeComparePath(inputPath)
        && item.inputSha256 === beforeSha
      this.baselines = [record, ...this.baselines.filter((item) => !sameDataset(item))].slice(0, MAX_BASELINES)
      this.running = false
      await this.persist()
      const baseline = await this.refreshBaselineInfo()
      return { state: this.getState(), baseline, record }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.lastError = message.slice(0, 500)
      try { await this.persist() } catch { /* best effort */ }
      if (error instanceof CleaningError) throw error
      throw new CleaningError(500, 'BASELINE_REBUILD_FAILED', this.lastError)
    } finally {
      this.running = false
    }
  }

  /**
   * 0.3.20: full read-only audit view (live + row series + provenance) for the
   * currently bound non-default input, so charts/details never keep stale demo
   * rows after a data-source switch. Returns null for the built-in default demo
   * (which keeps using the embedded build-time snapshot).
   */
  async getSourceReadonlyView(): Promise<SourceReadonlyView | null> {
    if (!this.sourceOverride && !this.autoSource) return null
    const baseline = await this.currentBaseline()
    const primaryColumn = this.draft.valueColumns.find((col) => this.dataset.columns.includes(col))
      ?? this.dataset.availableColumns[0] ?? this.dataset.numericColumns[0] ?? this.dataset.columns[0] ?? ''
    const costColumn = this.draft.costColumn && this.dataset.columns.includes(this.draft.costColumn)
      ? this.draft.costColumn
      : (this.dataset.columns.includes('cost_ms') ? 'cost_ms' : '')
    return buildSourceReadonlyView({
      dataset: {
        format: this.dataset.format,
        columns: this.dataset.columns,
        numericColumns: this.dataset.numericColumns,
        idColumns: this.dataset.idColumns,
        rowCount: this.dataset.rowCount,
        input: this.dataset.input,
      },
      primaryColumn,
      costColumn,
      projectRoot: this.projectRoot,
      baseline,
      nowIso: this.now().toISOString(),
    })
  }

  /** Patch post-clean audit produced without a matching baseline so an unrelated demo baseline never yields a false FAIL. */
  private patchCrossDatasetAudit(input: {
    audit: JsonObject
    baseline: BaselineCompatibility
    validation: JsonObject | null
    summary: JsonObject | null
    manifest: JsonObject | null
    columnsFallback?: readonly string[]
  }): JsonObject {
    const { audit, baseline, validation, summary, manifest } = input
    if (baseline.applicable) return audit
    const gatesRaw = auditGates(validation)
    const driftStatus = baseline.status === 'stale' ? 'STALE_BASELINE' : (baseline.status === 'missing' ? 'NO_BASELINE' : 'CROSS_DATASET')
    const qualityFail = gatesRaw.schema === 'FAIL' || gatesRaw.quality === 'FAIL'
    const qualityUnknown = gatesRaw.schema === 'UNKNOWN' || gatesRaw.quality === 'UNKNOWN'
    const overall = qualityFail ? 'FAIL' : qualityUnknown ? 'UNKNOWN' : driftStatus
    const gates: Record<string, string> = {
      schema: gatesRaw.schema,
      quality: gatesRaw.quality,
      drift: driftStatus,
      overall,
    }
    const cleaning = (audit.cleaning && typeof audit.cleaning === 'object' ? audit.cleaning : {}) as JsonObject
    const fill = (cleaning.fill && typeof cleaning.fill === 'object' ? cleaning.fill : {}) as JsonObject
    const clip = (cleaning.clip && typeof cleaning.clip === 'object' ? cleaning.clip : {}) as JsonObject
    const validationRec = validation ?? {}
    const qualityDetails = validationRec.quality && typeof validationRec.quality === 'object'
      ? ((validationRec.quality as JsonObject).details as JsonObject | undefined) ?? {}
      : {}
    const missingRatio = (qualityDetails.missing_ratio && typeof qualityDetails.missing_ratio === 'object' ? qualityDetails.missing_ratio : {}) as JsonObject
    const manifestConfig = manifest && typeof manifest.config === 'object' && manifest.config !== null ? manifest.config as JsonObject : {}
    const schemaSpec = manifestConfig.schema && typeof manifestConfig.schema === 'object' ? manifestConfig.schema as JsonObject : {}
    const numericSet = new Set<string>(Array.isArray(schemaSpec.numeric) ? schemaSpec.numeric.map(String) : [])
    // 0.3.20: manifest config records value_columns / cost_column; the active dataset's
    // read-only numeric detection also knows numeric columns (incl. step/value/cost_ms).
    for (const key of ['value_columns', 'cost_column']) {
      const rawCols = manifestConfig[key]
      if (Array.isArray(rawCols)) rawCols.forEach((col) => { if (typeof col === 'string') numericSet.add(col) })
      else if (typeof rawCols === 'string' && rawCols) numericSet.add(rawCols)
    }
    for (const name of this.dataset.numericColumns) numericSet.add(name)
    const metrics = summary && summary.metrics && typeof summary.metrics === 'object' ? summary.metrics as JsonObject : {}
    for (const name of Object.keys(metrics)) numericSet.add(name)
    const names: string[] = []
    const addName = (name: unknown): void => {
      const text = typeof name === 'string' ? name : ''
      if (text && !names.includes(text)) names.push(text)
    }
    if (Array.isArray(validationRec.columns)) validationRec.columns.forEach(addName)
    if (Array.isArray(schemaSpec.required)) schemaSpec.required.forEach(addName)
    if (input.columnsFallback) input.columnsFallback.forEach(addName)
    if (Array.isArray(audit.columns)) {
      for (const col of audit.columns as unknown[]) {
        if (col && typeof col === 'object') addName((col as JsonObject).name)
      }
    }
    for (const name of Object.keys(fill)) addName(name)
    for (const name of Object.keys(clip)) addName(name)
    const rows = toFiniteInt(audit.rows) || toFiniteInt(summary?.samples)
    const rowsIn = toFiniteInt(cleaning.rowsIn) || rows
    let filledTotal = 0
    for (const value of Object.values(fill)) filledTotal += toFiniteInt(value)
    const cellTotal = Math.max(1, rowsIn * Math.max(1, names.length))
    const columns = names.map((name) => {
      const clipRec = clip[name] && typeof clip[name] === 'object' ? clip[name] as JsonObject : {}
      const rawFilled = toFiniteInt(fill[name])
      const ratio = missingRatio[name] !== undefined && missingRatio[name] !== null
        ? missingRatio[name]
        : (name in fill && rowsIn > 0 ? Math.round((rawFilled / rowsIn) * 1e6) / 1e6 : null)
      return {
        name,
        type: numericSet.has(name) ? 'numeric' : 'categorical',
        count: rows,
        missingRatio: ratio,
        filled: rawFilled,
        clipped: toFiniteInt(clipRec.clipped),
        psi: null,
        ks: null,
        js: null,
        status: driftStatus,
        reasons: [baseline.message],
      }
    })
    const drift = {
      checked: 0,
      passed: 0,
      warned: 0,
      failed: 0,
      maxPsi: null,
      baselineApplicable: false,
      baselineStatus: baseline.status,
      baselineSource: baseline.source,
      baselineRows: baseline.rows,
      baselineManaged: baseline.managed === true,
      baselineCreatedAt: baseline.createdAt ?? null,
      baselineInputSha256: baseline.inputSha256 ?? null,
      baselineContractSha256: baseline.contractSha256 ?? null,
      needsRebuild: true,
      message: baseline.message,
    }
    const oldContract = audit.contract && typeof audit.contract === 'object' ? audit.contract as JsonObject : {}
    return {
      ...audit,
      cleaning: {
        ...cleaning,
        missingCells: filledTotal,
        missingRate: Math.round((filledTotal / cellTotal) * 1e6) / 1e6,
      },
      gates,
      columns,
      drift,
      baseline,
      contract: {
        ...oldContract,
        sha256: null,
        baselineSource: baseline.source,
        baselineApplicable: false,
        baselineStatus: baseline.status,
        baselineManaged: baseline.managed === true,
        baselineCreatedAt: baseline.createdAt ?? null,
        needsRebuild: true,
        message: baseline.message,
      },
      sourceNote: baseline.message,
    }
  }

  private ensureDatasetReady(): void {
    if (!this.dataset.input.exists) {
      throw new CleaningError(409, 'INPUT_UNAVAILABLE', this.currentSourceHint())
    }
    if (this.dataset.readError) {
      throw new CleaningError(409, 'SOURCE_UNREADABLE', this.currentSourceHint())
    }
    if (this.dataset.availableColumns.length === 0) {
      throw new CleaningError(409, 'NO_NUMERIC_COLUMNS', this.currentSourceHint())
    }
    if (!this.baseConfig) {
      throw new CleaningError(409, 'CONFIG_UNAVAILABLE', `找不到与对话同源的配置文件：${this.defaultsConfigPath}`)
    }
  }

  async setDraft(input: unknown, clientId?: string | null): Promise<CleaningStatePayload> {
    const parsed = parseCleaningRules(input, { availableColumns: this.availableColumns(), base: this.draft })
    if (!parsed.ok || !parsed.rules) throw new CleaningError(400, 'INVALID_CLEANING_RULES', parsed.error ?? '清洗规则无效')
    const presetIdRaw = typeof (input as { presetId?: unknown })?.presetId === 'string' ? String((input as { presetId?: unknown }).presetId) : null
    const matchingPreset = presetIdRaw ? this.presets.find((preset) => preset.id === presetIdRaw && sameCleaningRules(preset.rules, parsed.rules)) : null
    this.draft = parsed.rules
    this.draftPresetId = matchingPreset ? matchingPreset.id : (sameCleaningRules(parsed.rules, this.defaults) ? 'builtin-default' : null)
    this.draftClientId = typeof clientId === 'string' && clientId ? clientId.slice(0, 80) : this.draftClientId
    this.draftUpdatedAt = this.now().toISOString()
    this.lastError = null
    await this.persist()
    return this.getState()
  }

  async selectPreset(presetId: unknown, clientId?: string | null): Promise<CleaningStatePayload> {
    const id = typeof presetId === 'string' ? presetId.trim() : ''
    const preset = this.presets.find((item) => item.id === id)
    if (!preset) throw new CleaningError(404, 'PRESET_NOT_FOUND', '找不到所选清洗规则')
    const parsed = parseCleaningRules(preset.rules, {
      availableColumns: this.availableColumns().length > 0 ? this.availableColumns() : undefined,
    })
    if (!parsed.ok || !parsed.rules) {
      throw new CleaningError(400, 'PRESET_INCOMPATIBLE', `该预置不适用于当前数据源：${parsed.error ?? '规则无效'}`)
    }
    this.draft = parsed.rules
    this.draftPresetId = preset.id
    this.draftClientId = typeof clientId === 'string' && clientId ? clientId.slice(0, 80) : this.draftClientId
    this.draftUpdatedAt = this.now().toISOString()
    this.lastError = null
    await this.persist()
    return this.getState()
  }

  async savePreset(input: { name?: unknown; rules?: unknown }, clientId?: string | null): Promise<CleaningStatePayload> {
    const name = normalizePresetName(input.name)
    const parsed = parseCleaningRules(input.rules, { availableColumns: this.availableColumns() })
    if (!parsed.ok || !parsed.rules) throw new CleaningError(400, 'INVALID_CLEANING_RULES', parsed.error ?? '清洗规则无效')
    const timestamp = this.now().toISOString()
    const existing = this.presets.find((preset) => !preset.builtin && preset.name === name)
    let preset: CleaningPreset
    if (existing) {
      preset = { ...existing, name, rules: parsed.rules, updatedAt: timestamp }
      this.presets = this.presets.map((item) => (item.id === existing.id ? preset : item))
    } else {
      const id = `preset-${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`
      preset = { id, name, builtin: false, rules: parsed.rules, createdAt: timestamp, updatedAt: timestamp }
      this.presets = [...this.presets, preset]
    }
    this.draft = parsed.rules
    this.draftPresetId = preset.id
    this.draftClientId = typeof clientId === 'string' && clientId ? clientId.slice(0, 80) : this.draftClientId
    this.draftUpdatedAt = timestamp
    this.lastError = null
    await this.persist()
    return this.getState()
  }

  async deletePreset(presetId: unknown): Promise<CleaningStatePayload> {
    const id = typeof presetId === 'string' ? presetId.trim() : ''
    const preset = this.presets.find((item) => item.id === id)
    if (!preset) throw new CleaningError(404, 'PRESET_NOT_FOUND', '找不到所选清洗规则')
    if (preset.builtin) throw new CleaningError(400, 'BUILTIN_PRESET', '内置默认规则不可删除')
    this.presets = this.presets.filter((item) => item.id !== id)
    if (this.draftPresetId === id) this.draftPresetId = null
    await this.persist()
    return this.getState()
  }

  private parseStoredBaseline(value: unknown): BaselineCompatibility | null {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
    const record = value as Record<string, unknown>
    const status = typeof record.status === 'string' ? record.status : ''
    if (status !== 'applicable' && status !== 'cross-dataset' && status !== 'missing' && status !== 'stale') return null
    if (typeof record.message !== 'string') return null
    return {
      applicable: record.applicable === true,
      status,
      path: typeof record.path === 'string' ? record.path : null,
      source: typeof record.source === 'string' ? record.source : null,
      rows: record.rows !== null && record.rows !== undefined && Number.isFinite(Number(record.rows)) ? Math.trunc(Number(record.rows)) : null,
      message: record.message,
      managed: record.managed === true,
      createdAt: typeof record.createdAt === 'string' ? record.createdAt : null,
      inputSha256: typeof record.inputSha256 === 'string' ? record.inputSha256 : null,
      contractSha256: typeof record.contractSha256 === 'string' ? record.contractSha256 : null,
    }
  }

  private async loadLiveForRun(run: CleaningRunRecord): Promise<JsonObject | null> {
    const summary = await readJsonRecord(run.artifacts.summary)
    const manifest = await readJsonRecord(run.artifacts.manifest)
    const validation = run.artifacts.validation ? await readJsonRecord(run.artifacts.validation) : null
    if (!summary && !manifest) return null
    // 0.3.21: re-read the baseline snapshot recorded in trace.json so a run
    // validated without a baseline never turns into a false PASS after a new
    // baseline is saved; it keeps its original CROSS_DATASET result until the
    // user explicitly confirms cleaning again.
    const trace = run.artifacts.trace ? await readJsonRecord(run.artifacts.trace) : null
    const storedBaseline = trace ? this.parseStoredBaseline(trace.baseline) : null
    const baseline = storedBaseline ?? await this.baselineForInput({
      inputPath: run.input.path,
      inputName: run.input.name,
      inputRows: toFiniteInt(summary?.samples) || this.dataset.rowCount,
      inputSha256: run.input.sha256Before || null,
    })
    const contractSha = baseline.applicable && baseline.path ? await sha256File(baseline.path) : null
    let audit = buildAuditFromArtifacts({
      summary,
      manifest,
      validation,
      contractSha256: baseline.applicable && contractSha ? `sha256:${contractSha}` : null,
    }) as JsonObject
    if (audit.available !== true || audit.readonly !== true) return null
    audit = this.patchCrossDatasetAudit({
      audit,
      baseline,
      validation,
      summary,
      manifest,
      columnsFallback: this.dataset.columns,
    })
    const auditDrift = (audit.drift && typeof audit.drift === 'object' ? audit.drift : {}) as JsonObject
    const auditContract = (audit.contract && typeof audit.contract === 'object' ? audit.contract : {}) as JsonObject
    const enriched: JsonObject = {
      ...audit,
      drift: {
        ...auditDrift,
        baselineApplicable: baseline.applicable,
        baselineStatus: baseline.status,
        baselineSource: baseline.source,
        baselineRows: baseline.rows,
        baselineManaged: baseline.managed === true,
        baselineCreatedAt: baseline.createdAt ?? null,
        baselineInputSha256: baseline.inputSha256 ?? null,
        baselineContractSha256: baseline.contractSha256 ?? null,
        needsRebuild: !baseline.applicable,
        message: baseline.message,
      },
      baseline,
      contract: {
        ...auditContract,
        sha256: baseline.applicable && contractSha ? `sha256:${contractSha}` : null,
        baselineSource: baseline.source,
        baselineApplicable: baseline.applicable,
        baselineStatus: baseline.status,
        baselineManaged: baseline.managed === true,
        baselineCreatedAt: baseline.createdAt ?? null,
        needsRebuild: !baseline.applicable,
        message: baseline.message,
      },
      validationDetails: validation ? {
        ok: validation.ok ?? null,
        schema: validation.schema ?? null,
        quality: validation.quality ?? null,
        driftStatus: validation.drift && typeof validation.drift === 'object' ? (validation.drift as JsonObject).status ?? null : null,
        driftSummary: validation.drift && typeof validation.drift === 'object' ? (validation.drift as JsonObject).summary ?? null : null,
      } : null,
      checkedAt: run.createdAt,
      dir: run.artifacts.dir,
      source: 'cleaning-run',
      cleaningRun: {
        id: run.id,
        createdAt: run.createdAt,
        triggeredBy: run.triggeredBy,
        presetName: run.presetName,
        summary: cleaningRuleSummary(run.rules),
        inputUnchanged: run.input.unchanged,
        outputDir: run.artifacts.dir,
      },
    }
    return enriched
  }

  private resolveContractPath(): string | null {
    const candidates: string[] = []
    if (this.auditDir) candidates.push(join(this.auditDir, 'contract-demo.yaml'))
    candidates.push(join(this.projectRoot, 'bench', 'quality', 'contract-demo.yaml'))
    for (const candidate of candidates) {
      if (existsSync(candidate)) return candidate
    }
    return null
  }

  private pythonEnv(): NodeJS.ProcessEnv {
    const env: NodeJS.ProcessEnv = { ...this.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' }
    const existing = env.PYTHONPATH ? env.PYTHONPATH.split(delimiter).filter(Boolean) : []
    const extra = [
      join(this.projectRoot, 'src'),
      // Local/portable dependency overlays: only used when present on disk,
      // never required by a regular Python install that already has pandas/yaml.
      join(this.projectRoot, '.pydeps'),
      join(dirname(this.projectRoot), '.pydeps'),
    ]
    for (const entry of extra) {
      if (!existsSync(entry)) continue
      if (!existing.some((item) => resolve(item) === resolve(entry))) existing.unshift(entry)
    }
    if (existing.length > 0) env.PYTHONPATH = existing.join(delimiter)
    return env
  }

  private async pythonCandidates(): Promise<string[]> {
    const out: string[] = []
    const add = (value: string | null | undefined): void => {
      const text = typeof value === 'string' ? value.trim() : ''
      if (text && !out.includes(text)) out.push(text)
    }
    add(this.explicitPython)
    const env = this.env
    add(env.SCIDATA_PYTHON)
    const venvWin = join(this.projectRoot, '.venv', 'Scripts', 'python.exe')
    const venvPosix = join(this.projectRoot, '.venv', 'bin', 'python')
    if (existsSync(venvWin)) add(venvWin)
    if (existsSync(venvPosix)) add(venvPosix)
    // DeepSeek Harness runtime layout next to node.exe: dependencies/{node/bin, python/python.exe}
    const nodeDir = dirname(process.execPath)
    const runtimeCandidates = [
      resolve(nodeDir, '..', '..', 'python', 'python.exe'),
      resolve(nodeDir, '..', '..', 'python', 'python'),
      resolve(nodeDir, '..', '..', 'dependencies', 'python', 'python.exe'),
      env.USERPROFILE ? join(env.USERPROFILE, '.dsh', 'dsh-runtimes', 'dsh-primary-runtime', 'dependencies', 'python', 'python.exe') : '',
      env.HOME ? join(env.HOME, '.dsh', 'dsh-runtimes', 'dsh-primary-runtime', 'dependencies', 'python', 'python.exe') : '',
    ]
    for (const candidate of runtimeCandidates) {
      if (candidate && existsSync(candidate)) add(candidate)
    }
    add('python')
    add('python3')
    return out
  }

  private async resolvePython(): Promise<string> {
    if (this.explicitPython) return this.explicitPython
    if (this.resolvedPython) return this.resolvedPython
    const env = this.pythonEnv()
    for (const candidate of await this.pythonCandidates()) {
      try {
        const probe = await this.runPythonImpl({
          python: candidate,
          args: ['-c', 'import scidata_pipeline, pandas, yaml; print("ok")'],
          cwd: this.projectRoot,
          env,
          timeoutMs: 15_000,
        })
        if (probe.exitCode === 0) {
          this.resolvedPython = candidate
          return candidate
        }
      } catch { /* try next candidate */ }
    }
    throw new CleaningError(
      503,
      'PYTHON_UNAVAILABLE',
      '找不到可用的 Python 核心解释器（需可导入 scidata_pipeline / pandas / yaml）；请在插件配置 pythonPath 或环境变量 SCIDATA_PYTHON 指定 Python。',
    )
  }

  async confirm(input: {
    rules?: unknown
    clientId?: string | null
    presetId?: string | null
  }): Promise<{ state: CleaningStatePayload; live: JsonObject; run: CleaningRunRecord }> {
    if (this.running) throw new CleaningError(409, 'CLEANING_RUNNING', '已有清洗正在执行，请稍候')
    // 0.3.19: never clean a stale demo/previous source when a newer workspace
    // output appeared while the panel was open. Manual overrides stay untouched.
    const autoChanged = !this.sourceOverride && this.workspaceDir ? await this.rescanAutoSource() : false
    // A config save may have updated demo.yaml/input; re-read right before the explicit run.
    await this.loadSources(false)
    this.ensureDatasetReady()
    let parsed = parseCleaningRules(input.rules ?? this.draft, { availableColumns: this.availableColumns() })
    if ((!parsed.ok || !parsed.rules) && autoChanged && input.rules !== undefined) {
      // The panel UI may have sent rules for the just-replaced dataset; use the
      // normalized draft for the newly auto-bound latest file.
      parsed = parseCleaningRules(this.draft, { availableColumns: this.availableColumns() })
    }
    if (!parsed.ok || !parsed.rules) throw new CleaningError(400, 'INVALID_CLEANING_RULES', parsed.error ?? '清洗规则无效')
    const rules = parsed.rules
    this.draft = rules
    this.draftClientId = typeof input.clientId === 'string' && input.clientId ? input.clientId.slice(0, 80) : this.draftClientId
    const presetId = typeof input.presetId === 'string'
      ? input.presetId
      : (this.draftPresetId && this.presets.some((p) => p.id === this.draftPresetId && sameCleaningRules(p.rules, rules)) ? this.draftPresetId : null)
    const preset = presetId ? this.presets.find((p) => p.id === presetId) ?? null : null
    this.draftPresetId = preset ? preset.id : (sameCleaningRules(rules, this.defaults) ? 'builtin-default' : null)
    this.draftUpdatedAt = this.now().toISOString()
    this.lastError = null
    this.running = true
    const startedAt = Date.now()
    const now = this.now()
    const runId = `clean-${now.toISOString().replace(/[-:.TZ]/g, '').slice(0, 14)}-${randomBytes(3).toString('hex')}`
    const runDir = join(this.runsDir, runId)
    try {
      const base = this.baseConfig!
      const inputPath = base.inputPath
      const inputName = basename(inputPath)
      const beforeSha = await sha256File(inputPath)
      const beforeBytes = await fileBytes(inputPath)
      const configBeforeSha = await sha256File(base.path)
      if (!beforeSha) throw new CleaningError(409, 'INPUT_UNREADABLE', `无法读取输入文件：${inputPath}`)
      await mkdir(runDir, { recursive: true })
      const configPath = join(runDir, 'config.yaml')
      const cleanedPath = join(runDir, 'cleaned.csv')
      const summaryPath = join(runDir, 'summary.json')
      const manifestPath = join(runDir, 'manifest.json')
      const validationPath = join(runDir, 'validation.json')
      const tracePath = join(runDir, 'trace.json')
      const derived: Record<string, unknown> = {
        ...base.raw,
        input: inputPath,
        output_cleaned: cleanedPath,
        output_summary: summaryPath,
        output_manifest: manifestPath,
        output_report: null,
        output_html: null,
        ...rulesToConfigFields(rules),
      }
      const configText = stringifyYaml(derived)
      await writeFile(configPath, configText, 'utf8')
      const configSha = sha256Text(configText)

      const python = await this.resolvePython()
      const env = this.pythonEnv()
      const cleanCommand = {
        python,
        args: ['-m', 'scidata_pipeline', 'clean', '--config', configPath],
        cwd: this.projectRoot,
        env,
        timeoutMs: this.timeoutMs,
      }
      const cleanResult = await this.runPythonImpl(cleanCommand)
      if (cleanResult.exitCode !== 0) {
        const detail = cleanResult.stderr.trim() || cleanResult.stdout.trim() || `exit ${cleanResult.exitCode}`
        throw new CleaningError(500, 'CLEANING_FAILED', `Python 清洗失败：${detail.slice(0, 500)}`)
      }

      let validationExitCode: number | null = null
      // 0.3.21: use the explicitly saved current-dataset baseline when present;
      // otherwise fall back to the legacy demo contract only when it matches
      // the active input (never compare unrelated datasets, never false FAIL).
      const baseline = await this.baselineForInput({
        inputPath,
        inputName,
        inputRows: this.dataset.rowCount,
        inputSha256: beforeSha,
      })
      const contractPath = baseline.applicable ? baseline.path : null
      // 0.3.21: align `--` / `?` CSV missing markers with the plugin's read-only
      // missing semantics for Python validate via a derived copy (original raw
      // file/config remain untouched and hash-verified).
      const validationInput = await this.prepareCoreInputCopy(runDir, 'validation-input.csv', inputPath, beforeSha, beforeBytes)
      let validateConfigPath = configPath
      if (validationInput.normalized) {
        validateConfigPath = join(runDir, 'validate-config.yaml')
        await writeFileAtomic(validateConfigPath, stringifyYaml({
          ...derived,
          input: validationInput.path,
        }))
      }
      const validationArgs = [
        '-m', 'scidata_pipeline', 'validate',
        '--config', validateConfigPath,
        '--json',
        '--report', validationPath,
      ]
      if (baseline.applicable && contractPath) validationArgs.push('--baseline', contractPath)
      try {
        const validationResult = await this.runPythonImpl({
          python,
          args: validationArgs,
          cwd: this.projectRoot,
          env,
          timeoutMs: this.timeoutMs,
        })
        validationExitCode = validationResult.exitCode
      } catch {
        validationExitCode = null
      }

      const afterSha = await sha256File(inputPath)
      const afterBytes = await fileBytes(inputPath)
      const unchanged = Boolean(beforeSha && afterSha && beforeSha === afterSha && beforeBytes === afterBytes)
      if (!unchanged) {
        throw new CleaningError(500, 'INPUT_CHANGED', '检测到原始输入文件发生变化，已中止并保留现场供排查')
      }
      const summary = await readJsonRecord(summaryPath)
      const manifest = await readJsonRecord(manifestPath)
      if (!summary && !manifest) throw new CleaningError(500, 'ARTIFACTS_MISSING', 'Python 清洗未生成 summary / manifest 产物')
      const validation = existsSync(validationPath) ? await readJsonRecord(validationPath) : null
      const contractSha = contractPath ? await sha256File(contractPath) : null
      let audit = buildAuditFromArtifacts({
        summary,
        manifest,
        validation,
        contractSha256: baseline.applicable && contractSha ? `sha256:${contractSha}` : null,
      }) as JsonObject
      if (audit.available !== true || audit.readonly !== true) {
        throw new CleaningError(500, 'AUDIT_INVALID', '派生清洗结果的只读审计快照无效')
      }
      audit = this.patchCrossDatasetAudit({
        audit,
        baseline,
        validation,
        summary,
        manifest,
        columnsFallback: this.dataset.columns,
      })
      const auditDrift = (audit.drift && typeof audit.drift === 'object' ? audit.drift : {}) as JsonObject
      const auditContract = (audit.contract && typeof audit.contract === 'object' ? audit.contract : {}) as JsonObject
      audit = {
        ...audit,
        drift: {
          ...auditDrift,
          baselineApplicable: baseline.applicable,
          baselineStatus: baseline.status,
          baselineSource: baseline.source,
          baselineRows: baseline.rows,
          baselineManaged: baseline.managed === true,
          baselineCreatedAt: baseline.createdAt ?? null,
          baselineInputSha256: baseline.inputSha256 ?? null,
          baselineContractSha256: baseline.contractSha256 ?? null,
          needsRebuild: !baseline.applicable,
          message: baseline.message,
        },
        baseline,
        contract: {
          ...auditContract,
          sha256: baseline.applicable && contractSha ? `sha256:${contractSha}` : null,
          baselineSource: baseline.source,
          baselineApplicable: baseline.applicable,
          baselineStatus: baseline.status,
          baselineManaged: baseline.managed === true,
          baselineCreatedAt: baseline.createdAt ?? null,
          needsRebuild: !baseline.applicable,
          message: baseline.message,
        },
        validationDetails: validation ? {
          ok: validation.ok ?? null,
          schema: validation.schema ?? null,
          quality: validation.quality ?? null,
          driftStatus: validation.drift && typeof validation.drift === 'object' ? (validation.drift as JsonObject).status ?? null : null,
          driftSummary: validation.drift && typeof validation.drift === 'object' ? (validation.drift as JsonObject).summary ?? null : null,
        } : null,
      }
      const cleaning = (audit.cleaning && typeof audit.cleaning === 'object' ? audit.cleaning : {}) as JsonObject
      const gates = (audit.gates && typeof audit.gates === 'object' ? audit.gates : {}) as Record<string, string>
      const summaryRec = (audit.summary && typeof audit.summary === 'object' ? audit.summary : {}) as JsonObject
      const results: CleaningRunResults = {
        rowsIn: toFiniteInt(cleaning.rowsIn),
        rowsOut: toFiniteInt(cleaning.rowsOut),
        rowsDropped: toFiniteInt(cleaning.rowsDropped),
        missingCells: toFiniteInt(cleaning.missingCells),
        missingRate: toFiniteOrNull(cleaning.missingRate) ?? 0,
        retainedRatio: toFiniteOrNull(cleaning.retainedRatio) ?? 0,
        filled: toFiniteInt(cleaning.filled),
        clipped: toFiniteInt(cleaning.clipped),
        fillStrategy: typeof cleaning.fillStrategy === 'string' ? cleaning.fillStrategy : null,
        outlierMethod: typeof cleaning.outlierMethod === 'string' ? cleaning.outlierMethod : null,
        gates,
        fingerprint: typeof audit.fingerprint === 'string' ? audit.fingerprint : null,
        samples: toFiniteInt(audit.rows ?? summaryRec.samples),
        primaryMetric: typeof summaryRec.primaryMetric === 'string' ? summaryRec.primaryMetric : null,
        primaryMean: toFiniteOrNull(summaryRec.mean),
      }
      const createdAt = this.now().toISOString()
      const record: CleaningRunRecord = {
        id: runId,
        schema: CLEANING_TRACE_SCHEMA,
        createdAt,
        triggeredBy: 'explicit-confirm',
        rules,
        presetId: preset ? preset.id : null,
        presetName: preset ? preset.name : null,
        input: {
          path: inputPath,
          name: inputName,
          sha256Before: beforeSha,
          sha256After: afterSha ?? '',
          bytesBefore: beforeBytes,
          bytesAfter: afterBytes,
          unchanged,
        },
        config: { path: configPath, sha256: configSha },
        validationInput,
        artifacts: {
          dir: runDir,
          config: configPath,
          cleaned: cleanedPath,
          summary: summaryPath,
          manifest: manifestPath,
          validation: existsSync(validationPath) ? validationPath : null,
          trace: tracePath,
        },
        python: { executable: python, exitCode: cleanResult.exitCode },
        validationExitCode,
        durationMs: Math.max(0, Date.now() - startedAt),
        results,
      }
      const live: JsonObject = {
        ...audit,
        checkedAt: createdAt,
        dir: runDir,
        source: 'cleaning-run',
        cleaningRun: {
          id: runId,
          createdAt,
          triggeredBy: 'explicit-confirm',
          presetName: record.presetName,
          summary: cleaningRuleSummary(rules),
          inputUnchanged: unchanged,
          outputDir: runDir,
        },
      }
      const trace = {
        readonlySource: true,
        note: '仅在面板点击「确认并清洗」后由 Python Core 1.0.4 生成派生结果；原始输入/配置只读且哈希前后一致。',
        ...record,
        source: this.currentSourceInfo(),
        baseline,
        configBeforeSha256: configBeforeSha,
        live,
      }
      await writeFile(tracePath, `${JSON.stringify(trace, null, 2)}\n`, 'utf8')
      this.lastRun = record
      this.lastRunLive = live
      this.history = [record, ...this.history.filter((item) => item.id !== record.id)].slice(0, MAX_HISTORY)
      this.running = false
      await this.persist()
      return { state: this.getState(), live, run: record }
    } catch (error) {
      this.running = false
      const message = error instanceof Error ? error.message : String(error)
      this.lastError = message.slice(0, 500)
      try { await this.persist() } catch { /* best effort */ }
      if (error instanceof CleaningError) throw error
      throw new CleaningError(500, 'CLEANING_FAILED', this.lastError)
    }
  }
}