import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { PLUGIN_NAME, PLUGIN_VERSION } from '../version.ts'
import {
  createDefaultChannelRegistry,
  type FeedbackChannelAdapter,
  type FeedbackChannelContext,
  type FeedbackChannelRegistry,
} from './channels.ts'
import {
  DEFAULT_FEEDBACK_CHANNEL,
  DEFAULT_FEEDBACK_DIRECTORY,
  DEFAULT_FEEDBACK_REPOSITORY,
  DEFAULT_FEEDBACK_TIMEOUT_MS,
  FEEDBACK_CHANNELS,
  FEEDBACK_LIMITS,
  FeedbackError,
  MAX_FEEDBACK_TIMEOUT_MS,
  MIN_FEEDBACK_TIMEOUT_MS,
  abortFromSignal,
  createAbortError,
  isPlainObject,
  isValidRepository,
  parseFeedbackInput,
  validateWebhookUrl,
  type FeedbackConfig,
  type FeedbackConfigResult,
  type FeedbackReceipt,
  type FeedbackSubmission,
  type ResolvedFeedbackConfig,
} from './model.ts'

export * from './model.ts'
export {
  WebhookChannelAdapter,
  createChannelIds,
  createDefaultChannelRegistry,
  createGithubChannelAdapter,
  createLocalChannelAdapter,
  type FeedbackChannelAdapter,
  type FeedbackChannelContext,
  type FeedbackChannelRegistry,
} from './channels.ts'

/**
 * Strictly validate the optional, nested `feedback` plugin config. Shape only;
 * `resolveFeedbackConfig` applies defaults and channel-specific requirements.
 * `channelIds` is the list of channel ids the owning registry accepts.
 */
export function parseFeedbackConfig(
  value: unknown,
  channelIds: readonly string[] = FEEDBACK_CHANNELS,
): FeedbackConfigResult {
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
    if (typeof rawChannel !== 'string' || !channelIds.includes(rawChannel)) {
      issues.push(`feedback.channel must be one of: ${channelIds.join(', ')}`)
    } else {
      parsed.channel = rawChannel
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

/**
 * Resolve feedback config defaults and enforce channel-specific requirements.
 * Channel adapters contribute their own `validateConfig` checks.
 */
export function resolveFeedbackConfig(
  config: FeedbackConfig = {},
  env: NodeJS.ProcessEnv = process.env,
  home: string = homedir(),
  channels: Pick<FeedbackChannelRegistry, 'get' | 'ids'> = createDefaultChannelRegistry(),
): ResolvedFeedbackConfig {
  const parsed = parseFeedbackConfig(config, channels.ids())
  if (!parsed.ok) {
    throw new FeedbackError('INVALID_FEEDBACK_CONFIG', `invalid feedback config: ${parsed.issues.join('; ')}`)
  }
  const value = parsed.value
  const channel = value.channel ?? DEFAULT_FEEDBACK_CHANNEL
  const directory = resolve(process.cwd(), expandHomeDirectory(value.directory ?? DEFAULT_FEEDBACK_DIRECTORY, home))
  const resolved: ResolvedFeedbackConfig = {
    channel,
    directory,
    ...(value.endpoint === undefined ? {} : { endpoint: value.endpoint }),
    ...(value.tokenEnv === undefined ? {} : { tokenEnv: value.tokenEnv }),
    repository: value.repository ?? DEFAULT_FEEDBACK_REPOSITORY,
    labels: value.labels ?? [],
    timeoutMs: value.timeoutMs ?? DEFAULT_FEEDBACK_TIMEOUT_MS,
  }
  channels.get(channel)?.validateConfig?.(resolved, env)
  return resolved
}

export interface FeedbackServiceOptions {
  env?: NodeJS.ProcessEnv
  fetch?: typeof globalThis.fetch
  now?: () => Date
  idFactory?: () => string
  homeDir?: string
  /** Extra delivery channels, appended to the built-ins (local, webhook, github). */
  channels?: readonly FeedbackChannelAdapter[]
}

/**
 * Single implementation of feedback validation and delivery shared by the UI
 * slash command and the agent tool. Defaults to a prefilled GitHub issue handoff
 * (no token or network call needed), and also supports a bounded webhook POST
 * and a real local inbox file. Channel delivery itself is delegated to the
 * pluggable adapters registered in `channels`.
 */
export class FeedbackService {
  readonly config: ResolvedFeedbackConfig
  readonly channels: FeedbackChannelRegistry
  private readonly env: NodeJS.ProcessEnv
  private readonly fetchImpl: typeof globalThis.fetch | undefined
  private readonly now: () => Date
  private readonly idFactory: () => string
  private disposed = false

  constructor(config: FeedbackConfig = {}, options: FeedbackServiceOptions = {}) {
    this.env = options.env ?? process.env
    // Capture the current fetch implementation; local and GitHub channels never
    // require it, so runtimes without global fetch still support those channels.
    this.fetchImpl = options.fetch ?? globalThis.fetch
    this.now = options.now ?? (() => new Date())
    this.idFactory = options.idFactory ?? randomUUID
    this.channels = createDefaultChannelRegistry(options.channels ?? [])
    this.config = resolveFeedbackConfig(config, this.env, options.homeDir ?? homedir(), this.channels)
  }

  /** Number of in-flight channel deliveries currently owned by this service. */
  get activeRequestCount(): number {
    let total = 0
    for (const adapter of this.channels.list()) total += adapter.pendingCount?.() ?? 0
    return total
  }

  /**
   * Abort every in-flight delivery. Called by the plugin bundle disposer so
   * disable/uninstall does not leave network work running in the background.
   */
  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    for (const adapter of this.channels.list()) adapter.dispose?.()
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
    const adapter = this.channels.get(this.config.channel)
    if (adapter === undefined) {
      throw new FeedbackError('INVALID_FEEDBACK_CONFIG', `feedback channel "${this.config.channel}" is not registered`)
    }
    const context: FeedbackChannelContext = {
      config: this.config,
      env: this.env,
      fetch: this.fetchImpl,
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    }
    return await adapter.deliver(submission, context)
  }
}