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
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises'
import { basename, delimiter, dirname, isAbsolute, join, resolve } from 'node:path'
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml'
import { buildAuditFromArtifacts, type JsonObject } from '../scidata/audit.ts'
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

export interface CleaningStatePayload {
  readonly ok: true
  readonly schema: typeof CLEANING_STATE_SCHEMA
  readonly pluginVersion: string
  readonly readonly: true
  readonly defaults: CleaningRules
  readonly defaultsSource: string
  readonly defaultsConfig: string
  readonly defaultsConfigSha256: string | null
  readonly availableColumns: string[]
  readonly numericColumns: string[]
  readonly idColumns: string[]
  readonly rowCount: number
  readonly input: { readonly path: string; readonly name: string; readonly exists: boolean; readonly bytes: number; readonly sha256: string | null }
  readonly presets: CleaningPreset[]
  readonly draft: CleaningRules
  readonly draftPresetId: string | null
  readonly draftClientId: string | null
  readonly draftUpdatedAt: string | null
  readonly running: boolean
  readonly error: string | null
  readonly lastRun: CleaningRunRecord | null
  readonly history: CleaningRunRecord[]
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
  readonly auditDir?: string | null
  readonly env?: NodeJS.ProcessEnv
  readonly pythonPath?: string | null
  readonly pluginVersion: string
  readonly runPython?: PythonRunnerImpl
  readonly timeoutMs?: number
  readonly now?: () => Date
}

interface PersistedState {
  schema: string
  presets: CleaningPreset[]
  draft: CleaningRules
  draftPresetId: string | null
  draftClientId: string | null
  draftUpdatedAt: string | null
  history: CleaningRunRecord[]
}

interface BaseConfigInfo {
  readonly path: string
  readonly text: string
  readonly sha256: string
  readonly raw: Record<string, unknown>
  readonly rules: CleaningRules
  readonly inputPath: string
}

interface DatasetInfo {
  readonly columns: string[]
  readonly numericColumns: string[]
  readonly availableColumns: string[]
  readonly idColumns: string[]
  readonly rowCount: number
  readonly input: { path: string; name: string; exists: boolean; bytes: number; sha256: string | null }
}

const MAX_HISTORY = 20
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

export class CleaningManager {
  private readonly stateDir: string
  private readonly projectRoot: string
  private readonly auditDir: string | null
  private readonly env: NodeJS.ProcessEnv
  private readonly explicitPython: string | null
  private readonly pluginVersion: string
  private readonly runPythonImpl: PythonRunnerImpl
  private readonly timeoutMs: number
  private readonly now: () => Date
  private readonly stateFile: string
  private readonly runsDir: string
  private readonly defaultsConfigPath: string

  private defaults: CleaningRules = DEFAULT_CLEANING_RULES
  private defaultsConfigSha256: string | null = null
  private baseConfig: BaseConfigInfo | null = null
  private dataset: DatasetInfo = {
    columns: [], numericColumns: [], availableColumns: [], idColumns: [], rowCount: 0,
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
    this.projectRoot = resolve(options.projectRoot ?? process.cwd())
    this.auditDir = options.auditDir ? resolve(options.auditDir) : null
    this.env = { ...(options.env ?? process.env) }
    this.explicitPython = options.pythonPath?.trim() || this.env.SCIDATA_PYTHON?.trim() || null
    this.pluginVersion = options.pluginVersion
    this.runPythonImpl = options.runPython ?? defaultRunPython
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
    this.now = options.now ?? (() => new Date())
    this.stateFile = join(this.stateDir, 'cleaning-state.json')
    this.runsDir = join(this.stateDir, 'cleaning-runs')
    this.defaultsConfigPath = join(this.projectRoot, 'configs', 'demo.yaml')
  }

  /** Load defaults, dataset metadata, presets and the last confirmed run (read-only; never runs Python). */
  async init(): Promise<void> {
    await mkdir(this.runsDir, { recursive: true })
    await this.loadSources(true)
    await this.loadPersistedState()
  }

  private async loadSources(initializePanels: boolean): Promise<void> {
    // Same source as conversation calls: `configs/demo.yaml` read by Python
    // Core 1.0.4 (`scidata_demo` / `scidata_run` default config path).
    this.baseConfig = null
    const configText = await readTextOrNull(this.defaultsConfigPath)
    if (configText !== null) {
      try {
        const parsed = parseYaml(configText) as unknown
        if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
          const raw = parsed as Record<string, unknown>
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
      this.defaults = {
        ...DEFAULT_CLEANING_RULES,
        valueColumns: [...DEFAULT_CLEANING_RULES.valueColumns],
        idColumns: [...DEFAULT_CLEANING_RULES.idColumns],
      }
      this.defaultsConfigSha256 = null
    }
    const inputPath = this.baseConfig?.inputPath ?? join(this.projectRoot, 'examples', 'sample_raw.csv')
    this.dataset = await this.readDatasetInfo(inputPath, this.defaults.idColumns)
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

  private async readDatasetInfo(inputPath: string, idColumns: readonly string[]): Promise<DatasetInfo> {
    const text = await readTextOrNull(inputPath)
    if (text === null) {
      return {
        columns: [], numericColumns: [], availableColumns: [], idColumns: [...idColumns], rowCount: 0,
        input: { path: inputPath, name: basename(inputPath), exists: false, bytes: 0, sha256: null },
      }
    }
    const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((line) => line.trim() !== '')
    const columns = lines.length > 0 ? parseCsvLine(lines[0]) : []
    const rows = lines.slice(1, 201).map((line) => parseCsvLine(line))
    const numericColumns = columns.filter((_, index) => {
      let seen = false
      for (const row of rows) {
        const cell = row[index] ?? ''
        if (cell.trim() === '') continue
        seen = true
        if (!numericLike(cell)) return false
      }
      return seen
    })
    const availableColumns = numericColumns.filter((name) => !idColumns.includes(name))
    const bytes = await fileBytes(inputPath)
    const sha256 = await sha256File(inputPath)
    return {
      columns,
      numericColumns,
      availableColumns: availableColumns.length > 0 ? availableColumns : numericColumns,
      idColumns: [...idColumns],
      rowCount: Math.max(0, lines.length - 1),
      input: { path: inputPath, name: basename(inputPath), exists: true, bytes, sha256 },
    }
  }

  private async loadPersistedState(): Promise<void> {
    const raw = await readJsonRecord(this.stateFile)
    if (!raw) return
    const loadedPresets: CleaningPreset[] = []
    if (Array.isArray(raw.presets)) {
      for (const entry of raw.presets) {
        if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) continue
        const item = entry as Record<string, unknown>
        const id = typeof item.id === 'string' ? item.id.trim() : ''
        const name = typeof item.name === 'string' ? item.name.trim() : ''
        if (!id || !name || id === 'builtin-default' || loadedPresets.some((p) => p.id === id || p.name === name)) continue
        const parsed = parseCleaningRules(item.rules, { availableColumns: this.availableColumns() })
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
      this.draft = this.defaults
      this.draftPresetId = 'builtin-default'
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
      availableColumns: this.dataset.availableColumns,
      numericColumns: this.dataset.numericColumns,
      idColumns: this.dataset.idColumns,
      rowCount: this.dataset.rowCount,
      input: this.dataset.input,
      presets: this.presets,
      draft: this.draft,
      draftPresetId: this.draftPresetId,
      draftClientId: this.draftClientId,
      draftUpdatedAt: this.draftUpdatedAt,
      running: this.running,
      error: this.lastError,
      lastRun: this.lastRun,
      history: this.history,
    }
  }

  getLastRunLive(): JsonObject | null {
    return this.lastRunLive
  }

  /** Re-read the last confirmed run artifacts from disk (read-only; never runs Python). */
  async refreshConfirmedLive(): Promise<JsonObject | null> {
    if (!this.lastRun) return null
    const live = await this.loadLiveForRun(this.lastRun)
    if (live) this.lastRunLive = live
    return live ?? this.lastRunLive
  }

  private ensureDatasetReady(): void {
    if (!this.dataset.input.exists) {
      throw new CleaningError(409, 'INPUT_UNAVAILABLE', `找不到输入数据文件：${this.dataset.input.path || '未配置'}`)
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
    this.draft = preset.rules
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

  private async loadLiveForRun(run: CleaningRunRecord): Promise<JsonObject | null> {
    const summary = await readJsonRecord(run.artifacts.summary)
    const manifest = await readJsonRecord(run.artifacts.manifest)
    const validation = run.artifacts.validation ? await readJsonRecord(run.artifacts.validation) : null
    if (!summary && !manifest) return null
    const contractPath = this.resolveContractPath()
    const contractSha = contractPath ? await sha256File(contractPath) : null
    const audit = buildAuditFromArtifacts({
      summary,
      manifest,
      validation,
      contractSha256: contractSha ? `sha256:${contractSha}` : null,
    }) as JsonObject
    if (audit.available !== true || audit.readonly !== true) return null
    return {
      ...audit,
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
    this.ensureDatasetReady()
    const parsed = parseCleaningRules(input.rules ?? this.draft, { availableColumns: this.availableColumns() })
    if (!parsed.ok || !parsed.rules) throw new CleaningError(400, 'INVALID_CLEANING_RULES', parsed.error ?? '清洗规则无效')
    const rules = parsed.rules
    // A config save may have updated demo.yaml/input; re-read right before the explicit run.
    await this.loadSources(false)
    this.ensureDatasetReady()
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
      const contractPath = this.resolveContractPath()
      const validationArgs = [
        '-m', 'scidata_pipeline', 'validate',
        '--config', configPath,
        '--json',
        '--report', validationPath,
      ]
      if (contractPath) validationArgs.push('--baseline', contractPath)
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
      const audit = buildAuditFromArtifacts({
        summary,
        manifest,
        validation,
        contractSha256: contractSha ? `sha256:${contractSha}` : null,
      }) as JsonObject
      if (audit.available !== true || audit.readonly !== true) {
        throw new CleaningError(500, 'AUDIT_INVALID', '派生清洗结果的只读审计快照无效')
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