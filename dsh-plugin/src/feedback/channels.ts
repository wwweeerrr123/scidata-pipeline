import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { TextDecoder } from 'node:util'
import { Registry } from '../core/registry.ts'
import { PLUGIN_NAME, PLUGIN_VERSION } from '../version.ts'
import {
  FEEDBACK_CHANNELS,
  FEEDBACK_LIMITS,
  FeedbackError,
  abortFromSignal,
  buildGithubIssueUrl,
  createAbortError,
  errorMessage,
  formatFeedbackReceipt,
  isAbortError,
  type FeedbackReceipt,
  type FeedbackSubmission,
  type GithubFeedbackReceipt,
  type LocalFeedbackReceipt,
  type ResolvedFeedbackConfig,
  type WebhookFeedbackReceipt,
} from './model.ts'

/** Runtime context handed to a channel adapter on every delivery. */
export interface FeedbackChannelContext {
  readonly config: ResolvedFeedbackConfig
  readonly env: NodeJS.ProcessEnv
  readonly fetch: typeof globalThis.fetch | undefined
  readonly signal?: AbortSignal
}

/**
 * Pluggable feedback delivery channel. Register extra adapters through
 * `FeedbackServiceOptions.channels` (or `ScidataToolOptions.channels`); the
 * adapter id becomes a valid `feedback.channel` value.
 */
export interface FeedbackChannelAdapter {
  readonly id: string
  /** Channel-specific config requirements (checked by resolveFeedbackConfig). */
  validateConfig?(config: ResolvedFeedbackConfig, env: NodeJS.ProcessEnv): void
  deliver(submission: FeedbackSubmission, context: FeedbackChannelContext): FeedbackReceipt | Promise<FeedbackReceipt>
  /** In-flight deliver() count, surfaced as FeedbackService.activeRequestCount. */
  pendingCount?(): number
  /** Abort in-flight work; called when the feedback service is disposed. */
  dispose?(): void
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

/** `local`: persist the submission as one JSON inbox file. */
export function createLocalChannelAdapter(): FeedbackChannelAdapter {
  return {
    id: 'local',
    async deliver(submission, { config }) {
      const fileName = `${submission.createdAt.replace(/[:.]/g, '-')}-${submission.id.replace(/[^A-Za-z0-9_-]/g, '_')}.json`
      const path = join(config.directory, fileName)
      try {
        await mkdir(config.directory, { recursive: true, mode: 0o700 })
        await writeFile(path, `${JSON.stringify(submission, null, 2)}\n`, { encoding: 'utf8', flag: 'wx', mode: 0o600 })
      } catch (error) {
        throw new FeedbackError(
          'FEEDBACK_STORAGE_FAILED',
          `could not save feedback to ${config.directory}: ${errorMessage(error)}. Check the directory permissions or configure feedback.directory.`,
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
    },
  }
}

/** `github`: build a prefilled "new issue" URL; no token or network call. */
export function createGithubChannelAdapter(): FeedbackChannelAdapter {
  return {
    id: 'github',
    deliver(submission, { config }) {
      const url = buildGithubIssueUrl(submission, config)
      const base = {
        ok: true as const,
        id: submission.id,
        createdAt: submission.createdAt,
        channel: 'github' as const,
        status: 'ready' as const,
        url,
      }
      return { ...base, message: formatFeedbackReceipt({ ...base, message: '' }) }
    },
  }
}

/** `webhook`: bounded POST with optional bearer token from the environment. */
export class WebhookChannelAdapter implements FeedbackChannelAdapter {
  readonly id = 'webhook'
  private readonly activeRequests = new Set<AbortController>()
  private disposed = false

  validateConfig(config: ResolvedFeedbackConfig, env: NodeJS.ProcessEnv): void {
    if (config.endpoint === undefined) {
      throw new FeedbackError('INVALID_FEEDBACK_CONFIG', 'feedback.endpoint is required when feedback.channel is "webhook"')
    }
    if (config.tokenEnv !== undefined && (env[config.tokenEnv] ?? '').trim() === '') {
      throw new FeedbackError('INVALID_FEEDBACK_CONFIG', `feedback.tokenEnv "${config.tokenEnv}" is not set in the environment`)
    }
  }

  pendingCount(): number {
    return this.activeRequests.size
  }

  dispose(): void {
    this.disposed = true
    for (const controller of this.activeRequests) controller.abort()
    this.activeRequests.clear()
  }

  async deliver(
    submission: FeedbackSubmission,
    { config, env, fetch: fetchImpl, signal }: FeedbackChannelContext,
  ): Promise<WebhookFeedbackReceipt> {
    const endpoint = config.endpoint
    if (endpoint === undefined) {
      throw new FeedbackError('INVALID_FEEDBACK_CONFIG', 'feedback.endpoint is required for webhook delivery')
    }
    if (typeof fetchImpl !== 'function') {
      throw new FeedbackError('INVALID_FEEDBACK_CONFIG', 'global fetch is unavailable; webhook feedback delivery requires Node.js 18+')
    }
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'Content-Type': 'application/json; charset=utf-8',
      'User-Agent': `${PLUGIN_NAME}/${PLUGIN_VERSION}`,
    }
    let token: string | undefined
    if (config.tokenEnv !== undefined) {
      token = (env[config.tokenEnv] ?? '').trim()
      if (token === '') {
        throw new FeedbackError('FEEDBACK_AUTH_MISSING', `feedback token environment variable "${config.tokenEnv}" is not set`)
      }
      // Fetch rejects header values containing CR/LF, tabs, spaces or non-ASCII
      // characters with an error that repeats the complete header value. Validate
      // first and never put the token itself in an error message or cause.
      if (!/^[\x21-\x7E]+$/.test(token)) {
        throw new FeedbackError(
          'FEEDBACK_AUTH_INVALID',
          `feedback token environment variable "${config.tokenEnv}" must contain only visible ASCII characters (no whitespace or control characters)`,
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
    }, config.timeoutMs)
    timer.unref?.()

    try {
      const response = await fetchImpl(endpoint, {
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
          throw new FeedbackError('FEEDBACK_TIMEOUT', `feedback webhook timed out after ${config.timeoutMs} ms`)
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
        throw new FeedbackError('FEEDBACK_TIMEOUT', `feedback webhook timed out after ${config.timeoutMs} ms`)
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
}

/** Registry of feedback channels; ids are what `feedback.channel` accepts. */
export type FeedbackChannelRegistry = Registry<FeedbackChannelAdapter>

/** Validate extra channel ids and return built-ins + extras in order. */
export function createChannelIds(extra: readonly FeedbackChannelAdapter[] = []): string[] {
  const ids: string[] = [...FEEDBACK_CHANNELS]
  for (const channel of extra) {
    if (typeof channel.id !== 'string' || channel.id.trim() === '') {
      throw new FeedbackError('INVALID_FEEDBACK_CONFIG', 'feedback channel id must be a non-empty string')
    }
    if (ids.includes(channel.id)) {
      throw new FeedbackError('INVALID_FEEDBACK_CONFIG', `feedback channel "${channel.id}" is already registered`)
    }
    ids.push(channel.id)
  }
  return ids
}

/** Build the channel registry with the built-in adapters plus optional extras. */
export function createDefaultChannelRegistry(extra: readonly FeedbackChannelAdapter[] = []): FeedbackChannelRegistry {
  const extras = [...extra]
  createChannelIds(extras)
  const registry = new Registry<FeedbackChannelAdapter>('feedback channel')
  registry.register('local', createLocalChannelAdapter())
  registry.register('webhook', new WebhookChannelAdapter())
  registry.register('github', createGithubChannelAdapter())
  for (const adapter of extras) registry.register(adapter.id, adapter)
  return registry
}