/**
 * SciData wallpaper / video resource cache (0.3.32).
 *
 * Independent from cleaning, audit, charts and floating-panel UI code:
 *   - prioritises the primary clip (dashboard-01.mp4) and exposes it as soon
 *     as its first bytes arrive for HTTP Range / streaming loopback playback;
 *   - keeps downloading the remaining clips silently in the background;
 *   - resumes partial files through HTTP Range when possible;
 *   - verifies every clip's byte length and SHA-256 before promoting it to the
 *     permanent cache (the streaming primary clip is verified when complete);
 *   - keeps verified clips under `<stateDir>/media` for instant local playback;
 *   - reports structured progress / offline / retry state to the server.
 *
 * It only handles read-only media assets. No data file is ever modified.
 */
import {
  MEDIA_NAME_RE,
  normalizeMediaManifest,
  type MediaAsset,
  type MediaEntry,
  type MediaItemStatus,
  type MediaLayer,
  type MediaLayerOptions,
  type MediaManifest,
  type MediaMirrorMode,
  type MediaPhase,
  type MediaRuntimeSettings,
  type MediaStatus,
} from './contract.ts'
export type { MediaEntry, MediaLayer, MediaLayerOptions } from './contract.ts'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, open, readFile, readdir, rename, rm, stat, truncate, unlink, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { LegacyMediaLayer } from './legacy.ts'
import {
  CACHE_MANIFEST,
  DEFAULT_CHUNK_SIZE_BYTES,
  DEFAULT_DOWNLOAD_CONCURRENCY,
  DEFAULT_IDLE_TIMEOUT_MS,
  DEFAULT_MAX_RETRY_DELAY_MS,
  DEFAULT_REQUEST_TIMEOUT_MS,
  MIN_CHUNK_SIZE_BYTES,
  PARTIAL_STATE_SCHEMA,
  normalizeMirrorBaseUrls,
} from './config.ts'
import {
  DownloadFailure,
  RangeUnsupportedError,
  computeBackoffDelay,
  expandAssetUrls,
  normalizeDownloadFailure,
  type AssetFailureRecord,
  type FailureNormalizeOptions,
} from './failure.ts'
import { TokenBucketRateLimiter } from './rate-limit.ts'
import {
  MEDIA_CONCURRENCY_MAX,
  MEDIA_CONCURRENCY_MIN,
  MEDIA_RATE_LIMIT_MAX_KBPS,
} from './settings.ts'
import {
  PartialProgress,
  cancelResponse,
  metadataMap,
  parseContentRange,
  safeStatSize,
  sessionTimestamp,
  sha256File,
  sha256FileRange,
  sha256HandleRange,
  writeJsonAtomic,
  type CacheMetadata,
  type PartialStateFile,
  type PartialStateRecord,
} from './partial.ts'

class ManagedMediaLayer implements MediaLayer {
  readonly managed = true
  readonly settingsCapable = true
  readonly cacheDir: string
  private readonly manifest: MediaManifest
  private readonly fetchImpl: typeof fetch
  private readonly maxAttempts: number
  private readonly retryDelayMs: number
  private readonly assetRetryBaseMs: number
  private readonly maxRetryDelayMs: number
  private readonly requestTimeoutMs: number
  private readonly idleTimeoutMs: number
  private readonly now: () => number
  private configuredConcurrency: number
  private readonly configuredChunkSizeBytes: number
  private downloadConcurrency: number
  private chunkSizeBytes: number
  private mirrorBases: string[]
  private mirrorMode: MediaMirrorMode
  private rateLimitKBps: number
  private readonly rateLimiter: TokenBucketRateLimiter
  private paused: boolean
  /** 0.3.39: after an explicit cache clear, pollers must not immediately refill it. */
  private clearedHold = false

  private initPromise: Promise<void> | null = null
  private runPromise: Promise<void> | null = null
  private retryTimer: ReturnType<typeof setTimeout> | null = null
  private controller: AbortController | null = null
  private readonly activeControllers = new Set<AbortController>()
  private readonly assetFailures = new Map<string, AssetFailureRecord>()
  private disposed = false
  /** Bumped by clearCache() so stale aborted runs cannot schedule retries or restore state. */
  private generation = 0

  private verified = new Map<string, MediaEntry>()
  private partialBytes = new Map<string, number>()
  private progressByAsset = new Map<string, PartialProgress>()
  private progressWrites = new Map<string, Promise<void>>()
  private dataWaiters = new Map<string, Set<() => void>>()
  private phase: MediaPhase = 'idle'
  private current: string | null = null
  private error: string | null = null
  private errorCode: MediaStatus['errorCode'] = null
  private cacheHit = false
  private source: MediaStatus['source'] = 'none'
  private attempts = 0
  private updatedAt = ''
  private rangeSupported: boolean | null = null
  private downloadMode: MediaStatus['downloadMode'] = 'none'

  constructor(manifest: MediaManifest, options: MediaLayerOptions) {
    this.manifest = manifest
    this.cacheDir = options.cacheDir || join(process.cwd(), 'scidata-media-cache')
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch
    this.maxAttempts = Math.max(1, Math.trunc(options.maxAttempts ?? 4))
    this.retryDelayMs = Math.max(0, Math.trunc(options.retryDelayMs ?? 450))
    this.assetRetryBaseMs = Math.max(1, Math.trunc(
      options.assetRetryBaseMs
        ?? (this.retryDelayMs < 100 ? this.retryDelayMs * 4 : Math.max(1000, this.retryDelayMs * 2)),
    ))
    this.maxRetryDelayMs = Math.max(this.assetRetryBaseMs, Math.trunc(options.maxRetryDelayMs ?? DEFAULT_MAX_RETRY_DELAY_MS))
    // 0.3.35: larger response-header timeout for slow GitHub release/raw
    // redirects; idle transfers still abort after 90s without bytes and then
    // self-heal silently with exponential backoff + resume.
    this.requestTimeoutMs = Math.max(25, Math.trunc(options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS))
    this.idleTimeoutMs = Math.max(25, Math.trunc(options.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS))
    this.now = options.now ?? (() => Date.now())
    const concurrency = Math.max(
      MEDIA_CONCURRENCY_MIN,
      Math.min(MEDIA_CONCURRENCY_MAX, Math.trunc(options.downloadConcurrency ?? DEFAULT_DOWNLOAD_CONCURRENCY)),
    )
    const chunkSize = Math.max(1024, Math.trunc(options.chunkSizeBytes ?? DEFAULT_CHUNK_SIZE_BYTES))
    this.configuredConcurrency = concurrency
    this.configuredChunkSizeBytes = chunkSize
    this.downloadConcurrency = concurrency
    this.chunkSizeBytes = chunkSize
    this.mirrorBases = normalizeMirrorBaseUrls(options.mirrorBaseUrls)
    this.mirrorMode = options.mirrorMode === 'replace' ? 'replace' : 'supplement'
    const rate = typeof options.rateLimitKBps === 'number' && Number.isFinite(options.rateLimitKBps)
      ? Math.max(0, Math.min(MEDIA_RATE_LIMIT_MAX_KBPS, Math.round(options.rateLimitKBps)))
      : 0
    this.rateLimitKBps = rate
    this.rateLimiter = new TokenBucketRateLimiter(rate * 1024, options.rateLimiterClock)
    this.paused = options.backgroundPaused === true
    this.updatedAt = sessionTimestamp(this.now)
  }

  private urlsForAsset(asset: MediaAsset): string[] {
    return expandAssetUrls(asset, this.mirrorBases, this.mirrorMode)
  }

  /** Apply a rate-limit delay for transferred bytes (0 requires no wait). */
  private async throttle(bytes: number, signal?: AbortSignal): Promise<void> {
    if (this.rateLimitKBps <= 0 || bytes <= 0) return
    await this.rateLimiter.acquire(bytes, signal)
  }

  private hasUsablePlayable(): boolean {
    if (this.verified.size > 0) return true
    const primary = this.streamableName()
    return Boolean(primary && (this.partialBytes.get(primary) ?? 0) > 0)
  }

  private backoffDelay(baseMs: number, attempt: number, maxMs: number): number {
    return computeBackoffDelay(baseMs, attempt, maxMs)
  }

  private waitMs(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, Math.max(1, ms))
      timer.unref?.()
    })
  }

  /** While a no-playable failure state is retried silently, switch to active once usable bytes exist. */
  private markProgressActive(assetName: string): void {
    if (this.phase === 'downloading' || this.phase === 'verifying') return
    if (!this.hasUsablePlayable()) return
    this.phase = 'downloading'
    this.error = null
    this.errorCode = null
    this.current = assetName
    this.updatedAt = sessionTimestamp(this.now)
  }

  private cancelRetryTimer(): void {
    if (this.retryTimer) {
      clearTimeout(this.retryTimer)
      this.retryTimer = null
    }
  }

  private normalizeFailure(
    asset: MediaAsset,
    error: unknown,
    options: FailureNormalizeOptions = {},
  ): DownloadFailure {
    return normalizeDownloadFailure(asset, error, options)
  }

  private filePath(name: string): string {
    return join(this.cacheDir, name)
  }

  private partialPath(name: string): string {
    return join(this.cacheDir, `.${name}.partial`)
  }

  private partialStatePath(name: string): string {
    return join(this.cacheDir, `.${name}.partial.json`)
  }

  private async clearPartialArtifacts(asset: MediaAsset): Promise<void> {
    await this.flushProgressWrites(asset.name)
    await rm(this.partialPath(asset.name), { force: true }).catch(() => {})
    await rm(this.partialStatePath(asset.name), { force: true }).catch(() => {})
    this.partialBytes.delete(asset.name)
    this.progressByAsset.delete(asset.name)
  }

  private async flushProgressWrites(name: string): Promise<void> {
    const pending = this.progressWrites.get(name)
    if (pending) await pending.catch(() => {})
  }

  private persistProgress(asset: MediaAsset, progress: PartialProgress): Promise<void> {
    const snapshot = {
      schema: PARTIAL_STATE_SCHEMA,
      name: asset.name,
      bytes: asset.bytes,
      sha256: asset.sha256,
      chunkSize: progress.chunkSize,
      updatedAt: sessionTimestamp(this.now),
      completed: [...progress.completed.entries()]
        .sort((a, b) => a[0] - b[0])
        .map(([index, sha256]) => ({ index, bytes: progress.chunkLength(index), sha256 })),
    }
    const previous = this.progressWrites.get(asset.name) ?? Promise.resolve()
    const next = previous.catch(() => {}).then(async () => {
      await writeJsonAtomic(this.partialStatePath(asset.name), snapshot)
    }).catch(() => {})
    this.progressWrites.set(asset.name, next)
    return next
  }

  /**
   * 0.3.34: rebuild per-clip chunk progress from the `.partial` file + sidecar.
   * Completed chunks are re-hashed against their recorded SHA-256; a bad chunk
   * is discarded and re-fetched. Legacy sequential `.partial` files (0.3.32/
   * 0.3.33) are upgraded in-place: fully covered chunks are kept and the
   * frontier chunk resumes from its already-written prefix.
   */
  private async loadProgressFor(asset: MediaAsset): Promise<PartialProgress> {
    const partialPath = this.partialPath(asset.name)
    const statePath = this.partialStatePath(asset.name)
    const fileSize = await safeStatSize(partialPath)
    if (fileSize <= 0) {
      if (fileSize === 0) await unlink(partialPath).catch(() => {})
      await unlink(statePath).catch(() => {})
      return new PartialProgress(asset, this.chunkSizeBytes)
    }
    if (fileSize > asset.bytes) {
      await rm(partialPath, { force: true }).catch(() => {})
      await rm(statePath, { force: true }).catch(() => {})
      return new PartialProgress(asset, this.chunkSizeBytes)
    }
    let parsed: PartialStateFile | null = null
    try {
      const raw: unknown = JSON.parse((await readFile(statePath, 'utf8')).replace(/^\uFEFF/, ''))
      if (raw && typeof raw === 'object' && !Array.isArray(raw)) parsed = raw as PartialStateFile
    } catch { /* no sidecar */ }
    if (
      parsed
      && parsed.schema === PARTIAL_STATE_SCHEMA
      && parsed.name === asset.name
      && parsed.bytes === asset.bytes
      && String(parsed.sha256 ?? '').toLowerCase() === asset.sha256
      && typeof parsed.chunkSize === 'number'
      && Number.isFinite(parsed.chunkSize)
      && parsed.chunkSize > 0
      && Array.isArray(parsed.completed)
    ) {
      const progress = new PartialProgress(asset, parsed.chunkSize)
      for (const rawRecord of parsed.completed as PartialStateRecord[]) {
        if (!rawRecord || typeof rawRecord !== 'object') continue
        const index = typeof rawRecord.index === 'number' ? Math.trunc(rawRecord.index) : -1
        if (index < 0 || index >= progress.chunkCount) continue
        const length = progress.chunkLength(index)
        if (rawRecord.bytes !== length) continue
        const recorded = typeof rawRecord.sha256 === 'string' ? rawRecord.sha256.toLowerCase() : ''
        if (!/^[a-f0-9]{64}$/.test(recorded)) continue
        const end = progress.chunkEnd(index)
        if (fileSize < end + 1) continue
        const actual = await sha256FileRange(partialPath, progress.chunkStart(index), length).catch(() => '')
        if (actual === recorded) progress.completed.set(index, recorded)
      }
      return progress
    }
    // Legacy sequential partial: contiguous prefix with no chunk sidecar.
    const progress = new PartialProgress(asset, this.chunkSizeBytes)
    const prefix = Math.min(fileSize, asset.bytes)
    const fullChunks = Math.min(progress.chunkCount, Math.floor(prefix / progress.chunkSize))
    for (let index = 0; index < fullChunks; index += 1) {
      const length = progress.chunkLength(index)
      if (length <= 0) continue
      const hash = await sha256FileRange(partialPath, progress.chunkStart(index), length).catch(() => '')
      if (hash) progress.completed.set(index, hash)
    }
    if (fullChunks < progress.chunkCount) {
      const remainder = prefix - progress.chunkStart(fullChunks)
      if (remainder > 0) progress.active.set(fullChunks, Math.min(progress.chunkLength(fullChunks), remainder))
    }
    return progress
  }

  private streamableName(): string | null {
    return this.manifest.items[0]?.name ?? null
  }

  private isActivePhase(): boolean {
    return this.phase === 'checking' || this.phase === 'downloading' || this.phase === 'verifying'
  }

  private canStreamPrimary(): boolean {
    const name = this.streamableName()
    if (!name || this.verified.has(name) || this.disposed) return false
    return this.isActivePhase()
  }

  private streamEntry(asset: MediaAsset): MediaEntry {
    return {
      name: asset.name,
      path: this.partialPath(asset.name),
      bytes: asset.bytes,
      sha256: asset.sha256,
      streaming: true,
    }
  }

  private notifyData(name: string): void {
    const set = this.dataWaiters.get(name)
    if (!set || set.size === 0) return
    this.dataWaiters.delete(name)
    for (const wake of [...set]) {
      try { wake() } catch { /* waiter already settled */ }
    }
  }

  private notifyAll(): void {
    for (const name of [...this.dataWaiters.keys()]) this.notifyData(name)
  }

  private waitForProgress(name: string, position: number, signal?: AbortSignal): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      let done = false
      let timer: ReturnType<typeof setTimeout> | null = null
      const set = this.dataWaiters.get(name) ?? new Set<() => void>()
      const cleanup = (): void => {
        if (timer) clearTimeout(timer)
        set.delete(wake)
        if (set.size === 0) this.dataWaiters.delete(name)
        if (signal) signal.removeEventListener('abort', onAbort)
      }
      const finish = (woke: boolean): void => {
        if (done) return
        done = true
        cleanup()
        resolve(woke)
      }
      const wake = (): void => { finish(true) }
      const onAbort = (): void => { finish(false) }
      if (this.verified.has(name) || (this.partialBytes.get(name) ?? 0) > position) {
        resolve(true)
        return
      }
      if (signal) {
        if (signal.aborted) { resolve(false); return }
        signal.addEventListener('abort', onAbort, { once: true })
      }
      set.add(wake)
      this.dataWaiters.set(name, set)
      // Periodic re-check covers state transitions that do not write bytes.
      timer = setTimeout(() => { finish(false) }, 1200)
    })
  }

  private metadataPath(): string {
    return join(this.cacheDir, CACHE_MANIFEST)
  }

  private async init(): Promise<void> {
    if (!this.initPromise) this.initPromise = this.initInternal()
    await this.initPromise
  }

  private async initInternal(): Promise<void> {
    await mkdir(this.cacheDir, { recursive: true })
    let cacheHitFiles = 0
    for (const asset of this.manifest.items) {
      const path = this.filePath(asset.name)
      const size = await safeStatSize(path)
      if (size <= 0) {
        if (size === 0) await unlink(path).catch(() => {})
        const progress = await this.loadProgressFor(asset)
        this.progressByAsset.set(asset.name, progress)
        this.partialBytes.set(asset.name, progress.contiguous())
        continue
      }
      if (size === asset.bytes) {
        // Always verify the actual cached bytes against the manifest SHA-256:
        // size alone can never prove integrity (same-size corruption would
        // otherwise be served to the panel). ~72 MB hashes in well under a
        // second once per detached server start.
        const ok = (await sha256File(path).catch(() => '')) === asset.sha256
        if (ok) {
          this.verified.set(asset.name, { name: asset.name, path, bytes: asset.bytes, sha256: asset.sha256 })
          cacheHitFiles += 1
          await unlink(this.partialPath(asset.name)).catch(() => {})
          await unlink(this.partialStatePath(asset.name)).catch(() => {})
          this.partialBytes.delete(asset.name)
          this.progressByAsset.delete(asset.name)
          continue
        }
      }
      // Corrupted or wrong-size cache file: remove only this manifest-named cache file.
      await rm(path, { force: true }).catch(() => {})
      const progress = await this.loadProgressFor(asset)
      this.progressByAsset.set(asset.name, progress)
      this.partialBytes.set(asset.name, progress.contiguous())
    }
    if (this.verified.size === this.manifest.items.length) {
      this.phase = 'ready'
      this.cacheHit = true
      this.source = 'cache'
      this.downloadMode = 'cache'
      this.updatedAt = sessionTimestamp(this.now)
      await this.writeMetadata().catch(() => {})
    } else if (cacheHitFiles > 0) {
      this.phase = 'idle'
      this.source = 'cache'
    }
    if (this.paused && this.verified.size < this.manifest.items.length) {
      this.phase = 'paused'
      this.current = null
    }
  }

  private async writeMetadata(): Promise<void> {
    const items = this.manifest.items.map((asset) => ({
      name: asset.name,
      bytes: asset.bytes,
      sha256: asset.sha256,
    }))
    await writeJsonAtomic(this.metadataPath(), {
      schema: 'scidata-wallpaper-media/v1',
      version: this.manifest.version,
      updatedAt: sessionTimestamp(this.now),
      items,
    })
  }

  private verifiedBytes(): number {
    let total = 0
    for (const entry of this.verified.values()) total += entry.bytes
    return total
  }

  private partialTotal(): number {
    let total = 0
    for (const [name, bytes] of this.partialBytes) {
      if (this.verified.has(name)) continue
      const cap = this.manifest.items.find((item) => item.name === name)?.bytes ?? 0
      total += Math.max(0, Math.min(bytes, cap))
    }
    return total
  }

  private snapshot(): MediaStatus {
    const totalBytes = this.manifest.totalBytes
    const verifiedBytes = this.verifiedBytes()
    const downloadedBytes = Math.min(totalBytes, verifiedBytes + this.partialTotal())
    const readyCount = this.verified.size
    const percent = totalBytes > 0 ? Math.min(100, Math.round((downloadedBytes / totalBytes) * 1000) / 10) : 0
    const primary = this.streamableName()
    const streaming = this.canStreamPrimary()
    const items: MediaItemStatus[] = this.manifest.items.map((asset) => ({
      name: asset.name,
      bytes: asset.bytes,
      verified: this.verified.has(asset.name),
      partialBytes: this.partialBytes.get(asset.name) ?? 0,
      streaming: Boolean(asset.name === primary && streaming),
    }))
    return {
      schema: 'scidata-wallpaper-status/v1',
      version: this.manifest.version,
      phase: this.phase,
      ready: readyCount === this.manifest.items.length,
      cacheHit: this.cacheHit,
      count: readyCount,
      totalCount: this.manifest.items.length,
      readyCount,
      downloadedBytes,
      totalBytes,
      percent: readyCount === this.manifest.items.length ? 100 : percent,
      current: this.current,
      error: this.error,
      errorCode: this.errorCode,
      offline: this.phase === 'offline',
      retryable: this.phase === 'offline' || this.phase === 'error' || this.phase === 'idle' || (this.phase === 'downloading' && this.assetFailures.size > 0),
      source: this.source,
      cacheHitFiles: readyCount,
      streaming,
      streamingName: streaming ? primary : null,
      updatedAt: this.updatedAt,
      items,
      ...(this.rangeSupported === null ? {} : { rangeSupported: this.rangeSupported }),
      downloadMode: this.downloadMode,
      concurrency: this.downloadConcurrency,
      chunkSizeBytes: this.chunkSizeBytes,
      retrying: this.assetFailures.size > 0 || this.retryTimer !== null,
      pendingCount: Math.max(0, this.manifest.items.length - readyCount),
      paused: this.paused,
      rateLimitKBps: this.rateLimitKBps,
      mirrorMode: this.mirrorMode,
    }
  }

  async status(): Promise<MediaStatus> {
    await this.init()
    return this.snapshot()
  }

  async list(): Promise<MediaEntry[]> {
    await this.init()
    const out: MediaEntry[] = []
    for (const asset of this.manifest.items) {
      const found = this.verified.get(asset.name)
      if (found) out.push(found)
    }
    return out
  }

  async resolve(name: string): Promise<MediaEntry | null> {
    if (!MEDIA_NAME_RE.test(name)) return null
    await this.init()
    return this.verified.get(name) ?? null
  }

  async playable(): Promise<MediaEntry[]> {
    await this.init()
    if (this.verified.size < this.manifest.items.length && !this.paused && !this.runPromise && !this.retryTimer && this.phase !== 'offline' && this.phase !== 'error') {
      this.beginRun()
    }
    const out: MediaEntry[] = []
    const primary = this.streamableName()
    const streaming = this.canStreamPrimary()
    for (const asset of this.manifest.items) {
      const found = this.verified.get(asset.name)
      if (found) {
        out.push(found)
        continue
      }
      if (streaming && asset.name === primary) out.push(this.streamEntry(asset))
    }
    return out
  }

  async resolvePlayable(name: string): Promise<MediaEntry | null> {
    if (!MEDIA_NAME_RE.test(name)) return null
    await this.init()
    if (name === 'dashboard.mp4') {
      const list = await this.playable()
      return list[0] ?? null
    }
    const verified = this.verified.get(name)
    if (verified) return verified
    const asset = this.manifest.items.find((item) => item.name === name)
    if (!asset || asset.name !== this.streamableName()) return null
    if (this.disposed || this.paused || this.phase === 'offline' || this.phase === 'error') return null
    if (this.verified.size < this.manifest.items.length && !this.canStreamPrimary() && !this.runPromise && !this.retryTimer) this.beginRun()
    return this.canStreamPrimary() ? this.streamEntry(asset) : null
  }

  async *streamRange(name: string, start: number, end: number, signal?: AbortSignal): AsyncGenerator<Buffer, void, void> {
    await this.init()
    const asset = this.manifest.items.find((item) => item.name === name)
    if (!asset) throw new Error('media unavailable')
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end < start || end >= asset.bytes) {
      throw new Error('invalid media range')
    }
    if (!this.verified.has(name)) {
      const canResolve = name === this.streamableName() && !this.disposed && !this.paused && this.phase !== 'offline' && this.phase !== 'error'
      if (!canResolve) throw new Error('media unavailable')
      if (!this.canStreamPrimary() && !this.runPromise && !this.retryTimer) this.beginRun()
      if (!this.canStreamPrimary()) throw new Error('media unavailable')
    }
    let handle: Awaited<ReturnType<typeof open>> | null = null
    let position = start
    const closeHandle = async (): Promise<void> => {
      if (!handle) return
      const closing = handle
      handle = null
      await closing.close().catch(() => {})
    }
    const aborted = (): boolean => Boolean(signal?.aborted)
    try {
      while (position <= end) {
        if (aborted()) throw new Error('media stream aborted')
        const verifiedEntry = this.verified.get(name)
        const verifiedNow = Boolean(verifiedEntry)
        const partialSize = this.partialBytes.get(name) ?? 0
        if (!verifiedNow && handle && partialSize === 0) await closeHandle()
        if (!verifiedNow && position > start && partialSize < position) {
          // The partial file was discarded after an integrity failure/retry
          // below a prefix this response already delivered.
          throw new Error('media stream interrupted')
        }
        const available = verifiedNow ? asset.bytes : Math.min(asset.bytes, partialSize)
        if (!handle) {
          const targetPath = verifiedNow ? verifiedEntry!.path : this.partialPath(name)
          if (verifiedNow || (await safeStatSize(targetPath)) > 0) {
            try {
              handle = await open(targetPath, 'r')
            } catch (error) {
              const code = error && typeof error === 'object' && 'code' in error
                ? String((error as { code?: unknown }).code ?? '')
                : ''
              if (code !== 'ENOENT') throw error
            }
          }
        }
        if (handle && position < available) {
          const max = Math.min(256 * 1024, end - position + 1, available - position)
          const buffer = Buffer.allocUnsafe(max)
          const { bytesRead } = await handle.read(buffer, 0, max, position)
          if (bytesRead > 0) {
            position += bytesRead
            yield bytesRead === max ? buffer : buffer.subarray(0, bytesRead)
            continue
          }
          await closeHandle()
          continue
        }
        if (position >= available) {
          if (this.verified.has(name)) {
            if (handle) await closeHandle()
            continue
          }
          const active = this.isActivePhase()
          if ((!active && !this.runPromise) || this.paused) throw new Error('media stream unavailable')
          await this.waitForProgress(name, position, signal)
        }
      }
    } finally {
      await closeHandle()
    }
  }

  start(): void {
    void this.ensure().catch(() => {})
  }

  /** 0.3.39: apply persisted/live settings without restarting the server. */
  applySettings(settings: MediaRuntimeSettings): void {
    if (this.disposed) return
    const concurrency = Math.max(
      MEDIA_CONCURRENCY_MIN,
      Math.min(MEDIA_CONCURRENCY_MAX, Math.trunc(settings.concurrency)),
    )
    if (concurrency !== this.configuredConcurrency) {
      this.configuredConcurrency = concurrency
      // Explicit user change replaces any failure-adaptive reduction immediately.
      this.downloadConcurrency = concurrency
    }
    const rate = Math.max(0, Math.min(MEDIA_RATE_LIMIT_MAX_KBPS, Math.round(settings.rateLimitKBps)))
    if (rate !== this.rateLimitKBps) {
      this.rateLimitKBps = rate
      this.rateLimiter.setRate(rate * 1024)
    }
    const nextMirrorBases = normalizeMirrorBaseUrls(settings.mirrorBases)
    const nextMirrorMode: MediaMirrorMode = settings.mirrorMode === 'replace' ? 'replace' : 'supplement'
    const mirrorChanged = nextMirrorMode !== this.mirrorMode
      || nextMirrorBases.length !== this.mirrorBases.length
      || nextMirrorBases.some((value, index) => value !== this.mirrorBases[index])
    this.mirrorBases = nextMirrorBases
    this.mirrorMode = nextMirrorMode
    if (mirrorChanged) {
      // Let the new source/host rotation take effect on the next request.
      for (const failure of this.assetFailures.values()) failure.nextRetryAt = 0
      if (this.retryTimer) this.cancelRetryTimer()
    }
    if (settings.backgroundPaused !== this.paused) {
      if (settings.backgroundPaused) this.pauseDownloads()
      else this.resumeDownloads()
    } else if (mirrorChanged && !this.paused && !this.runPromise && this.verified.size < this.manifest.items.length && this.phase !== 'idle') {
      this.beginRun(true)
    } else if (mirrorChanged && !this.paused && !this.clearedHold && !this.runPromise && this.verified.size < this.manifest.items.length && !this.runPromise && this.phase === 'idle') {
      this.scheduleNextRetry()
    }
    this.updatedAt = sessionTimestamp(this.now)
    this.notifyAll()
  }

  private pauseDownloads(): void {
    // Flip the flag before aborting so aborted requests are never classified
    // as failures or scheduled for background retry while paused.
    this.paused = true
    this.cancelRetryTimer()
    for (const failure of this.assetFailures.values()) failure.nextRetryAt = 0
    this.current = null
    this.phase = this.verified.size === this.manifest.items.length ? 'ready' : 'paused'
    this.updatedAt = sessionTimestamp(this.now)
    try { this.controller?.abort() } catch { /* already aborted */ }
    for (const controller of [...this.activeControllers]) {
      try { controller.abort() } catch { /* already aborted */ }
    }
    this.notifyAll()
  }

  private resumeDownloads(): void {
    this.paused = false
    this.clearedHold = false
    if (this.disposed) return
    if (this.verified.size === this.manifest.items.length) {
      this.phase = 'ready'
      this.error = null
      this.errorCode = null
      this.current = null
      this.updatedAt = sessionTimestamp(this.now)
      this.notifyAll()
      return
    }
    for (const failure of this.assetFailures.values()) failure.nextRetryAt = 0
    this.error = null
    this.errorCode = null
    this.updatedAt = sessionTimestamp(this.now)
    if (!this.runPromise) this.beginRun(true)
    this.notifyAll()
  }

  /**
   * 0.3.39: remove only this managed layer's cached clips/partials/sidecars
   * and metadata. Settings, raw user files, and other directories are untouched.
   */
  async clearCache(): Promise<MediaStatus> {
    await this.init()
    if (this.disposed) return this.snapshot()
    this.generation += 1
    const generation = this.generation
    this.cancelRetryTimer()
    try { this.controller?.abort() } catch { /* already aborted */ }
    for (const controller of [...this.activeControllers]) {
      try { controller.abort() } catch { /* already aborted */ }
    }
    const pendingRun = this.runPromise
    this.runPromise = null
    this.controller = null
    if (pendingRun) {
      await Promise.race([
        pendingRun.catch(() => {}),
        new Promise<void>((resolve) => setTimeout(resolve, 1200)),
      ])
    }
    if (generation !== this.generation) return this.snapshot()
    await Promise.allSettled([...this.progressWrites.values()])
    this.progressWrites.clear()
    const itemNames = new Set(this.manifest.items.map((asset) => asset.name))
    const isManagedArtifact = (name: string): boolean => {
      if (name === CACHE_MANIFEST) return true
      if (itemNames.has(name)) return true
      for (const itemName of itemNames) {
        if (name === `.${itemName}.partial` || name === `.${itemName}.partial.json`) return true
        if (name.startsWith(`.${itemName}.`) && name.endsWith('.tmp')) return true
      }
      return false
    }
    try {
      for (const asset of this.manifest.items) {
        await rm(this.filePath(asset.name), { force: true }).catch(() => {})
        await rm(this.partialPath(asset.name), { force: true }).catch(() => {})
        await rm(this.partialStatePath(asset.name), { force: true }).catch(() => {})
      }
      await rm(this.metadataPath(), { force: true }).catch(() => {})
      const entries = await readdir(this.cacheDir, { withFileTypes: true }).catch(() => [])
      for (const entry of entries) {
        if (entry.isFile() && isManagedArtifact(entry.name)) {
          await rm(join(this.cacheDir, entry.name), { force: true }).catch(() => {})
        }
      }
    } catch { /* best effort; state reset below still reflects an empty cache */ }
    this.verified.clear()
    this.partialBytes.clear()
    this.progressByAsset.clear()
    this.assetFailures.clear()
    this.attempts = 0
    this.cacheHit = false
    this.source = 'none'
    this.downloadMode = 'none'
    this.current = null
    this.error = null
    this.errorCode = null
    this.rangeSupported = null
    this.phase = this.paused ? 'paused' : 'idle'
    this.clearedHold = true
    this.rateLimiter.setRate(this.rateLimitKBps * 1024)
    this.updatedAt = sessionTimestamp(this.now)
    this.notifyAll()
    return this.snapshot()
  }

  private beginRun(background = false): void {
    if (this.disposed || this.paused || this.clearedHold || this.runPromise) return
    if (this.verified.size === this.manifest.items.length) return
    if (!background) {
      this.cancelRetryTimer()
      for (const failure of this.assetFailures.values()) failure.nextRetryAt = 0
    }
    const preserveFailure = background && !this.hasUsablePlayable() && (this.phase === 'offline' || this.phase === 'error')
    if (!background) this.attempts = 0
    if (!preserveFailure) {
      this.error = null
      this.errorCode = null
      this.phase = 'checking'
    }
    this.updatedAt = sessionTimestamp(this.now)
    const generation = this.generation
    const pending = this.run(background, generation).catch((error: unknown) => {
      if (this.disposed || generation !== this.generation) return
      if (this.paused || (error instanceof DownloadFailure && error.message === '下载已取消')) {
        this.current = null
        this.phase = this.verified.size === this.manifest.items.length ? 'ready' : this.paused ? 'paused' : 'checking'
        this.updatedAt = sessionTimestamp(this.now)
        this.notifyAll()
        return
      }
      const failure = this.normalizeFailure(this.manifest.items[0]!, error)
      if (this.hasUsablePlayable()) {
        this.phase = 'downloading'
        this.error = null
        this.errorCode = null
      } else {
        this.phase = failure.network ? 'offline' : 'error'
        this.errorCode = failure.code
        this.error = failure.message
      }
      this.current = null
      this.updatedAt = sessionTimestamp(this.now)
      if (this.verified.size < this.manifest.items.length) this.scheduleNextRetry()
      this.notifyAll()
    }).finally(() => {
      if (generation === this.generation) {
        this.runPromise = null
        this.controller = null
      }
      if (generation === this.generation && !this.disposed && !this.paused && this.verified.size < this.manifest.items.length && !this.retryTimer) {
        this.scheduleNextRetry()
      }
      this.notifyAll()
    })
    this.runPromise = pending
  }

  async ensure(): Promise<MediaStatus> {
    if (this.disposed) return this.snapshot()
    await this.init()
    if (this.verified.size === this.manifest.items.length) {
      if (this.phase !== 'ready') {
        this.phase = 'ready'
        this.error = null
        this.errorCode = null
        this.current = null
        this.source = 'cache'
        this.updatedAt = sessionTimestamp(this.now)
      }
      return this.snapshot()
    }
    if (this.paused || this.clearedHold) return this.snapshot()
    this.beginRun(false)
    if (this.runPromise) await this.runPromise
    return this.snapshot()
  }

  async retry(): Promise<MediaStatus> {
    await this.init()
    if (this.verified.size === this.manifest.items.length) return this.snapshot()
    if (this.paused || this.disposed) return this.snapshot()
    this.cancelRetryTimer()
    this.clearedHold = false
    this.assetFailures.clear()
    // A manual retry starts fresh with the configured transfer settings.
    this.downloadConcurrency = this.configuredConcurrency
    this.chunkSizeBytes = this.configuredChunkSizeBytes
    this.error = null
    this.errorCode = null
    this.phase = 'checking'
    this.updatedAt = sessionTimestamp(this.now)
    this.beginRun(false)
    this.notifyAll()
    return this.snapshot()
  }

  private async run(background = false, generation = this.generation): Promise<void> {
    if (this.disposed || this.paused || generation !== this.generation) return
    const preserveFailure = background && !this.hasUsablePlayable() && (this.phase === 'offline' || this.phase === 'error')
    if (!preserveFailure) {
      this.phase = 'checking'
      this.error = null
      this.errorCode = null
    }
    this.current = null
    this.updatedAt = sessionTimestamp(this.now)
    this.notifyAll()
    const primary = this.streamableName()
    const queue = [...this.manifest.items].sort((a, b) => {
      if (a.name === primary) return -1
      if (b.name === primary) return 1
      return 0
    })
    for (const asset of queue) {
      if (this.disposed || this.paused || generation !== this.generation) return
      if (this.verified.has(asset.name)) continue
      const prior = this.assetFailures.get(asset.name)
      if (prior && prior.nextRetryAt > this.now()) continue
      const attemptOrdinal = prior ? prior.attempts : 0
      const silent = background && !this.hasUsablePlayable() && (this.phase === 'offline' || this.phase === 'error')
      try {
        this.attempts += 1
        await this.downloadAsset(asset, attemptOrdinal, silent)
        if (generation !== this.generation) return
        this.assetFailures.delete(asset.name)
        if (this.verified.size === this.manifest.items.length) break
      } catch (error) {
        if (this.disposed || generation !== this.generation) return
        if (error instanceof DownloadFailure && error.message === '下载已取消') return
        const failure = this.normalizeFailure(asset, error)
        if (failure.code === 'integrity-failed') {
          await this.clearPartialArtifacts(asset)
          if (generation !== this.generation) return
          this.notifyData(asset.name)
        }
        const attempts = (this.assetFailures.get(asset.name)?.attempts ?? 0) + 1
        const delay = this.backoffDelay(this.assetRetryBaseMs, attempts, this.maxRetryDelayMs)
        this.assetFailures.set(asset.name, {
          attempts,
          nextRetryAt: this.now() + delay,
          error: failure.message,
          code: failure.code,
        })
        // Repeated failures only slow down / shrink chunks for this and later
        // background attempts; successful clips are never evicted or stopped.
        await this.adaptTransferSettings(asset, attempts).catch(() => {})
        if (generation !== this.generation) return
        this.notifyData(asset.name)
      }
    }
    if (generation !== this.generation) return
    if (this.verified.size === this.manifest.items.length) {
      this.phase = 'ready'
      this.current = null
      this.error = null
      this.errorCode = null
      this.cacheHit = false
      this.source = 'download'
      this.assetFailures.clear()
      this.cancelRetryTimer()
      this.updatedAt = sessionTimestamp(this.now)
      await this.writeMetadata().catch(() => {})
      this.notifyAll()
      return
    }
    if (this.disposed || this.paused) return
    this.refreshFailureState()
    if (this.paused) {
      this.phase = 'paused'
      this.current = null
    }
    this.scheduleNextRetry()
    this.notifyAll()
  }

  /** Surface top-level offline/error only when nothing at all is playable. */
  private refreshFailureState(): void {
    if (this.verified.size === this.manifest.items.length) return
    const failures = [...this.assetFailures.values()]
    this.current = null
    if (this.hasUsablePlayable()) {
      this.phase = 'downloading'
      this.error = null
      this.errorCode = null
      this.updatedAt = sessionTimestamp(this.now)
      return
    }
    const last = failures[failures.length - 1]
    const integrity = failures.find((item) => item.code === 'integrity-failed')
    const chosen = integrity ?? last
    this.phase = chosen?.code === 'offline' ? 'offline' : 'error'
    this.errorCode = chosen?.code ?? 'download-failed'
    this.error = chosen?.error ?? '下载失败：壁纸视频缓存暂不可用'
    this.updatedAt = sessionTimestamp(this.now)
  }

  private scheduleNextRetry(): void {
    if (this.disposed || this.paused || this.clearedHold || this.verified.size === this.manifest.items.length) return
    if (this.retryTimer) return
    let nextAt = Infinity
    for (const asset of this.manifest.items) {
      if (this.verified.has(asset.name)) continue
      const failure = this.assetFailures.get(asset.name)
      nextAt = Math.min(nextAt, failure ? failure.nextRetryAt : this.now())
    }
    if (!Number.isFinite(nextAt)) return
    const delay = Math.max(1, Math.round(nextAt - this.now()))
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null
      if (this.disposed || this.runPromise) return
      this.beginRun(true)
    }, delay)
    this.retryTimer.unref?.()
  }

  private async adaptTransferSettings(asset: MediaAsset, attempts: number): Promise<void> {
    if (attempts >= 2) {
      const nextConcurrency = Math.max(1, Math.floor(this.downloadConcurrency / 2))
      if (nextConcurrency < this.downloadConcurrency) this.downloadConcurrency = nextConcurrency
    }
    if (attempts >= 3) {
      const nextChunk = Math.max(MIN_CHUNK_SIZE_BYTES, Math.floor(this.chunkSizeBytes / 2))
      if (nextChunk < this.chunkSizeBytes) {
        this.chunkSizeBytes = nextChunk
        const progress = this.progressByAsset.get(asset.name)
        if (progress && progress.chunkSize !== nextChunk && !this.disposed) {
          const rebuilt = await this.rechunkProgress(asset, progress, nextChunk)
          this.progressByAsset.set(asset.name, rebuilt)
          this.partialBytes.set(asset.name, rebuilt.contiguous())
          this.notifyData(asset.name)
          await this.persistProgress(asset, rebuilt)
        }
      }
    }
  }

  /** Re-map verified/partial bytes onto a smaller chunk grid without losing resume progress. */
  private async rechunkProgress(asset: MediaAsset, oldProgress: PartialProgress, newChunkSize: number): Promise<PartialProgress> {
    const next = new PartialProgress(asset, newChunkSize)
    if (oldProgress.chunkSize === next.chunkSize) return oldProgress
    const partialPath = this.partialPath(asset.name)
    const prefix = oldProgress.contiguous()
    const completedRanges: Array<[number, number]> = []
    for (const index of oldProgress.completed.keys()) {
      completedRanges.push([oldProgress.chunkStart(index), oldProgress.chunkEnd(index)])
    }
    for (let index = 0; index < next.chunkCount; index += 1) {
      const start = next.chunkStart(index)
      const length = next.chunkLength(index)
      if (length <= 0) continue
      const end = start + length - 1
      const containedInCompleted = completedRanges.some(([rangeStart, rangeEnd]) => start >= rangeStart && end <= rangeEnd)
      const fullyAvailable = end < prefix || containedInCompleted
      if (fullyAvailable) {
        const digest = await sha256FileRange(partialPath, start, length).catch(() => '')
        if (digest) {
          next.completed.set(index, digest)
          continue
        }
      }
      if (start < prefix) next.setActive(index, Math.min(length, prefix - start))
    }
    return next
  }

  private async downloadAsset(asset: MediaAsset, attemptOrdinal = 0, silent = false): Promise<void> {
    if (this.disposed) return
    const urls = this.urlsForAsset(asset)
    const url = urls[attemptOrdinal % urls.length] ?? asset.url
    await this.downloadAttempt(asset, url, urls, attemptOrdinal, silent, this.partialPath(asset.name))
  }

  private trackController(controller: AbortController): void {
    this.activeControllers.add(controller)
  }

  private untrackController(controller: AbortController): void {
    this.activeControllers.delete(controller)
  }

  private async downloadAttempt(
    asset: MediaAsset,
    url: string,
    urls: readonly string[],
    sourceOffset: number,
    silent: boolean,
    partialPath: string,
  ): Promise<void> {
    if (!silent) {
      this.phase = 'downloading'
      this.current = asset.name
      this.error = null
      this.errorCode = null
      this.updatedAt = sessionTimestamp(this.now)
    }
    let existingSize = await safeStatSize(partialPath)
    if (existingSize > asset.bytes) {
      await this.clearPartialArtifacts(asset)
      existingSize = 0
    }
    let progress = this.progressByAsset.get(asset.name)
    if (!progress) {
      progress = await this.loadProgressFor(asset)
      this.progressByAsset.set(asset.name, progress)
    }
    this.partialBytes.set(asset.name, progress.contiguous())
    this.notifyData(asset.name)
    const attemptController = new AbortController()
    this.trackController(attemptController)
    this.controller = attemptController
    let probeTimedOut = false
    let probeTimeout: ReturnType<typeof setTimeout> | null = setTimeout(() => {
      probeTimedOut = true
      attemptController.abort()
    }, this.requestTimeoutMs)
    try {
      const missing = progress.missingChunks()
      if (missing.length === 0) {
        await this.finalizePartial(asset, partialPath)
        return
      }
      const firstIndex = missing[0]!
      const activeOffset = Math.max(0, Math.min(progress.chunkLength(firstIndex), progress.active.get(firstIndex) ?? 0))
      const reqStart = progress.chunkStart(firstIndex) + activeOffset
      const reqEnd = progress.chunkEnd(firstIndex)
      let response: Response
      try {
        response = await this.fetchImpl(url, {
          redirect: 'follow',
          signal: attemptController.signal,
          headers: { range: `bytes=${reqStart}-${reqEnd}`, 'accept-encoding': 'identity' },
        })
      } catch (error) {
        throw this.normalizeFailure(asset, error, {
          timeout: probeTimedOut,
          operation: '资源服务器响应超时，已保留进度并将自动重试',
        })
      } finally {
        if (probeTimeout) { clearTimeout(probeTimeout); probeTimeout = null }
      }
      if (!response || typeof response !== 'object') {
        throw new DownloadFailure(`下载失败：${asset.name}（无响应）`, 'download-failed')
      }
      if (response.status === 416) {
        cancelResponse(response)
        if ((await safeStatSize(partialPath)) >= asset.bytes) {
          await this.finalizePartial(asset, partialPath)
          return
        }
        throw new DownloadFailure(`下载失败：${asset.name}（HTTP 416）`, 'download-failed')
      }
      if (!response.ok) {
        cancelResponse(response)
        throw new DownloadFailure(`下载失败：${asset.name}（HTTP ${response.status}）`, 'download-failed')
      }
      if (response.status === 200) {
        // Range is ignored by this server/mirror: degrade to the single-stream
        // sequential path, keeping first-clip progressive streaming intact.
        this.rangeSupported = false
        await this.downloadSingleStream(asset, url, partialPath, response, attemptController)
        return
      }
      if (response.status !== 206) {
        cancelResponse(response)
        throw new DownloadFailure(`下载失败：${asset.name}（HTTP ${response.status}）`, 'download-failed')
      }
      const rangeHeader = typeof response.headers?.get === 'function' ? response.headers.get('content-range') : null
      const range = parseContentRange(rangeHeader)
      if (!range || range.start !== reqStart || range.end !== reqEnd || range.total !== asset.bytes) {
        cancelResponse(response)
        this.rangeSupported = false
        await this.downloadSingleStream(asset, url, partialPath, null, attemptController)
        return
      }
      this.rangeSupported = true
      this.downloadMode = 'parallel-range'
      try {
        await this.downloadParallelRange(asset, urls, partialPath, progress, firstIndex, response, attemptController, sourceOffset)
      } catch (error) {
        if (error instanceof RangeUnsupportedError && !this.disposed) {
          this.rangeSupported = false
          this.downloadMode = 'single-stream'
          await this.downloadSingleStream(asset, url, partialPath, null, null)
          return
        }
        throw error
      }
    } catch (error) {
      if (error instanceof DownloadFailure) throw error
      if (error instanceof RangeUnsupportedError) throw error
      throw this.normalizeFailure(asset, error, {
        timeout: probeTimedOut,
        operation: '传输中断，已保留进度并将自动重试',
      })
    } finally {
      if (probeTimeout) clearTimeout(probeTimeout)
      this.untrackController(attemptController)
      if (this.controller === attemptController) this.controller = null
    }
  }

  private async downloadParallelRange(
    asset: MediaAsset,
    urls: readonly string[],
    partialPath: string,
    progress: PartialProgress,
    firstIndex: number,
    firstResponse: Response,
    attemptController: AbortController,
    sourceOffset: number,
  ): Promise<void> {
    let fileSize = await safeStatSize(partialPath)
    if (fileSize > asset.bytes) {
      await rm(partialPath, { force: true }).catch(() => {})
      fileSize = 0
    }
    let handle: Awaited<ReturnType<typeof open>> | null = null
    try {
      handle = fileSize > 0 ? await open(partialPath, 'r+') : await open(partialPath, 'w+')
      const remaining = progress.missingChunks().filter((index) => index !== firstIndex)
      let cursor = 0
      let failure: unknown = null
      const workers = Math.max(1, Math.min(this.downloadConcurrency, remaining.length + 1))
      const runWorker = async (initial: { index: number; response: Response } | null): Promise<void> => {
        let current = initial
        while (true) {
          if (failure !== null || attemptController.signal.aborted || this.disposed) {
            if (current) cancelResponse(current.response)
            return
          }
          let index: number
          let prefetched: Response | undefined
          if (current) {
            index = current.index
            prefetched = current.response
            current = null
          } else {
            if (cursor >= remaining.length) return
            index = remaining[cursor]!
            cursor += 1
          }
          try {
            await this.downloadChunkWithRetry(asset, urls, index, progress, handle!, prefetched, attemptController, sourceOffset)
            await this.persistProgress(asset, progress)
          } catch (error) {
            if (failure === null) failure = error
            try { attemptController.abort() } catch { /* already aborted */ }
            return
          }
        }
      }
      const tasks: Promise<void>[] = [runWorker({ index: firstIndex, response: firstResponse })]
      for (let i = 1; i < workers; i += 1) tasks.push(runWorker(null))
      await Promise.all(tasks)
      if (failure !== null) {
        if (failure instanceof RangeUnsupportedError) throw failure
        if (failure instanceof DownloadFailure) throw failure
        throw this.normalizeFailure(asset, failure)
      }
      if (progress.missingChunks().length > 0) {
        throw new DownloadFailure(`下载中断：${asset.name}（尚有分片未完成，可重试续传）`, 'download-failed')
      }
      await handle.truncate(asset.bytes).catch(() => {})
      await handle.close().catch(() => {})
      handle = null
      await this.finalizePartial(asset, partialPath)
    } finally {
      if (handle) await handle.close().catch(() => {})
    }
  }

  private async downloadChunkWithRetry(
    asset: MediaAsset,
    urls: readonly string[],
    index: number,
    progress: PartialProgress,
    handle: Awaited<ReturnType<typeof open>>,
    prefetched: Response | undefined,
    attemptController: AbortController,
    sourceOffset = 0,
  ): Promise<void> {
    const start = progress.chunkStart(index)
    const end = progress.chunkEnd(index)
    const length = progress.chunkLength(index)
    if (length <= 0) return
    let received = Math.max(0, Math.min(length, progress.active.get(index) ?? 0))
    let hash = createHash('sha256')
    if (received > 0) {
      let position = start
      let remaining = received
      let ok = true
      try {
        while (remaining > 0) {
          const want = Math.min(256 * 1024, remaining)
          const buffer = Buffer.allocUnsafe(want)
          const { bytesRead } = await handle.read(buffer, 0, want, position)
          if (bytesRead <= 0) { ok = false; break }
          hash.update(buffer.subarray(0, bytesRead))
          position += bytesRead
          remaining -= bytesRead
        }
      } catch {
        ok = false
      }
      if (!ok) {
        received = 0
        progress.active.delete(index)
        hash = createHash('sha256')
      }
    }
    let pendingResponse: Response | undefined = prefetched
    let lastFailure: DownloadFailure | null = null
    for (let attempt = 1; attempt <= this.maxAttempts; attempt += 1) {
      if (this.disposed || attemptController.signal.aborted) {
        cancelResponse(pendingResponse)
        throw new DownloadFailure('下载已取消', 'download-failed')
      }
      if (progress.completed.has(index)) {
        cancelResponse(pendingResponse)
        return
      }
      const url = urls[(attempt - 1 + sourceOffset) % Math.max(1, urls.length)] ?? asset.url
      const chunkController = new AbortController()
      const onOuterAbort = (): void => { try { chunkController.abort() } catch { /* already aborted */ } }
      attemptController.signal.addEventListener('abort', onOuterAbort, { once: true })
      this.trackController(chunkController)
      let timedOut = false
      let timeout: ReturnType<typeof setTimeout> | null = setTimeout(() => {
        timedOut = true
        chunkController.abort()
      }, this.requestTimeoutMs)
      const resetIdle = (): void => {
        if (timeout) clearTimeout(timeout)
        timedOut = false
        timeout = setTimeout(() => {
          timedOut = true
          chunkController.abort()
        }, this.idleTimeoutMs)
      }
      let reader: ReadableStreamDefaultReader<Uint8Array> | null = null
      try {
        let response: Response
        if (pendingResponse) {
          response = pendingResponse
          pendingResponse = undefined
        } else {
          const reqStart = start + received
          response = await this.fetchImpl(url, {
            redirect: 'follow',
            signal: chunkController.signal,
            headers: { range: `bytes=${reqStart}-${end}`, 'accept-encoding': 'identity' },
          })
          if (!response || typeof response !== 'object') {
            throw new DownloadFailure(`下载失败：${asset.name}（分片无响应）`, 'download-failed')
          }
        }
        if (response.status === 200) {
          cancelResponse(response)
          throw new RangeUnsupportedError('server ignored range for chunk')
        }
        if (response.status === 416) {
          cancelResponse(response)
          if (received === length) {
            progress.markCompleted(index, hash.digest('hex'))
            return
          }
          throw new DownloadFailure(`下载失败：${asset.name}（分片 HTTP 416）`, 'download-failed')
        }
        if (!response.ok) {
          cancelResponse(response)
          throw new DownloadFailure(`下载失败：${asset.name}（HTTP ${response.status}）`, 'download-failed')
        }
        if (response.status !== 206) {
          cancelResponse(response)
          throw new DownloadFailure(`下载失败：${asset.name}（HTTP ${response.status}）`, 'download-failed')
        }
        const rangeHeader = typeof response.headers?.get === 'function' ? response.headers.get('content-range') : null
        const range = parseContentRange(rangeHeader)
        if (!range || range.start !== start + received || range.end !== end || range.total !== asset.bytes) {
          cancelResponse(response)
          throw new RangeUnsupportedError('invalid chunk content-range')
        }
        resetIdle()
        if (response.body && typeof response.body.getReader === 'function') {
          reader = response.body.getReader()
          while (true) {
            if (this.disposed || attemptController.signal.aborted) throw new DownloadFailure('下载已取消', 'download-failed')
            const read = await reader.read()
            if (read.done) break
            if (!read.value || read.value.length === 0) continue
            const buffer = Buffer.from(read.value.buffer, read.value.byteOffset, read.value.byteLength)
            if (received + buffer.length > length) {
              throw new DownloadFailure(`下载失败：${asset.name}（分片超出预期大小）`, 'integrity-failed')
            }
            if (timeout) { clearTimeout(timeout); timeout = null }
            await this.throttle(buffer.length, attemptController.signal)
            if (this.disposed || attemptController.signal.aborted) throw new DownloadFailure('下载已取消', 'download-failed')
            await handle.write(buffer, 0, buffer.length, start + received)
            hash.update(buffer)
            received += buffer.length
            progress.setActive(index, received)
            this.partialBytes.set(asset.name, progress.contiguous())
            this.updatedAt = sessionTimestamp(this.now)
            this.markProgressActive(asset.name)
            this.notifyData(asset.name)
            resetIdle()
          }
        } else {
          const buffer = Buffer.from(await response.arrayBuffer())
          if (buffer.length > 0) {
            if (received + buffer.length > length) {
              throw new DownloadFailure(`下载失败：${asset.name}（分片超出预期大小）`, 'integrity-failed')
            }
            if (timeout) { clearTimeout(timeout); timeout = null }
            await this.throttle(buffer.length, attemptController.signal)
            if (this.disposed || attemptController.signal.aborted) throw new DownloadFailure('下载已取消', 'download-failed')
            await handle.write(buffer, 0, buffer.length, start + received)
            hash.update(buffer)
            received += buffer.length
            progress.setActive(index, received)
            this.partialBytes.set(asset.name, progress.contiguous())
            this.updatedAt = sessionTimestamp(this.now)
            this.markProgressActive(asset.name)
            this.notifyData(asset.name)
          }
        }
        if (received !== length) {
          throw new DownloadFailure(`下载中断：${asset.name}（分片 ${index + 1} 已获取 ${received}/${length} 字节，可重试续传）`, 'download-failed')
        }
        const digest = hash.digest('hex')
        const readback = await sha256HandleRange(handle, start, length).catch(() => '')
        if (readback !== digest) {
          progress.active.delete(index)
          this.partialBytes.set(asset.name, progress.contiguous())
          this.notifyData(asset.name)
          throw new DownloadFailure(`完整性校验失败：${asset.name}（分片 ${index + 1} 回读不一致，已丢弃并重取）`, 'integrity-failed')
        }
        progress.markCompleted(index, digest)
        this.partialBytes.set(asset.name, progress.contiguous())
        this.updatedAt = sessionTimestamp(this.now)
        this.notifyData(asset.name)
        return
      } catch (error) {
        if (reader) { try { await reader.cancel() } catch { /* gone */ } reader = null }
        if (attemptController.signal.aborted && !timedOut && !(error instanceof RangeUnsupportedError)) {
          throw new DownloadFailure('下载已取消', 'download-failed')
        }
        const failure = error instanceof RangeUnsupportedError
          ? error
          : this.normalizeFailure(asset, error, {
            timeout: timedOut,
            operation: `分片 ${index + 1} 响应超时，已保留进度并将自动重试`,
          })
        if (failure instanceof RangeUnsupportedError) throw failure
        lastFailure = failure
        if (failure.code === 'integrity-failed') {
          // Bad chunk (read-back mismatch): drop it and restart that chunk from byte 0.
          progress.active.delete(index)
          this.partialBytes.set(asset.name, progress.contiguous())
          this.notifyData(asset.name)
          received = 0
          hash = createHash('sha256')
        }
        if (attempt < this.maxAttempts && !this.disposed) {
          // Silent exponential backoff with jitter for failed chunks; the
          // verified bytes before `received` are preserved for resume.
          await this.waitMs(this.backoffDelay(this.retryDelayMs, attempt, this.maxRetryDelayMs))
          continue
        }
        throw lastFailure
      } finally {
        if (timeout) clearTimeout(timeout)
        attemptController.signal.removeEventListener('abort', onOuterAbort)
        this.untrackController(chunkController)
        if (reader) { try { await reader.cancel() } catch { /* gone */ } }
      }
    }
    throw lastFailure ?? new DownloadFailure(`下载失败：${asset.name}`, 'download-failed')
  }

  private async downloadSingleStream(
    asset: MediaAsset,
    url: string,
    partialPath: string,
    initialResponse: Response | null,
    controller: AbortController | null,
  ): Promise<void> {
    const ownController = controller ? null : new AbortController()
    const activeController = controller ?? ownController!
    if (ownController) this.trackController(ownController)
    let timedOut = false
    let timeout: ReturnType<typeof setTimeout> | null = setTimeout(() => {
      timedOut = true
      activeController.abort()
    }, this.requestTimeoutMs)
    const resetIdle = (): void => {
      if (timeout) clearTimeout(timeout)
      timedOut = false
      timeout = setTimeout(() => {
        timedOut = true
        activeController.abort()
      }, this.idleTimeoutMs)
    }
    const silent = (this.phase === 'offline' || this.phase === 'error') && !this.hasUsablePlayable()
    if (!silent) {
      this.phase = 'downloading'
      this.current = asset.name
      this.error = null
      this.errorCode = null
    }
    this.downloadMode = 'single-stream'
    this.updatedAt = sessionTimestamp(this.now)
    try {
      let response: Response | null = initialResponse
      if (!response) {
        try {
          response = await this.fetchImpl(url, {
            redirect: 'follow',
            signal: activeController.signal,
            headers: { 'accept-encoding': 'identity' },
          })
        } catch (error) {
          throw this.normalizeFailure(asset, error, {
            timeout: timedOut,
            operation: '资源服务器响应超时，已保留进度并将自动重试',
          })
        }
        if (!response || typeof response !== 'object') {
          throw new DownloadFailure(`下载失败：${asset.name}（无响应）`, 'download-failed')
        }
        if (!response.ok) {
          cancelResponse(response)
          throw new DownloadFailure(`下载失败：${asset.name}（HTTP ${response.status}）`, 'download-failed')
        }
      }
      await this.flushProgressWrites(asset.name)
      await rm(this.partialStatePath(asset.name), { force: true }).catch(() => {})
      this.progressByAsset.delete(asset.name)
      this.partialBytes.set(asset.name, 0)
      this.notifyData(asset.name)
      const handle = await open(partialPath, 'w')
      let position = 0
      try {
        resetIdle()
        if (response.body && typeof response.body.getReader === 'function') {
          const reader = response.body.getReader()
          while (true) {
            if (this.disposed) throw new DownloadFailure('下载已取消', 'download-failed')
            const chunk = await reader.read()
            if (chunk.done) break
            if (!chunk.value || chunk.value.length === 0) continue
            const buffer = Buffer.from(chunk.value.buffer, chunk.value.byteOffset, chunk.value.byteLength)
            if (timeout) { clearTimeout(timeout); timeout = null }
            await this.throttle(buffer.length, activeController.signal)
            if (this.disposed || activeController.signal.aborted) throw new DownloadFailure('下载已取消', 'download-failed')
            await handle.write(buffer, 0, buffer.length, position)
            position += buffer.length
            this.partialBytes.set(asset.name, position)
            this.updatedAt = sessionTimestamp(this.now)
            this.markProgressActive(asset.name)
            this.notifyData(asset.name)
            if (position > asset.bytes) throw new DownloadFailure(`下载失败：${asset.name}（文件超出预期大小）`, 'integrity-failed')
            resetIdle()
          }
        } else {
          const buffer = Buffer.from(await response.arrayBuffer())
          if (buffer.length > 0) {
            if (timeout) { clearTimeout(timeout); timeout = null }
            await this.throttle(buffer.length, activeController.signal)
            if (this.disposed || activeController.signal.aborted) throw new DownloadFailure('下载已取消', 'download-failed')
            await handle.write(buffer, 0, buffer.length, position)
            position += buffer.length
            this.partialBytes.set(asset.name, position)
            this.updatedAt = sessionTimestamp(this.now)
            this.markProgressActive(asset.name)
            this.notifyData(asset.name)
          }
        }
      } finally {
        await handle.close().catch(() => {})
      }
      if (position !== asset.bytes) {
        throw new DownloadFailure(`下载中断：${asset.name}（${position}/${asset.bytes} 字节，可重试续传）`, 'download-failed')
      }
      await this.finalizePartial(asset, partialPath)
    } catch (error) {
      if (error instanceof DownloadFailure) throw error
      throw this.normalizeFailure(asset, error, {
        timeout: timedOut,
        operation: '单流下载超时，已保留进度并将自动重试',
      })
    } finally {
      if (timeout) clearTimeout(timeout)
      if (ownController) this.untrackController(ownController)
    }
  }

  private async finalizePartial(asset: MediaAsset, partialPath: string): Promise<void> {
    this.phase = 'verifying'
    this.current = asset.name
    this.updatedAt = sessionTimestamp(this.now)
    this.notifyData(asset.name)
    await this.flushProgressWrites(asset.name)
    const size = await safeStatSize(partialPath)
    if (size < asset.bytes) {
      throw new DownloadFailure(`下载中断：${asset.name}（${size}/${asset.bytes} 字节，可重试续传）`, 'download-failed')
    }
    if (size > asset.bytes) await truncate(partialPath, asset.bytes).catch(() => {})
    // Integrity gate: only a byte-exact SHA-256 match is promoted to cache.
    const actual = await sha256File(partialPath)
    if (actual !== asset.sha256) {
      await this.clearPartialArtifacts(asset)
      this.notifyData(asset.name)
      throw new DownloadFailure(`完整性校验失败：${asset.name}（SHA-256 不匹配，已丢弃并重试）`, 'integrity-failed')
    }
    const finalPath = this.filePath(asset.name)
    await rm(finalPath, { force: true }).catch(() => {})
    await this.flushProgressWrites(asset.name)
    await rm(this.partialStatePath(asset.name), { force: true }).catch(() => {})
    this.progressWrites.delete(asset.name)
    await rename(partialPath, finalPath)
    this.verified.set(asset.name, { name: asset.name, path: finalPath, bytes: asset.bytes, sha256: asset.sha256 })
    this.partialBytes.delete(asset.name)
    this.progressByAsset.delete(asset.name)
    this.updatedAt = sessionTimestamp(this.now)
    this.notifyData(asset.name)
    await this.writeMetadata().catch(() => {})
  }

  async close(): Promise<void> {
    this.disposed = true
    this.cancelRetryTimer()
    try { this.controller?.abort() } catch { /* already aborted */ }
    for (const controller of [...this.activeControllers]) {
      try { controller.abort() } catch { /* already aborted */ }
    }
    this.notifyAll()
    if (this.runPromise) {
      await Promise.race([
        this.runPromise.catch(() => {}),
        new Promise<void>((resolve) => setTimeout(resolve, 1200)),
      ])
    }
    // Persisted sidecars only list fully verified chunks, so whatever was
    // mid-flight at pause is simply re-fetched by Range on the next start.
    await Promise.allSettled([...this.progressWrites.values()])
    this.notifyAll()
  }
}

export function createMediaLayer(options: MediaLayerOptions = {}): MediaLayer {
  const manifest = normalizeMediaManifest(options.manifest ?? null)
  if (manifest) return new ManagedMediaLayer(manifest, options)
  return new LegacyMediaLayer(options)
}

export async function loadMediaManifestFile(path: string): Promise<MediaManifest | null> {
  try {
    const parsed: unknown = JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, ''))
    return normalizeMediaManifest(parsed)
  } catch {
    return null
  }
}

/**
 * Host helper: import legacy/dev clips that still sit inside a checkout or an
 * older package into `<stateDir>/media` without ever deleting cache entries
 * when the package no longer ships media. Returns the manifest that should be
 * staged for the detached server.
 */
export async function prepareMediaCache(options: {
  cacheDir: string
  pluginRoot: string
  bundledManifest?: MediaManifest | null
  sourceManifestPath?: string | null
  legacySourceDir?: string | null
  now?: () => number
}): Promise<{
  manifest: MediaManifest
  cacheDir: string
  manifestPath: string
  totalBytes: number
  count: number
  imported: number
  reused: number
  items: Array<{ name: string; bytes: number; sha256: string }>
}> {
  const { mkdir, readFile } = await import('node:fs/promises')
  const now = options.now ?? (() => Date.now())
  await mkdir(options.cacheDir, { recursive: true })
  const sourceManifestPath = options.sourceManifestPath ?? join(options.pluginRoot, 'floating', 'media-manifest.json')
  let manifest: MediaManifest | null = null
  try {
    const parsed: unknown = JSON.parse((await readFile(sourceManifestPath, 'utf8')).replace(/^\uFEFF/, ''))
    manifest = normalizeMediaManifest(parsed)
  } catch { /* fall back to bundled manifest or local files */ }
  if (!manifest) manifest = normalizeMediaManifest(options.bundledManifest ?? null)
  if (!manifest) {
    // Legacy/dev checkout with clips but no manifest: derive a local manifest.
    const dir = options.legacySourceDir ?? join(options.pluginRoot, 'floating', 'media')
    const names: string[] = []
    try {
      const entries = await readdir(dir, { withFileTypes: true })
      for (const entry of entries) {
        if (entry.isFile() && MEDIA_NAME_RE.test(entry.name)) names.push(entry.name)
      }
    } catch { /* no source media */ }
    names.sort()
    if (names.length > 0) {
      const items: MediaAsset[] = []
      for (const name of names) {
        const full = join(dir, name)
        const info = await stat(full)
        items.push({
          name,
          bytes: Number(info.size),
          sha256: await sha256File(full),
          url: `https://example.invalid/${name}`,
        })
      }
      manifest = normalizeMediaManifest({
        schema: 'scidata-wallpaper-media/v1',
        version: 'local',
        totalBytes: items.reduce((sum, item) => sum + item.bytes, 0),
        items,
      })
    }
  }
  if (!manifest) {
    throw new Error(`wallpaper media manifest missing: ${sourceManifestPath}`)
  }
  const metadataPath = join(options.cacheDir, CACHE_MANIFEST)
  let meta: CacheMetadata | null = null
  try {
    const parsed: unknown = JSON.parse(await readFile(metadataPath, 'utf8'))
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) meta = parsed as CacheMetadata
  } catch { /* fresh cache */ }
  const known = metadataMap(meta)
  const legacyDir = options.legacySourceDir ?? join(options.pluginRoot, 'floating', 'media')
  let imported = 0
  let reused = 0
  for (const asset of manifest.items) {
    const dest = join(options.cacheDir, asset.name)
    const destSize = await safeStatSize(dest)
    if (destSize === asset.bytes) {
      const prior = known.get(asset.name)
      const ok = prior && prior.bytes === asset.bytes && String(prior.sha256 ?? '').toLowerCase() === asset.sha256
        ? true
        : (await sha256File(dest).catch(() => '')) === asset.sha256
      if (ok) { reused += 1; continue }
      await rm(dest, { force: true }).catch(() => {})
    } else if (destSize > 0) {
      await rm(dest, { force: true }).catch(() => {})
    }
    const legacyPath = join(legacyDir, asset.name)
    const legacySize = await safeStatSize(legacyPath)
    if (legacySize === asset.bytes) {
      const hash = await sha256File(legacyPath).catch(() => '')
      if (hash === asset.sha256) {
        const temp = join(options.cacheDir, `.${asset.name}.${process.pid}.${Date.now()}.tmp`)
        await (await import('node:fs/promises')).copyFile(legacyPath, temp)
        await rm(dest, { force: true }).catch(() => {})
        await rename(temp, dest)
        imported += 1
      }
    }
  }
  await writeJsonAtomic(metadataPath, {
    schema: 'scidata-wallpaper-media/v1',
    version: manifest.version,
    updatedAt: new Date(now()).toISOString(),
    items: manifest.items.map((asset) => ({ name: asset.name, bytes: asset.bytes, sha256: asset.sha256 })),
  })
  return {
    manifest,
    cacheDir: options.cacheDir,
    manifestPath: sourceManifestPath,
    totalBytes: manifest.totalBytes,
    count: manifest.items.length,
    imported,
    reused,
    items: manifest.items.map((asset) => ({ name: asset.name, bytes: asset.bytes, sha256: asset.sha256 })),
  }
}
