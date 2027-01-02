/**
 * Explicit, confirm-gated cleaning runs behind both data panels (0.3.15).
 *
 * Read-only boundary:
 *   - Loading defaults, columns, presets and history never runs Python and
 *     never modifies any source file.
 *   - Only `confirm()` (POST /api/cleaning/confirm, i.e. a human clicking the
 *     「确认并清洗」 button in a panel) invokes the existing Python Core 1.1.0
 *     CLI on a derived config written inside the plugin state dir.
 *   - Original input / config / audit artifacts are only read; SHA-256 before
 *     and after proves the original file stayed unchanged. Outputs live in a
 *     per-run directory (`cleaning-runs/<runId>/`) with a `trace.json`, so
 *     every confirmed result is reproducible and traceable.
 */
import { spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { mkdir, readdir, readFile, rename, rm, stat, unlink, writeFile } from 'node:fs/promises'
import { basename, delimiter, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml'
import { CodedError } from '../core/errors.ts'
import { auditGates, buildAuditFromArtifacts, type JsonObject } from '../scidata/audit.ts'
import { resolveScidataProjectRootSync } from '../scidata/projectRoot.ts'
import { PYTHON_CORE_VERSION } from '../version.ts'
import { buildEmptyReadonlyView, buildSourceReadonlyView, isDerivedOutputPath, isMissingToken, readBaselineCompatibility, type BaselineCompatibility, type SourceReadonlyView } from './sourceAudit.ts'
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

/**
 * 0.3.25: true when `path` is the installed dsh-scidata-plugin package root.
 * Python children must never inherit that directory as their cwd, otherwise
 * Windows keeps the package directory busy while pnpm replaces it on update.
 */
export function isPluginPackageRoot(path: string): boolean {
  try {
    const pkgPath = join(resolve(path), 'package.json')
    if (!existsSync(pkgPath)) return false
    const parsed = JSON.parse(readFileSync(pkgPath, 'utf8')) as { name?: unknown }
    return parsed.name === 'dsh-scidata-plugin'
  } catch {
    return false
  }
}
const SESSION_FILES_SCHEMA = 'scidata-session-files/v2'
const SESSION_FILES_SCHEMA_V1 = 'scidata-session-files/v1'
const EMPTY_SOURCE_HINT = '当前对话暂无数据：尚未在本对话中发现真实产出的 CSV / JSONL / Parquet 文件。未使用内置示例 sample_raw.csv（30 行 demo）或默认 demo 顶替；请先在当前对话生成或保存数据文件，原始文件只读，不会自动修改。'

export type PythonRunnerImpl = (command: {
  readonly python: string
  readonly args: readonly string[]
  readonly cwd: string
  readonly env: NodeJS.ProcessEnv
  readonly timeoutMs: number
  /** 0.3.26: optional abort signal so a running confirm can be cancelled from the panel. */
  readonly signal?: AbortSignal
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
  /** 0.3.22: conversation that explicitly confirmed this run (used to isolate history lists). */
  readonly sessionId?: string | null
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

/** 0.3.38: result of the read-only baseline re-validation (never re-runs clean). */
export interface BaselineRecheckResult {
  readonly status: 'PASS' | 'FAIL' | 'NO_RUN' | 'ERROR'
  readonly overall: string | null
  readonly gates: Record<string, string> | null
  readonly checkedAt: string | null
  readonly runId: string | null
  readonly validationExitCode: number | null
  readonly rawUnchanged: boolean | null
  readonly message: string
}

export interface CleaningSourceInfo {
  /** 0.3.23: `empty` = current conversation has no real data (never falls back to demo); `auto` = newest raw input in this conversation; `file` = explicitly selected current-conversation file (raw or derived). */
  readonly kind: 'empty' | 'auto' | 'file'
  /** 0.3.23 (kept for payload compatibility): `latest` follows the newest raw input; `history` keeps an explicit conversation file selected. */
  readonly mode: 'latest' | 'history'
  readonly label: string
  readonly path: string
  readonly exists: boolean
  readonly bytes: number
  readonly sha256: string | null
  readonly bound: boolean
  /** True when the source was auto-discovered from the current conversation. */
  readonly auto: boolean
  /** Data format detected from the path suffix: csv / jsonl / json / parquet / unknown. */
  readonly format: string
  /** 0.3.20: true when the bound path looks like a cleaned/derived output. */
  readonly derived: boolean
  /** 0.3.20: explicit distinction between original inputs and derived outputs (null when empty). */
  readonly role: 'raw-input' | 'derived-output' | null
}

export interface ConversationDataFile {
  readonly path: string
  readonly name: string
  readonly relativePath: string
  readonly batch: string
  readonly format: string
  readonly formatLabel: string
  readonly bytes: number
  readonly rowCount: number | null
  readonly modifiedAt: string
  readonly modifiedMs: number
  readonly role: 'raw-input' | 'derived-output'
  readonly roleLabel: string
  readonly latest: boolean
  readonly status: 'latest' | 'history'
  readonly derived: boolean
  readonly selected: boolean
  readonly sourceLabel: string
  readonly runId: string | null
  /** 0.3.23: only derived outputs may be deleted via the panel; raw inputs are always protected. */
  readonly deletable: boolean
  /** 0.3.26: true when this exact raw input path has a saved managed baseline. */
  readonly baselineSaved?: boolean
  readonly baselineCreatedAt?: string | null
}

export interface ConversationDerivedBatch {
  readonly id: string
  readonly label: string
  readonly count: number
  readonly bytes: number
  readonly latestAt: string
  readonly files: ConversationDataFile[]
}

export interface ConversationDataGroup {
  readonly id: 'raw' | 'derived'
  readonly label: string
  readonly count: number
  readonly files: ConversationDataFile[]
}

export interface ConversationScopeInfo {
  readonly bound: boolean
  readonly isolated: true
  readonly label: string
  readonly note: string
  readonly createdAt: string | null
  readonly workspaceDir: string | null
  readonly mode: 'latest' | 'history'
  readonly latestPath: string | null
  readonly latestName: string | null
  readonly selectedPath: string | null
  readonly total: number
  readonly rawCount: number
  readonly derivedCount: number
  readonly groups: ConversationDataGroup[]
  /** 0.3.26: derived outputs folded into batch/time groups (raw inputs stay protected). */
  readonly batches?: ConversationDerivedBatch[]
  readonly files: ConversationDataFile[]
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
  /** 0.3.22: current-conversation scope metadata (never exposes the raw session id). */
  readonly session: { readonly bound: boolean; readonly createdAt: string | null; readonly workspaceDir: string | null }
  /** 0.3.22: selected data-range mode (`latest` follows newest raw; `history` keeps an explicit file). */
  readonly sourceMode: 'latest' | 'history'
  /** 0.3.22: current-conversation files grouped into raw inputs vs derived results. */
  readonly conversation: ConversationScopeInfo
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
  /** 0.3.26: live phase while an explicit confirm is running (cleaning / validating / cancelling). */
  readonly phase?: string | null
  /** 0.3.26: true once a running confirm has been asked to cancel. */
  readonly cancelling?: boolean
  readonly error: string | null
  readonly lastRun: CleaningRunRecord | null
  readonly history: CleaningRunRecord[]
  /** 0.3.21: saved/rebuilt current-dataset baseline status (never auto-cleans). */
  readonly baseline: BaselineCompatibility
  readonly baselineManaged: boolean
  readonly baselineCreatedAt: string | null
  readonly baselineInputSha256: string | null
  readonly baselineCanRebuild: boolean
  /** 0.3.26: one-click baseline closure hint (save baseline and/or re-check after a cross-dataset run). */
  readonly baselineSuggestion?: {
    readonly needed: boolean
    readonly afterFirstRun: boolean
    readonly label: string
    readonly message: string
  } | null
  /** 0.3.26: last confirmed run exists for this input but was gated before a baseline was saved. */
  readonly lastRunNeedsRecheck?: boolean
}

export class CleaningError extends CodedError<string> {
  readonly status: number

  constructor(status: number, code: string, message: string) {
    super(code, message, { statusCode: status })
    this.name = 'CleaningError'
    this.status = status
  }
}

export interface CleaningManagerOptions {
  readonly stateDir: string
  readonly projectRoot?: string | null
  /** Session workspace directory used to locate the real repository / conversation data files. */
  readonly workspaceDir?: string | null
  /** 0.3.22: DSH session identity (`agent.session.id` / header.id); isolates data panel per conversation. */
  readonly sessionId?: string | null
  /** 0.3.22: DSH session creation time (epoch ms); only files created/updated during this conversation are recognised. */
  readonly sessionCreatedAt?: number | string | null
  readonly auditDir?: string | null
  readonly env?: NodeJS.ProcessEnv
  readonly pythonPath?: string | null
  readonly pluginVersion: string
  readonly runPython?: PythonRunnerImpl
  readonly timeoutMs?: number
  readonly now?: () => Date
}

type SourceMode = 'latest' | 'history'

interface SessionFileRecord {
  path: string
  name: string
  firstSeenAt: number
  lastSeenAt: number
  mtimeMs: number
  bytes: number
  rowCount: number | null
  role: 'raw-input' | 'derived-output'
  source: 'workspace' | 'cleaning-run'
  runId?: string | null
}

interface SessionFileLedger {
  schema: typeof SESSION_FILES_SCHEMA
  sessionId: string
  workspaceDir: string | null
  createdAtMs: number | null
  attachedAtMs: number
  sourceMode: SourceMode
  selectedPath: string | null
  files: SessionFileRecord[]
  updatedAt: string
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

const SUPPORTED_DATA_SUFFIXES = new Set(['.csv', '.jsonl', '.ndjson', '.json', '.parquet'])
// Auto-discovery only considers tabular data formats (never arbitrary .json
// manifests such as package.json / tsconfig.json / summaries); manual path
// binding only accepts files already recorded in the current conversation.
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

interface WorkspaceDataCandidate {
  readonly path: string
  readonly name: string
  readonly mtimeMs: number
  readonly size: number
  readonly derived: boolean
}

/**
 * 0.3.22: metadata-only scan of the current conversation workspace. Session
 * ownership is decided by the caller using the session ledger + session
 * creation time; this helper never reads file contents.
 */
async function discoverWorkspaceDataFiles(workspaceDir: string, projectRoot: string, stateDir: string): Promise<WorkspaceDataCandidate[]> {
  const root = resolve(workspaceDir)
  const rootInfo = await stat(root).catch(() => null)
  if (!rootInfo?.isDirectory()) return []
  const candidates: WorkspaceDataCandidate[] = []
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
      candidates.push({
        path: resolved,
        name: entry.name,
        mtimeMs: info.mtimeMs,
        size: Number(info.size),
        derived: isDerivedOutputPath(resolved),
      })
    }
  }
  await walk(root, 0)
  candidates.sort((a, b) => (b.mtimeMs - a.mtimeMs) || a.path.localeCompare(b.path))
  return candidates
}

function sameResolvedPath(a: string, b: string): boolean {
  const left = resolve(a)
  const right = resolve(b)
  return process.platform === 'win32' ? left.toLowerCase() === right.toLowerCase() : left === right
}

/** True only when `target` resolves to `root` itself or a descendant path. */
function isPathInside(root: string, target: string): boolean {
  const rel = relative(resolve(root), resolve(target))
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

function parseSessionCreatedAt(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return Math.trunc(value)
  if (typeof value === 'string' && value.trim() !== '') {
    const asNumber = Number(value)
    if (Number.isFinite(asNumber) && asNumber > 0) return Math.trunc(asNumber)
    const parsed = Date.parse(value)
    if (Number.isFinite(parsed) && parsed > 0) return Math.trunc(parsed)
  }
  return null
}

function countCsvRows(text: string): number {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((line) => line.trim() !== '')
  return Math.max(0, lines.length - 1)
}

function countJsonlRows(text: string): number {
  return text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((line) => line.trim() !== '').length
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
 * 0.3.21: Python Core 1.1.0 `profile`/`validate` read CSV with pandas' default
 * NA list, which recognizes `N/A` / empty but not `--` / `?` — even though the
 * plugin's read-only audit and cleaning numeric inference already treat both
 * as missing. Normalize only those non-pandas missing markers in a derived
 * copy used by profile/validate so baseline and gate compare like-for-like
 * without touching the original input or Python core 1.1.0.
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
  signal?: AbortSignal
}): Promise<{ exitCode: number; stdout: string; stderr: string }> {
  return new Promise((resolvePromise, reject) => {
    if (command.signal?.aborted) {
      reject(new Error('CLEANING_CANCELLED'))
      return
    }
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
    const onAbort = (): void => {
      try { child.kill() } catch { /* already gone */ }
      fail(new Error('CLEANING_CANCELLED'))
    }
    const finish = (result: { exitCode: number; stdout: string; stderr: string }): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      command.signal?.removeEventListener('abort', onAbort)
      resolvePromise(result)
    }
    const fail = (error: Error): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      command.signal?.removeEventListener('abort', onAbort)
      reject(error)
    }
    command.signal?.addEventListener('abort', onAbort, { once: true })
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
  private sessionId: string | null
  private sessionCreatedAtMs: number | null
  private sessionLedger: SessionFileLedger | null = null
  private sessionLedgerFile: string | null = null
  private sourceMode: SourceMode = 'latest'
  private selectedSource: { kind: 'file'; path: string; name: string } | null = null
  private readonly auditDir: string | null
  private readonly env: NodeJS.ProcessEnv
  private readonly explicitPython: string | null
  private readonly pluginVersion: string
  private readonly runPythonImpl: PythonRunnerImpl
  private readonly timeoutMs: number
  private readonly now: () => Date
  private readonly stateFile: string
  private readonly runsDir: string
  private readonly sessionsDir: string
  private readonly baselinesDir: string
  private defaultsConfigPath: string
  private defaultInputPath = ''
  private autoSource: { kind: 'file'; path: string; name: string } | null = null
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
  private phase: string | null = null
  private runAbort: AbortController | null = null
  private cancelRequested = false
  private lastError: string | null = null
  private resolvedPython: string | null = null

  constructor(options: CleaningManagerOptions) {
    this.stateDir = options.stateDir
    this.env = { ...(options.env ?? process.env) }
    this.workspaceDir = typeof options.workspaceDir === 'string' && options.workspaceDir.trim() !== ''
      ? resolve(options.workspaceDir.trim())
      : null
    const explicitSession = typeof options.sessionId === 'string' && options.sessionId.trim() !== ''
      ? options.sessionId.trim()
      : null
    // Legacy unit/standalone callers that only provide a workspace dir keep
    // working with an isolated local pseudo-session; every DSH command
    // invocation passes the real session id + creation time.
    this.sessionId = explicitSession ?? (this.workspaceDir ? 'local-session' : null)
    this.sessionCreatedAtMs = parseSessionCreatedAt(options.sessionCreatedAt) ?? (this.sessionId ? 0 : null)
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
    this.sessionsDir = join(this.stateDir, 'session-files')
    this.baselinesDir = join(this.stateDir, 'baselines')
    this.defaultsConfigPath = join(this.projectRoot, 'configs', 'demo.yaml')
  }

  /** Run Python in the project/workspace cwd; never inside the plugin package itself. */
  private pythonCwd(): string {
    return isPluginPackageRoot(this.projectRoot) ? this.stateDir : this.projectRoot
  }

  /** Load defaults, conversation files, presets and the last confirmed run (read-only; never runs Python). */
  async init(): Promise<void> {
    await mkdir(this.runsDir, { recursive: true })
    await this.loadSessionLedger()
    await this.refreshAutoSource()
    await this.loadSources(true)
    await this.loadPersistedState()
    // Restored cleaning runs from this conversation also belong to its history.
    await this.refreshAutoSource()
    this.normalizeDraftForDataset()
  }

  private sessionLedgerPath(): string | null {
    if (!this.sessionId) return null
    return join(this.sessionsDir, `session-${sha256Text(this.sessionId).slice(0, 24)}.json`)
  }

  private async loadSessionLedger(): Promise<void> {
    const ledgerPath = this.sessionLedgerPath()
    this.sessionLedgerFile = ledgerPath
    if (!this.sessionId || !ledgerPath) {
      this.sessionLedger = null
      this.sourceMode = 'latest'
      this.selectedSource = null
      return
    }
    const raw = await readJsonRecord(ledgerPath)
    const nowMs = this.now().getTime()
    let ledger: SessionFileLedger | null = null
    if (raw && (raw.schema === SESSION_FILES_SCHEMA || raw.schema === SESSION_FILES_SCHEMA_V1) && raw.sessionId === this.sessionId) {
      const legacy = raw.schema === SESSION_FILES_SCHEMA_V1
      const files: SessionFileRecord[] = []
      if (Array.isArray(raw.files)) {
        for (const entry of raw.files) {
          if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) continue
          const item = entry as Record<string, unknown>
          const path = typeof item.path === 'string' && item.path.trim() !== '' ? resolve(item.path.trim()) : ''
          const mtimeMs = Number(item.mtimeMs)
          if (!path || !Number.isFinite(mtimeMs)) continue
          const role = item.role === 'derived-output' ? 'derived-output' : 'raw-input'
          const source = item.source === 'cleaning-run' ? 'cleaning-run' : 'workspace'
          const rowCountValue = item.rowCount === null || item.rowCount === undefined ? null : Number(item.rowCount)
          files.push({
            path,
            name: typeof item.name === 'string' && item.name.trim() !== '' ? item.name.trim() : basename(path),
            firstSeenAt: Number.isFinite(Number(item.firstSeenAt)) ? Number(item.firstSeenAt) : nowMs,
            lastSeenAt: Number.isFinite(Number(item.lastSeenAt)) ? Number(item.lastSeenAt) : nowMs,
            mtimeMs,
            bytes: Number.isFinite(Number(item.bytes)) ? Number(item.bytes) : 0,
            rowCount: rowCountValue !== null && Number.isFinite(rowCountValue) ? Math.trunc(rowCountValue) : null,
            role,
            source,
            runId: typeof item.runId === 'string' && item.runId ? item.runId : null,
          })
        }
      }
      ledger = {
        schema: SESSION_FILES_SCHEMA,
        sessionId: this.sessionId,
        workspaceDir: this.workspaceDir,
        createdAtMs: this.sessionCreatedAtMs,
        attachedAtMs: Number.isFinite(Number(raw.attachedAtMs)) ? Number(raw.attachedAtMs) : nowMs,
        // 0.3.23: v1 ledgers (0.3.22 source-range mode) migrate to the unified
        // list, defaulting to the newest raw input; v2 keeps an explicit choice.
        sourceMode: legacy ? 'latest' : (raw.sourceMode === 'history' ? 'history' : 'latest'),
        selectedPath: legacy ? null : (typeof raw.selectedPath === 'string' && raw.selectedPath.trim() !== '' ? resolve(raw.selectedPath.trim()) : null),
        files,
        updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : this.now().toISOString(),
      }
    }
    if (!ledger) {
      ledger = {
        schema: SESSION_FILES_SCHEMA,
        sessionId: this.sessionId,
        workspaceDir: this.workspaceDir,
        createdAtMs: this.sessionCreatedAtMs,
        attachedAtMs: nowMs,
        sourceMode: 'latest',
        selectedPath: null,
        files: [],
        updatedAt: this.now().toISOString(),
      }
    }
    ledger.workspaceDir = this.workspaceDir
    ledger.createdAtMs = this.sessionCreatedAtMs
    this.sessionLedger = ledger
    this.sourceMode = ledger.sourceMode
  }

  private async persistSessionLedger(): Promise<void> {
    if (!this.sessionLedger || !this.sessionLedgerFile) return
    this.sessionLedger.updatedAt = this.now().toISOString()
    await writeFileAtomic(this.sessionLedgerFile, `${JSON.stringify(this.sessionLedger, null, 2)}\n`)
  }

  private async readOtherSessionFiles(): Promise<Map<string, { mtimeMs: number; bytes: number }>> {
    const others = new Map<string, { mtimeMs: number; bytes: number }>()
    if (!this.sessionLedgerFile) return others
    const currentName = basename(this.sessionLedgerFile)
    let entries: string[] = []
    try { entries = await readdir(this.sessionsDir) } catch { return others }
    for (const entry of entries) {
      if (!entry.endsWith('.json') || entry === currentName) continue
      const raw = await readJsonRecord(join(this.sessionsDir, entry))
      if (!raw || (raw.schema !== SESSION_FILES_SCHEMA && raw.schema !== SESSION_FILES_SCHEMA_V1) || !Array.isArray(raw.files)) continue
      for (const item of raw.files) {
        if (typeof item !== 'object' || item === null || Array.isArray(item)) continue
        const rec = item as Record<string, unknown>
        const path = typeof rec.path === 'string' ? resolve(rec.path) : ''
        const mtimeMs = Number(rec.mtimeMs)
        const bytes = Number(rec.bytes)
        if (!path || !Number.isFinite(mtimeMs)) continue
        const key = process.platform === 'win32' ? path.toLowerCase() : path
        const prev = others.get(key)
        if (!prev || mtimeMs > prev.mtimeMs) others.set(key, { mtimeMs, bytes: Number.isFinite(bytes) ? bytes : 0 })
      }
    }
    return others
  }

  private async probeRowCount(path: string, format: DatasetFormat, size: number): Promise<number | null> {
    try {
      if (format === 'csv') {
        if (size > 32 * 1024 * 1024) return null
        return countCsvRows(await readFile(path, 'utf8'))
      }
      if (format === 'jsonl') {
        if (size > 32 * 1024 * 1024) return null
        return countJsonlRows(await readFile(path, 'utf8'))
      }
      // Parquet row counts require a read-only Python inspect; defer that to
      // the selected dataset's single inspection instead of probing twice.
    } catch { /* row count is best-effort metadata; selection still works */ }
    return null
  }

  /**
   * 0.3.22: rescan ONLY the current conversation's produced files. Files that
   * predate the session, belong to another session ledger, or live outside the
   * session workspace are never discovered. Never runs cleaning.
   */
  private async refreshAutoSource(): Promise<boolean> {
    const prevPath = this.selectedSource?.path ?? this.autoSource?.path ?? null
    const prevStamp = this.autoStamp
    const prevMode = this.sourceMode
    const prevSelected = this.sessionLedger?.selectedPath ?? null
    const ledger = this.sessionLedger
    if (!this.workspaceDir || !ledger || !this.sessionId) {
      const had = this.autoSource !== null || this.selectedSource !== null || this.autoStamp !== null || prevMode !== 'latest'
      this.autoSource = null
      this.selectedSource = null
      this.autoStamp = null
      this.skippedDerived = []
      this.sourceMode = 'latest'
      return had
    }
    const nowMs = this.now().getTime()
    const others = await this.readOtherSessionFiles()
    const candidates = await discoverWorkspaceDataFiles(this.workspaceDir, this.projectRoot, this.stateDir)
    const ledgerChangedBefore = ledger.files.map((f) => `${f.path}|${f.mtimeMs}|${f.bytes}|${f.rowCount}|${f.role}|${f.source}|${f.runId ?? ''}`).join('\n')
    const nextFiles: SessionFileRecord[] = []
    const seen = new Set<string>()
    for (const candidate of candidates) {
      const key = process.platform === 'win32' ? candidate.path.toLowerCase() : candidate.path
      const existing = ledger.files.find((f) => sameResolvedPath(f.path, candidate.path))
      const other = others.get(key)
      if (!existing) {
        const withinConversation = this.sessionCreatedAtMs === null || candidate.mtimeMs >= this.sessionCreatedAtMs - 2000
        if (!withinConversation) continue
        // If another conversation already recorded this exact file version, it
        // belongs there; only a later rewrite during this conversation may claim it.
        if (other && candidate.mtimeMs <= other.mtimeMs + 1 && candidate.size === other.bytes) continue
      }
      let rec: SessionFileRecord
      if (!existing) {
        rec = {
          path: candidate.path,
          name: candidate.name,
          firstSeenAt: nowMs,
          lastSeenAt: nowMs,
          mtimeMs: candidate.mtimeMs,
          bytes: candidate.size,
          rowCount: await this.probeRowCount(candidate.path, detectDataFormat(candidate.path), candidate.size),
          role: candidate.derived ? 'derived-output' : 'raw-input',
          source: 'workspace',
          runId: null,
        }
      } else if (existing.mtimeMs !== candidate.mtimeMs || existing.bytes !== candidate.size) {
        rec = {
          ...existing,
          name: candidate.name,
          lastSeenAt: nowMs,
          mtimeMs: candidate.mtimeMs,
          bytes: candidate.size,
          rowCount: await this.probeRowCount(candidate.path, detectDataFormat(candidate.path), candidate.size),
          role: candidate.derived ? 'derived-output' : 'raw-input',
        }
      } else {
        rec = {
          ...existing,
          name: candidate.name,
          lastSeenAt: nowMs,
          role: candidate.derived ? 'derived-output' : 'raw-input',
        }
      }
      nextFiles.push(rec)
      seen.add(key)
    }
    // Confirmed cleaning runs explicitly triggered in this conversation are
    // derived results too; expose them in the grouped history (never auto-bind).
    for (const run of this.history) {
      if (!run.sessionId || run.sessionId !== this.sessionId) continue
      const cleanedPath = run.artifacts.cleaned
      if (!cleanedPath) continue
      const info = await stat(cleanedPath).catch(() => null)
      if (!info?.isFile() || info.size <= 0) continue
      const key = process.platform === 'win32' ? resolve(cleanedPath).toLowerCase() : resolve(cleanedPath)
      if (seen.has(key)) continue
      const existing = nextFiles.find((f) => sameResolvedPath(f.path, cleanedPath))
      const rowCount = Number.isFinite(Number(run.results.rowsOut)) ? Math.trunc(Number(run.results.rowsOut)) : existing?.rowCount ?? null
      const rec: SessionFileRecord = existing
        ? { ...existing, lastSeenAt: nowMs, mtimeMs: info.mtimeMs, bytes: Number(info.size), rowCount, role: 'derived-output', source: 'cleaning-run', runId: run.id }
        : { path: resolve(cleanedPath), name: basename(cleanedPath), firstSeenAt: nowMs, lastSeenAt: nowMs, mtimeMs: info.mtimeMs, bytes: Number(info.size), rowCount, role: 'derived-output', source: 'cleaning-run', runId: run.id }
      nextFiles.push(rec)
      seen.add(key)
    }
    nextFiles.sort((a, b) => (b.mtimeMs - a.mtimeMs) || a.path.localeCompare(b.path))
    ledger.files = nextFiles
    // 0.3.23: one unified conversation data list. Default = newest raw input
    // (marked 最新); no forced fallback to derived files or the bundled demo.
    const latestRaw = nextFiles.find((file) => file.role === 'raw-input') ?? null
    this.skippedDerived = nextFiles.filter((file) => file.role === 'derived-output').map((file) => file.path)
    let selected = ledger.selectedPath
      ? nextFiles.find((file) => sameResolvedPath(file.path, ledger.selectedPath as string)) ?? null
      : null
    if (selected && latestRaw && sameResolvedPath(selected.path, latestRaw.path)) {
      // Selecting the newest raw item means "follow latest" again.
      selected = null
      ledger.selectedPath = null
    } else if (!selected && ledger.selectedPath) {
      // Explicit selection disappeared (e.g. deleted derived result): fall back to newest raw / empty.
      ledger.selectedPath = null
    }
    this.selectedSource = selected ? { kind: 'file', path: selected.path, name: selected.name } : null
    ledger.sourceMode = this.selectedSource ? 'history' : 'latest'
    this.sourceMode = ledger.sourceMode
    this.autoSource = latestRaw ? { kind: 'file', path: latestRaw.path, name: latestRaw.name } : null
    const activePath = this.selectedSource?.path ?? latestRaw?.path ?? null
    const activeRec = activePath ? nextFiles.find((file) => sameResolvedPath(file.path, activePath)) ?? null : null
    const nextStamp = activePath && activeRec ? `${activePath}|${activeRec.mtimeMs}|${activeRec.bytes}` : null
    const changed = prevPath !== activePath || prevStamp !== nextStamp || prevMode !== ledger.sourceMode || prevSelected !== ledger.selectedPath
    this.autoStamp = nextStamp
    ledger.workspaceDir = this.workspaceDir
    ledger.createdAtMs = this.sessionCreatedAtMs
    const ledgerChangedAfter = ledger.files.map((f) => `${f.path}|${f.mtimeMs}|${f.bytes}|${f.rowCount}|${f.role}|${f.source}|${f.runId ?? ''}`).join('\n')
    if (changed || prevMode !== ledger.sourceMode || prevSelected !== ledger.selectedPath || ledgerChangedBefore !== ledgerChangedAfter) {
      await this.persistSessionLedger()
    }
    return changed
  }

  /**
   * 0.3.19/0.3.22: re-discover current-conversation data and reload read-only
   * dataset metadata only when the active input changed. Never runs cleaning.
   */
  async rescanAutoSource(): Promise<boolean> {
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

  /** Re-resolve the repository/workspace/session when the host opens a conversation from another folder or session. */
  async setWorkspace(
    workspaceDir: string | null,
    projectRoot?: string | null,
    session?: { sessionId?: unknown; sessionCreatedAt?: unknown } | null,
  ): Promise<CleaningStatePayload> {
    const nextWorkspace = typeof workspaceDir === 'string' && workspaceDir.trim() !== '' ? resolve(workspaceDir.trim()) : null
    const explicitRoot = typeof projectRoot === 'string' && projectRoot.trim() !== '' ? resolve(projectRoot.trim()) : this.explicitProjectRoot
    const nextRoot = resolveScidataProjectRootSync({
      explicit: explicitRoot,
      env: this.env,
      cwd: process.cwd(),
      workspaceDir: nextWorkspace,
    })
    const explicitSession = typeof session?.sessionId === 'string' && session.sessionId.trim() !== ''
      ? session.sessionId.trim()
      : null
    const nextSessionId = explicitSession ?? (nextWorkspace ? 'local-session' : null)
    const nextCreatedAt = parseSessionCreatedAt(session?.sessionCreatedAt) ?? (nextSessionId ? 0 : null)
    const sameScope = nextRoot === this.projectRoot
      && nextWorkspace === this.workspaceDir
      && nextSessionId === this.sessionId
      && nextCreatedAt === this.sessionCreatedAtMs
    if (sameScope) {
      const changed = await this.rescanAutoSource()
      if (changed) {
        await this.loadSources(false)
        this.normalizeDraftForDataset()
        await this.persist()
      }
      return this.getState()
    }
    this.workspaceDir = nextWorkspace
    this.projectRoot = nextRoot
    this.defaultsConfigPath = join(this.projectRoot, 'configs', 'demo.yaml')
    this.sessionId = nextSessionId
    this.sessionCreatedAtMs = nextCreatedAt
    this.sessionLedger = null
    this.sessionLedgerFile = null
    this.selectedSource = null
    this.autoSource = null
    this.autoStamp = null
    this.skippedDerived = []
    await this.loadSessionLedger()
    await this.refreshAutoSource()
    await this.loadSources(false)
    this.normalizeDraftForDataset()
    await this.persist()
    return this.getState()
  }

  private async loadSources(initializePanels: boolean): Promise<void> {
    // Same source as conversation calls: `configs/demo.yaml` read by Python
    // Core 1.1.0 (`scidata_demo` / `scidata_run` default config path).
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
    this.defaultInputPath = defaultInputPath
    // 0.3.23: only real current-conversation data is ever bound; when none
    // exists the active input path stays empty (the panel renders an explicit
    // empty state instead of falling back to the bundled 30-row demo).
    const activeInputPath = this.selectedSource?.path ?? this.autoSource?.path ?? ''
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
    this.dataset = activeInputPath
      ? await this.readDatasetInfo(activeInputPath, this.defaults.idColumns)
      : {
          columns: [], numericColumns: [], availableColumns: [], idColumns: [...this.defaults.idColumns], rowCount: 0,
          format: 'unknown', readError: null,
          input: { path: '', name: '', exists: false, bytes: 0, sha256: null },
        }
    if (this.sessionLedger && activeInputPath) {
      const rec = this.sessionLedger.files.find((file) => sameResolvedPath(file.path, activeInputPath))
      if (rec && rec.rowCount !== this.dataset.rowCount && this.dataset.input.exists) {
        rec.rowCount = this.dataset.rowCount
        await this.persistSessionLedger()
      }
    }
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
      cwd: this.pythonCwd(),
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
      sessionId: typeof record.sessionId === 'string' && record.sessionId.trim() ? record.sessionId.trim() : null,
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
    // 0.3.38: before any current-conversation dataset is bound (e.g. DSH boot
    // before the host attaches the session workspace), never strip cost/id
    // columns from the draft/defaults. Otherwise a fresh boot would turn
    // costColumn into "" and idColumns into [] and the later-bound dataset would
    // show cost_ms as "not cleaned" instead of "numericize/fill only, no clip".
    if (!this.dataset.input.exists || this.dataset.columns.length === 0) return
    const avail = this.dataset.availableColumns
    const current = this.draft
    const nextCols = current.valueColumns.filter((col) => avail.includes(col))
    const valueColumns = nextCols.length > 0 ? nextCols : (avail.length > 0 ? [avail[0]] : current.valueColumns)
    const columnsSet = new Set(this.dataset.columns)
    let costColumn = current.costColumn
    if (!costColumn) {
      // The UI has no control to clear costColumn; heal older/empty-boot drafts
      // and older persisted state back to the configured/default cost column.
      const defaultCost = this.defaults.costColumn
      costColumn = defaultCost && columnsSet.has(defaultCost)
        ? defaultCost
        : (avail.find((col) => !valueColumns.includes(col)) ?? '')
    } else if (!columnsSet.has(costColumn)) {
      costColumn = avail.find((col) => !valueColumns.includes(col)) ?? ''
    }
    const currentIds = current.idColumns.filter((col) => columnsSet.has(col))
    const defaultIds = this.defaults.idColumns.filter((col) => columnsSet.has(col))
    const idColumns = currentIds.length > 0 ? currentIds : defaultIds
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
    const baseKind: CleaningSourceInfo['kind'] = this.selectedSource ? 'file' : this.autoSource ? 'auto' : 'empty'
    const kind: CleaningSourceInfo['kind'] = baseKind !== 'empty' && !this.dataset.input.exists ? 'empty' : baseKind
    const derived = kind === 'empty' ? false : isDerivedOutputPath(this.dataset.input.path)
    const role: CleaningSourceInfo['role'] = kind === 'empty' ? null : (derived ? 'derived-output' : 'raw-input')
    const label = kind === 'empty'
      ? '当前对话暂无数据'
      : kind === 'file'
        ? (derived ? `当前对话·派生结果（${this.dataset.input.name}）` : `当前对话·历史原始输入（${this.dataset.input.name}）`)
        : `当前对话最新原始输入（${this.dataset.input.name}）`
    return {
      kind,
      mode: this.selectedSource ? 'history' : 'latest',
      label,
      path: this.dataset.input.path,
      exists: this.dataset.input.exists,
      bytes: this.dataset.input.bytes,
      sha256: this.dataset.input.sha256,
      bound: kind !== 'empty' && this.dataset.input.exists,
      auto: kind === 'auto',
      format: this.dataset.format === 'unknown' ? detectDataFormat(this.dataset.input.path) : this.dataset.format,
      derived,
      role,
    }
  }

  private currentSourceHint(): string {
    if (!this.dataset.input.exists) {
      const where = this.workspaceDir ? `当前对话目录：${this.workspaceDir}` : `当前项目目录：${this.projectRoot}`
      if (this.skippedDerived.length > 0) {
        const names = this.skippedDerived.map((item) => basename(item)).slice(0, 3).join('、')
        return `当前对话仅发现派生结果（${names}），暂无原始输入；未使用内置示例/默认 demo 顶替，默认保持为空。可从上方当前对话数据列表选择派生结果只读查看（缺失/截断可能全为 0）或删除派生结果；如需审计原始状态，请先在当前对话产出原始 CSV / JSONL / Parquet。`
      }
      return `${EMPTY_SOURCE_HINT} ${where}。`
    }
    const fmt = formatLabel(detectDataFormat(this.dataset.input.path))
    if (this.dataset.readError) {
      return `已绑定${fmt}数据文件：${this.dataset.input.name}（${this.dataset.input.bytes} B），但只读审计读取失败：${this.dataset.readError}。原始文件只读未改动；可修正文件或在当前对话数据列表中选择其他 CSV / JSONL / Parquet 文件。`
    }
    if (this.dataset.availableColumns.length === 0) {
      const cols = this.dataset.columns.length > 0 ? this.dataset.columns.join('、') : '（未解析到表头）'
      return `已读取 ${fmt} 数据 ${this.dataset.input.name}（${this.dataset.rowCount} 行，列：${cols}），但未识别到可用数值列。请确认目标列包含数值，或在当前对话数据列表中选择包含数值列的 CSV / JSONL / Parquet 文件。`
    }
    if (this.selectedSource) {
      if (isDerivedOutputPath(this.dataset.input.path)) {
        return `已选择当前对话派生结果 / 本对话历史派生输出（已清洗文件）：${this.dataset.input.name}（${this.dataset.rowCount} 行，${this.dataset.input.bytes} B）。该文件是已清洗结果，缺失/截断可能全为 0；建议改选原始输入文件。原始文件只读未改动。`
      }
      return `已选择当前对话历史原始输入（${fmt}）：${this.dataset.input.name}（${this.dataset.rowCount} 行，${this.dataset.input.bytes} B）；只读审计已识别列，未执行清洗；原始文件只读未改动。`
    }
    if (this.autoSource) {
      return `已自动绑定当前工作区/会话最新产出的原始输入（仅限当前对话隔离识别，${fmt}）：${this.dataset.input.name}（${this.dataset.rowCount} 行，${this.dataset.input.bytes} B）；已自动跳过 cleaned 等已清洗派生输出，只读审计已识别列，未执行清洗；原始文件只读未改动。可在上方当前对话数据列表切换查看或删除派生结果。`
    }
    return EMPTY_SOURCE_HINT
  }

  /** 0.3.22: build the grouped current-conversation history view (pure read-only projection). */
  private conversationView(): ConversationScopeInfo {
    const ledger = this.sessionLedger
    const latestRawPath = ledger?.files.find((file) => file.role === 'raw-input')?.path ?? null
    const activeConversationPath = this.selectedSource?.path ?? this.autoSource?.path ?? null
    const workspace = this.workspaceDir
    const toView = (rec: SessionFileRecord): ConversationDataFile => {
      const format = detectDataFormat(rec.path)
      let relativePath = rec.name
      if (workspace && isWithinDir(rec.path, workspace)) {
        relativePath = relative(workspace, rec.path).replace(/\\/g, '/')
      } else if (rec.source === 'cleaning-run') {
        relativePath = `cleaning-runs/${rec.runId ?? 'run'}/${rec.name}`
      }
      const dir = dirname(relativePath).replace(/\\/g, '/')
      const batch = dir === '.' || dir === '' ? '本对话工作区根目录' : dir
      const latest = Boolean(latestRawPath && sameResolvedPath(rec.path, latestRawPath))
      const derived = rec.role === 'derived-output'
      const baselineRec = derived ? null : this.findBaselineRecord(rec.path)
      return {
        path: rec.path,
        name: rec.name,
        relativePath,
        batch,
        format,
        formatLabel: formatLabel(format),
        bytes: rec.bytes,
        rowCount: rec.rowCount,
        modifiedAt: new Date(rec.mtimeMs).toISOString(),
        modifiedMs: rec.mtimeMs,
        role: rec.role,
        roleLabel: derived ? '派生结果' : '原始输入',
        latest,
        status: latest ? 'latest' : 'history',
        derived,
        selected: Boolean(activeConversationPath && sameResolvedPath(rec.path, activeConversationPath)),
        sourceLabel: rec.source === 'cleaning-run' ? '确认清洗派生' : '本对话工作区产出',
        runId: rec.runId ?? null,
        // 0.3.23: derived results are explicitly deletable; raw inputs are protected.
        deletable: derived,
        baselineSaved: Boolean(baselineRec),
        baselineCreatedAt: baselineRec?.createdAt ?? null,
      }
    }
    const files = [...(ledger?.files ?? [])]
      .sort((a, b) => (b.mtimeMs - a.mtimeMs) || a.path.localeCompare(b.path))
      .map(toView)
    const rawFiles = files.filter((file) => file.role === 'raw-input')
    const derivedFiles = files.filter((file) => file.role === 'derived-output')
    const groups: ConversationDataGroup[] = []
    if (rawFiles.length > 0) groups.push({ id: 'raw', label: '原始输入', count: rawFiles.length, files: rawFiles })
    if (derivedFiles.length > 0) groups.push({ id: 'derived', label: '派生结果（已清洗）', count: derivedFiles.length, files: derivedFiles })
    // 0.3.26: group derived outputs by cleaning run / batch directory + day so a
    // long session with many confirmed runs stays easy to fold and manage.
    const batchMap = new Map<string, ConversationDataFile[]>()
    for (const file of derivedFiles) {
      const day = Number.isFinite(file.modifiedMs) ? new Date(file.modifiedMs).toISOString().slice(0, 10) : 'unknown'
      const key = file.runId ? `run:${file.runId}` : `batch:${file.batch}:${day}`
      const list = batchMap.get(key) ?? []
      list.push(file)
      batchMap.set(key, list)
    }
    const batches: ConversationDerivedBatch[] = [...batchMap.entries()]
      .map(([id, batchFiles]) => {
        const sorted = [...batchFiles].sort((a, b) => (b.modifiedMs - a.modifiedMs) || a.path.localeCompare(b.path))
        const first = sorted[0]!
        const latestMs = Math.max(...sorted.map((file) => file.modifiedMs))
        const run = first.runId ? this.history.find((item) => item.id === first.runId) ?? null : null
        const day = Number.isFinite(latestMs) ? new Date(latestMs).toISOString().slice(0, 10) : '时间未知'
        const label = run
          ? `批次 ${run.id.slice(-6)} · ${day} · ${run.presetName ?? '规则'} `
          : `批次 ${first.batch} · ${day}`
        return {
          id,
          label: label.trim(),
          count: sorted.length,
          bytes: sorted.reduce((sum, file) => sum + (Number(file.bytes) || 0), 0),
          latestAt: first.modifiedAt,
          files: sorted,
        }
      })
      .sort((a, b) => b.files[0]!.modifiedMs - a.files[0]!.modifiedMs)
    const bound = Boolean(this.sessionId && ledger)
    const note = !bound
      ? '未连接当前对话上下文'
      : files.length === 0
        ? '当前对话暂无产出数据（不使用默认示例 sample_raw.csv，也不跨对话扫描）'
        : `仅展示当前对话内产生的数据（${files.length} 个：${rawFiles.length} 原始 / ${derivedFiles.length} 派生），不跨对话扫描；默认选中最新原始输入并标「最新」，其余按时间列出。`
    return {
      bound,
      isolated: true,
      label: '当前对话隔离',
      note,
      createdAt: this.sessionCreatedAtMs && this.sessionCreatedAtMs > 0 ? new Date(this.sessionCreatedAtMs).toISOString() : null,
      workspaceDir: workspace,
      mode: this.sourceMode,
      latestPath: latestRawPath,
      latestName: latestRawPath ? basename(latestRawPath) : null,
      selectedPath: activeConversationPath,
      total: files.length,
      rawCount: rawFiles.length,
      derivedCount: derivedFiles.length,
      groups,
      batches,
      files,
    }
  }

  /**
   * 0.3.22: switch the current-conversation data range / selection (never runs cleaning).
   * - `latest`: follow the newest raw input produced in this conversation
   *   (same-source demo only when this conversation produced nothing usable).
   * - `history`: keep an explicit current-conversation history file selected.
   *   Without `path`, keeps the current file (or picks latest raw / first file).
   * - `path`: legacy/manual selector, accepted ONLY for files already recorded
   *   in this conversation's ledger; out-of-conversation paths are rejected 403.
   * Pasting CSV (`csv`) was removed in 0.3.22 and now returns 410.
   */
  async bindSource(
    input: { kind?: unknown; path?: unknown; name?: unknown },
    clientId?: string | null,
  ): Promise<CleaningStatePayload> {
    const kind = typeof input.kind === 'string' ? input.kind.trim().toLowerCase() : ''
    if (kind === 'csv' || kind === 'pasted') {
      throw new CleaningError(410, 'PASTE_CSV_REMOVED', '「粘贴 CSV 内容」功能已移除；请在当前对话数据列表中选择本对话内的数据，或使用高级按路径选择绑定本对话文件。')
    }
    if (!this.sessionLedger) {
      throw new CleaningError(409, 'SESSION_UNBOUND', '尚未连接当前对话上下文；请从当前对话打开数据清洗面板。')
    }
    const ledger = this.sessionLedger
    const touchDraftMeta = (): void => {
      this.lastError = null
      this.draftClientId = typeof clientId === 'string' && clientId ? clientId.slice(0, 80) : this.draftClientId
      this.draftUpdatedAt = this.now().toISOString()
    }
    if (kind === 'latest' || kind === 'default') {
      ledger.sourceMode = 'latest'
      ledger.selectedPath = null
      this.selectedSource = null
      await this.refreshAutoSource()
      await this.loadSources(false)
      this.normalizeDraftForDataset()
      touchDraftMeta()
      await this.persistSessionLedger()
      await this.persist()
      return this.getState()
    }
    if (kind === 'history' || kind === 'path') {
      // Rescan first so a just-produced file in this conversation is selectable.
      await this.refreshAutoSource()
      const rawPath = typeof input.path === 'string' ? input.path.trim().replace(/^["']|["']$/g, '') : ''
      let targetPath = ''
      if (kind === 'path' && rawPath === '') {
        throw new CleaningError(400, 'INVALID_SOURCE_PATH', '请输入要选择的本对话历史数据文件路径（CSV / JSONL / Parquet）')
      }
      if (rawPath !== '') {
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
          throw new CleaningError(404, 'SOURCE_NOT_FOUND', `未找到数据文件：${rawPath}${this.workspaceDir ? `（已尝试当前对话目录 ${this.workspaceDir}）` : ''}`)
        }
        targetPath = found
      } else {
        const current = this.dataset?.input?.path ?? this.selectedSource?.path ?? this.autoSource?.path ?? ''
        const byCurrent = current ? ledger.files.find((file) => sameResolvedPath(file.path, current)) : null
        const chosen = byCurrent ?? ledger.files.find((file) => file.role === 'raw-input') ?? ledger.files[0] ?? null
        if (!chosen) {
          throw new CleaningError(404, 'NO_CONVERSATION_DATA', '当前对话暂无产出的 CSV / JSONL / Parquet 数据；只有本对话内产生的文件可被展示、审计和清洗。')
        }
        targetPath = chosen.path
      }
      const match = ledger.files.find((file) => sameResolvedPath(file.path, targetPath))
      if (!match) {
        throw new CleaningError(403, 'SOURCE_OUT_OF_SCOPE', `文件不属于当前对话的历史产出，已拒绝切换：${basename(targetPath)}。数据面板仅识别本对话内产生的数据，不跨对话或全局扫描。`)
      }
      const format = detectDataFormat(match.path)
      if (format === 'unknown') {
        throw new CleaningError(400, 'UNSUPPORTED_SOURCE_FORMAT', `不支持的数据格式：${match.name}（支持 CSV / JSONL / Parquet）`)
      }
      if (match.bytes <= 0) throw new CleaningError(400, 'SOURCE_EMPTY', `数据文件为空：${match.name}`)
      ledger.sourceMode = 'history'
      ledger.selectedPath = match.path
      await this.refreshAutoSource()
      await this.loadSources(false)
      if (!this.dataset.input.exists) {
        ledger.sourceMode = 'latest'
        ledger.selectedPath = null
        await this.refreshAutoSource()
        await this.loadSources(false)
        throw new CleaningError(400, 'SOURCE_UNREADABLE', `无法读取数据文件：${match.path}`)
      }
      this.normalizeDraftForDataset()
      touchDraftMeta()
      await this.persistSessionLedger()
      await this.persist()
      return this.getState()
    }
    throw new CleaningError(400, 'INVALID_SOURCE_KIND', '未知的数据源选择方式（支持 latest / path；粘贴 CSV 已移除）')
  }

  /**
   * 0.3.23: delete derived results (cleaned outputs) produced in the current
   * conversation. Raw inputs are strictly protected: if ANY requested path is
   * a raw input, not owned by this conversation, or outside the allowed derived
   * locations, the whole batch is rejected before touching the filesystem.
   * Deleting only updates the read-only audit/selection; it never runs cleaning.
   */
  async deleteDerivedResults(
    rawPaths: unknown,
    clientId?: string | null,
  ): Promise<{
    state: CleaningStatePayload
    deleted: Array<{ path: string; name: string; source: string; runId: string | null; bytes: number }>
  }> {
    if (!this.sessionLedger) {
      throw new CleaningError(409, 'SESSION_UNBOUND', '尚未连接当前对话上下文；无法删除派生结果。')
    }
    if (!Array.isArray(rawPaths) || rawPaths.length === 0) {
      throw new CleaningError(400, 'DELETE_EMPTY_SELECTION', '请先勾选或选择要删除的派生结果（已清洗输出）；原始输入不可删除。')
    }
    if (rawPaths.length > 200) {
      throw new CleaningError(400, 'DELETE_TOO_MANY', '一次最多删除 200 个派生结果。')
    }
    const requested: string[] = []
    for (const item of rawPaths) {
      if (typeof item !== 'string' || item.trim() === '') {
        throw new CleaningError(400, 'INVALID_DELETE_PATH', '待删除的派生结果路径无效。')
      }
      const trimmed = item.trim()
      const candidate = isAbsolute(trimmed)
        ? resolve(trimmed)
        : resolve(this.workspaceDir ?? this.projectRoot, trimmed)
      if (!requested.some((existing) => sameResolvedPath(existing, candidate))) requested.push(candidate)
    }
    // Rescan current-conversation files first so the validation uses the real
    // ledger. This is read-only discovery (never runs cleaning).
    await this.refreshAutoSource()
    const ledger = this.sessionLedger
    const targets: SessionFileRecord[] = []
    for (const candidate of requested) {
      const match = ledger.files.find((file) => sameResolvedPath(file.path, candidate))
      if (!match) {
        throw new CleaningError(404, 'DELETE_TARGET_NOT_FOUND', `未在当前对话数据列表找到要删除的派生结果：${basename(candidate)}。原始输入与跨对话文件均不在可删除范围。`)
      }
      if (match.role !== 'derived-output' || !isDerivedOutputPath(match.path)) {
        throw new CleaningError(403, 'RAW_INPUT_PROTECTED', `原始输入文件受保护，禁止删除：${match.name}。已取消本次全部删除操作，未删除任何文件。`)
      }
      const inWorkspace = Boolean(this.workspaceDir && isPathInside(this.workspaceDir, match.path))
      const inRuns = Boolean(this.runsDir && isPathInside(this.runsDir, match.path))
      const runIdValid = Boolean(match.runId && /^[A-Za-z0-9._-]+$/.test(match.runId) && isPathInside(this.runsDir, join(this.runsDir, match.runId)) && isPathInside(join(this.runsDir, match.runId), match.path))
      if (!inWorkspace && !inRuns && !runIdValid) {
        throw new CleaningError(403, 'DELETE_OUT_OF_SCOPE', `只能删除当前对话产生的派生结果（已清洗输出）：${match.name}。已取消本次全部删除操作。`)
      }
      targets.push(match)
    }
    const deleted: Array<{ path: string; name: string; source: string; runId: string | null; bytes: number }> = []
    const removedRunIds = new Set<string>()
    const removedRunDirs: string[] = []
    for (const target of targets) {
      const isRun = target.source === 'cleaning-run' && Boolean(target.runId)
      let removedByRunDir = false
      if (isRun && target.runId) {
        const runDir = join(this.runsDir, target.runId)
        if (isPathInside(runDir, target.path)) {
          try {
            await rm(runDir, { recursive: true, force: true })
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error)
            throw new CleaningError(500, 'DELETE_FAILED', `删除派生结果失败：${target.name}（${message}）。尚未移除任何记录。`)
          }
          removedRunIds.add(target.runId)
          removedRunDirs.push(runDir)
          removedByRunDir = true
        }
      }
      if (!removedByRunDir) {
        try {
          await unlink(target.path)
        } catch (error) {
          const code = typeof error === 'object' && error !== null && 'code' in error ? String((error as { code?: unknown }).code) : ''
          if (code !== 'ENOENT') {
            const message = error instanceof Error ? error.message : String(error)
            throw new CleaningError(500, 'DELETE_FAILED', `删除派生结果失败：${target.name}（${message}）。`)
          }
        }
      }
      deleted.push({ path: target.path, name: target.name, source: target.source, runId: target.runId ?? null, bytes: target.bytes })
    }
    const removedPaths = targets.map((target) => target.path)
    const removedRunPathList = ledger.files
      .filter((file) => removedPaths.some((p) => sameResolvedPath(p, file.path)) || (file.runId ? removedRunIds.has(file.runId) : false))
      .map((file) => file.path)
    ledger.files = ledger.files.filter((file) => !removedRunPathList.some((p) => sameResolvedPath(p, file.path)) && !(file.runId ? removedRunIds.has(file.runId) : false))
    if (ledger.selectedPath && removedRunPathList.some((p) => sameResolvedPath(p, ledger.selectedPath as string))) {
      ledger.selectedPath = null
      ledger.sourceMode = 'latest'
    }
    // Remove cleaning traces / baselines that belong to the deleted derived outputs.
    this.history = this.history.filter((run) => {
      if (removedRunIds.has(run.id)) return false
      const artifacts = [run.artifacts.cleaned, run.artifacts.dir, run.artifacts.summary, run.artifacts.manifest].filter((item): item is string => typeof item === 'string' && item.trim() !== '')
      return !removedRunPathList.some((removed) => artifacts.some((artifact) => sameResolvedPath(removed, artifact) || isPathInside(artifact, removed) || isPathInside(removed, artifact) && basename(artifact) === basename(removed)))
    })
    this.baselines = this.baselines.filter((record) => {
      if (removedRunPathList.some((removed) => sameResolvedPath(record.inputPath, removed))) return false
      if (removedRunDirs.some((dir) => (record.contractPath && isPathInside(dir, record.contractPath)) || (record.profileConfigPath && isPathInside(dir, record.profileConfigPath)))) return false
      return true
    })
    this.lastRun = this.history[0] ?? null
    if (!this.lastRun) this.lastRunLive = null
    this.selectedSource = null
    this.lastError = null
    this.draftClientId = typeof clientId === 'string' && clientId ? clientId.slice(0, 80) : this.draftClientId
    this.draftUpdatedAt = this.now().toISOString()
    await this.persistSessionLedger()
    await this.refreshAutoSource()
    await this.loadSources(false)
    this.normalizeDraftForDataset()
    await this.persist()
    return { state: this.getState(), deleted }
  }

  /**
   * 0.3.38: clear ALL derived outputs / cleaning records belonging to the
   * current conversation while keeping every raw input untouched. Deletion
   * still goes through `deleteDerivedResults` so raw-input protection, scope
   * checks and run-directory cleanup stay identical to single/batch delete.
   */
  async clearAllDerived(
    clientId?: string | null,
  ): Promise<{
    state: CleaningStatePayload
    deleted: Array<{ path: string; name: string; source: string; runId: string | null; bytes: number }>
    clearedRuns: number
  }> {
    if (!this.sessionLedger) {
      throw new CleaningError(409, 'SESSION_UNBOUND', '尚未连接当前对话上下文；无法清理派生结果。')
    }
    if (this.running) throw new CleaningError(409, 'CLEANING_RUNNING', '已有清洗正在执行，请稍候')
    if (this.workspaceDir) await this.rescanAutoSource()
    else await this.refreshAutoSource()
    await this.loadSources(false)
    const derivedPaths = this.sessionLedger.files
      .filter((file) => file.role === 'derived-output' && isDerivedOutputPath(file.path))
      .map((file) => file.path)
    let state = this.getState()
    let deleted: Array<{ path: string; name: string; source: string; runId: string | null; bytes: number }> = []
    if (derivedPaths.length > 0) {
      const result = await this.deleteDerivedResults(derivedPaths, clientId)
      state = result.state
      deleted = result.deleted
    }
    // Remove any leftover cleaning records that belong to this conversation
    // only (legacy records without sessionId stay untouched); raw inputs and
    // their independently saved baselines are never modified here.
    const beforeHistory = this.history.length
    if (this.sessionId) {
      this.history = this.history.filter((run) => run.sessionId !== this.sessionId)
    }
    const clearedRuns = beforeHistory - this.history.length
    if (clearedRuns > 0) {
      this.lastRun = this.history[0] ?? null
      if (!this.lastRun) this.lastRunLive = null
      else if (!this.lastRunMatchesDataset()) this.lastRunLive = null
      this.draftClientId = typeof clientId === 'string' && clientId ? clientId.slice(0, 80) : this.draftClientId
      this.draftUpdatedAt = this.now().toISOString()
      await this.refreshAutoSource()
      await this.loadSources(false)
      this.normalizeDraftForDataset()
      await this.persist()
      state = this.getState()
    }
    return { state, deleted, clearedRuns }
  }

  getState(): CleaningStatePayload {
    // 0.3.22: never surface another conversation's confirmed run in this
    // conversation's cleaning panel; legacy records without sessionId stay visible.
    const sessionRunVisible = (run: CleaningRunRecord | null): run is CleaningRunRecord =>
      run !== null && (!run.sessionId || !this.sessionId || run.sessionId === this.sessionId)
    const visibleHistory = this.history.filter((run) => sessionRunVisible(run))
    const visibleLastRun = sessionRunVisible(this.lastRun) ? this.lastRun : null
    const lastRunOnDataset = Boolean(visibleLastRun && this.lastRunMatchesDataset())
    const baselineReady = this.baselineInfo.applicable === true
    const lastOverall = String(visibleLastRun?.results?.gates?.overall ?? '').toUpperCase()
    const lastRunNeedsRecheck = Boolean(
      lastRunOnDataset
      && baselineReady
      && lastOverall !== ''
      && lastOverall !== 'PASS'
      && lastOverall !== 'FAIL',
    )
    const baselineSuggestion = baselineReady
      ? null
      : lastRunOnDataset
        ? {
            needed: true,
            afterFirstRun: true,
            label: '设为当前数据基线并复验',
            message: `首次确认清洗已完成（保留 ${visibleLastRun?.results.rowsOut ?? 0} 行），但当前输入还没有匹配基线，门禁暂为 ${String(this.baselineInfo.status === 'stale' ? 'STALE_BASELINE' : this.baselineInfo.status === 'missing' ? 'NO_BASELINE' : 'CROSS_DATASET')}；点击「设为当前数据基线并复验」按当前原始文件独立保存基线并只读复验，直接给出 PASS/FAIL，不会自动清洗、不会修改原始文件。`,
          }
        : {
            needed: true,
            afterFirstRun: false,
            label: '设为当前数据基线并复验',
            message: `${this.baselineInfo.message} 点击「设为当前数据基线并复验」按当前原始文件独立保存基线并只读复验，不会自动清洗、不会修改原始文件。`,
          }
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
      session: {
        bound: Boolean(this.sessionId && this.sessionLedger),
        createdAt: this.sessionCreatedAtMs && this.sessionCreatedAtMs > 0 ? new Date(this.sessionCreatedAtMs).toISOString() : null,
        workspaceDir: this.workspaceDir,
      },
      sourceMode: this.sourceMode,
      conversation: this.conversationView(),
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
      phase: this.cancelRequested ? 'cancelling' : this.phase,
      cancelling: this.cancelRequested,
      error: this.lastError,
      lastRun: visibleLastRun,
      history: visibleHistory,
      baseline: this.baselineInfo,
      baselineManaged: this.baselineInfo.managed === true,
      baselineCreatedAt: this.baselineInfo.createdAt ?? null,
      baselineInputSha256: this.baselineInfo.inputSha256 ?? null,
      baselineCanRebuild: Boolean(this.dataset.input.exists && !this.dataset.readError),
      baselineSuggestion,
      lastRunNeedsRecheck,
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
    if (!this.dataset.input.path || !this.dataset.input.exists) {
      return {
        applicable: false,
        status: 'missing',
        path: null,
        source: null,
        rows: null,
        message: '当前对话暂无数据，无法进行漂移判定；请先在当前对话产出真实数据后重建/保存基线。',
      }
    }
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
   * 0.3.38: read-only re-validation of the last confirmed run against the
   * freshly saved baseline. It NEVER invokes Python `clean` and never writes
   * to the original input; it only runs Python `validate --baseline` against
   * existing run artifacts and updates the gate snapshot (PASS/FAIL).
   */
  private async recheckLastRunReadonly(baseline: BaselineCompatibility, rawShaBefore: string): Promise<BaselineRecheckResult> {
    const checkedAt = this.now().toISOString()
    const run = this.lastRun
    if (!run || !this.lastRunMatchesDataset()) {
      return {
        status: 'NO_RUN', overall: null, gates: null, checkedAt,
        runId: run?.id ?? null, validationExitCode: null, rawUnchanged: null,
        message: '基线已保存；尚无当前原始文件的已确认清洗结果可复验（未自动清洗、未修改原始文件）',
      }
    }
    if (!baseline.applicable || !baseline.path || !existsSync(baseline.path)) {
      return {
        status: 'ERROR', overall: null, gates: null, checkedAt,
        runId: run.id, validationExitCode: null, rawUnchanged: null,
        message: '基线已保存，但无法定位当前输入的基线契约文件，未能只读复验（未重新清洗、未修改原始文件）',
      }
    }
    const fail = (message: string, rawUnchanged: boolean | null = null, validationExitCode: number | null = null, gates: Record<string, string> | null = null): BaselineRecheckResult => ({
      status: 'ERROR', overall: gates?.overall ?? null, gates, checkedAt: this.now().toISOString(),
      runId: run.id, validationExitCode, rawUnchanged, message,
    })
    const inputPath = run.input.path
    const beforeSha = await sha256File(inputPath)
    const beforeBytes = await fileBytes(inputPath)
    if (!beforeSha || beforeSha !== rawShaBefore || (run.input.sha256Before && beforeSha !== run.input.sha256Before)) {
      return {
        ...fail('原始输入文件已变化，无法按当前基线复验（未重新清洗、未修改原始文件）', false),
        status: 'ERROR',
      }
    }
    const artifacts = run.artifacts
    const runDir = artifacts?.dir
    const configPath = artifacts?.config
    const summaryPath = artifacts?.summary
    const manifestPath = artifacts?.manifest
    if (!runDir || !existsSync(runDir) || !configPath || !existsSync(configPath) || !summaryPath || !manifestPath) {
      return fail('最近一次确认清洗的产物目录/配置不完整，无法只读复验（未重新清洗、未修改原始文件）')
    }
    const summary = existsSync(summaryPath) ? await readJsonRecord(summaryPath) : null
    const manifest = existsSync(manifestPath) ? await readJsonRecord(manifestPath) : null
    if (!summary && !manifest) return fail('最近一次确认清洗的 summary / manifest 产物缺失，无法只读复验')
    // Reuse the normalized validation input/config when CSV used non-pandas
    // missing markers; otherwise validate the original run config directly.
    let validateConfigPath = configPath
    const validationInput = run.validationInput
    if (validationInput?.normalized) {
      const savedConfig = join(runDir, 'validate-config.yaml')
      if (existsSync(savedConfig)) validateConfigPath = savedConfig
      else if (validationInput.path && existsSync(validationInput.path)) {
        try {
          const parsed = parseYaml(await readFile(configPath, 'utf8')) as unknown
          const configObj = typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
            ? parsed as Record<string, unknown>
            : {}
          await writeFileAtomic(savedConfig, stringifyYaml({ ...configObj, input: validationInput.path }))
          validateConfigPath = savedConfig
        } catch { validateConfigPath = configPath }
      }
    }
    const validationPath = artifacts.validation && artifacts.validation.trim() !== ''
      ? artifacts.validation
      : join(runDir, 'validation.json')
    let validationExitCode: number | null = null
    try {
      await mkdir(dirname(validationPath), { recursive: true })
      const python = await this.resolvePython()
      const result = await this.runPythonImpl({
        python,
        args: ['-m', 'scidata_pipeline', 'validate', '--config', validateConfigPath, '--json', '--report', validationPath, '--baseline', baseline.path],
        cwd: this.pythonCwd(),
        env: this.pythonEnv(),
        timeoutMs: this.timeoutMs,
        signal: this.runAbort?.signal,
      })
      validationExitCode = result.exitCode
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return fail(`只读复验无法执行：${message.slice(0, 300)}（未重新清洗、未修改原始文件）`)
    }
    if (this.cancelRequested || this.runAbort?.signal.aborted) {
      return fail('已取消只读复验（未重新清洗、原始文件未改动）')
    }
    const afterSha = await sha256File(inputPath)
    const afterBytes = await fileBytes(inputPath)
    const rawUnchanged = Boolean(beforeSha && afterSha && afterSha === beforeSha && afterBytes === beforeBytes && afterSha === rawShaBefore)
    if (!rawUnchanged) {
      return { ...fail('只读复验期间检测到原始输入文件发生变化，已中止（未重新清洗）', false, validationExitCode), status: 'FAIL' }
    }
    if (!existsSync(validationPath)) {
      return {
        status: 'FAIL', overall: 'FAIL', gates: null, checkedAt: this.now().toISOString(),
        runId: run.id, validationExitCode, rawUnchanged,
        message: `只读复验未生成校验报告（exit ${validationExitCode ?? 'n/a'}；未重新清洗、原始文件未改动）`,
      }
    }
    const validation = await readJsonRecord(validationPath)
    if (!validation) {
      return {
        status: 'FAIL', overall: 'FAIL', gates: null, checkedAt: this.now().toISOString(),
        runId: run.id, validationExitCode, rawUnchanged,
        message: '只读复验报告无法解析（未重新清洗、原始文件未改动）',
      }
    }
    try {
      const { audit } = await this.buildBaselineAwareAudit({
        summary,
        manifest,
        validation,
        baseline,
        columnsFallback: this.dataset.columns,
      })
      const rawGates = (audit.gates && typeof audit.gates === 'object' ? audit.gates : {}) as Record<string, unknown>
      const gates: Record<string, string> = {}
      for (const [key, value] of Object.entries(rawGates)) gates[key] = String(value ?? '')
      const fallbackOverall = validation.ok === true ? 'PASS' : 'FAIL'
      const overall = String(gates.overall || fallbackOverall).toUpperCase()
      const status: 'PASS' | 'FAIL' = overall === 'PASS' ? 'PASS' : 'FAIL'
      const fingerprint = typeof audit.fingerprint === 'string' ? audit.fingerprint : run.results.fingerprint
      const updatedRun: CleaningRunRecord = {
        ...run,
        validationExitCode,
        artifacts: { ...run.artifacts, validation: validationPath },
        results: { ...run.results, gates, fingerprint },
      }
      const nowIso = this.now().toISOString()
      const existingLive = (this.lastRunLive && typeof this.lastRunLive === 'object' ? this.lastRunLive : null) as JsonObject | null
      const prevCleaningRun = existingLive && existingLive.cleaningRun && typeof existingLive.cleaningRun === 'object'
        ? existingLive.cleaningRun as JsonObject
        : null
      const live: JsonObject = {
        ...audit,
        checkedAt: nowIso,
        dir: runDir,
        source: 'cleaning-run',
        cleaningRun: prevCleaningRun ?? {
          id: run.id,
          createdAt: run.createdAt,
          triggeredBy: 'explicit-confirm',
          presetName: run.presetName,
          summary: cleaningRuleSummary(run.rules),
          inputUnchanged: rawUnchanged,
          outputDir: runDir,
        },
      }
      // Keep trace.json's baseline snapshot in sync with the read-only recheck;
      // otherwise a later manual refresh/restart would reload the old
      // cross-dataset baseline from trace and revert PASS/FAIL back to CROSS_DATASET.
      const tracePath = run.artifacts.trace
      if (tracePath && tracePath.trim() !== '') {
        const traceBefore = existsSync(tracePath) ? await readJsonRecord(tracePath) : null
        const traceNext: JsonObject = {
          ...(traceBefore ?? {}),
          baseline,
          validationExitCode,
          artifacts: updatedRun.artifacts,
          results: updatedRun.results as unknown as JsonObject,
          live,
          baselineRecheck: {
            status,
            overall: String(gates.overall ?? overall),
            checkedAt: nowIso,
            validationExitCode,
            rawUnchanged,
            note: 'one-step baseline save + read-only validate --baseline; never re-ran clean or modified raw input',
          },
        }
        await writeFileAtomic(tracePath, `${JSON.stringify(traceNext, null, 2)}\n`)
      }
      this.lastRun = updatedRun
      this.lastRunLive = live
      this.history = this.history.map((item) => (item.id === run.id ? updatedRun : item))
      const message = status === 'PASS'
        ? '只读复验 PASS：基线已保存并复验通过（未重新清洗、原始文件未改动）'
        : `只读复验 FAIL：门禁 schema=${gates.schema ?? '—'} · quality=${gates.quality ?? '—'} · drift=${gates.drift ?? '—'}（未重新清洗、原始文件未改动）`
      return { status, overall: String(gates.overall ?? overall), gates, checkedAt: nowIso, runId: run.id, validationExitCode, rawUnchanged, message }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return fail(`只读复验审计组装失败：${message.slice(0, 300)}（未重新清洗、原始文件未改动）`, rawUnchanged, validationExitCode)
    }
  }

  /**
   * 0.3.21: explicitly rebuild and save a managed baseline contract for the
   * active input. Writes only to stateDir/baselines (never to the original
   * input/config or repository files) and runs only the read-only Python
   * `profile` CLI. The resulting contract is reused by confirm/validate so
   * drift gates return real PASS/FAIL instead of staying CROSS_DATASET.
   *
   * 0.3.38: one-step baseline: after saving this input's own baseline, the
   * last confirmed run (when present for the same input) is immediately
   * re-validated read-only via Python `validate --baseline` to return
   * PASS/FAIL. No `clean` is run, no raw file is modified.
   */
  async rebuildBaseline(options: { recheck?: boolean } = {}): Promise<{ state: CleaningStatePayload; baseline: BaselineCompatibility; record: CleaningBaselineRecord; recheck: BaselineRecheckResult }> {
    if (this.running) throw new CleaningError(409, 'CLEANING_RUNNING', '已有清洗正在执行，请稍候')
    if (this.workspaceDir) await this.rescanAutoSource()
    await this.loadSources(false)
    this.ensureDatasetReady()
    const inputPath = this.dataset.input.path
    const inputName = this.dataset.input.name
    const beforeSha = await sha256File(inputPath)
    const beforeBytes = await fileBytes(inputPath)
    if (!beforeSha) throw new CleaningError(409, 'INPUT_UNREADABLE', `无法读取输入文件：${inputPath}`)
    this.running = true
    this.phase = 'baseline'
    this.cancelRequested = false
    const runAbort = new AbortController()
    this.runAbort = runAbort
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
        cwd: this.pythonCwd(),
        env,
        timeoutMs: this.timeoutMs,
        signal: runAbort.signal,
      })
      if (this.cancelRequested || runAbort.signal.aborted) {
        throw new CleaningError(409, 'CLEANING_CANCELLED', '已取消基线生成：未保存基线，原始文件未改动')
      }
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
      const baseline = await this.refreshBaselineInfo()
      let recheck: BaselineRecheckResult = {
        status: 'NO_RUN', overall: null, gates: null, checkedAt: this.now().toISOString(),
        runId: null, validationExitCode: null, rawUnchanged: null,
        message: '基线已保存（未请求只读复验）',
      }
      if (options.recheck !== false) {
        this.phase = 'validating'
        recheck = await this.recheckLastRunReadonly(baseline, beforeSha)
      }
      this.running = false
      this.phase = null
      this.runAbort = null
      this.cancelRequested = false
      await this.persist()
      return { state: this.getState(), baseline, record, recheck }
    } catch (error) {
      const cancelled = this.cancelRequested || (error instanceof Error && error.message.includes('CLEANING_CANCELLED'))
      this.cancelRequested = false
      this.cancelRequested = false
      if (cancelled) {
        this.lastError = null
        try { await this.persist() } catch { /* best effort */ }
        throw new CleaningError(409, 'CLEANING_CANCELLED', '已取消基线生成：未保存基线，原始文件未改动')
      }
      const message = error instanceof Error ? error.message : String(error)
      this.lastError = message.slice(0, 500)
      try { await this.persist() } catch { /* best effort */ }
      if (error instanceof CleaningError) throw error
      throw new CleaningError(500, 'BASELINE_REBUILD_FAILED', this.lastError)
    } finally {
      this.running = false
      this.phase = null
      this.runAbort = null
      this.cancelRequested = false
    }
  }

  /**
   * 0.3.23: full read-only audit view (live + row series + provenance) for the
   * active current-conversation source. When the conversation has no raw input
   * selected, returns an explicit EMPTY read-only view — never a demo fallback.
   */
  async getSourceReadonlyView(): Promise<SourceReadonlyView> {
    const activePath = this.dataset.input.path
    if (!this.dataset.input.exists || !activePath) {
      const baseline = await this.currentBaseline()
      const derivedCount = this.skippedDerived.length
      const message = derivedCount > 0
        ? `当前对话仅发现派生结果（${derivedCount} 个，已清洗输出），暂无原始输入；未使用内置示例/默认 demo 顶替，默认保持为空。可从当前对话数据列表选择派生结果只读查看或删除。`
        : EMPTY_SOURCE_HINT
      return buildEmptyReadonlyView({
        projectRoot: this.projectRoot,
        baseline,
        nowIso: this.now().toISOString(),
        message,
      })
    }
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

  /** 0.3.26: rename a saved preset without changing its rules or triggering cleaning. */
  async renamePreset(presetId: unknown, rawName: unknown): Promise<CleaningStatePayload> {
    const id = typeof presetId === 'string' ? presetId.trim() : ''
    const preset = this.presets.find((item) => item.id === id)
    if (!preset) throw new CleaningError(404, 'PRESET_NOT_FOUND', '找不到所选清洗规则')
    if (preset.builtin) throw new CleaningError(400, 'BUILTIN_PRESET', '内置默认规则不可重命名')
    const name = normalizePresetName(rawName)
    const clash = this.presets.find((item) => item.id !== id && item.name === name)
    if (clash) throw new CleaningError(409, 'PRESET_NAME_CONFLICT', `已存在同名规则「${name}」，请换一个名称`)
    const timestamp = this.now().toISOString()
    this.presets = this.presets.map((item) => (item.id === id ? { ...item, name, updatedAt: timestamp } : item))
    await this.persist()
    return this.getState()
  }

  /** 0.3.26: export saved presets as a portable JSON document (built-in default stays implicit). */
  exportPresets(): {
    schema: 'scidata-cleaning-presets-export/v1'
    exportedAt: string
    pluginVersion: string
    pythonCoreVersion: string
    presets: CleaningPreset[]
  } {
    return {
      schema: 'scidata-cleaning-presets-export/v1',
      exportedAt: this.now().toISOString(),
      pluginVersion: this.pluginVersion,
      pythonCoreVersion: PYTHON_CORE_VERSION,
      presets: this.presets.filter((preset) => !preset.builtin),
    }
  }

  /** 0.3.26: import presets from a JSON document or array; merge by saved-preset name. */
  async importPresets(input: unknown): Promise<{ state: CleaningStatePayload; imported: number; updated: number; skipped: number }> {
    const container = typeof input === 'object' && input !== null && !Array.isArray(input) ? input as Record<string, unknown> : null
    const rawList = Array.isArray(input)
      ? input
      : (container && Array.isArray(container.presets) ? container.presets : null)
    if (!rawList) throw new CleaningError(400, 'INVALID_PRESET_FILE', '导入内容需为规则预设 JSON（包含 presets 数组）')
    if (rawList.length === 0) throw new CleaningError(400, 'EMPTY_PRESET_FILE', '导入文件中没有可用的规则预设')
    if (rawList.length > 50) throw new CleaningError(400, 'TOO_MANY_PRESETS', '一次最多导入 50 条规则预设')
    const timestamp = this.now().toISOString()
    let next = [...this.presets]
    let imported = 0
    let updated = 0
    let skipped = 0
    for (const entry of rawList) {
      if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) { skipped += 1; continue }
      const item = entry as Record<string, unknown>
      let name = ''
      try { name = normalizePresetName(item.name) } catch { skipped += 1; continue }
      if (name === this.builtinPreset().name) { skipped += 1; continue }
      // Validate structurally across datasets: column compatibility is enforced when the preset is applied.
      const parsed = parseCleaningRules(item.rules)
      if (!parsed.ok || !parsed.rules) { skipped += 1; continue }
      const validRules: CleaningRules = parsed.rules
      const existing = next.find((preset) => !preset.builtin && preset.name === name)
      if (existing) {
        next = next.map((preset) => (preset.id === existing.id ? { ...preset, name, rules: validRules, updatedAt: timestamp } : preset))
        updated += 1
      } else {
        const id = `preset-${Date.now().toString(36)}-${randomBytes(4).toString('hex')}`
        next = [...next, { id, name, builtin: false, rules: validRules, createdAt: timestamp, updatedAt: timestamp }]
        imported += 1
      }
    }
    if (imported === 0 && updated === 0) {
      throw new CleaningError(400, 'NO_IMPORTABLE_PRESETS', '导入内容没有有效预设（需包含 name 与合法 rules；内置默认规则无需导入）')
    }
    this.presets = next
    this.lastError = null
    await this.persist()
    return { state: this.getState(), imported, updated, skipped }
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
          cwd: this.pythonCwd(),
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

  async cancelRun(): Promise<CleaningStatePayload> {
    if (!this.running) throw new CleaningError(409, 'NOT_RUNNING', '当前没有正在执行的清洗任务')
    this.cancelRequested = true
    try { this.runAbort?.abort() } catch { /* already aborted */ }
    return this.getState()
  }

  /**
   * 0.3.36/0.3.38 shared read-only audit assembly: build the live audit from
   * existing artifacts + validation report and overlay the active input's
   * managed baseline metadata. Used by both explicit confirm and read-only
   * baseline re-validation so both paths return identical gates/drift shapes.
   */
  private async buildBaselineAwareAudit(args: {
    summary: JsonObject | null
    manifest: JsonObject | null
    validation: JsonObject | null
    baseline: BaselineCompatibility
    columnsFallback?: readonly string[]
  }): Promise<{ audit: JsonObject; contractSha: string | null }> {
    const contractPath = args.baseline.applicable ? args.baseline.path : null
    const contractSha = contractPath ? await sha256File(contractPath) : null
    let audit = buildAuditFromArtifacts({
      summary: args.summary,
      manifest: args.manifest,
      validation: args.validation,
      contractSha256: args.baseline.applicable && contractSha ? `sha256:${contractSha}` : null,
    }) as JsonObject
    if (audit.available !== true || audit.readonly !== true) {
      throw new CleaningError(500, 'AUDIT_INVALID', '派生清洗结果的只读审计快照无效')
    }
    audit = this.patchCrossDatasetAudit({
      audit,
      baseline: args.baseline,
      validation: args.validation,
      summary: args.summary,
      manifest: args.manifest,
      columnsFallback: args.columnsFallback ?? this.dataset.columns,
    })
    const auditDrift = (audit.drift && typeof audit.drift === 'object' ? audit.drift : {}) as JsonObject
    const auditContract = (audit.contract && typeof audit.contract === 'object' ? audit.contract : {}) as JsonObject
    audit = {
      ...audit,
      drift: {
        ...auditDrift,
        baselineApplicable: args.baseline.applicable,
        baselineStatus: args.baseline.status,
        baselineSource: args.baseline.source,
        baselineRows: args.baseline.rows,
        baselineManaged: args.baseline.managed === true,
        baselineCreatedAt: args.baseline.createdAt ?? null,
        baselineInputSha256: args.baseline.inputSha256 ?? null,
        baselineContractSha256: args.baseline.contractSha256 ?? null,
        needsRebuild: !args.baseline.applicable,
        message: args.baseline.message,
      },
      baseline: args.baseline,
      contract: {
        ...auditContract,
        sha256: args.baseline.applicable && contractSha ? `sha256:${contractSha}` : null,
        baselineSource: args.baseline.source,
        baselineApplicable: args.baseline.applicable,
        baselineStatus: args.baseline.status,
        baselineManaged: args.baseline.managed === true,
        baselineCreatedAt: args.baseline.createdAt ?? null,
        needsRebuild: !args.baseline.applicable,
        message: args.baseline.message,
      },
      validationDetails: args.validation ? {
        ok: args.validation.ok ?? null,
        schema: args.validation.schema ?? null,
        quality: args.validation.quality ?? null,
        driftStatus: args.validation.drift && typeof args.validation.drift === 'object' ? (args.validation.drift as JsonObject).status ?? null : null,
        driftSummary: args.validation.drift && typeof args.validation.drift === 'object' ? (args.validation.drift as JsonObject).summary ?? null : null,
      } : null,
    }
    return { audit, contractSha }
  }

  async confirm(input: {
    rules?: unknown
    clientId?: string | null
    presetId?: string | null
  }): Promise<{ state: CleaningStatePayload; live: JsonObject; run: CleaningRunRecord }> {
    if (this.running) throw new CleaningError(409, 'CLEANING_RUNNING', '已有清洗正在执行，请稍候')
    // 0.3.19: never clean a stale demo/previous source when a newer workspace
    // output appeared while the panel was open. Manual overrides stay untouched.
    const autoChanged = this.workspaceDir ? await this.rescanAutoSource() : false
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
    this.cancelRequested = false
    this.phase = 'cleaning'
    const runAbort = new AbortController()
    this.runAbort = runAbort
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
        cwd: this.pythonCwd(),
        env,
        timeoutMs: this.timeoutMs,
        signal: runAbort.signal,
      }
      const cleanResult = await this.runPythonImpl(cleanCommand)
      if (this.cancelRequested || runAbort.signal.aborted) {
        throw new CleaningError(409, 'CLEANING_CANCELLED', '已取消清洗：未生成派生结果，原始文件未改动')
      }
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
      this.phase = 'validating'
      if (this.cancelRequested || runAbort.signal.aborted) {
        throw new CleaningError(409, 'CLEANING_CANCELLED', '已取消清洗：未生成派生结果，原始文件未改动')
      }
      try {
        const validationResult = await this.runPythonImpl({
          python,
          args: validationArgs,
          cwd: this.pythonCwd(),
          env,
          timeoutMs: this.timeoutMs,
          signal: runAbort.signal,
        })
        validationExitCode = validationResult.exitCode
      } catch {
        validationExitCode = null
      }
      if (this.cancelRequested || runAbort.signal.aborted) {
        throw new CleaningError(409, 'CLEANING_CANCELLED', '已取消清洗：未生成派生结果，原始文件未改动')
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
      const { audit } = await this.buildBaselineAwareAudit({
        summary,
        manifest,
        validation,
        baseline,
        columnsFallback: this.dataset.columns,
      })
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
        sessionId: this.sessionId,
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
        note: '仅在面板点击「确认并清洗」后由 Python Core 1.1.0 生成派生结果；原始输入/配置只读且哈希前后一致。',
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
      this.phase = null
      this.runAbort = null
      this.cancelRequested = false
      // 0.3.22: the confirmed derived output joins this conversation's grouped
      // history immediately (never auto-bound as the latest raw input).
      await this.refreshAutoSource()
      await this.persist()
      return { state: this.getState(), live, run: record }
    } catch (error) {
      this.running = false
      this.phase = null
      this.runAbort = null
      const cancelled = this.cancelRequested || (error instanceof Error && error.message.includes('CLEANING_CANCELLED'))
      this.cancelRequested = false
      if (cancelled) {
        // 0.3.26: a cancelled confirm leaves no partial derived run behind.
        try { await rm(runDir, { recursive: true, force: true }) } catch { /* best effort */ }
        this.lastError = null
        try { await this.persist() } catch { /* best effort */ }
        throw new CleaningError(409, 'CLEANING_CANCELLED', '已取消清洗：未生成派生结果，原始文件未改动')
      }
      const message = error instanceof Error ? error.message : String(error)
      this.lastError = message.slice(0, 500)
      try { await this.persist() } catch { /* best effort */ }
      if (error instanceof CleaningError) throw error
      throw new CleaningError(500, 'CLEANING_FAILED', this.lastError)
    }
  }
}