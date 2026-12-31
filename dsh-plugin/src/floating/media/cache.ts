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
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, open, readFile, readdir, rename, rm, stat, unlink, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import {
  MEDIA_NAME_RE,
  isNetworkFailure,
  normalizeMediaManifest,
  type MediaAsset,
  type MediaItemStatus,
  type MediaManifest,
  type MediaPhase,
  type MediaStatus,
} from './contract.ts'

export interface MediaEntry {
  readonly name: string
  readonly path: string
  readonly bytes: number
  readonly sha256?: string
  /** 0.3.32: path points at the growing `.partial` file and can be read while downloading. */
  readonly streaming?: boolean
}

export interface MediaLayer {
  readonly managed: boolean
  readonly cacheDir: string | null
  status(): Promise<MediaStatus>
  /** Verified clips only (legacy semantics / permanent cache). */
  list(): Promise<MediaEntry[]>
  /** Verified clips plus the primary clip while it is still streaming. */
  playable(): Promise<MediaEntry[]>
  resolve(name: string): Promise<MediaEntry | null>
  resolvePlayable(name: string): Promise<MediaEntry | null>
  /** Read a byte range, waiting for the background download to reach each offset. */
  streamRange(name: string, start: number, end: number, signal?: AbortSignal): AsyncGenerator<Buffer, void, void>
  start(): void
  ensure(): Promise<MediaStatus>
  retry(): Promise<MediaStatus>
  close(): Promise<void>
}

export interface MediaLayerOptions {
  /** Local cache directory (`<stateDir>/media`); never inside the plugin package. */
  readonly cacheDir?: string | null
  /** Parsed out-of-package manifest; when omitted the layer runs in legacy local-dir mode. */
  readonly manifest?: MediaManifest | null
  /** Optional local legacy clips (dev checkout / old package) imported once by host staging. */
  readonly legacyDir?: string | null
  /** Legacy single file alias; kept for old tests and back-compat. */
  readonly mediaFile?: string | null
  readonly fetchImpl?: typeof fetch
  readonly maxAttempts?: number
  readonly retryDelayMs?: number
  readonly requestTimeoutMs?: number
  readonly idleTimeoutMs?: number
  readonly now?: () => number
}

const CACHE_MANIFEST = '.manifest.json'

interface CacheMetadata {
  schema?: string
  version?: string
  updatedAt?: string
  items?: Record<string, { bytes?: number; sha256?: string }> | Array<{ name?: string; bytes?: number; sha256?: string }>
}

function sessionTimestamp(now: () => number): string {
  return new Date(now()).toISOString()
}

async function sha256File(path: string): Promise<string> {
  return await new Promise<string>((resolveHash, rejectHash) => {
    const hash = createHash('sha256')
    const stream = createReadStream(path)
    stream.on('data', (chunk) => hash.update(chunk))
    stream.on('error', rejectHash)
    stream.on('end', () => resolveHash(hash.digest('hex')))
  })
}

async function safeStatSize(path: string): Promise<number> {
  try {
    const info = await stat(path)
    return info.isFile() && info.size > 0 ? Number(info.size) : 0
  } catch {
    return 0
  }
}

function metadataMap(meta: CacheMetadata | null): Map<string, { bytes?: number; sha256?: string }> {
  const out = new Map<string, { bytes?: number; sha256?: string }>()
  if (!meta || !meta.items) return out
  if (Array.isArray(meta.items)) {
    for (const item of meta.items) {
      if (item && typeof item.name === 'string') out.set(item.name, { bytes: item.bytes, sha256: item.sha256 })
    }
  } else if (typeof meta.items === 'object') {
    for (const [name, item] of Object.entries(meta.items)) {
      if (item && typeof item === 'object') out.set(name, item)
    }
  }
  return out
}

async function writeJsonAtomic(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  const temp = `${path}.${process.pid}.${Date.now()}.tmp`
  try {
    await writeFile(temp, JSON.stringify(value, null, 2), 'utf8')
    await rename(temp, path)
  } catch (error) {
    await unlink(temp).catch(() => {})
    throw error
  }
}

class DownloadFailure extends Error {
  readonly network: boolean
  readonly code: 'offline' | 'download-failed' | 'integrity-failed'
  constructor(message: string, code: 'offline' | 'download-failed' | 'integrity-failed') {
    super(message)
    this.name = code === 'offline' ? 'AbortError' : 'MediaDownloadError'
    this.code = code
    this.network = code === 'offline'
  }
}

class ManagedMediaLayer implements MediaLayer {
  readonly managed = true
  readonly cacheDir: string
  private readonly manifest: MediaManifest
  private readonly fetchImpl: typeof fetch
  private readonly maxAttempts: number
  private readonly retryDelayMs: number
  private readonly requestTimeoutMs: number
  private readonly idleTimeoutMs: number
  private readonly now: () => number

  private initPromise: Promise<void> | null = null
  private runPromise: Promise<void> | null = null
  private controller: AbortController | null = null
  private disposed = false

  private verified = new Map<string, MediaEntry>()
  private partialBytes = new Map<string, number>()
  private dataWaiters = new Map<string, Set<() => void>>()
  private phase: MediaPhase = 'idle'
  private current: string | null = null
  private error: string | null = null
  private errorCode: MediaStatus['errorCode'] = null
  private cacheHit = false
  private source: MediaStatus['source'] = 'none'
  private attempts = 0
  private updatedAt = ''

  constructor(manifest: MediaManifest, options: MediaLayerOptions) {
    this.manifest = manifest
    this.cacheDir = options.cacheDir || join(process.cwd(), 'scidata-media-cache')
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch
    this.maxAttempts = Math.max(1, Math.trunc(options.maxAttempts ?? 3))
    this.retryDelayMs = Math.max(0, Math.trunc(options.retryDelayMs ?? 450))
    this.requestTimeoutMs = Math.max(1000, Math.trunc(options.requestTimeoutMs ?? 30000))
    // Slow or congested links can pause between chunks; only abort after a
    // full minute with no bytes so large clips still finish over throttled
    // connections while genuine offline states fail fast on connect errors.
    this.idleTimeoutMs = Math.max(1000, Math.trunc(options.idleTimeoutMs ?? 60000))
    this.now = options.now ?? (() => Date.now())
    this.updatedAt = sessionTimestamp(this.now)
  }

  private filePath(name: string): string {
    return join(this.cacheDir, name)
  }

  private partialPath(name: string): string {
    return join(this.cacheDir, `.${name}.partial`)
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
        this.partialBytes.set(asset.name, await safeStatSize(this.partialPath(asset.name)))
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
          this.partialBytes.delete(asset.name)
          continue
        }
      }
      // Corrupted or wrong-size cache file: remove only this manifest-named cache file.
      await rm(path, { force: true }).catch(() => {})
      this.partialBytes.set(asset.name, await safeStatSize(this.partialPath(asset.name)))
    }
    if (this.verified.size === this.manifest.items.length) {
      this.phase = 'ready'
      this.cacheHit = true
      this.source = 'cache'
      this.updatedAt = sessionTimestamp(this.now)
      await this.writeMetadata().catch(() => {})
    } else if (cacheHitFiles > 0) {
      this.phase = 'idle'
      this.source = 'cache'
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
      retryable: this.phase === 'offline' || this.phase === 'error' || this.phase === 'idle',
      source: this.source,
      cacheHitFiles: readyCount,
      streaming,
      streamingName: streaming ? primary : null,
      updatedAt: this.updatedAt,
      items,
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
    if (this.verified.size < this.manifest.items.length && !this.runPromise && this.phase !== 'offline' && this.phase !== 'error') {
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
    if (this.disposed || this.phase === 'offline' || this.phase === 'error') return null
    if (this.verified.size < this.manifest.items.length && !this.canStreamPrimary() && !this.runPromise) this.beginRun()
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
      const canResolve = name === this.streamableName() && !this.disposed && this.phase !== 'offline' && this.phase !== 'error'
      if (!canResolve) throw new Error('media unavailable')
      if (!this.canStreamPrimary() && !this.runPromise) this.beginRun()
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
          if (!active && !this.runPromise) throw new Error('media stream unavailable')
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

  private beginRun(): void {
    if (this.disposed || this.runPromise) return
    if (this.verified.size === this.manifest.items.length) return
    this.error = null
    this.errorCode = null
    this.attempts = 0
    this.phase = 'checking'
    this.updatedAt = sessionTimestamp(this.now)
    const pending = this.run().catch((error: unknown) => {
      if (this.disposed) return
      const failure = error instanceof DownloadFailure
        ? error
        : new DownloadFailure(error instanceof Error ? error.message : String(error), isNetworkFailure(error) ? 'offline' : 'download-failed')
      this.phase = failure.network ? 'offline' : 'error'
      this.errorCode = failure.code
      this.error = failure.message
      this.current = null
      this.updatedAt = sessionTimestamp(this.now)
      this.notifyAll()
    }).finally(() => {
      this.runPromise = null
      this.controller = null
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
    this.beginRun()
    if (this.runPromise) await this.runPromise
    return this.snapshot()
  }

  async retry(): Promise<MediaStatus> {
    await this.init()
    if (this.verified.size === this.manifest.items.length) return this.snapshot()
    this.error = null
    this.errorCode = null
    this.phase = 'checking'
    this.updatedAt = sessionTimestamp(this.now)
    this.beginRun()
    this.notifyAll()
    return this.snapshot()
  }

  private async run(): Promise<void> {
    this.phase = 'checking'
    this.error = null
    this.errorCode = null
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
      if (this.disposed) return
      if (this.verified.has(asset.name)) continue
      await this.downloadAsset(asset)
      if (this.verified.size === this.manifest.items.length) break
    }
    if (this.verified.size === this.manifest.items.length) {
      this.phase = 'ready'
      this.current = null
      this.error = null
      this.errorCode = null
      this.cacheHit = false
      this.source = 'download'
      this.updatedAt = sessionTimestamp(this.now)
      await this.writeMetadata().catch(() => {})
    }
    this.notifyAll()
  }

  private async downloadAsset(asset: MediaAsset): Promise<void> {
    const urls = [asset.url, ...(asset.fallbackUrls ?? [])]
    let lastFailure: DownloadFailure | null = null
    const partialPath = this.partialPath(asset.name)
    for (let attempt = 1; attempt <= this.maxAttempts; attempt += 1) {
      if (this.disposed) return
      this.attempts += 1
      const url = urls[(attempt - 1) % urls.length]
      try {
        await this.downloadAttempt(asset, url, partialPath)
        return
      } catch (error) {
        if (this.disposed) return
        const failure = error instanceof DownloadFailure
          ? error
          : new DownloadFailure(error instanceof Error ? error.message : String(error), isNetworkFailure(error) ? 'offline' : 'download-failed')
        lastFailure = failure
        this.error = failure.message
        this.errorCode = failure.code
        this.updatedAt = sessionTimestamp(this.now)
        if (failure.code === 'integrity-failed') {
          await rm(partialPath, { force: true }).catch(() => {})
          this.partialBytes.delete(asset.name)
          this.notifyData(asset.name)
        }
        if (attempt < this.maxAttempts) {
          // Keep the phase as downloading while internal retries run so the
          // panel keeps polling progress and only flips to offline/error after
          // every attempt is exhausted.
          this.phase = 'downloading'
          this.notifyData(asset.name)
          await new Promise<void>((resolve) => setTimeout(resolve, this.retryDelayMs * attempt))
        }
      }
    }
    throw lastFailure ?? new DownloadFailure(`下载失败：${asset.name}`, 'download-failed')
  }

  private async downloadAttempt(asset: MediaAsset, url: string, partialPath: string): Promise<void> {
    this.phase = 'downloading'
    this.current = asset.name
    this.error = null
    this.errorCode = null
    this.updatedAt = sessionTimestamp(this.now)
    let existing = await safeStatSize(partialPath)
    if (existing > asset.bytes) {
      await rm(partialPath, { force: true }).catch(() => {})
      existing = 0
    }
    this.partialBytes.set(asset.name, existing)
    this.notifyData(asset.name)
    const controller = new AbortController()
    this.controller = controller
    let timeout: ReturnType<typeof setTimeout> | null = setTimeout(() => controller.abort(), this.requestTimeoutMs)
    const resetTimeout = (ms: number): void => {
      if (timeout) clearTimeout(timeout)
      timeout = setTimeout(() => controller.abort(), ms)
    }
    let response: Response
    try {
      response = await this.fetchImpl(url, {
        redirect: 'follow',
        signal: controller.signal,
        headers: existing > 0 ? { range: `bytes=${existing}-` } : undefined,
      })
    } catch (error) {
      if (timeout) clearTimeout(timeout)
      throw new DownloadFailure(`断网或无法连接资源服务器：${asset.name}（${error instanceof Error ? error.message : String(error)}）`, isNetworkFailure(error) ? 'offline' : 'download-failed')
    }
    if (!response || typeof response !== 'object') {
      if (timeout) clearTimeout(timeout)
      throw new DownloadFailure(`下载失败：${asset.name}（无响应）`, 'download-failed')
    }
    try {
      if (response.status === 416 && existing === asset.bytes) {
        // Already complete on disk; skip straight to verification.
      } else if (!response.ok) {
        throw new DownloadFailure(`下载失败：${asset.name}（HTTP ${response.status}）`, 'download-failed')
      } else {
        let position = existing
        let resume = existing > 0
        if (response.status === 206) {
          const range = typeof response.headers?.get === 'function' ? String(response.headers.get('content-range') ?? '') : ''
          // Only append when the server confirms the partial offset we asked
          // for. A 206 that starts at byte 0 (Range ignored) must restart from
          // scratch instead of writing at `existing` and corrupting the file.
          if (!range || !range.startsWith(`bytes ${existing}-`)) {
            resume = false
            position = 0
          }
        } else if (response.status === 200) {
          resume = false
          position = 0
        }
        const handle = await open(partialPath, resume ? 'r+' : 'w')
        try {
          if (resume) await handle.truncate(existing)
          if (response.body && typeof response.body.getReader === 'function') {
            const reader = response.body.getReader()
            while (true) {
              if (this.disposed) throw new DownloadFailure('下载已取消', 'download-failed')
              const chunk = await reader.read()
              if (chunk.done) break
              if (!chunk.value || chunk.value.length === 0) continue
              const buffer = Buffer.from(chunk.value.buffer, chunk.value.byteOffset, chunk.value.byteLength)
              await handle.write(buffer, 0, buffer.length, position)
              position += buffer.length
              this.partialBytes.set(asset.name, position)
              this.updatedAt = sessionTimestamp(this.now)
              this.notifyData(asset.name)
              if (position > asset.bytes) throw new DownloadFailure(`下载失败：${asset.name}（文件超出预期大小）`, 'integrity-failed')
              resetTimeout(this.idleTimeoutMs)
            }
          } else {
            const buffer = Buffer.from(await response.arrayBuffer())
            if (buffer.length > 0) {
              await handle.write(buffer, 0, buffer.length, position)
              position += buffer.length
              this.partialBytes.set(asset.name, position)
              this.updatedAt = sessionTimestamp(this.now)
              this.notifyData(asset.name)
            }
          }
        } finally {
          await handle.close().catch(() => {})
        }
        if (position !== asset.bytes) {
          throw new DownloadFailure(`下载中断：${asset.name}（${position}/${asset.bytes} 字节，可重试续传）`, 'download-failed')
        }
      }
    } finally {
      if (timeout) clearTimeout(timeout)
    }
    // Integrity gate: only a byte-exact SHA-256 match is promoted to cache.
    this.phase = 'verifying'
    this.current = asset.name
    this.updatedAt = sessionTimestamp(this.now)
    this.notifyData(asset.name)
    const actual = await sha256File(partialPath)
    if (actual !== asset.sha256) {
      await rm(partialPath, { force: true }).catch(() => {})
      this.partialBytes.delete(asset.name)
      this.notifyData(asset.name)
      throw new DownloadFailure(`完整性校验失败：${asset.name}（SHA-256 不匹配，已丢弃并重试）`, 'integrity-failed')
    }
    const finalPath = this.filePath(asset.name)
    await rm(finalPath, { force: true }).catch(() => {})
    await rename(partialPath, finalPath)
    this.verified.set(asset.name, { name: asset.name, path: finalPath, bytes: asset.bytes, sha256: asset.sha256 })
    this.partialBytes.delete(asset.name)
    this.updatedAt = sessionTimestamp(this.now)
    this.notifyData(asset.name)
    await this.writeMetadata().catch(() => {})
  }

  async close(): Promise<void> {
    this.disposed = true
    try { this.controller?.abort() } catch { /* already aborted */ }
    this.notifyAll()
    if (this.runPromise) {
      await Promise.race([
        this.runPromise.catch(() => {}),
        new Promise<void>((resolve) => setTimeout(resolve, 600)),
      ])
    }
    this.notifyAll()
  }
}

class LegacyMediaLayer implements MediaLayer {
  readonly managed = false
  readonly cacheDir: string | null
  private readonly dir: string | null
  private readonly mediaFile: string | null
  private readonly now: () => number

  constructor(options: MediaLayerOptions) {
    this.mediaFile = options.mediaFile ?? null
    this.dir = options.cacheDir ?? (this.mediaFile ? dirname(this.mediaFile) : null)
    this.cacheDir = this.dir
    this.now = options.now ?? (() => Date.now())
  }

  private async statEntry(path: string): Promise<MediaEntry | null> {
    try {
      const info = await stat(path)
      if (!info.isFile() || info.size <= 0) return null
      return { name: basename(path), path, bytes: Number(info.size) }
    } catch {
      return null
    }
  }

  private async scan(): Promise<MediaEntry[]> {
    if (!this.dir) return []
    try {
      const entries = await readdir(this.dir, { withFileTypes: true })
      const names = entries
        .filter((entry) => entry.isFile() && MEDIA_NAME_RE.test(entry.name))
        .map((entry) => entry.name)
        .sort()
      const out: MediaEntry[] = []
      for (const name of names) {
        const item = await this.statEntry(join(this.dir, name))
        if (item) out.push(item)
      }
      return out
    } catch {
      return []
    }
  }

  async list(): Promise<MediaEntry[]> {
    const list = await this.scan()
    if (list.length > 0) return list
    if (this.mediaFile) {
      const single = await this.statEntry(this.mediaFile)
      if (single) return [single]
    }
    return []
  }

  async resolve(name: string): Promise<MediaEntry | null> {
    if (!MEDIA_NAME_RE.test(name)) return null
    if (this.mediaFile && basename(this.mediaFile) === name) {
      const single = await this.statEntry(this.mediaFile)
      if (single) return single
    }
    if (name === 'dashboard.mp4') {
      if (this.mediaFile) {
        const single = await this.statEntry(this.mediaFile)
        if (single) return single
      }
      const list = await this.scan()
      return list[0] ?? null
    }
    const list = await this.scan()
    return list.find((entry) => entry.name === name) ?? null
  }

  async status(): Promise<MediaStatus> {
    const list = await this.list()
    const totalBytes = list.reduce((sum, item) => sum + item.bytes, 0)
    return {
      schema: 'scidata-wallpaper-status/v1',
      version: 'legacy',
      phase: list.length > 0 ? 'ready' : 'idle',
      ready: list.length > 0,
      cacheHit: list.length > 0,
      count: list.length,
      totalCount: list.length,
      readyCount: list.length,
      downloadedBytes: totalBytes,
      totalBytes,
      percent: list.length > 0 ? 100 : 0,
      current: null,
      error: null,
      errorCode: list.length > 0 ? null : 'unavailable',
      offline: false,
      retryable: false,
      source: list.length > 0 ? 'legacy' : 'none',
      cacheHitFiles: list.length,
      streaming: false,
      streamingName: null,
      updatedAt: new Date(this.now()).toISOString(),
      items: list.map((item) => ({ name: item.name, bytes: item.bytes, verified: true, partialBytes: 0, streaming: false })),
    }
  }

  async playable(): Promise<MediaEntry[]> { return await this.list() }
  async resolvePlayable(name: string): Promise<MediaEntry | null> { return await this.resolve(name) }
  async *streamRange(name: string, start: number, end: number, signal?: AbortSignal): AsyncGenerator<Buffer, void, void> {
    const entry = await this.resolve(name)
    if (!entry) throw new Error('media unavailable')
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end < start || end >= entry.bytes) {
      throw new Error('invalid media range')
    }
    let position = start
    while (position <= end) {
      if (signal?.aborted) return
      const resolved = await this.resolve(name)
      if (!resolved) return
      let handle: Awaited<ReturnType<typeof open>> | null = null
      try {
        handle = await open(resolved.path, 'r')
        while (position <= end) {
          if (signal?.aborted) return
          const max = Math.min(256 * 1024, end - position + 1, resolved.bytes - position)
          if (max <= 0) return
          const buffer = Buffer.allocUnsafe(max)
          const { bytesRead } = await handle.read(buffer, 0, max, position)
          if (bytesRead <= 0) break
          position += bytesRead
          yield bytesRead === max ? buffer : buffer.subarray(0, bytesRead)
        }
      } finally {
        if (handle) await handle.close().catch(() => {})
      }
    }
  }
  start(): void {}
  async ensure(): Promise<MediaStatus> { return await this.status() }
  async retry(): Promise<MediaStatus> { return await this.status() }
  async close(): Promise<void> {}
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