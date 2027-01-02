/**
 * Media download error normalization + retry/backoff/URL rotation helpers.
 *
 * Kept separate from cache.ts so error classification and fallback policy can
 * be unit-tested without filesystem/network mocks. Behavior is intentionally
 * identical to 0.3.35: AbortError/TimeoutError are retryable transfer
 * interruptions unless the underlying error is a genuine network failure.
 */
import type { MediaAsset } from './contract.ts'
import { isNetworkFailure } from './contract.ts'

export class RangeUnsupportedError extends Error {
  constructor(message = 'range unsupported') {
    super(message)
    this.name = 'RangeUnsupportedError'
  }
}

export class DownloadFailure extends Error {
  readonly network: boolean
  readonly code: 'offline' | 'download-failed' | 'integrity-failed'

  constructor(message: string, code: 'offline' | 'download-failed' | 'integrity-failed') {
    super(message)
    // Never name our own error "AbortError": a timeout/abort must not be
    // re-classified as a permanent network/offline failure that stops the
    // whole download queue or surfaces the stale dashboard-11.mp4 error.
    this.name = 'MediaDownloadError'
    this.code = code
    this.network = code === 'offline'
  }
}

export interface AssetFailureRecord {
  attempts: number
  nextRetryAt: number
  error: string
  code: 'offline' | 'download-failed' | 'integrity-failed'
}

export interface FailureNormalizeOptions {
  readonly timeout?: boolean
  readonly operation?: string
}

/** Normalize a fetch/stream failure into the three media error codes. */
export function normalizeDownloadFailure(
  asset: MediaAsset,
  error: unknown,
  options: FailureNormalizeOptions = {},
): DownloadFailure {
  if (error instanceof DownloadFailure) return error
  const message = error instanceof Error ? error.message : String(error)
  const name = error && typeof error === 'object' && 'name' in error
    ? String((error as { name?: unknown }).name ?? '')
    : ''
  if (options.timeout) {
    return new DownloadFailure(`下载超时：${asset.name}（${options.operation ?? '请求超时，将自动重试'}）`, 'download-failed')
  }
  if (name === 'AbortError' || name === 'TimeoutError' || /operation was aborted|\baborted\b/i.test(message)) {
    return new DownloadFailure(`下载中断：${asset.name}（${options.operation ?? '连接被中止，已保留进度并将自动重试'}）`, 'download-failed')
  }
  if (isNetworkFailure(error)) {
    const cause = error && typeof error === 'object' && 'cause' in error && error.cause && typeof error.cause === 'object'
      ? String((error.cause as { code?: unknown; message?: unknown }).code ?? (error.cause as { message?: unknown }).message ?? '')
      : ''
    const reason = cause && cause !== message ? `${message} / ${cause}` : message
    return new DownloadFailure(`断网或无法连接资源服务器：${asset.name}（${reason}）`, 'offline')
  }
  return new DownloadFailure(`下载失败：${asset.name}（${message}）`, 'download-failed')
}

/** Manifest URLs + configured mirror bases (deduplicated, order preserved). */
export function expandAssetUrls(
  asset: MediaAsset,
  mirrorBases: readonly string[],
  mirrorMode: 'supplement' | 'replace' = 'supplement',
): string[] {
  const urls: string[] = []
  const add = (value: string): void => {
    if (value && urls.indexOf(value) < 0) urls.push(value)
  }
  const addDefaults = (): void => {
    add(asset.url)
    for (const fallback of asset.fallbackUrls ?? []) add(fallback)
  }
  const addMirrors = (): void => {
    for (const base of mirrorBases) {
      const expanded = base.includes('{name}')
        ? base.split('{name}').join(encodeURIComponent(asset.name))
        : `${base.replace(/\/+$/, '')}/${encodeURIComponent(asset.name)}`
      add(expanded)
    }
  }
  if (mirrorMode === 'replace') {
    addMirrors()
    addDefaults()
  } else {
    addDefaults()
    addMirrors()
  }
  return urls.length > 0 ? urls : [asset.url]
}

/** Exponential backoff with ±20% jitter, capped at `maxMs`, minimum 1 ms. */
export function computeBackoffDelay(baseMs: number, attempt: number, maxMs: number): number {
  const exponential = baseMs * Math.pow(2, Math.max(0, Math.min(10, attempt - 1)))
  const capped = Math.max(1, Math.min(maxMs, exponential))
  return Math.max(1, Math.round(capped * (0.8 + Math.random() * 0.4)))
}
