/**
 * Media layer configuration defaults + environment adapters.
 *
 * Only pure configuration parsing lives here: cache directory layout and
 * download policy stay in cache.ts so the resource layer can be tested without
 * touching cleaning/audit/UI modules.
 */
import { readEnvList } from '../../core/config.ts'

export const CACHE_MANIFEST = '.manifest.json'
export const PARTIAL_STATE_SCHEMA = 'scidata-wallpaper-partial/v1'
export const DEFAULT_DOWNLOAD_CONCURRENCY = 4
export const DEFAULT_CHUNK_SIZE_BYTES = 4 * 1024 * 1024
export const MIN_CHUNK_SIZE_BYTES = 16 * 1024
export const DEFAULT_MAX_RETRY_DELAY_MS = 30 * 1000
export const DEFAULT_REQUEST_TIMEOUT_MS = 60_000
export const DEFAULT_IDLE_TIMEOUT_MS = 90_000

/** Keep only trimmed http(s) mirror bases, preserving order and dropping duplicates. */
export function normalizeMirrorBaseUrls(values: readonly (string | null | undefined)[] | undefined | null): string[] {
  const out: string[] = []
  for (const raw of values ?? []) {
    if (typeof raw !== 'string') continue
    const value = raw.trim()
    if (!/^https?:\/\//i.test(value) || out.includes(value)) continue
    out.push(value)
  }
  return out
}

/** Read configurable mirror/fallback bases from SCIDATA_MEDIA_MIRRORS / SCIDATA_MEDIA_MIRROR_BASES. */
export function mirrorBaseUrlsFromEnv(env: NodeJS.ProcessEnv = process.env): string[] {
  return normalizeMirrorBaseUrls(readEnvList(env, ['SCIDATA_MEDIA_MIRRORS', 'SCIDATA_MEDIA_MIRROR_BASES']))
}
