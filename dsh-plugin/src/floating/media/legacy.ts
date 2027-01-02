/**
 * Legacy local-directory media layer (no manifest): serves clips already present
 * on disk. Used by old tests and dev checkouts; behavior unchanged from 0.3.35.
 */
import { open, readdir, stat } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { MEDIA_NAME_RE, type MediaEntry, type MediaLayer, type MediaLayerOptions, type MediaRuntimeSettings, type MediaStatus } from './contract.ts'

export class LegacyMediaLayer implements MediaLayer {
  readonly managed = false
  readonly settingsCapable = false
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
  /** Legacy local-directory mode is read-only: runtime settings are a no-op. */
  applySettings(_settings: MediaRuntimeSettings): void {}
  /** Never delete legacy/dev clips from the local checkout; report current state only. */
  async clearCache(): Promise<MediaStatus> { return await this.status() }
  async close(): Promise<void> {}
}

