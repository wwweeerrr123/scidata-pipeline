import type { ConfigSection } from '../core/feature.ts'
import { CodedError } from '../core/errors.ts'
import {
  DEFAULT_MAX_OUTPUT_BYTES,
  DEFAULT_TIMEOUT_MS,
  MAX_OUTPUT_BYTES_LIMIT,
  MIN_OUTPUT_BYTES,
} from '../runtime/pythonRunner.ts'

/** The demo config resolved when scidata_demo is called without configPath. */
export const DEFAULT_CONFIG_PATH = 'configs/demo.yaml'

/** Outlier methods accepted by SciData-Pipeline's built-in registry. */
export const OUTLIER_METHODS = ['iqr', 'mad', 'zscore', 'percentile'] as const

/** Default per-invocation timeout in milliseconds. */
export const DEFAULT_SCIDATA_TIMEOUT_MS = DEFAULT_TIMEOUT_MS

/** Default per-stream capture limit in bytes. */
export const DEFAULT_SCIDATA_MAX_OUTPUT_BYTES = DEFAULT_MAX_OUTPUT_BYTES

const MAX_TIMEOUT_MS = 2_147_483_647

export type ScidataErrorCode =
  | 'INVALID_PROJECT_ROOT'
  | 'INVALID_WORKDIR'
  | 'INVALID_CONFIG'
  | 'CONFIG_NOT_FOUND'
  | 'PATH_OUTSIDE_ROOT'
  | 'INVALID_BASELINE'
  | 'BASELINE_NOT_FOUND'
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
export class ScidataToolError extends CodedError<ScidataErrorCode> {
  constructor(code: ScidataErrorCode, message: string, options?: ErrorOptions) {
    super(code, message, { cause: options?.cause })
    this.name = 'ScidataToolError'
  }
}

export function formatError(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * The `scidata` config section owned by the SciData tools feature. Keys are
 * validated individually so the composed plugin parser can report every
 * problem at once.
 */
export interface ScidataConfig {
  /** Security boundary for workdir and configPath. Defaults to SCIDATA_PROJECT_ROOT or process.cwd(). */
  projectRoot?: string
  /** Python executable. Defaults to SCIDATA_PYTHON or "python" on PATH. */
  pythonPath?: string
  /** Per-invocation timeout in ms. Defaults to SCIDATA_TIMEOUT_MS or 60000. */
  timeoutMs?: number
  /** Per-stream stdout/stderr capture limit in bytes. Defaults to SCIDATA_MAX_OUTPUT_BYTES or 32768. */
  maxOutputBytes?: number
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

export const scidataConfigSection: ConfigSection<ScidataConfig> = {
  keys: ['projectRoot', 'pythonPath', 'timeoutMs', 'maxOutputBytes'],
  parse(source) {
    const issues: string[] = []
    const parsed: ScidataConfig = {}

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

    return issues.length > 0 ? { ok: false, issues } : { ok: true, value: parsed }
  },
}