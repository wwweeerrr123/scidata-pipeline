/**
 * SciData tool execution adapters shared by DSH tools and the ecosystem API.
 *
 * These functions contain no Cordis/DSH-tool registration logic: callers pass
 * an explicit workspace directory / AbortSignal, which makes the exact same
 * behavior reusable from other plugins and testable without a host context.
 */
import { readFile, realpath, stat } from 'node:fs/promises'
import { dirname, isAbsolute, resolve } from 'node:path'
import { ToolArgsError, type ToolRunContext } from '@deepseek-ai/dsh-tools'
import type { PythonRunner, PythonRunResult } from '../runtime/pythonRunner.ts'
import type { DemoArgs, RunArgs, SciDataCli, ValidateArgs } from './cli.ts'
import { formatError } from './config.ts'
import {
  finalizeRunOutput,
  isValidationVerdictFailure,
  mapRunFailure,
  type ScidataToolOutput,
} from './output.ts'
import type { ResolvedScidataPaths } from './paths.ts'

/** Explicit call context for ecosystem reuse (no DSH ToolRunContext required). */
export interface ScidataCallOptions {
  readonly signal?: AbortSignal
  readonly workspaceDir?: string | null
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

async function runValidateFallback(paths: ResolvedScidataPaths, stderr: string): Promise<ScidataToolOutput> {
  const notes = [
    '[validate:fallback] scidata_pipeline CLI validate is unavailable; performed local config/file existence check only (schema and quality rules were not run).',
  ]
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

/** Session workspace directory from the tool context (exec.cwd or agent session header). */
export function toolWorkspaceDir(exec: ToolRunContext): string | null {
  try {
    const raw = exec as unknown as { cwd?: unknown; agent?: { session?: { header?: { cwd?: unknown } } } }
    if (typeof raw.cwd === 'string' && raw.cwd.trim() !== '') return raw.cwd.trim()
    const fromSession = raw.agent?.session?.header?.cwd
    return typeof fromSession === 'string' && fromSession.trim() !== '' ? fromSession.trim() : null
  } catch {
    return null
  }
}

function callSignal(options: ScidataCallOptions): AbortSignal {
  return options.signal ?? new AbortController().signal
}

export async function executeScidataDemo(
  cli: SciDataCli,
  args: DemoArgs,
  options: ScidataCallOptions = {},
): Promise<ScidataToolOutput> {
  const { paths, run } = await cli.demo(args, callSignal(options), options.workspaceDir ?? null)
  return await finalizeRunOutput(run, paths.workdir, cli.runtime.timeoutMs)
}

export async function executeScidataRun(
  cli: SciDataCli,
  args: RunArgs,
  options: ScidataCallOptions = {},
): Promise<ScidataToolOutput> {
  if (args.chunksize !== undefined && (!Number.isInteger(args.chunksize) || args.chunksize < 1)) {
    throw new ToolArgsError(['chunksize: must be a positive integer'])
  }
  const attempt = await cli.run(args, callSignal(options), options.workspaceDir ?? null)
  try {
    return await finalizeRunOutput(attempt.run, attempt.paths.workdir, cli.runtime.timeoutMs)
  } finally {
    await attempt.cleanup()
  }
}

export async function executeScidataValidate(
  cli: SciDataCli,
  args: ValidateArgs,
  options: ScidataCallOptions = {},
): Promise<ScidataToolOutput> {
  const outcome = await cli.validate(args, callSignal(options), options.workspaceDir ?? null)
  if (outcome.kind === 'fallback') {
    return await runValidateFallback(outcome.paths, outcome.stderr)
  }
  const run: PythonRunResult = outcome.run
  const mapped = mapRunFailure(run, cli.runtime.timeoutMs)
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
