import { randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { TextDecoder } from 'node:util'
import { PLUGIN_NAME, PLUGIN_VERSION, REPOSITORY_SLUG } from '../version.ts'

/** Feedback categories accepted from the UI, slash command, and agent tool. */
export const FEEDBACK_CATEGORIES = ['bug', 'idea', 'question', 'other'] as const
export type FeedbackCategory = (typeof FEEDBACK_CATEGORIES)[number]

/**
 * Delivery channels. `github` is the default: it prefills a real GitHub new-issue URL
 * (no token or network call needed) that the client opens in a browser tab. `local`
 * persists an inbox file; `webhook` POSTs to a configured endpoint.
 */
export const FEEDBACK_CHANNELS = ['local', 'webhook', 'github'] as const
export type FeedbackChannel = (typeof FEEDBACK_CHANNELS)[number]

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
export class FeedbackError extends Error {
  readonly code: FeedbackErrorCode
  readonly statusCode?: number

  constructor(
    code: FeedbackErrorCode,
    message: string,
    options: { cause?: unknown; statusCode?: number } = {},
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause })
    this.name = 'FeedbackError'
    this.code = code
    this.statusCode = options.statusCode
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function errorMessage(error: unknown): string {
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

function abortFromSignal(signal: AbortSignal): Error {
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

function validateWebhookUrl(raw: string): string | undefined {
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

function isValidRepository(value: string): boolean {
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

function redactSecrets(text: string, secrets: readonly string[]): string {
  let redacted = text
  for (const secret of secrets) {
    if (secret === '') continue
    redacted = redacted.split(secret).join('[redacted]')
    const encoded = encodeURIComponent(secret)
    if (encoded !== secret) redacted = redacted.split(encoded).join('[redacted]')
  }
  return redacted
}

/**
 * Strictly validate the optional, nested `feedback` plugin config. Shape only;
 * `resolveFeedbackConfig` applies defaults and channel-specific requirements.
 */
export function parseFeedbackConfig(value: unknown): FeedbackConfigResult {
  if (value === undefined) return { ok: true, value: {} }
  if (!isPlainObject(value)) return { ok: false, issues: ['feedback must be an object'] }

  const allowed = new Set([
    'channel',
    'directory',
    'endpoint',
    'tokenEnv',
    'repository',
    'labels',
    'timeoutMs',
  ])
  const issues: string[] = []
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) issues.push(`unknown feedback config key "${key}" (allowed: ${[...allowed].join(', ')})`)
  }
  const parsed: FeedbackConfig = {}

  const rawChannel = value.channel
  if (rawChannel !== undefined) {
    if (typeof rawChannel !== 'string' || !(FEEDBACK_CHANNELS as readonly string[]).includes(rawChannel)) {
      issues.push(`feedback.channel must be one of: ${FEEDBACK_CHANNELS.join(', ')}`)
    } else {
      parsed.channel = rawChannel as FeedbackChannel
    }
  }

  for (const key of ['directory', 'endpoint', 'tokenEnv', 'repository'] as const) {
    const raw = value[key]
    if (raw === undefined) continue
    if (typeof raw !== 'string' || raw.trim() === '') {
      issues.push(`feedback.${key} must be a non-empty string`)
      continue
    }
    const normalized = raw.trim()
    if (key === 'endpoint') {
      const issue = validateWebhookUrl(normalized)
      if (issue !== undefined) issues.push(issue)
      else parsed.endpoint = normalized
    } else if (key === 'tokenEnv') {
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(normalized)) {
        issues.push('feedback.tokenEnv must be an environment variable name (letters, digits, underscore; not starting with a digit)')
      } else {
        parsed.tokenEnv = normalized
      }
    } else if (key === 'repository') {
      if (!isValidRepository(normalized)) {
        issues.push('feedback.repository must look like "owner/repo"')
      } else {
        parsed.repository = normalized
      }
    } else {
      parsed.directory = normalized
    }
  }

  const rawLabels = value.labels
  if (rawLabels !== undefined) {
    if (!Array.isArray(rawLabels)) {
      issues.push('feedback.labels must be an array of non-empty strings')
    } else if (rawLabels.length > FEEDBACK_LIMITS.labelsMax) {
      issues.push(`feedback.labels supports at most ${FEEDBACK_LIMITS.labelsMax} labels`)
    } else {
      const labels: string[] = []
      let labelsValid = true
      for (const raw of rawLabels) {
        if (typeof raw !== 'string') {
          issues.push('feedback.labels entries must be strings')
          labelsValid = false
          continue
        }
        const label = raw.trim()
        if (label === '' || label.length > FEEDBACK_LIMITS.labelMax || /[,\r\n\u0000-\u001F\u007F]/.test(label)) {
          issues.push(`feedback.labels entries must be 1-${FEEDBACK_LIMITS.labelMax} characters without commas or control characters`)
          labelsValid = false
        } else {
          labels.push(label)
        }
      }
      if (labelsValid) parsed.labels = labels
    }
  }

  const rawTimeout = value.timeoutMs
  if (rawTimeout !== undefined) {
    if (typeof rawTimeout !== 'number' || !Number.isInteger(rawTimeout)
      || rawTimeout < MIN_FEEDBACK_TIMEOUT_MS || rawTimeout > MAX_FEEDBACK_TIMEOUT_MS) {
      issues.push(`feedback.timeoutMs must be an integer between ${MIN_FEEDBACK_TIMEOUT_MS} and ${MAX_FEEDBACK_TIMEOUT_MS}`)
    } else {
      parsed.timeoutMs = rawTimeout
    }
  }

  return issues.length > 0 ? { ok: false, issues } : { ok: true, value: parsed }
}

function expandHomeDirectory(directory: string, home: string): string {
  if (directory === '~') return home
  if (directory.startsWith('~/') || directory.startsWith('~\\')) return join(home, directory.slice(2))
  return directory
}

/** Resolve feedback config defaults and enforce channel-specific requirements. */
export function resolveFeedbackConfig(
  config: FeedbackConfig = {},
  env: NodeJS.ProcessEnv = process.env,
  home: string = homedir(),
): ResolvedFeedbackConfig {
  const parsed = parseFeedbackConfig(config)
  if (!parsed.ok) {
    throw new FeedbackError('INVALID_FEEDBACK_CONFIG', `invalid feedback config: ${parsed.issues.join('; ')}`)
  }
  const value = parsed.value
  const channel = value.channel ?? DEFAULT_FEEDBACK_CHANNEL
  const directory = resolve(process.cwd(), expandHomeDirectory(value.directory ?? DEFAULT_FEEDBACK_DIRECTORY, home))
  if (channel === 'webhook') {
    if (value.endpoint === undefined) {
      throw new FeedbackError('INVALID_FEEDBACK_CONFIG', 'feedback.endpoint is required when feedback.channel is "webhook"')
    }
    if (value.tokenEnv !== undefined && (env[value.tokenEnv] ?? '').trim() === '') {
      throw new FeedbackError('INVALID_FEEDBACK_CONFIG', `feedback.tokenEnv "${value.tokenEnv}" is not set in the environment`)
    }
  }
  return {
    channel,
    directory,
    ...(value.endpoint === undefined ? {} : { endpoint: value.endpoint }),
    ...(value.tokenEnv === undefined ? {} : { tokenEnv: value.tokenEnv }),
    repository: value.repository ?? DEFAULT_FEEDBACK_REPOSITORY,
    labels: value.labels ?? [],
    timeoutMs: value.timeoutMs ?? DEFAULT_FEEDBACK_TIMEOUT_MS,
  }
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
interface FeedbackReceiptBase {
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

export type FeedbackReceipt = LocalFeedbackReceipt | WebhookFeedbackReceipt | GithubFeedbackReceipt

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
      return `Feedback saved (${idPart}).\nReceipt: ${receipt.path}`
    case 'webhook':
      return `Feedback delivered (${idPart}, HTTP ${receipt.statusCode}).`
    case 'github':
      return `Feedback prepared (${idPart}). Open this prefilled GitHub issue to submit it:\n${receipt.url}`
  }
}

async function readResponseExcerpt(response: Response, limit: number): Promise<string> {
  const body = response.body
  if (body === null) return ''
  const reader = body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (total < limit) {
      const { done, value } = await reader.read()
      if (done) break
      if (value === undefined) continue
      const take = Math.min(value.byteLength, limit - total)
      chunks.push(value.subarray(0, take))
      total += take
      if (take < value.byteLength) break
    }
  } catch {
    // An unreadable error body must never mask the HTTP failure.
  } finally {
    try {
      await reader.cancel()
    } catch {
      // The stream may already be closed.
    }
  }
  if (chunks.length === 0) return ''
  const joined = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    joined.set(chunk, offset)
    offset += chunk.byteLength
  }
  return new TextDecoder().decode(joined).replace(/[\u0000-\u001F\u007F-\u009F]+/g, ' ').replace(/\s+/g, ' ').trim()
}

export interface FeedbackServiceOptions {
  env?: NodeJS.ProcessEnv
  fetch?: typeof globalThis.fetch
  now?: () => Date
  idFactory?: () => string
  homeDir?: string
}

/**
 * Single implementation of feedback validation and delivery shared by the UI
 * slash command and the agent tool. Defaults to a prefilled GitHub issue handoff
 * (no token or network call needed), and also supports a bounded webhook POST
 * and a real local inbox file.
 */
export class FeedbackService {
  readonly config: ResolvedFeedbackConfig
  private readonly env: NodeJS.ProcessEnv
  private readonly fetchImpl: typeof globalThis.fetch | undefined
  private readonly now: () => Date
  private readonly idFactory: () => string
  private readonly activeRequests = new Set<AbortController>()
  private disposed = false

  constructor(config: FeedbackConfig = {}, options: FeedbackServiceOptions = {}) {
    this.env = options.env ?? process.env
    // Capture the current fetch implementation; local and GitHub channels never
    // require it, so runtimes without global fetch still support those channels.
    this.fetchImpl = options.fetch ?? globalThis.fetch
    this.now = options.now ?? (() => new Date())
    this.idFactory = options.idFactory ?? randomUUID
    this.config = resolveFeedbackConfig(config, this.env, options.homeDir ?? homedir())
  }

  /** Number of webhook requests currently owned by this service. */
  get activeRequestCount(): number {
    return this.activeRequests.size
  }

  /**
   * Abort every in-flight webhook request. Called by the plugin bundle disposer
   * so disable/uninstall does not leave network work running in the background.
   */
  dispose(): void {
    this.disposed = true
    for (const controller of this.activeRequests) controller.abort()
    this.activeRequests.clear()
  }

  /** Validate input and deliver it through the configured channel. */
  async submit(raw: unknown, options: { signal?: AbortSignal } = {}): Promise<FeedbackReceipt> {
    if (this.disposed) throw createAbortError('Feedback service was disposed')
    if (options.signal?.aborted) throw abortFromSignal(options.signal)
    const input = parseFeedbackInput(raw)
    const createdAt = this.now().toISOString()
    const id = this.idFactory()
    const submission: FeedbackSubmission = {
      id,
      createdAt,
      ...input,
      plugin: { name: PLUGIN_NAME, version: PLUGIN_VERSION },
    }
    switch (this.config.channel) {
      case 'local':
        return await this.submitLocal(submission)
      case 'webhook':
        return await this.submitWebhook(submission, options.signal)
      case 'github':
        return this.submitGithub(submission)
    }
  }

  private async submitLocal(submission: FeedbackSubmission): Promise<LocalFeedbackReceipt> {
    const fileName = `${submission.createdAt.replace(/[:.]/g, '-')}-${submission.id.replace(/[^A-Za-z0-9_-]/g, '_')}.json`
    const path = join(this.config.directory, fileName)
    try {
      await mkdir(this.config.directory, { recursive: true, mode: 0o700 })
      await writeFile(path, `${JSON.stringify(submission, null, 2)}\n`, { encoding: 'utf8', flag: 'wx', mode: 0o600 })
    } catch (error) {
      throw new FeedbackError(
        'FEEDBACK_STORAGE_FAILED',
        `could not save feedback to ${this.config.directory}: ${errorMessage(error)}. Check the directory permissions or configure feedback.directory.`,
        { cause: error },
      )
    }
    const base = {
      ok: true as const,
      id: submission.id,
      createdAt: submission.createdAt,
      channel: 'local' as const,
      status: 'saved' as const,
      path,
    }
    return { ...base, message: formatFeedbackReceipt({ ...base, message: '' }) }
  }

  private async submitWebhook(submission: FeedbackSubmission, signal?: AbortSignal): Promise<WebhookFeedbackReceipt> {
    const endpoint = this.config.endpoint
    if (endpoint === undefined) {
      throw new FeedbackError('INVALID_FEEDBACK_CONFIG', 'feedback.endpoint is required for webhook delivery')
    }
    if (typeof this.fetchImpl !== 'function') {
      throw new FeedbackError('INVALID_FEEDBACK_CONFIG', 'global fetch is unavailable; webhook feedback delivery requires Node.js 18+')
    }
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'Content-Type': 'application/json; charset=utf-8',
      'User-Agent': `${PLUGIN_NAME}/${PLUGIN_VERSION}`,
    }
    let token: string | undefined
    if (this.config.tokenEnv !== undefined) {
      token = (this.env[this.config.tokenEnv] ?? '').trim()
      if (token === '') {
        throw new FeedbackError('FEEDBACK_AUTH_MISSING', `feedback token environment variable "${this.config.tokenEnv}" is not set`)
      }
      // Fetch rejects header values containing CR/LF, tabs, spaces or non-ASCII
      // characters with an error that repeats the complete header value. Validate
      // first and never put the token itself in an error message or cause.
      if (!/^[\x21-\x7E]+$/.test(token)) {
        throw new FeedbackError(
          'FEEDBACK_AUTH_INVALID',
          `feedback token environment variable "${this.config.tokenEnv}" must contain only visible ASCII characters (no whitespace or control characters)`,
        )
      }
      headers.Authorization = `Bearer ${token}`
    }

    if (signal?.aborted) throw abortFromSignal(signal)
    const controller = new AbortController()
    this.activeRequests.add(controller)
    let timedOut = false
    const onAbort = (): void => controller.abort()
    signal?.addEventListener('abort', onAbort, { once: true })
    const timer = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, this.config.timeoutMs)
    timer.unref?.()

    try {
      const response = await this.fetchImpl(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify(submission),
        signal: controller.signal,
        redirect: 'error',
      })
      if (!response.ok) {
        const rawExcerpt = await readResponseExcerpt(response, FEEDBACK_LIMITS.responseExcerptBytes)
        const excerpt = redactSecrets(rawExcerpt, token === undefined ? [] : [token]).slice(0, 500)
        // A timeout or caller abort can land while we are draining an error
        // body; do not let it surface as an ordinary HTTP-level failure.
        if (this.disposed) throw createAbortError('Feedback service was disposed')
        if (timedOut) {
          throw new FeedbackError('FEEDBACK_TIMEOUT', `feedback webhook timed out after ${this.config.timeoutMs} ms`)
        }
        if (signal?.aborted) throw abortFromSignal(signal)
        const suffix = excerpt === '' ? '' : `: ${excerpt}`
        const statusText = redactSecrets(response.statusText, token === undefined ? [] : [token])
        throw new FeedbackError(
          'FEEDBACK_WEBHOOK_FAILED',
          `feedback webhook returned HTTP ${response.status}${statusText ? ` ${statusText}` : ''}${suffix}`,
          { statusCode: response.status },
        )
      }
      try {
        await response.body?.cancel()
      } catch {
        // Ignore failures while discarding a successful response body.
      }
      const base = {
        ok: true as const,
        id: submission.id,
        createdAt: submission.createdAt,
        channel: 'webhook' as const,
        status: 'submitted' as const,
        statusCode: response.status,
      }
      return { ...base, message: formatFeedbackReceipt({ ...base, message: '' }) }
    } catch (error) {
      if (error instanceof FeedbackError) throw error
      if (this.disposed) throw createAbortError('Feedback service was disposed')
      if (timedOut) {
        throw new FeedbackError('FEEDBACK_TIMEOUT', `feedback webhook timed out after ${this.config.timeoutMs} ms`)
      }
      if (signal?.aborted) throw abortFromSignal(signal)
      if (isAbortError(error)) {
        throw new FeedbackError('FEEDBACK_WEBHOOK_FAILED', 'feedback webhook request was aborted unexpectedly', { cause: error })
      }
      const detail = redactSecrets(errorMessage(error), token === undefined ? [] : [token])
      // A fetch error can include request headers. Keep a cause only when no
      // Authorization header was sent; otherwise expose the sanitized message.
      throw new FeedbackError(
        'FEEDBACK_WEBHOOK_FAILED',
        `could not reach feedback webhook: ${detail}`,
        token === undefined ? { cause: error } : {},
      )
    } finally {
      this.activeRequests.delete(controller)
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
    }
  }

  private submitGithub(submission: FeedbackSubmission): GithubFeedbackReceipt {
    const url = buildGithubIssueUrl(submission, this.config)
    const base = {
      ok: true as const,
      id: submission.id,
      createdAt: submission.createdAt,
      channel: 'github' as const,
      status: 'ready' as const,
      url,
    }
    return { ...base, message: formatFeedbackReceipt({ ...base, message: '' }) }
  }
}
