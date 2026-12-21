import { randomBytes } from 'node:crypto'
import { readFile, realpath, stat, unlink, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import {
  ToolArgsError,
  defineTool,
  type InferValue,
  type ToolDefinition,
  type ToolRunContext,
  type ValueSchemaSpec,
} from '@deepseek-ai/dsh-tools'
import { isMap, isScalar, parseDocument, type YAMLMap } from 'yaml'
import {
  DEFAULT_MAX_OUTPUT_BYTES,
  DEFAULT_TIMEOUT_MS,
  MAX_OUTPUT_BYTES_LIMIT,
  MIN_OUTPUT_BYTES,
  PythonRunner,
  type PythonRunResult,
} from '../runtime/pythonRunner.ts'
import {
  FeedbackService,
  parseFeedbackConfig,
  type FeedbackConfig,
} from '../feedback/feedbackService.ts'
import { createFeedbackTool } from '../feedback/feedbackTools.ts'

/** The demo config resolved when scidata_demo is called without configPath. */
export const DEFAULT_CONFIG_PATH = 'configs/demo.yaml'

/** Outlier methods accepted by SciData-Pipeline's built-in registry. */
export const OUTLIER_METHODS = ['iqr', 'mad', 'zscore', 'percentile'] as const

/** Default per-invocation timeout in milliseconds. */
export const DEFAULT_SCIDATA_TIMEOUT_MS = DEFAULT_TIMEOUT_MS

/** Default per-stream capture limit in bytes. */
export const DEFAULT_SCIDATA_MAX_OUTPUT_BYTES = DEFAULT_MAX_OUTPUT_BYTES

/** Upper bound for a summary.json file accepted from the CLI. */
export const MAX_SUMMARY_BYTES = 5 * 1024 * 1024

/** Maximum summary characters rendered into the model-facing text block. */
export const MAX_RENDERED_SUMMARY_CHARS = 16 * 1024

const MAX_TIMEOUT_MS = 2_147_483_647

export type ScidataErrorCode =
  | 'INVALID_PROJECT_ROOT'
  | 'INVALID_WORKDIR'
  | 'INVALID_CONFIG'
  | 'CONFIG_NOT_FOUND'
  | 'PATH_OUTSIDE_ROOT'
  | 'INVALID_TIMEOUT'
  | 'INVALID_MAX_OUTPUT_BYTES'
  | 'INVALID_CHUNKSIZE'
  | 'CLI_NOT_FOUND'
  | 'SPAWN_EPERM'
  | 'SPAWN_FAILED'
  | 'TIMEOUT'
  | 'NON_ZERO_EXIT'
  | 'INVALID_CLI_OUTPUT'
  | 'ARTIFACT_MISSING'
  | 'SUMMARY_READ_FAILED'
  | 'OVERRIDE_CONFIG_FAILED'
  | 'VALIDATION_FAILED'

/** Error raised for path, configuration or tool-level failures before/around the CLI call. */
export class ScidataToolError extends Error {
  readonly code: ScidataErrorCode

  constructor(code: ScidataErrorCode, message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'ScidataToolError'
    this.code = code
  }
}

const errorObjectSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    code: { type: 'string', required: true },
    message: { type: 'string', required: true },
  },
} as const

const nullableStringSchema = {
  oneOf: [{ type: 'string' }, { type: 'null' }],
} as const

/** Canonical output schema shared by all three SciData tools. */
export const scidataOutputSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    ok: { type: 'boolean', required: true },
    exitCode: {
      oneOf: [{ type: 'integer' }, { type: 'null' }],
      required: true,
    },
    summary: { type: 'json', required: true },
    cleanedPath: { ...nullableStringSchema, required: true },
    summaryPath: { ...nullableStringSchema, required: true },
    stdout: { type: 'string', required: true },
    stderr: { type: 'string', required: true },
    error: {
      oneOf: [errorObjectSchema, { type: 'null' }],
      required: true,
    },
  },
} as const satisfies ValueSchemaSpec

/** The canonical lossless-JSON value returned by every tool. */
export type ScidataToolOutput = InferValue<typeof scidataOutputSchema>

/** Optional plugin-row configuration (also readable from SCIDATA_* environment variables). */
export interface ScidataPluginConfig {
  /** Security boundary for workdir and configPath. Defaults to SCIDATA_PROJECT_ROOT or process.cwd(). */
  projectRoot?: string
  /** Python executable. Defaults to SCIDATA_PYTHON or "python" on PATH. */
  pythonPath?: string
  /** Per-invocation timeout in ms. Defaults to SCIDATA_TIMEOUT_MS or 60000. */
  timeoutMs?: number
  /** Per-stream stdout/stderr capture limit in bytes. Defaults to SCIDATA_MAX_OUTPUT_BYTES or 32768. */
  maxOutputBytes?: number
  /** Optional feedback delivery settings (local inbox, webhook, or prefilled GitHub issue). */
  feedback?: FeedbackConfig
}

export interface ScidataToolOptions extends ScidataPluginConfig {
  /** Environment snapshot used for defaults and passed to the Python child. */
  env?: NodeJS.ProcessEnv
  /** Inject a runner (tests). The returned bundle owns and disposes it. */
  runner?: PythonRunner
  /** Inject a feedback service (tests). By default one is created from `feedback`. */
  feedbackService?: FeedbackService
  /** Inject fetch for webhook feedback tests. */
  fetch?: typeof globalThis.fetch
}

export interface ScidataToolBundle {
  tools: ToolDefinition[]
  runner: PythonRunner
  feedback: FeedbackService
  /** Kill live children; safe to call more than once. */
  dispose: () => void
}

interface ToolRuntime {
  runner: PythonRunner
  projectRoot: string
  pythonPath: string
  timeoutMs: number
  env: NodeJS.ProcessEnv
}

export interface ResolvedScidataPaths {
  projectRoot: string
  workdir: string
  configPath: string
}

export interface ScidataPathRequest {
  projectRoot: string
  workdir?: string
  configPath?: string
  defaultConfigPath?: string
}

function formatError(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** True when candidate is root itself or lexically beneath root. */
export function isPathInside(root: string, candidate: string): boolean {
  const rel = relative(root, candidate)
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel))
}

async function realDirectory(
  candidate: string,
  code: 'INVALID_PROJECT_ROOT' | 'INVALID_WORKDIR',
  label: string,
): Promise<string> {
  let real: string
  try {
    real = await realpath(candidate)
  } catch (error) {
    throw new ScidataToolError(code, `${label} does not exist or cannot be resolved: ${candidate} (${formatError(error)})`, { cause: error })
  }
  let info
  try {
    info = await stat(real)
  } catch (error) {
    throw new ScidataToolError(code, `${label} cannot be inspected: ${real} (${formatError(error)})`, { cause: error })
  }
  if (!info.isDirectory()) {
    throw new ScidataToolError(code, `${label} is not a directory: ${real}`)
  }
  return real
}

/**
 * Resolve and realpath-check workdir and configPath against a security boundary.
 * Lexical escapes are rejected before touching the out-of-root path, and a
 * second check after realpath rejects symlink/junction escapes.
 */
export async function resolveScidataPaths(request: ScidataPathRequest): Promise<ResolvedScidataPaths> {
  if (typeof request.projectRoot !== 'string' || request.projectRoot.trim() === '') {
    throw new ScidataToolError('INVALID_PROJECT_ROOT', 'projectRoot must be a non-empty path')
  }
  const projectRoot = await realDirectory(resolve(request.projectRoot), 'INVALID_PROJECT_ROOT', 'projectRoot')

  if (request.workdir !== undefined && (typeof request.workdir !== 'string' || request.workdir.trim() === '')) {
    throw new ScidataToolError('INVALID_WORKDIR', 'workdir must be a non-empty path when provided')
  }
  const lexicalWorkdir = request.workdir === undefined
    ? projectRoot
    : isAbsolute(request.workdir)
      ? resolve(request.workdir)
      : resolve(projectRoot, request.workdir)
  if (!isPathInside(projectRoot, lexicalWorkdir)) {
    throw new ScidataToolError('PATH_OUTSIDE_ROOT', `workdir escapes projectRoot: ${request.workdir}`)
  }
  const workdir = await realDirectory(lexicalWorkdir, 'INVALID_WORKDIR', 'workdir')
  if (!isPathInside(projectRoot, workdir)) {
    throw new ScidataToolError('PATH_OUTSIDE_ROOT', `workdir resolves outside projectRoot: ${request.workdir}`)
  }

  let lexicalConfig: string
  if (request.configPath !== undefined) {
    if (typeof request.configPath !== 'string' || request.configPath.trim() === '') {
      throw new ScidataToolError('INVALID_CONFIG', 'configPath must be a non-empty path when provided')
    }
    lexicalConfig = isAbsolute(request.configPath)
      ? resolve(request.configPath)
      : resolve(workdir, request.configPath)
  } else if (request.defaultConfigPath !== undefined) {
    lexicalConfig = resolve(projectRoot, request.defaultConfigPath)
  } else {
    throw new ScidataToolError('INVALID_CONFIG', 'configPath is required')
  }
  if (!isPathInside(projectRoot, lexicalConfig)) {
    throw new ScidataToolError('PATH_OUTSIDE_ROOT', `configPath escapes projectRoot: ${request.configPath ?? request.defaultConfigPath}`)
  }

  let realConfig: string
  try {
    realConfig = await realpath(lexicalConfig)
  } catch (error) {
    throw new ScidataToolError('CONFIG_NOT_FOUND', `configPath does not exist or cannot be resolved: ${lexicalConfig} (${formatError(error)})`, { cause: error })
  }
  if (!isPathInside(projectRoot, realConfig)) {
    throw new ScidataToolError('PATH_OUTSIDE_ROOT', `configPath resolves outside projectRoot: ${request.configPath ?? request.defaultConfigPath}`)
  }
  let configInfo
  try {
    configInfo = await stat(realConfig)
  } catch (error) {
    throw new ScidataToolError('INVALID_CONFIG', `configPath cannot be inspected: ${realConfig} (${formatError(error)})`, { cause: error })
  }
  if (!configInfo.isFile()) {
    throw new ScidataToolError('INVALID_CONFIG', `configPath is not a regular file: ${realConfig}`)
  }
  return { projectRoot, workdir, configPath: realConfig }
}

/** Validate and resolve the timeout from explicit config, environment, or the 60s default. */
export function resolveTimeoutMs(timeoutMs: number | undefined, env: NodeJS.ProcessEnv = process.env): number {
  let value: unknown = timeoutMs
  if (value === undefined) {
    const raw = env.SCIDATA_TIMEOUT_MS
    if (raw !== undefined && raw.trim() !== '') value = Number(raw)
  }
  if (value === undefined) return DEFAULT_TIMEOUT_MS
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > MAX_TIMEOUT_MS) {
    throw new ScidataToolError('INVALID_TIMEOUT', `timeoutMs must be an integer between 1 and ${MAX_TIMEOUT_MS}`)
  }
  return value
}

/** Validate and resolve the per-stream capture limit from config, environment, or default. */
export function resolveMaxOutputBytes(maxOutputBytes: number | undefined, env: NodeJS.ProcessEnv = process.env): number {
  let value: unknown = maxOutputBytes
  if (value === undefined) {
    const raw = env.SCIDATA_MAX_OUTPUT_BYTES
    if (raw !== undefined && raw.trim() !== '') value = Number(raw)
  }
  if (value === undefined) return DEFAULT_MAX_OUTPUT_BYTES
  if (typeof value !== 'number' || !Number.isInteger(value)
    || value < MIN_OUTPUT_BYTES || value > MAX_OUTPUT_BYTES_LIMIT) {
    throw new ScidataToolError(
      'INVALID_MAX_OUTPUT_BYTES',
      `maxOutputBytes must be an integer between ${MIN_OUTPUT_BYTES} and ${MAX_OUTPUT_BYTES_LIMIT}`,
    )
  }
  return value
}

export type ScidataPluginConfigResult =
  | { ok: true; value: ScidataPluginConfig }
  | { ok: false; issues: string[] }

/**
 * Strictly validate a plugin-row config object. Used both by the exported
 * Standard Schema `Config` (Cordis activation) and by `apply()` when called
 * programmatically. Unknown keys are rejected so typos cannot be ignored.
 */
export function parseScidataPluginConfig(value: unknown): ScidataPluginConfigResult {
  if (value === undefined) return { ok: true, value: {} }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return { ok: false, issues: ['config must be an object with projectRoot, pythonPath, timeoutMs, maxOutputBytes, or feedback'] }
  }
  const source = value as Record<string, unknown>
  const issues: string[] = []
  const allowed = new Set(['projectRoot', 'pythonPath', 'timeoutMs', 'maxOutputBytes', 'feedback'])
  for (const key of Object.keys(source)) {
    if (!allowed.has(key)) issues.push(`unknown config key "${key}" (allowed: ${[...allowed].join(', ')})`)
  }
  const parsed: ScidataPluginConfig = {}

  for (const key of ['projectRoot', 'pythonPath'] as const) {
    const raw = source[key]
    if (raw === undefined) continue
    if (typeof raw !== 'string' || raw.trim() === '') {
      issues.push(`${key} must be a non-empty string`)
    } else {
      parsed[key] = raw.trim()
    }
  }

  const rawTimeout = source.timeoutMs
  if (rawTimeout !== undefined) {
    if (typeof rawTimeout !== 'number' || !Number.isInteger(rawTimeout)
      || rawTimeout < 1 || rawTimeout > MAX_TIMEOUT_MS) {
      issues.push(`timeoutMs must be an integer between 1 and ${MAX_TIMEOUT_MS}`)
    } else {
      parsed.timeoutMs = rawTimeout
    }
  }

  const rawLimit = source.maxOutputBytes
  if (rawLimit !== undefined) {
    if (typeof rawLimit !== 'number' || !Number.isInteger(rawLimit)
      || rawLimit < MIN_OUTPUT_BYTES || rawLimit > MAX_OUTPUT_BYTES_LIMIT) {
      issues.push(`maxOutputBytes must be an integer between ${MIN_OUTPUT_BYTES} and ${MAX_OUTPUT_BYTES_LIMIT}`)
    } else {
      parsed.maxOutputBytes = rawLimit
    }
  }

  const rawFeedback = source.feedback
  if (rawFeedback !== undefined) {
    const feedback = parseFeedbackConfig(rawFeedback)
    if (!feedback.ok) {
      issues.push(...feedback.issues)
    } else {
      parsed.feedback = feedback.value
    }
  }

  return issues.length > 0 ? { ok: false, issues } : { ok: true, value: parsed }
}

function toolFailure(
  run: Pick<PythonRunResult, 'exitCode' | 'stdout' | 'stderr'>,
  error: { code: ScidataErrorCode; message: string },
  extra: Partial<Pick<ScidataToolOutput, 'cleanedPath' | 'summaryPath'>> = {},
): ScidataToolOutput {
  return {
    ok: false,
    exitCode: run.exitCode,
    summary: null,
    cleanedPath: extra.cleanedPath ?? null,
    summaryPath: extra.summaryPath ?? null,
    stdout: run.stdout,
    stderr: run.stderr,
    error,
  }
}

/** Map spawn failures, timeout, signals, and non-zero exits to ok:false without hiding them. */
function mapRunFailure(run: PythonRunResult, timeoutMs: number): ScidataToolOutput | null {
  if (run.spawnError) {
    const errno = run.spawnError.code
    if (errno === 'ENOENT') {
      return toolFailure(run, {
        code: 'CLI_NOT_FOUND',
        message: `Python executable or SciData CLI was not found (spawn ENOENT): ${run.spawnError.message}. Install Python/SciData-Pipeline or set pythonPath / SCIDATA_PYTHON.`,
      })
    }
    if (errno === 'EPERM') {
      return toolFailure(run, {
        code: 'SPAWN_EPERM',
        message: `The host denied spawning the Python process (spawn EPERM): ${run.spawnError.message}. This is normally a sandbox or OS policy restriction on child processes, not a SciData data error. Allow process creation for DSH or run in a less restricted environment.`,
      })
    }
    return toolFailure(run, {
      code: 'SPAWN_FAILED',
      message: `Failed to spawn the Python process${errno ? ` (${errno})` : ''}: ${run.spawnError.message}`,
    })
  }
  if (run.timedOut) {
    return toolFailure(run, {
      code: 'TIMEOUT',
      message: `SciData CLI timed out after ${timeoutMs} ms; the child process was terminated. Increase timeoutMs in the plugin config / SCIDATA_TIMEOUT_MS or reduce the workload.`,
    })
  }
  if (run.exitCode !== 0) {
    const reason = run.exitCode === null
      ? `was terminated by signal ${run.signal ?? 'unknown'} before exiting`
      : `exited with code ${run.exitCode}`
    return toolFailure(run, { code: 'NON_ZERO_EXIT', message: `SciData CLI ${reason}; see stderr for details.` })
  }
  return null
}

interface SavedArtifacts {
  cleaned: string
  summary: string
}

function parseSavedArtifacts(stdout: string): SavedArtifacts | null {
  const pattern = /^\[4\/4\]\s*结果已保存:\s*(.+?)\s*\|\s*(.+?)\s*$/
  for (const rawLine of stdout.split(/\r?\n/)) {
    const match = pattern.exec(rawLine.trim())
    if (match && match[1] && match[2]) {
      return { cleaned: match[1], summary: match[2] }
    }
  }
  return null
}

async function finalizeRunOutput(run: PythonRunResult, workdir: string, timeoutMs: number): Promise<ScidataToolOutput> {
  const mapped = mapRunFailure(run, timeoutMs)
  if (mapped) return mapped

  const artifacts = parseSavedArtifacts(run.stdout)
  if (!artifacts) {
    return toolFailure(run, {
      code: 'INVALID_CLI_OUTPUT',
      message: 'SciData CLI exited successfully but did not print the expected "[4/4] 结果已保存: <cleaned> | <summary>" line, so the artifacts cannot be located.',
    })
  }
  const cleanedPath = isAbsolute(artifacts.cleaned) ? resolve(artifacts.cleaned) : resolve(workdir, artifacts.cleaned)
  const summaryPath = isAbsolute(artifacts.summary) ? resolve(artifacts.summary) : resolve(workdir, artifacts.summary)

  try {
    const cleanedInfo = await stat(cleanedPath)
    if (!cleanedInfo.isFile()) throw new Error('not a regular file')
  } catch (error) {
    return toolFailure(
      run,
      { code: 'ARTIFACT_MISSING', message: `SciData CLI exited successfully but its cleaned output could not be verified at ${cleanedPath}: ${formatError(error)}` },
      { cleanedPath, summaryPath },
    )
  }

  let summary: ScidataToolOutput['summary']
  try {
    const summaryInfo = await stat(summaryPath)
    if (!summaryInfo.isFile()) throw new Error('not a regular file')
    if (summaryInfo.size > MAX_SUMMARY_BYTES) {
      throw new Error(`summary is ${summaryInfo.size} bytes, exceeding the ${MAX_SUMMARY_BYTES}-byte limit`)
    }
    const summaryBytes = await readFile(summaryPath)
    if (summaryBytes.byteLength > MAX_SUMMARY_BYTES) {
      throw new Error(`summary grew to ${summaryBytes.byteLength} bytes, exceeding the ${MAX_SUMMARY_BYTES}-byte limit`)
    }
    summary = JSON.parse(summaryBytes.toString('utf8')) as ScidataToolOutput['summary']
  } catch (error) {
    return toolFailure(
      run,
      { code: 'SUMMARY_READ_FAILED', message: `SciData CLI succeeded but its summary could not be read as JSON at ${summaryPath}: ${formatError(error)}` },
      { cleanedPath, summaryPath },
    )
  }
  return {
    ok: true,
    exitCode: run.exitCode,
    summary,
    cleanedPath,
    summaryPath,
    stdout: run.stdout,
    stderr: run.stderr,
    error: null,
  }
}

function isFailedRun(run: PythonRunResult): boolean {
  return run.exitCode !== 0 || Boolean(run.spawnError) || run.timedOut
}

/**
 * A genuine validate failure exits 1 after the CLI has printed a schema or
 * quality verdict. An internal crash can also exit 1 after the `[validate]`
 * banner or a schema line, so require a verdict line AND no Python traceback;
 * everything else stays NON_ZERO_EXIT.
 */
function isValidationVerdictFailure(run: PythonRunResult): boolean {
  if (run.spawnError || run.timedOut || run.exitCode !== 1) return false
  if (!/^\[validate\] (?:schema|quality): (?:OK|FAIL)\r?$/m.test(run.stdout)) return false
  return !/Traceback \(most recent call last\):/.test(`${run.stdout}\n${run.stderr}`)
}

/**
 * Remove every existing occurrence of a top-level key before setting an
 * override. YAML mappings (and PyYAML) use the last duplicate key, while
 * `Document.set()` edits only the first match; deleting all old pairs first
 * guarantees the DSH override wins even in a duplicate-key source that the
 * Python CLI itself would accept.
 */
function removeMappingKey(mapping: YAMLMap, key: string): void {
  for (let index = mapping.items.length - 1; index >= 0; index -= 1) {
    const pair = mapping.items[index]
    if (pair && isScalar(pair.key) && String(pair.key.value) === key) {
      mapping.items.splice(index, 1)
    }
  }
}

function isMissingCliModule(stderr: string): boolean {
  return /No module named ['"]?scidata_pipeline(?:['"]|\b)/i.test(stderr)
}

function isInvalidChoice(stderr: string, command: string): boolean {
  return new RegExp(`invalid choice:\\s*['"]?${command}(?:['"]|\\s|$)`, 'i').test(stderr)
}

function shouldFallbackToLegacy(run: PythonRunResult): boolean {
  if (!isFailedRun(run) || run.spawnError || run.timedOut) return false
  return isMissingCliModule(run.stderr)
}

async function runLegacyEntry(
  runtime: ToolRuntime,
  paths: ResolvedScidataPaths,
  configPath: string,
  signal: AbortSignal,
): Promise<PythonRunResult> {
  const scriptCandidate = resolve(paths.projectRoot, 'src', 'run_batch.py')
  let script: string
  try {
    script = await realpath(scriptCandidate)
  } catch (error) {
    const notFound = Object.assign(
      new Error(`SciData legacy entry src/run_batch.py was not found under ${paths.projectRoot}: ${formatError(error)}`),
      { code: 'ENOENT' },
    ) as NodeJS.ErrnoException
    return { exitCode: null, signal: null, stdout: '', stderr: '', timedOut: false, spawnError: notFound }
  }
  if (!isPathInside(paths.projectRoot, script)) {
    const outside = Object.assign(
      new Error(`SciData legacy entry resolves outside projectRoot: ${script}`),
      { code: 'EACCES' },
    ) as NodeJS.ErrnoException
    return { exitCode: null, signal: null, stdout: '', stderr: '', timedOut: false, spawnError: outside }
  }
  return await runtime.runner.run({
    executable: runtime.pythonPath,
    args: [script, '--config', configPath],
    cwd: paths.workdir,
    timeoutMs: runtime.timeoutMs,
    signal,
    env: runtime.env,
  })
}

function mergeFallbackFailure(primary: PythonRunResult, fallback: PythonRunResult): PythonRunResult {
  if (!isFailedRun(fallback)) return fallback
  const parts: string[] = []
  if (primary.stderr.trim()) parts.push(`[primary attempt]\n${primary.stderr.trimEnd()}`)
  if (fallback.stderr.trim()) parts.push(`[fallback attempt]\n${fallback.stderr.trimEnd()}`)
  return { ...fallback, stderr: parts.join('\n') }
}

async function preparePaths(
  runtime: ToolRuntime,
  args: { workdir?: string; configPath?: string },
  defaultConfigPath?: string,
): Promise<ResolvedScidataPaths> {
  return await resolveScidataPaths({
    projectRoot: runtime.projectRoot,
    ...(args.workdir !== undefined ? { workdir: args.workdir } : {}),
    ...(args.configPath !== undefined ? { configPath: args.configPath } : {}),
    ...(defaultConfigPath !== undefined ? { defaultConfigPath } : {}),
  })
}

interface DemoArgs {
  configPath?: string
  workdir?: string
}

async function executeDemo(args: DemoArgs, exec: ToolRunContext, runtime: ToolRuntime): Promise<ScidataToolOutput> {
  const paths = await preparePaths(runtime, args, DEFAULT_CONFIG_PATH)

  const defaultConfigReal = await realpath(resolve(paths.projectRoot, DEFAULT_CONFIG_PATH)).catch(() => null)
  const useNativeDemo = defaultConfigReal !== null && paths.configPath === defaultConfigReal

  if (!useNativeDemo) {
    // The native demo subcommand always uses its built-in sample; a non-default
    // configPath is only meaningful through the legacy config-driven entry.
    const legacy = await runLegacyEntry(runtime, paths, paths.configPath, exec.signal)
    return await finalizeRunOutput(legacy, paths.workdir, runtime.timeoutMs)
  }

  const native = await runtime.runner.run({
    executable: runtime.pythonPath,
    args: ['-m', 'scidata_pipeline', 'demo'],
    cwd: paths.workdir,
    timeoutMs: runtime.timeoutMs,
    signal: exec.signal,
    env: runtime.env,
  })

  if (!isFailedRun(native)) {
    return await finalizeRunOutput(native, paths.workdir, runtime.timeoutMs)
  }
  const fallbackEligible = !native.spawnError && !native.timedOut
    && (isMissingCliModule(native.stderr) || isInvalidChoice(native.stderr, 'demo'))
  if (fallbackEligible) {
    const legacy = await runLegacyEntry(runtime, paths, paths.configPath, exec.signal)
    return await finalizeRunOutput(mergeFallbackFailure(native, legacy), paths.workdir, runtime.timeoutMs)
  }
  return await finalizeRunOutput(native, paths.workdir, runtime.timeoutMs)
}

async function createEffectiveConfig(
  sourcePath: string,
  chunksize: number | undefined,
  outlierMethod: string | undefined,
): Promise<string> {
  let source: string
  try {
    source = await readFile(sourcePath, 'utf8')
  } catch (error) {
    throw new ScidataToolError('INVALID_CONFIG', `configPath cannot be read: ${sourcePath} (${formatError(error)})`, { cause: error })
  }
  // Parse and edit the YAML document rather than appending text. Text-level
  // insertion breaks valid sources such as a document-end marker followed by
  // comments (`...\n# note`) or a flow-style root mapping (`{a: 1}`).
  // `uniqueKeys: false` intentionally accepts the same duplicate-key sources as
  // PyYAML; overridden keys are removed below so the new value is always last.
  const doc = parseDocument(source, { prettyErrors: false, uniqueKeys: false })
  if (doc.errors.length > 0) {
    const details = doc.errors.map(error => error.message).join('; ')
    throw new ScidataToolError('INVALID_CONFIG', `configPath is not valid YAML: ${sourcePath} (${details})`)
  }
  if (!isMap(doc.contents)) {
    throw new ScidataToolError('INVALID_CONFIG', `configPath must contain a YAML mapping at the top level: ${sourcePath}`)
  }
  const mapping = doc.contents
  if (chunksize !== undefined) {
    removeMappingKey(mapping, 'chunksize')
    doc.set('chunksize', chunksize)
  }
  if (outlierMethod !== undefined) {
    removeMappingKey(mapping, 'outlier_method')
    removeMappingKey(mapping, 'outlier_chain')
    doc.set('outlier_method', outlierMethod)
    // An existing outlier_chain takes precedence over outlier_method in the
    // Python pipeline; clear it so the requested override actually applies.
    doc.set('outlier_chain', [])
  }
  const derived = doc.toString()
  const tempPath = join(dirname(sourcePath), `.dsh-scidata-${process.pid}-${randomBytes(8).toString('hex')}.yaml`)
  try {
    await writeFile(tempPath, derived, { encoding: 'utf8', flag: 'wx', mode: 0o600 })
  } catch (error) {
    throw new ScidataToolError('OVERRIDE_CONFIG_FAILED', `Could not create a temporary override config next to ${sourcePath}: ${formatError(error)}`, { cause: error })
  }
  return tempPath
}

interface RunArgs {
  configPath: string
  chunksize?: number
  outlierMethod?: (typeof OUTLIER_METHODS)[number]
  workdir?: string
}

async function executeRun(args: RunArgs, exec: ToolRunContext, runtime: ToolRuntime): Promise<ScidataToolOutput> {
  if (args.chunksize !== undefined && (!Number.isInteger(args.chunksize) || args.chunksize < 1)) {
    throw new ToolArgsError(['chunksize: must be a positive integer'])
  }
  const paths = await preparePaths(runtime, args)
  let effectiveConfig = paths.configPath
  let tempConfig: string | undefined

  try {
    if (args.chunksize !== undefined || args.outlierMethod !== undefined) {
      effectiveConfig = await createEffectiveConfig(paths.configPath, args.chunksize, args.outlierMethod)
      tempConfig = effectiveConfig
    }

    const baseRequest = {
      executable: runtime.pythonPath,
      cwd: paths.workdir,
      timeoutMs: runtime.timeoutMs,
      signal: exec.signal,
      env: runtime.env,
    }
    let run = await runtime.runner.run({
      ...baseRequest,
      args: ['-m', 'scidata_pipeline', 'run', '--config', effectiveConfig],
    })

    if (isFailedRun(run) && !run.spawnError && !run.timedOut && isInvalidChoice(run.stderr, 'run')) {
      // v1.0.3 has no "run" subcommand; "clean" is its closest existing CLI
      // entry (same pipeline, writes cleaned detail) and supports these flags in config.
      const cleaned = await runtime.runner.run({
        ...baseRequest,
        args: ['-m', 'scidata_pipeline', 'clean', '--config', effectiveConfig],
      })
      if (!isFailedRun(cleaned)) {
        run = cleaned
      } else if (shouldFallbackToLegacy(cleaned) || isInvalidChoice(cleaned.stderr, 'clean')) {
        const legacy = await runLegacyEntry(runtime, paths, effectiveConfig, exec.signal)
        run = mergeFallbackFailure(cleaned, legacy)
      } else {
        run = cleaned
      }
    } else if (shouldFallbackToLegacy(run)) {
      const legacy = await runLegacyEntry(runtime, paths, effectiveConfig, exec.signal)
      run = mergeFallbackFailure(run, legacy)
    }

    return await finalizeRunOutput(run, paths.workdir, runtime.timeoutMs)
  } finally {
    if (tempConfig !== undefined) {
      await unlink(tempConfig).catch(() => undefined)
    }
  }
}

/**
 * Minimal fallback used only when the Python validate subcommand/CLI is
 * unavailable. It reads the simple top-level `input:` scalar and checks that
 * the config and its input file exist; it deliberately does not claim to run
 * schema or quality validation.
 */
function extractTopLevelScalar(text: string, key: string): string | undefined {
  const pattern = new RegExp(`^${key}\\s*:\\s*(.*)$`)
  for (const rawLine of text.split(/\r?\n/)) {
    if (rawLine.length === 0 || /^\s/.test(rawLine) || rawLine.trimStart().startsWith('#')) continue
    const match = pattern.exec(rawLine.trimEnd())
    if (!match) continue
    let value = match[1].trim()
    if (value.startsWith("'")) {
      const end = value.indexOf("'", 1)
      return end > 0 ? value.slice(1, end) : undefined
    }
    if (value.startsWith('"')) {
      const end = value.indexOf('"', 1)
      return end > 0 ? value.slice(1, end) : undefined
    }
    const commentAt = value.search(/\s#/)
    if (commentAt >= 0) value = value.slice(0, commentAt).trim()
    return value.length > 0 ? value : undefined
  }
  return undefined
}

async function resolveConfigInput(rawInput: string, paths: ResolvedScidataPaths): Promise<string | null> {
  const candidates = isAbsolute(rawInput)
    ? [resolve(rawInput)]
    : [resolve(paths.projectRoot, rawInput), resolve(dirname(paths.configPath), rawInput)]
  for (const candidate of candidates) {
    try {
      const real = await realpath(candidate)
      const info = await stat(real)
      if (info.isFile()) return real
    } catch {
      // Try the next candidate.
    }
  }
  return null
}

function validationFallbackFailure(notes: string[], stderr: string, message: string): ScidataToolOutput {
  const stdout = `${notes.join('\n')}\n[validate:fallback] result: FAIL (${message})\n`
  return {
    ok: false,
    exitCode: 1,
    summary: null,
    cleanedPath: null,
    summaryPath: null,
    stdout,
    stderr,
    error: { code: 'VALIDATION_FAILED', message },
  }
}

async function runValidateFallback(paths: ResolvedScidataPaths, cliRun: PythonRunResult): Promise<ScidataToolOutput> {
  const notes = [
    '[validate:fallback] scidata_pipeline CLI validate is unavailable; performed local config/file existence check only (schema and quality rules were not run).',
  ]
  const stderr = cliRun.stderr
  let text: string
  try {
    text = await readFile(paths.configPath, 'utf8')
  } catch (error) {
    return validationFallbackFailure(notes, stderr, `config file is unreadable: ${paths.configPath} (${formatError(error)})`)
  }
  notes.push(`[validate:fallback] config: ${paths.configPath} (readable)`)
  const rawInput = extractTopLevelScalar(text, 'input')
  if (rawInput === undefined) {
    return validationFallbackFailure(notes, stderr, 'missing or empty top-level "input" scalar in config')
  }
  const inputPath = await resolveConfigInput(rawInput, paths)
  if (inputPath === null) {
    return validationFallbackFailure(notes, stderr, `input file not found (or not a regular file): ${rawInput}`)
  }
  let size = 0
  try {
    size = (await stat(inputPath)).size
  } catch (error) {
    return validationFallbackFailure(notes, stderr, `input file cannot be inspected: ${inputPath} (${formatError(error)})`)
  }
  notes.push(`[validate:fallback] input: ${inputPath} (exists, ${size} bytes)`)
  notes.push('[validate:fallback] result: OK (existence-only check)')
  return {
    ok: true,
    exitCode: 0,
    summary: { kind: 'validate', mode: 'fallback', valid: true, inputPath },
    cleanedPath: null,
    summaryPath: null,
    stdout: `${notes.join('\n')}\n`,
    stderr,
    error: null,
  }
}

interface ValidateArgs {
  configPath: string
  workdir?: string
}

async function executeValidate(args: ValidateArgs, exec: ToolRunContext, runtime: ToolRuntime): Promise<ScidataToolOutput> {
  const paths = await preparePaths(runtime, args)
  const run = await runtime.runner.run({
    executable: runtime.pythonPath,
    args: ['-m', 'scidata_pipeline', 'validate', '--config', paths.configPath],
    cwd: paths.workdir,
    timeoutMs: runtime.timeoutMs,
    signal: exec.signal,
    env: runtime.env,
  })

  if (!run.spawnError && !run.timedOut && run.exitCode !== 0
    && (isMissingCliModule(run.stderr) || isInvalidChoice(run.stderr, 'validate'))) {
    return await runValidateFallback(paths, run)
  }
  const mapped = mapRunFailure(run, runtime.timeoutMs)
  if (!mapped) {
    return {
      ok: true,
      exitCode: run.exitCode,
      summary: { kind: 'validate', mode: 'cli', valid: true },
      cleanedPath: null,
      summaryPath: null,
      stdout: run.stdout,
      stderr: run.stderr,
      error: null,
    }
  }
  // Only an explicit schema/quality verdict without a traceback is a data
  // verdict (still ok:false, but with the dedicated code); crashes and other
  // non-zero exits remain NON_ZERO_EXIT.
  if (isValidationVerdictFailure(run)) {
    return {
      ...mapped,
      error: {
        code: 'VALIDATION_FAILED',
        message: 'SciData CLI validate reported validation failure (exit code 1); see stdout/stderr for details.',
      },
    }
  }
  return mapped
}

function truncateRenderedSummary(text: string, limit: number = MAX_RENDERED_SUMMARY_CHARS): string {
  if (text.length <= limit) return text
  const headBudget = Math.ceil(limit * 0.65)
  const tailBudget = Math.max(0, limit - headBudget)
  let head = text.slice(0, headBudget)
  // Avoid splitting a UTF-16 surrogate pair at either cut point.
  if (/[\uD800-\uDBFF]$/.test(head)) head = head.slice(0, -1)
  let tailStart = text.length - tailBudget
  if (tailBudget > 0 && /[\uDC00-\uDFFF]/.test(text.charAt(tailStart))) tailStart += 1
  const tail = tailBudget > 0 ? text.slice(tailStart) : ''
  const omitted = text.length - head.length - tail.length
  return `${head}\n...[rendered summary truncated: ${omitted} of ${text.length} characters omitted; full JSON is stored in summaryPath]...\n${tail}`
}

/** Render a canonical SciData tool result as a single text content block. */
export function formatScidataOutput(value: ScidataToolOutput): string {
  const lines = [
    value.ok ? 'SciData pipeline: OK' : 'SciData pipeline: FAILED',
    `exitCode: ${value.exitCode === null ? 'null' : value.exitCode}`,
  ]
  if (value.error) lines.push(`error: ${value.error.code}: ${value.error.message}`)
  if (value.cleanedPath) lines.push(`cleanedPath: ${value.cleanedPath}`)
  if (value.summaryPath) lines.push(`summaryPath: ${value.summaryPath}`)
  const summaryText = value.summary === null ? 'null' : JSON.stringify(value.summary, null, 2) ?? 'undefined'
  lines.push(`summary:\n${truncateRenderedSummary(summaryText)}`)
  if (value.stdout.trim().length > 0) lines.push(`stdout:\n${value.stdout.trimEnd()}`)
  if (value.stderr.trim().length > 0) lines.push(`stderr:\n${value.stderr.trimEnd()}`)
  return lines.join('\n')
}

const workdirParameter = {
  type: 'string',
  description: 'Optional working directory for the Python process. Relative paths resolve against projectRoot; absolute paths and symlinks must stay inside projectRoot. Defaults to projectRoot.',
} as const

/**
 * Create the three SciData tools plus the feedback tool bound to one
 * runner/runtime configuration.
 * index.ts registers these definitions with ctx.tools and disposes the bundle
 * through ctx.effect when the plugin unloads.
 */
export function createScidataBundle(options: ScidataToolOptions = {}): ScidataToolBundle {
  const env = options.env ?? process.env
  const timeoutMs = resolveTimeoutMs(options.timeoutMs, env)
  const maxOutputBytes = resolveMaxOutputBytes(options.maxOutputBytes, env)
  const rawPythonPath = options.pythonPath ?? env.SCIDATA_PYTHON ?? 'python'
  if (typeof rawPythonPath !== 'string' || rawPythonPath.trim() === '') {
    throw new ScidataToolError('INVALID_CONFIG', 'pythonPath must be a non-empty string')
  }
  const pythonPath = rawPythonPath.trim()
  const projectRoot = options.projectRoot ?? env.SCIDATA_PROJECT_ROOT ?? process.cwd()
  const runner = options.runner ?? new PythonRunner({ defaultTimeoutMs: timeoutMs, maxOutputBytes })
  const runtime: ToolRuntime = { runner, projectRoot, pythonPath, timeoutMs, env }
  const feedback = options.feedbackService ?? new FeedbackService(options.feedback ?? {}, {
    env,
    ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
  })

  const scidataDemo = defineTool({
    name: 'scidata_demo',
    description: 'Run the SciData-Pipeline end-to-end demo through the existing Python CLI. Prefers `python -m scidata_pipeline demo`; if that module/subcommand is unavailable it falls back to the legacy `src/run_batch.py --config <config>` entry. A non-default configPath is honored through the legacy entry. Returns {ok, exitCode, summary, cleanedPath, summaryPath, stdout, stderr, error} and writes demo outputs under workdir/scidata-demo for the native demo. This is a TS wrapper around Python; it does not reimplement cleaning.',
    parameters: {
      configPath: {
        type: 'string',
        description: 'Optional YAML config path. Defaults to configs/demo.yaml under projectRoot. Relative explicit paths resolve against workdir; the realpath must stay inside projectRoot.',
      },
      workdir: workdirParameter,
    },
    output: {
      schema: scidataOutputSchema,
      render: (_args, value) => [{ type: 'text', text: formatScidataOutput(value) }],
    },
    execute: async (args, exec) => await executeDemo(args, exec, runtime),
  })

  const scidataRun = defineTool({
    name: 'scidata_run',
    description: 'Run SciData-Pipeline cleaning and summary through the existing Python CLI on a YAML config. Tries `python -m scidata_pipeline run --config <config>`; v1.0.3 has no run subcommand, so it falls back to `clean --config` (or the legacy `src/run_batch.py --config` entry when the Python package is not importable). Optional chunksize/outlierMethod overrides are applied through a temporary derived YAML file next to the config; the original config is never modified. Returns {ok, exitCode, summary, cleanedPath, summaryPath, stdout, stderr, error}.',
    parameters: {
      configPath: {
        type: 'string',
        required: true,
        description: 'YAML pipeline config. Relative paths resolve against workdir; after realpath the file must be a regular file inside projectRoot.',
      },
      chunksize: {
        type: 'integer',
        description: 'Optional positive integer overriding the config chunksize (a temp derived config is created and removed automatically).',
      },
      outlierMethod: {
        type: 'string',
        enum: OUTLIER_METHODS,
        description: 'Optional outlier method override: iqr, mad, zscore, or percentile. Clears any existing outlier_chain in the temp derived config.',
      },
      workdir: workdirParameter,
    },
    output: {
      schema: scidataOutputSchema,
      render: (_args, value) => [{ type: 'text', text: formatScidataOutput(value) }],
    },
    execute: async (args, exec) => await executeRun(args, exec, runtime),
  })

  const scidataValidate = defineTool({
    name: 'scidata_validate',
    description: 'Validate a SciData-Pipeline dataset/config with `python -m scidata_pipeline validate --config <config>`. If the validate subcommand/CLI is unavailable, falls back explicitly to a local existence-only check of the config and its top-level input file; the fallback is labelled [validate:fallback] and does not run schema or quality rules. Returns {ok, exitCode, summary, cleanedPath, summaryPath, stdout, stderr, error}.',
    parameters: {
      configPath: {
        type: 'string',
        required: true,
        description: 'YAML pipeline config. Relative paths resolve against workdir; after realpath the file must be a regular file inside projectRoot.',
      },
      workdir: workdirParameter,
    },
    output: {
      schema: scidataOutputSchema,
      render: (_args, value) => [{ type: 'text', text: formatScidataOutput(value) }],
    },
    execute: async (args, exec) => await executeValidate(args, exec, runtime),
  })

  const scidataFeedback = createFeedbackTool(feedback)

  return {
    tools: [scidataDemo, scidataRun, scidataValidate, scidataFeedback],
    runner,
    feedback,
    dispose: () => {
      feedback.dispose()
      runner.dispose()
    },
  }
}
