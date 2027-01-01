import { CodedError } from '../core/errors.ts'
import { PLUGIN_NAME, REPOSITORY_SLUG } from '../version.ts'

/** Feedback categories accepted from the UI, slash command, and agent tool. */
export const FEEDBACK_CATEGORIES = ['bug', 'idea', 'question', 'other'] as const
export type FeedbackCategory = (typeof FEEDBACK_CATEGORIES)[number]

/**
 * Built-in delivery channels. `github` is the default: it prefills a real
 * GitHub new-issue URL (no token or network call needed) that the client opens
 * in a browser tab. `local` persists an inbox file; `webhook` POSTs to a
 * configured endpoint. Additional channels can be registered through
 * `FeedbackChannelAdapter`s (see channels.ts).
 */
export const FEEDBACK_CHANNELS = ['local', 'webhook', 'github'] as const
export type BuiltinFeedbackChannel = (typeof FEEDBACK_CHANNELS)[number]
export type FeedbackChannel = BuiltinFeedbackChannel | (string & {})

export const FEEDBACK_STATUSES = ['saved', 'submitted', 'ready'] as const
export type FeedbackStatus = (typeof FEEDBACK_STATUSES)[number]

export type FeedbackErrorCode =
  | 'INVALID_FEEDBACK'
  | 'INVALID_FEEDBACK_CONFIG'
  | 'INVALID_FEEDBACK_PAYLOAD'
  | 'FEEDBACK_STORAGE_FAILED'
  | 'FEEDBACK_WEBHOOK_FAILED'
  | 'FEEDBACK_TIMEOUT'
  | 'FEEDBACK_AUTH_MISSING'
  | 'FEEDBACK_AUTH_INVALID'
  | 'FEEDBACK_URL_TOO_LONG'

export const FEEDBACK_LIMITS = {
  titleMin: 3,
  titleMax: 120,
  detailsMin: 5,
  detailsMax: 8000,
  contactMax: 200,
  labelsMax: 10,
  labelMax: 50,
  payloadBytesMax: 32 * 1024,
  responseExcerptBytes: 4096,
  githubUrlMax: 8000,
} as const

export const DEFAULT_FEEDBACK_CHANNEL: FeedbackChannel = 'github'
export const DEFAULT_FEEDBACK_DIRECTORY = '~/.dsh/scidata-feedback'
export const DEFAULT_FEEDBACK_REPOSITORY = REPOSITORY_SLUG
export const DEFAULT_FEEDBACK_TIMEOUT_MS = 10_000
export const MIN_FEEDBACK_TIMEOUT_MS = 100
export const MAX_FEEDBACK_TIMEOUT_MS = 60_000

/** Structured feedback failure. Never contains webhook tokens or report bodies. */
export class FeedbackError extends CodedError<FeedbackErrorCode> {
  override readonly statusCode?: number

  constructor(
    code: FeedbackErrorCode,
    message: string,
    options: { cause?: unknown; statusCode?: number } = {},
  ) {
    super(code, message, { cause: options.cause, statusCode: options.statusCode })
    this.name = 'FeedbackError'
    this.statusCode = options.statusCode
  }
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Create an AbortError without relying on a browser DOMException implementation. */
export function createAbortError(message = 'Feedback operation was aborted'): Error {
  const error = new Error(message)
  error.name = 'AbortError'
  return error
}

/** True for AbortError-shaped errors from Node, fetch, or our own helpers. */
export function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError'
}

export function abortFromSignal(signal: AbortSignal): Error {
  const reason: unknown = signal.reason
  if (reason instanceof Error && reason.name === 'AbortError') return reason
  return createAbortError()
}

// Zero-width and bidi formatting controls can make feedback text or receipts
// render in a misleading visual order. Strip them from every free-form field.
const INVISIBLE_FORMAT_CONTROLS = /[\u061C\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g

function normalizeSingleLine(value: string): string {
  return value
    .replace(INVISIBLE_FORMAT_CONTROLS, '')
    .replace(/[\u0000-\u001F\u007F-\u009F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function normalizeDetails(value: string): string {
  return value
    .replace(/\r\n?/g, '\n')
    .replace(INVISIBLE_FORMAT_CONTROLS, '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g, '')
    .trim()
}

/** Validated and normalized user feedback. */
export interface FeedbackInput {
  category: FeedbackCategory
  title: string
  details: string
  contact?: string
}

/** Full record persisted/sent by a channel. */
export interface FeedbackSubmission extends FeedbackInput {
  id: string
  createdAt: string
  plugin: {
    name: string
    version: string
  }
}

/** Optional plugin-row `feedback` configuration. */
export interface FeedbackConfig {
  channel?: FeedbackChannel
  directory?: string
  endpoint?: string
  tokenEnv?: string
  repository?: string
  labels?: string[]
  timeoutMs?: number
}

/** Fully resolved feedback configuration. */
export interface ResolvedFeedbackConfig {
  channel: FeedbackChannel
  directory: string
  endpoint?: string
  tokenEnv?: string
  repository: string
  labels: readonly string[]
  timeoutMs: number
}

export type FeedbackConfigResult =
  | { ok: true; value: FeedbackConfig }
  | { ok: false; issues: string[] }

/** Validate a webhook endpoint URL; returns an issue string or undefined. */
export function validateWebhookUrl(raw: string): string | undefined {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return 'feedback.endpoint must be a valid http(s) URL'
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return 'feedback.endpoint must use http or https'
  }
  if (url.username !== '' || url.password !== '') {
    return 'feedback.endpoint must not embed credentials; use feedback.tokenEnv instead'
  }
  return undefined
}

export function isValidRepository(value: string): boolean {
  const parts = value.split('/')
  if (parts.length !== 2) return false
  const [owner, repo] = parts
  if (owner === undefined || repo === undefined) return false
  // GitHub owners may not contain dots/underscores or start/end with a hyphen.
  // Requiring real segments also stops URL normalisation from turning "./foo"
  // or "foo/." into a link for a different repository.
  if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/.test(owner)) return false
  if (!/^[A-Za-z0-9._-]{1,100}$/.test(repo)) return false
  if (repo === '.' || repo === '..') return false
  return true
}

/**
 * Validate and normalize feedback text. Single-line fields collapse whitespace
 * and control characters; details preserve line breaks while stripping NUL and
 * other non-printable control bytes.
 */
export function parseFeedbackInput(raw: unknown): FeedbackInput {
  if (!isPlainObject(raw)) throw new FeedbackError('INVALID_FEEDBACK', 'feedback must be a JSON object')
  const allowed = new Set(['category', 'title', 'details', 'contact'])
  for (const key of Object.keys(raw)) {
    if (!allowed.has(key)) throw new FeedbackError('INVALID_FEEDBACK', `unknown feedback field "${key}"`)
  }

  if (typeof raw.category !== 'string' || !(FEEDBACK_CATEGORIES as readonly string[]).includes(raw.category)) {
    throw new FeedbackError('INVALID_FEEDBACK', `category must be one of: ${FEEDBACK_CATEGORIES.join(', ')}`)
  }
  if (typeof raw.title !== 'string') throw new FeedbackError('INVALID_FEEDBACK', 'title must be a string')
  if (typeof raw.details !== 'string') throw new FeedbackError('INVALID_FEEDBACK', 'details must be a string')
  if (raw.contact !== undefined && raw.contact !== null && typeof raw.contact !== 'string') {
    throw new FeedbackError('INVALID_FEEDBACK', 'contact must be a string when provided')
  }

  const title = normalizeSingleLine(raw.title)
  if (title.length < FEEDBACK_LIMITS.titleMin || title.length > FEEDBACK_LIMITS.titleMax) {
    throw new FeedbackError(
      'INVALID_FEEDBACK',
      `title must be ${FEEDBACK_LIMITS.titleMin}-${FEEDBACK_LIMITS.titleMax} characters after trimming (got ${title.length})`,
    )
  }
  const details = normalizeDetails(raw.details)
  if (details.length < FEEDBACK_LIMITS.detailsMin || details.length > FEEDBACK_LIMITS.detailsMax) {
    throw new FeedbackError(
      'INVALID_FEEDBACK',
      `details must be ${FEEDBACK_LIMITS.detailsMin}-${FEEDBACK_LIMITS.detailsMax} characters after trimming (got ${details.length})`,
    )
  }

  let contact: string | undefined
  if (typeof raw.contact === 'string') {
    const normalized = normalizeSingleLine(raw.contact)
    if (normalized.length > FEEDBACK_LIMITS.contactMax) {
      throw new FeedbackError('INVALID_FEEDBACK', `contact must be at most ${FEEDBACK_LIMITS.contactMax} characters`)
    }
    if (normalized !== '') contact = normalized
  }

  return {
    category: raw.category as FeedbackCategory,
    title,
    details,
    ...(contact === undefined ? {} : { contact }),
  }
}

/** Encode feedback as a single slash-command-safe token (`b64:<base64url JSON>`). */
export function encodeFeedbackPayload(input: FeedbackInput | Record<string, unknown>): string {
  const json = JSON.stringify(input)
  const bytes = Buffer.byteLength(json, 'utf8')
  if (bytes > FEEDBACK_LIMITS.payloadBytesMax) {
    throw new FeedbackError('INVALID_FEEDBACK_PAYLOAD', `feedback payload is too large (${bytes} bytes; limit ${FEEDBACK_LIMITS.payloadBytesMax})`)
  }
  return `b64:${Buffer.from(json, 'utf8').toString('base64url')}`
}

/**
 * Decode and validate the raw input of `/scidata-feedback`. The canonical wire
 * form is `b64:<base64url JSON>`; plain JSON is also accepted for manual use.
 */
export function decodeFeedbackPayload(rawInput: string): FeedbackInput {
  if (typeof rawInput !== 'string') throw new FeedbackError('INVALID_FEEDBACK_PAYLOAD', 'feedback payload must be a string')
  const trimmed = rawInput.trim()
  if (trimmed === '') {
    throw new FeedbackError('INVALID_FEEDBACK_PAYLOAD', 'feedback payload is empty; use the Feedback button or pass b64:<base64url JSON>')
  }

  let jsonText: string
  if (trimmed.startsWith('b64:')) {
    const encoded = trimmed.slice(4).trim()
    const maxChars = Math.ceil((FEEDBACK_LIMITS.payloadBytesMax * 4) / 3) + 8
    if (encoded === '' || encoded.length > maxChars) {
      throw new FeedbackError('INVALID_FEEDBACK_PAYLOAD', 'feedback b64 payload is empty or too large')
    }
    if (!/^[A-Za-z0-9_-]+$/.test(encoded)) {
      throw new FeedbackError('INVALID_FEEDBACK_PAYLOAD', 'feedback b64 payload contains invalid characters')
    }
    const bytes = Buffer.from(encoded, 'base64url')
    if (bytes.byteLength > FEEDBACK_LIMITS.payloadBytesMax) {
      throw new FeedbackError('INVALID_FEEDBACK_PAYLOAD', 'feedback payload is too large')
    }
    jsonText = bytes.toString('utf8')
  } else if (trimmed.startsWith('{')) {
    if (Buffer.byteLength(trimmed, 'utf8') > FEEDBACK_LIMITS.payloadBytesMax) {
      throw new FeedbackError('INVALID_FEEDBACK_PAYLOAD', 'feedback payload is too large')
    }
    jsonText = trimmed
  } else {
    throw new FeedbackError('INVALID_FEEDBACK_PAYLOAD', 'feedback payload must start with "b64:" or be a JSON object')
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(jsonText)
  } catch {
    throw new FeedbackError('INVALID_FEEDBACK_PAYLOAD', 'feedback payload is not valid JSON')
  }
  return parseFeedbackInput(parsed)
}

/** Receipt returned by every channel after the configured action succeeds. */
export interface FeedbackReceiptBase {
  ok: true
  id: string
  createdAt: string
  channel: FeedbackChannel
  status: FeedbackStatus
  message: string
}

export interface LocalFeedbackReceipt extends FeedbackReceiptBase {
  channel: 'local'
  status: 'saved'
  path: string
}

export interface WebhookFeedbackReceipt extends FeedbackReceiptBase {
  channel: 'webhook'
  status: 'submitted'
  statusCode: number
}

export interface GithubFeedbackReceipt extends FeedbackReceiptBase {
  channel: 'github'
  status: 'ready'
  url: string
}

/**
 * Receipt of a custom channel adapter (registered through
 * `FeedbackServiceOptions.channels`). Built-in receipts carry their own
 * channel-specific fields; adapter receipts use the optional ones.
 */
export interface AdapterFeedbackReceipt extends FeedbackReceiptBase {
  path?: string
  url?: string
  statusCode?: number
}

export type FeedbackReceipt =
  | LocalFeedbackReceipt
  | WebhookFeedbackReceipt
  | GithubFeedbackReceipt
  | AdapterFeedbackReceipt

/** Build the pre-filled GitHub "new issue" URL for a validated submission. */
export function buildGithubIssueUrl(
  submission: FeedbackSubmission,
  config: Pick<ResolvedFeedbackConfig, 'repository' | 'labels'>,
): string {
  // This helper is exported, so do not rely solely on resolveFeedbackConfig()
  // having validated a repository before calling it directly.
  if (!isValidRepository(config.repository)) {
    throw new FeedbackError('INVALID_FEEDBACK_CONFIG', 'feedback.repository must look like "owner/repo"')
  }
  const [owner, repo] = config.repository.split('/')
  const url = new URL(`https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues/new`)
  const bodyLines = [
    submission.details,
    '',
    '---',
    `**Feedback ID:** ${submission.id}`,
    `**Category:** ${submission.category}`,
    `**Submitted from:** DSH · ${submission.plugin.name} ${submission.plugin.version}`,
    `**Created:** ${submission.createdAt}`,
  ]
  if (submission.contact !== undefined) bodyLines.push(`**Contact:** ${submission.contact}`)
  url.searchParams.set('title', `[${submission.category}] ${submission.title}`)
  url.searchParams.set('body', bodyLines.join('\n'))
  if (config.labels.length > 0) url.searchParams.set('labels', config.labels.join(','))

  const href = url.toString()
  if (href.length > FEEDBACK_LIMITS.githubUrlMax) {
    throw new FeedbackError(
      'FEEDBACK_URL_TOO_LONG',
      `feedback is too long for a prefilled GitHub URL (${href.length} characters; limit ${FEEDBACK_LIMITS.githubUrlMax}). Shorten it or configure local/webhook delivery.`,
    )
  }
  return href
}

/**
 * Human-readable receipt text. Local and webhook receipts never echo the
 * report body; a GitHub receipt necessarily includes the prefilled issue URL.
 */
export function formatFeedbackReceipt(receipt: FeedbackReceipt): string {
  const idPart = `id ${receipt.id}`
  switch (receipt.channel) {
    case 'local':
      return `Feedback saved (${idPart}).\nReceipt: ${(receipt as LocalFeedbackReceipt).path}`
    case 'webhook':
      return `Feedback delivered (${idPart}, HTTP ${(receipt as WebhookFeedbackReceipt).statusCode}).`
    case 'github':
      return `Feedback prepared (${idPart}). Open this prefilled GitHub issue to submit it:\n${(receipt as GithubFeedbackReceipt).url}`
    default:
      return `Feedback accepted (${idPart}, channel ${receipt.channel}, status ${receipt.status}).`
  }
}