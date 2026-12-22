import { readFile, stat } from 'node:fs/promises'
import { isAbsolute, resolve } from 'node:path'
import type { InferValue, ValueSchemaSpec } from '@deepseek-ai/dsh-tools'
import type { PythonRunResult } from '../runtime/pythonRunner.ts'
import type { ScidataErrorCode } from './config.ts'
import { formatError } from './config.ts'

/** Upper bound for a summary.json file accepted from the CLI. */
export const MAX_SUMMARY_BYTES = 5 * 1024 * 1024

/** Maximum summary characters rendered into the model-facing text block. */
export const MAX_RENDERED_SUMMARY_CHARS = 16 * 1024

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

export function toolFailure(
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
export function mapRunFailure(run: PythonRunResult, timeoutMs: number): ScidataToolOutput | null {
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

/** Locate, verify and load the artifacts a successful CLI run announced. */
export async function finalizeRunOutput(run: PythonRunResult, workdir: string, timeoutMs: number): Promise<ScidataToolOutput> {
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

/**
 * A genuine validate failure exits 1 after the CLI has printed a schema or
 * quality verdict. An internal crash can also exit 1 after the `[validate]`
 * banner or a schema line, so require a verdict line AND no Python traceback;
 * everything else stays NON_ZERO_EXIT.
 */
export function isValidationVerdictFailure(run: PythonRunResult): boolean {
  if (run.spawnError || run.timedOut || run.exitCode !== 1) return false
  if (!/^\[validate\] (?:schema|quality|drift): (?:OK|WARN|FAIL)\r?$/m.test(run.stdout)) return false
  return !/Traceback \(most recent call last\):/.test(`${run.stdout}\n${run.stderr}`)
}

export function truncateRenderedSummary(text: string, limit: number = MAX_RENDERED_SUMMARY_CHARS): string {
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