/**
 * SciData wallpaper / video resource layer — shared contract (0.3.28).
 *
 * This module is deliberately standalone: it knows nothing about cleaning
 * rules, audit snapshots, charts or derived results. Keeping the media
 * contract/types in their own layer means future panel upgrades cannot
 * accidentally change how the wallpaper clips are described, verified or
 * cached.
 */
export type MediaPhase = 'idle' | 'checking' | 'downloading' | 'verifying' | 'ready' | 'offline' | 'error'

export interface MediaAsset {
  readonly name: string
  readonly bytes: number
  readonly sha256: string
  readonly url: string
  readonly fallbackUrls?: readonly string[]
}

export interface MediaManifest {
  readonly schema: 'scidata-wallpaper-media/v1'
  readonly version: string
  readonly releaseTag?: string
  readonly repository?: string
  readonly totalBytes: number
  readonly items: readonly MediaAsset[]
}

export interface MediaItemStatus {
  readonly name: string
  readonly bytes: number
  readonly verified: boolean
  readonly partialBytes: number
  readonly streaming?: boolean
}

export interface MediaStatus {
  readonly schema: 'scidata-wallpaper-status/v1'
  readonly version: string
  readonly phase: MediaPhase
  readonly ready: boolean
  readonly cacheHit: boolean
  readonly count: number
  readonly totalCount: number
  readonly readyCount: number
  readonly downloadedBytes: number
  readonly totalBytes: number
  readonly percent: number
  readonly current: string | null
  readonly error: string | null
  readonly errorCode: 'offline' | 'download-failed' | 'integrity-failed' | 'unavailable' | null
  readonly offline: boolean
  readonly retryable: boolean
  readonly source: 'cache' | 'download' | 'none' | 'legacy'
  readonly cacheHitFiles: number
  /** 0.3.32: the primary clip is being served from its growing .partial file while downloading. */
  readonly streaming: boolean
  readonly streamingName: string | null
  readonly updatedAt: string
  readonly items: readonly MediaItemStatus[]
  /** 0.3.34: transfer diagnostics for the background Range chunk downloader (never shown as sizes in the UI). */
  readonly rangeSupported?: boolean | null
  readonly downloadMode?: 'parallel-range' | 'single-stream' | 'cache' | 'none'
  readonly concurrency?: number
  readonly chunkSizeBytes?: number
  /** 0.3.35: background retry scheduler is active for the remaining clips (silent self-heal). */
  readonly retrying?: boolean
  /** 0.3.35: clips not yet promoted to the verified cache. */
  readonly pendingCount?: number
}

export const MEDIA_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*\.mp4$/

export function isMediaManifest(value: unknown): value is MediaManifest {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const rec = value as Record<string, unknown>
  if (rec.schema !== 'scidata-wallpaper-media/v1') return false
  if (typeof rec.version !== 'string' || rec.version.trim() === '') return false
  if (!Array.isArray(rec.items) || rec.items.length === 0) return false
  for (const raw of rec.items) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false
    const item = raw as Record<string, unknown>
    if (typeof item.name !== 'string' || !MEDIA_NAME_RE.test(item.name)) return false
    if (typeof item.bytes !== 'number' || !Number.isFinite(item.bytes) || item.bytes <= 0) return false
    if (typeof item.sha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(item.sha256)) return false
    if (typeof item.url !== 'string' || !/^https?:\/\//i.test(item.url)) return false
    if (item.fallbackUrls !== undefined) {
      if (!Array.isArray(item.fallbackUrls) || item.fallbackUrls.some((url) => typeof url !== 'string' || !/^https?:\/\//i.test(url))) return false
    }
  }
  return true
}

export function normalizeMediaManifest(value: unknown): MediaManifest | null {
  if (!isMediaManifest(value)) return null
  const rec = value as unknown as Record<string, unknown>
  const items = (rec.items as MediaAsset[]).map((item) => ({
    name: item.name,
    bytes: Math.trunc(item.bytes),
    sha256: item.sha256.toLowerCase(),
    url: item.url,
    ...(item.fallbackUrls && item.fallbackUrls.length > 0 ? { fallbackUrls: [...item.fallbackUrls] } : {}),
  }))
  const totalBytes = items.reduce((sum, item) => sum + item.bytes, 0)
  return {
    schema: 'scidata-wallpaper-media/v1',
    version: String(rec.version),
    ...(typeof rec.releaseTag === 'string' && rec.releaseTag ? { releaseTag: rec.releaseTag } : {}),
    ...(typeof rec.repository === 'string' && rec.repository ? { repository: rec.repository } : {}),
    totalBytes,
    items,
  }
}

export function isNetworkFailure(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const rec = error as { name?: unknown; code?: unknown; message?: unknown; cause?: unknown }
  const name = typeof rec.name === 'string' ? rec.name : ''
  const code = typeof rec.code === 'string' ? rec.code : ''
  const message = typeof rec.message === 'string' ? rec.message : ''
  const cause = rec.cause && typeof rec.cause === 'object' ? rec.cause as { code?: unknown; message?: unknown } : null
  const causeCode = cause && typeof cause.code === 'string' ? cause.code : ''
  if (['AbortError', 'TimeoutError', 'TypeError'].includes(name)) return true
  if (/^(ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH|EPIPE|UND_ERR_)/i.test(code)) return true
  if (/^(ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH|EPIPE|UND_ERR_)/i.test(causeCode)) return true
  return /fetch failed|network|socket|timed? ?out|connect/i.test(message)
}