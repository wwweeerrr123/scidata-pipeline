import { randomBytes } from 'node:crypto'
import { readFile, realpath, stat, unlink, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import type { PythonRunner, PythonRunResult } from '../runtime/pythonRunner.ts'
import { DEFAULT_CONFIG_PATH, OUTLIER_METHODS, ScidataToolError, formatError } from './config.ts'
import { isPathInside, resolveScidataPaths, type ResolvedScidataPaths } from './paths.ts'
import { resolveScidataProjectRootSync } from './projectRoot.ts'

/** Resolved runtime knobs for one plugin instance. */
export interface ScidataRuntime {
  runner: PythonRunner
  projectRoot: string
  pythonPath: string
  timeoutMs: number
  env: NodeJS.ProcessEnv
}

/** What earlier calls in this plugin instance taught us about the Python CLI. */
export type CliCapability = 'unknown' | 'supported' | 'unsupported'

export interface CliCapabilities {
  /** `python -m scidata_pipeline` is importable. */
  readonly package: CliCapability
  readonly demo: CliCapability
  readonly run: CliCapability
  readonly clean: CliCapability
  readonly validate: CliCapability
}

export interface DemoArgs {
  configPath?: string
  workdir?: string
}

export interface RunArgs {
  configPath: string
  chunksize?: number
  outlierMethod?: (typeof OUTLIER_METHODS)[number]
  workdir?: string
}

export interface ValidateArgs {
  configPath: string
  baselinePath?: string
  workdir?: string
}

export interface RunOutcome {
  paths: ResolvedScidataPaths
  run: PythonRunResult
}

export interface PreparedRun extends RunOutcome {
  /** Remove the temporary derived override config (no-op when none was written). */
  cleanup: () => Promise<void>
}

export type ValidateOutcome =
  | { kind: 'cli'; paths: ResolvedScidataPaths; run: PythonRunResult }
  | { kind: 'fallback'; paths: ResolvedScidataPaths; stderr: string }

function isFailedRun(run: PythonRunResult): boolean {
  return run.exitCode !== 0 || Boolean(run.spawnError) || run.timedOut
}

function isMissingCliModule(stderr: string): boolean {
  return /No module named ['"]?scidata_pipeline(?:['"]|\b)/i.test(stderr)
}

function isInvalidChoice(stderr: string, command: string): boolean {
  return new RegExp(`invalid choice:\\s*['"]?${command}(?:['"]|\\s|$)`, 'i').test(stderr)
}

function mergeFallbackFailure(primary: PythonRunResult, fallback: PythonRunResult): PythonRunResult {
  if (!isFailedRun(fallback)) return fallback
  const parts: string[] = []
  if (primary.stderr.trim()) parts.push(`[primary attempt]\n${primary.stderr.trimEnd()}`)
  if (fallback.stderr.trim()) parts.push(`[fallback attempt]\n${fallback.stderr.trimEnd()}`)
  return { ...fallback, stderr: parts.join('\n') }
}

/**
 * Derive a temporary YAML config next to the source with the requested
 * overrides applied. `yaml` is imported lazily: plain runs never pay for
 * loading the parser.
 *
 * The document is parsed and edited instead of appending text, because
 * text-level insertion breaks valid sources such as a document-end marker
 * followed by comments (`...\n# note`) or a flow-style root mapping (`{a: 1}`).
 * Before each `doc.set`, existing occurrences of the overridden keys are
 * removed: YAML mappings (and PyYAML) use the last duplicate key while
 * `Document.set()` edits only the first match, so this guarantees the DSH
 * override wins even in a duplicate-key source the Python CLI itself accepts.
 * `uniqueKeys: false` intentionally accepts the same duplicate-key sources.
 */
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
  const { isMap, isScalar, parseDocument } = await import('yaml')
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
    for (let index = mapping.items.length - 1; index >= 0; index -= 1) {
      const pair = mapping.items[index]
      if (pair && isScalar(pair.key) && String(pair.key.value) === 'chunksize') mapping.items.splice(index, 1)
    }
    doc.set('chunksize', chunksize)
  }
  if (outlierMethod !== undefined) {
    for (let index = mapping.items.length - 1; index >= 0; index -= 1) {
      const pair = mapping.items[index]
      if (pair && isScalar(pair.key) && ['outlier_method', 'outlier_chain'].includes(String(pair.key.value))) {
        mapping.items.splice(index, 1)
      }
    }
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

/**
 * Adapter between the tools and the Python CLI (`python -m scidata_pipeline`
 * with a legacy `src/run_batch.py` fallback).
 *
 * It remembers which subcommands the installed CLI supports (`run` and
 * `validate` are missing in v1.0.3) so a warm plugin instance does not pay for
 * a doomed Python start on every call. Spawn errors, timeouts and genuine
 * failures never change the cached capabilities.
 */
export class SciDataCli {
  readonly runtime: ScidataRuntime
  private readonly caps: Record<keyof CliCapabilities, CliCapability> = {
    package: 'unknown',
    demo: 'unknown',
    run: 'unknown',
    clean: 'unknown',
    validate: 'unknown',
  }

  /** Stderr of the first "not supported" probe, reused by the validate fallback. */
  private unsupportedStderr = ''

  constructor(runtime: ScidataRuntime) {
    this.runtime = runtime
  }

  /** Snapshot of the capability cache (diagnostics and tests). */
  get capabilities(): CliCapabilities {
    return { ...this.caps }
  }

  private spawn(args: string[], cwd: string, signal: AbortSignal): Promise<PythonRunResult> {
    const { runner, pythonPath, timeoutMs, env } = this.runtime
    return runner.run({ executable: pythonPath, args, cwd, timeoutMs, signal, env })
  }

  private effectiveProjectRoot(workspaceDir?: string | null): string {
    const ws = typeof workspaceDir === 'string' && workspaceDir.trim() !== '' ? workspaceDir.trim() : null
    // Preserve the legacy configured projectRoot when the caller supplies no
    // session workspace (tests and custom roots must stay authoritative).
    if (!ws) return this.runtime.projectRoot
    return resolveScidataProjectRootSync({
      explicit: this.runtime.projectRoot,
      env: this.runtime.env,
      cwd: process.cwd(),
      workspaceDir: ws,
    })
  }

  private paths(
    args: { workdir?: string; configPath?: string },
    defaultConfigPath?: string,
    projectRoot?: string,
  ): Promise<ResolvedScidataPaths> {
    return resolveScidataPaths({
      projectRoot: projectRoot ?? this.runtime.projectRoot,
      ...(args.workdir !== undefined ? { workdir: args.workdir } : {}),
      ...(args.configPath !== undefined ? { configPath: args.configPath } : {}),
      ...(defaultConfigPath !== undefined ? { defaultConfigPath } : {}),
    })
  }

  private async resolveBaseline(paths: ResolvedScidataPaths, baselinePath: string): Promise<string> {
    if (typeof baselinePath !== 'string' || baselinePath.trim() === '') {
      throw new ScidataToolError('INVALID_BASELINE', 'baselinePath must be a non-empty path when provided')
    }
    const lexical = isAbsolute(baselinePath)
      ? resolve(baselinePath)
      : resolve(paths.workdir, baselinePath)
    if (!isPathInside(paths.projectRoot, lexical)) {
      throw new ScidataToolError('PATH_OUTSIDE_ROOT', `baselinePath escapes projectRoot: ${baselinePath}`)
    }
    let real: string
    try {
      real = await realpath(lexical)
    } catch (error) {
      throw new ScidataToolError('BASELINE_NOT_FOUND', `baselinePath does not exist or cannot be resolved: ${lexical} (${formatError(error)})`, { cause: error })
    }
    if (!isPathInside(paths.projectRoot, real)) {
      throw new ScidataToolError('PATH_OUTSIDE_ROOT', `baselinePath resolves outside projectRoot: ${baselinePath}`)
    }
    let info
    try {
      info = await stat(real)
    } catch (error) {
      throw new ScidataToolError('INVALID_BASELINE', `baselinePath cannot be inspected: ${real} (${formatError(error)})`, { cause: error })
    }
    if (!info.isFile()) {
      throw new ScidataToolError('INVALID_BASELINE', `baselinePath is not a regular file: ${real}`)
    }
    return real
  }

  private async legacy(paths: ResolvedScidataPaths, configPath: string, signal: AbortSignal): Promise<PythonRunResult> {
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
    return await this.spawn([script, '--config', configPath], paths.workdir, signal)
  }

  /** Mark the package / subcommand as unsupported and remember the probe stderr. */
  private markUnsupported(capability: 'package' | 'demo' | 'run' | 'clean' | 'validate', stderr: string): void {
    this.caps[capability] = 'unsupported'
    if (stderr.trim() !== '') this.unsupportedStderr = stderr
  }

  /**
   * Run the demo: the native `demo` subcommand when supported, otherwise the
   * legacy `src/run_batch.py --config <config>` entry. A non-default configPath
   * is only meaningful through the legacy entry.
   */
  async demo(args: DemoArgs, signal: AbortSignal, workspaceDir?: string | null): Promise<RunOutcome> {
    const projectRoot = this.effectiveProjectRoot(workspaceDir)
    const paths = await this.paths(args, DEFAULT_CONFIG_PATH, projectRoot)
    const defaultConfigReal = await realpath(resolve(paths.projectRoot, DEFAULT_CONFIG_PATH)).catch(() => null)
    const useNativeDemo = defaultConfigReal !== null && paths.configPath === defaultConfigReal
    if (!useNativeDemo) {
      return { paths, run: await this.legacy(paths, paths.configPath, signal) }
    }
    if (this.caps.package === 'unsupported' || this.caps.demo === 'unsupported') {
      return { paths, run: await this.legacy(paths, paths.configPath, signal) }
    }

    const native = await this.spawn(['-m', 'scidata_pipeline', 'demo'], paths.workdir, signal)
    if (!isFailedRun(native)) {
      this.caps.package = 'supported'
      this.caps.demo = 'supported'
      return { paths, run: native }
    }
    if (!native.spawnError && !native.timedOut) {
      const missing = isMissingCliModule(native.stderr)
      if (missing || isInvalidChoice(native.stderr, 'demo')) {
        if (missing) this.markUnsupported('package', native.stderr)
        this.markUnsupported('demo', native.stderr)
        const legacy = await this.legacy(paths, paths.configPath, signal)
        return { paths, run: mergeFallbackFailure(native, legacy) }
      }
    }
    return { paths, run: native }
  }

  /**
   * Run one config through `run --config` (if the CLI knows it) → `clean
   * --config` (v1.0.3 equivalent) → legacy entry. Overrides are applied through
   * a temporary derived YAML file; `cleanup()` removes it after the caller has
   * read the outputs.
   */
  async run(args: RunArgs, signal: AbortSignal, workspaceDir?: string | null): Promise<PreparedRun> {
    const paths = await this.paths(args, undefined, this.effectiveProjectRoot(workspaceDir))
    let tempConfig: string | undefined
    try {
      let effectiveConfig = paths.configPath
      if (args.chunksize !== undefined || args.outlierMethod !== undefined) {
        effectiveConfig = await createEffectiveConfig(paths.configPath, args.chunksize, args.outlierMethod)
        tempConfig = effectiveConfig
      }
      const run = await this.pipeline(paths, effectiveConfig, signal)
      let cleaned = false
      const cleanup = async (): Promise<void> => {
        if (tempConfig === undefined || cleaned) return
        cleaned = true
        await unlink(tempConfig).catch(() => undefined)
      }
      return { paths, run, cleanup }
    } catch (error) {
      if (tempConfig !== undefined) await unlink(tempConfig).catch(() => undefined)
      throw error
    }
  }

  private async pipeline(paths: ResolvedScidataPaths, configPath: string, signal: AbortSignal): Promise<PythonRunResult> {
    if (this.caps.package === 'unsupported') return await this.legacy(paths, configPath, signal)

    if (this.caps.run !== 'unsupported') {
      const run = await this.spawn(['-m', 'scidata_pipeline', 'run', '--config', configPath], paths.workdir, signal)
      if (!isFailedRun(run)) {
        this.caps.package = 'supported'
        this.caps.run = 'supported'
        return run
      }
      if (run.spawnError || run.timedOut) return run
      if (isMissingCliModule(run.stderr)) {
        this.markUnsupported('package', run.stderr)
        const legacy = await this.legacy(paths, configPath, signal)
        return mergeFallbackFailure(run, legacy)
      }
      if (!isInvalidChoice(run.stderr, 'run')) return run
      // v1.0.3 has no "run" subcommand; "clean" is its closest existing CLI
      // entry (same pipeline, writes cleaned detail) and supports these flags in config.
      this.markUnsupported('run', run.stderr)
    }

    if (this.caps.clean !== 'unsupported') {
      const cleaned = await this.spawn(['-m', 'scidata_pipeline', 'clean', '--config', configPath], paths.workdir, signal)
      if (!isFailedRun(cleaned)) {
        this.caps.package = 'supported'
        this.caps.clean = 'supported'
        return cleaned
      }
      if (cleaned.spawnError || cleaned.timedOut) return cleaned
      if (isMissingCliModule(cleaned.stderr)) {
        this.markUnsupported('package', cleaned.stderr)
      } else if (isInvalidChoice(cleaned.stderr, 'clean')) {
        this.markUnsupported('clean', cleaned.stderr)
      } else {
        return cleaned
      }
      const legacy = await this.legacy(paths, configPath, signal)
      return mergeFallbackFailure(cleaned, legacy)
    }

    return await this.legacy(paths, configPath, signal)
  }

  /**
   * Ask the CLI to validate. When the CLI/subcommand is unavailable the caller
   * receives `kind: 'fallback'` and performs the explicit existence-only check.
   */
  async validate(args: ValidateArgs, signal: AbortSignal, workspaceDir?: string | null): Promise<ValidateOutcome> {
    const paths = await this.paths(args, undefined, this.effectiveProjectRoot(workspaceDir))
    if (this.caps.package === 'unsupported' || this.caps.validate === 'unsupported') {
      return { kind: 'fallback', paths, stderr: this.unsupportedStderr }
    }
    const baseline = args.baselinePath !== undefined
      ? await this.resolveBaseline(paths, args.baselinePath)
      : undefined
    const cliArgs = [
      '-m',
      'scidata_pipeline',
      'validate',
      '--config',
      paths.configPath,
      ...(baseline !== undefined ? ['--baseline', baseline] : []),
    ]
    const run = await this.spawn(cliArgs, paths.workdir, signal)
    if (!run.spawnError && !run.timedOut && run.exitCode !== 0) {
      const missing = isMissingCliModule(run.stderr)
      if (missing || isInvalidChoice(run.stderr, 'validate')) {
        if (missing) this.markUnsupported('package', run.stderr)
        this.markUnsupported('validate', run.stderr)
        return { kind: 'fallback', paths, stderr: run.stderr }
      }
    }
    if (!run.spawnError && !run.timedOut && run.exitCode === 0) {
      this.caps.package = 'supported'
      this.caps.validate = 'supported'
    }
    return { kind: 'cli', paths, run }
  }
}