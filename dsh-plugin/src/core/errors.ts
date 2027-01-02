/**
 * Shared error contract for every plugin module.
 *
 * Domain modules keep their existing error names/messages (external API and
 * tests depend on them) but inherit from one generic `CodedError` and use the
 * shared helpers below for code extraction and HTTP fallbacks.
 */

/** Stable core error codes owned by the composition/server boundary. */
export const CORE_ERROR_CODES = {
  INVALID_CONFIG: 'INVALID_CONFIG',
  INVALID_JSON: 'INVALID_JSON',
  NOT_FOUND: 'NOT_FOUND',
  INTERNAL_ERROR: 'INTERNAL_ERROR',
} as const

export type CoreErrorCode = (typeof CORE_ERROR_CODES)[keyof typeof CORE_ERROR_CODES]

/**
 * Media/cache settings error codes (0.3.39). Kept in the shared error module
 * so HTTP adapters, the media service, and UI helpers share one vocabulary.
 */
export const MEDIA_ERROR_CODES = {
  INVALID_SETTINGS: 'INVALID_MEDIA_SETTINGS',
  UNAVAILABLE: 'MEDIA_UNAVAILABLE',
  SETTINGS_UNSUPPORTED: 'MEDIA_SETTINGS_UNSUPPORTED',
} as const

export type MediaErrorCode = (typeof MEDIA_ERROR_CODES)[keyof typeof MEDIA_ERROR_CODES]

/** Base class that gives every domain error a stable machine-readable code. */
export class CodedError<Code extends string = string> extends Error {
  readonly code: Code
  readonly statusCode?: number

  constructor(code: Code, message: string, options: { cause?: unknown; statusCode?: number } = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause })
    this.code = code
    this.statusCode = options.statusCode
  }
}

/** Structural check used by cross-layer adapters without importing domains. */
export function isCodedError(error: unknown): error is Error & { code: string; statusCode?: number } {
  if (!(error instanceof Error)) return false
  const rec = error as unknown as Record<string, unknown>
  return typeof rec.code === 'string' && rec.code.length > 0
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function errorCodeOf(error: unknown, fallback: string = CORE_ERROR_CODES.INTERNAL_ERROR): string {
  if (isCodedError(error)) return error.code
  return fallback
}

export function errorStatusOf(error: unknown, fallback = 500): number {
  if (isCodedError(error) && typeof error.statusCode === 'number' && Number.isFinite(error.statusCode)) {
    return Math.max(400, Math.min(599, Math.trunc(error.statusCode)))
  }
  const rec = error && typeof error === 'object' ? error as { status?: unknown; statusCode?: unknown } : null
  const raw = typeof rec?.status === 'number' ? rec.status : typeof rec?.statusCode === 'number' ? rec.statusCode : null
  if (raw !== null && Number.isFinite(raw)) return Math.max(400, Math.min(599, Math.trunc(raw)))
  return fallback
}

/** Uniform minimal error envelope for adapters that do not need domain extras. */
export interface ErrorEnvelope {
  readonly ok: false
  readonly code: string
  readonly error: string
}

export function toErrorEnvelope(error: unknown, fallbackCode: string = CORE_ERROR_CODES.INTERNAL_ERROR): ErrorEnvelope {
  return {
    ok: false,
    code: errorCodeOf(error, fallbackCode),
    error: errorMessage(error),
  }
}
