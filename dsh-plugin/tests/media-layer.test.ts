// Node environment: out-of-package wallpaper resource pack — cache/download/
// verify/retry/offline behavior + detached loopback server integration.
import { createHash } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  createMediaLayer,
  loadMediaManifestFile,
  normalizeMediaManifest,
  prepareMediaCache,
  type MediaAsset,
  type MediaManifest,
} from '../src/floating/media/index.ts'
import { createFloatingServer } from '../src/floating/server.ts'

function sha256(data: Buffer | string): string {
  return createHash('sha256').update(data).digest('hex')
}

function asset(name: string, body: Buffer, url = `https://example.test/${name}`, fallbackUrls?: string[]): MediaAsset {
  return { name, bytes: body.length, sha256: sha256(body), url, ...(fallbackUrls ? { fallbackUrls } : {}) }
}

function manifest(items: MediaAsset[]): MediaManifest {
  return normalizeMediaManifest({
    schema: 'scidata-wallpaper-media/v1',
    version: '1.0.0',
    totalBytes: items.reduce((sum, item) => sum + item.bytes, 0),
    items,
  })!
}

async function waitFor(check: () => Promise<boolean> | boolean, timeoutMs = 4000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await check()) return true
    await new Promise((resolve) => setTimeout(resolve, 15))
  }
  return false
}

const tempDirs: string[] = []
async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'scidata-media-'))
  tempDirs.push(dir)
  return dir
}

afterAll(async () => {
  for (const dir of tempDirs) await rm(dir, { recursive: true, force: true })
})

describe('wallpaper media layer (0.3.28)', () => {
  it('validates the packaged media manifest and keeps all 15 clips pinned to release assets and SHA-256 hashes', async () => {
    const parsed = await loadMediaManifestFile(join(process.cwd(), 'floating', 'media-manifest.json'))
    const lock = JSON.parse(await readFile(join(process.cwd(), 'scripts', 'media-clips.json'), 'utf8')) as {
      manifestVersion: string
      releaseTag: string
      clips: Array<{ name: string; bytes: number; sha256: string; releaseTag: string; sourceName?: string; fallbackUrl?: string }>
    }
    expect(parsed?.schema).toBe('scidata-wallpaper-media/v1')
    expect(parsed?.version).toBe('1.1.0')
    expect(parsed?.releaseTag).toBe('media-v1.1.0')
    expect(parsed?.items).toHaveLength(15)
    expect(parsed?.totalBytes).toBe(729311640)
    expect(parsed?.items.map((item) => item.name)).toEqual(
      Array.from({ length: 15 }, (_, index) => `dashboard-${String(index + 1).padStart(2, '0')}.mp4`),
    )
    expect(lock.manifestVersion).toBe('1.1.0')
    expect(lock.releaseTag).toBe('media-v1.1.0')
    expect(lock.clips).toHaveLength(15)
    expect(parsed?.items.reduce((sum, item) => sum + item.bytes, 0)).toBe(parsed?.totalBytes)
    for (const item of parsed?.items ?? []) {
      const pinned = lock.clips.find((clip) => clip.name === item.name)
      expect(pinned, item.name).toBeTruthy()
      expect(item.bytes).toBe(pinned?.bytes)
      expect(item.sha256).toBe(pinned?.sha256)
      const legacy = Number(item.name.slice(10, 12)) <= 7
      if (legacy) {
        expect(item.url).toContain('/releases/download/media-v1.0.0/' + item.name)
        expect(item.fallbackUrls?.[0]).toContain('/media-v1.0.0/dsh-plugin/floating/media/' + item.name)
      } else {
        expect(item.url).toBe(`https://github.com/wwweeerrr123/scidata-pipeline/releases/download/media-v1.1.0/${item.name}`)
        expect(item.fallbackUrls).toBeUndefined()
        expect(pinned?.sourceName).toBeTruthy()
      }
      // Legacy clips are committed in the checkout; new clips are release-only
      // assets, but whenever a local staging copy is present it must also match.
      const sourcePath = join(process.cwd(), 'floating', 'media', item.name)
      if (legacy || existsSync(sourcePath)) {
        const bytes = await readFile(sourcePath)
        expect(bytes.length, item.name).toBe(item.bytes)
        expect(sha256(bytes), item.name).toBe(item.sha256)
      }
    }
    expect(normalizeMediaManifest({ schema: 'scidata-wallpaper-media/v1', version: 'x', items: [] })).toBeNull()
    expect(normalizeMediaManifest({ schema: 'scidata-wallpaper-media/v1', version: 'x', items: [{ name: '../evil.mp4' }] })).toBeNull()
  })

  it('0.3.30: upgrades a verified 7-clip cache to the 15-clip manifest without re-downloading legacy clips', async () => {
    const cacheDir = await tempDir()
    const legacyBodies = Array.from({ length: 7 }, (_, index) => Buffer.from(`legacy-clip-${index + 1}-content`))
    const legacyAssets = legacyBodies.map((body, index) => asset(`dashboard-${String(index + 1).padStart(2, '0')}.mp4`, body, `https://example.test/v1/${index + 1}`))
    const legacyManifest = manifest(legacyAssets)
    const firstFetch = vi.fn(async (url: string) => {
      const body = legacyBodies[Number(url.split('/').pop()) - 1]
      return new Response(body, { status: 200, headers: { 'content-length': String(body.length) } })
    })
    const legacyLayer = createMediaLayer({ cacheDir, manifest: legacyManifest, fetchImpl: firstFetch as unknown as typeof fetch, retryDelayMs: 1 })
    expect((await legacyLayer.ensure()).readyCount).toBe(7)
    expect(firstFetch).toHaveBeenCalledTimes(7)
    await legacyLayer.close()

    const newBodies = Array.from({ length: 8 }, (_, index) => Buffer.from(`new-release-clip-${index + 8}-content`))
    const newAssets = newBodies.map((body, index) => {
      const name = `dashboard-${String(index + 8).padStart(2, '0')}.mp4`
      return asset(name, body, `https://example.test/v1.1/${name}`)
    })
    const allItems = [...legacyAssets, ...newAssets]
    const upgradedManifest = normalizeMediaManifest({
      schema: 'scidata-wallpaper-media/v1',
      version: '1.1.0',
      totalBytes: allItems.reduce((sum, item) => sum + item.bytes, 0),
      items: allItems,
    })!
    const calls: string[] = []
    const upgradeFetch = vi.fn(async (url: string) => {
      calls.push(String(url))
      const name = String(url).split('/').pop() ?? ''
      const body = newBodies[Number(name.slice(10, 12)) - 8]
      return new Response(body, { status: 200, headers: { 'content-length': String(body.length) } })
    })
    const upgradedLayer = createMediaLayer({ cacheDir, manifest: upgradedManifest, fetchImpl: upgradeFetch as unknown as typeof fetch, retryDelayMs: 1 })
    const status = await upgradedLayer.ensure()
    expect(status.phase).toBe('ready')
    expect(status.totalCount).toBe(15)
    expect(status.readyCount).toBe(15)
    expect(status.totalBytes).toBe(upgradedManifest.totalBytes)
    expect(status.cacheHit).toBe(false)
    expect(status.source).toBe('download')
    expect(calls).toHaveLength(8)
    expect(calls.every((url) => /\/dashboard-(0[8-9]|1[0-5])\.mp4$/.test(url))).toBe(true)
    for (let index = 0; index < 7; index += 1) {
      expect(await readFile(join(cacheDir, `dashboard-0${index + 1}.mp4`))).toEqual(legacyBodies[index])
    }
    for (let index = 0; index < 8; index += 1) {
      expect(await readFile(join(cacheDir, `dashboard-${String(index + 8).padStart(2, '0')}.mp4`))).toEqual(newBodies[index])
    }
    const metadata = JSON.parse(await readFile(join(cacheDir, '.manifest.json'), 'utf8')) as { version: string; items: unknown[] }
    expect(metadata.version).toBe('1.1.0')
    expect(metadata.items).toHaveLength(15)
    await upgradedLayer.close()

    // Once upgraded, a fully cached 15-clip playlist loads offline with zero fetches.
    const offlineFetch = vi.fn(async () => { throw new TypeError('fetch failed') })
    const offlineLayer = createMediaLayer({ cacheDir, manifest: upgradedManifest, fetchImpl: offlineFetch as unknown as typeof fetch })
    const offlineStatus = await offlineLayer.status()
    expect(offlineStatus.phase).toBe('ready')
    expect(offlineStatus.cacheHit).toBe(true)
    expect(offlineStatus.readyCount).toBe(15)
    expect(offlineFetch).not.toHaveBeenCalled()
    await offlineLayer.close()
  })

  it('downloads with live progress, verifies SHA-256, then serves from local cache without network', async () => {
    const cacheDir = await tempDir()
    const one = Buffer.from('first-wallpaper-clip-content')
    const two = Buffer.from('second-wallpaper-clip-content')
    const m = manifest([asset('dashboard-01.mp4', one), asset('dashboard-02.mp4', two)])
    let releaseSecondChunk: (() => void) | null = null
    const fetchMock = vi.fn(async (url: string) => {
      const body = url.endsWith('dashboard-02.mp4') ? two : one
      if (url.endsWith('dashboard-02.mp4')) {
        const chunkSize = Math.ceil(body.length / 2)
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(body.subarray(0, chunkSize))
            releaseSecondChunk = () => {
              controller.enqueue(body.subarray(chunkSize))
              controller.close()
            }
          },
        })
        return new Response(stream, { status: 200, headers: { 'content-length': String(body.length) } })
      }
      return new Response(body, { status: 200, headers: { 'content-length': String(body.length) } })
    })
    const layer = createMediaLayer({ cacheDir, manifest: m, fetchImpl: fetchMock as unknown as typeof fetch, retryDelayMs: 5 })
    const pending = layer.ensure()
    const sawProgress = await waitFor(async () => {
      const st = await layer.status()
      return st.phase === 'downloading' && st.percent > 0 && st.percent < 100 && st.readyCount === 1
    })
    expect(sawProgress).toBe(true)
    const mid = await layer.status()
    expect(mid.downloadedBytes).toBeGreaterThan(one.length)
    expect(mid.downloadedBytes).toBeLessThan(one.length + two.length)
    expect(typeof releaseSecondChunk).toBe('function')
    releaseSecondChunk!()
    const final = await pending
    expect(final.phase).toBe('ready')
    expect(final.ready).toBe(true)
    expect(final.percent).toBe(100)
    expect(final.readyCount).toBe(2)
    expect(final.totalBytes).toBe(one.length + two.length)
    expect(final.source).toBe('download')
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(await readFile(join(cacheDir, 'dashboard-01.mp4'))).toEqual(one)
    expect(await readFile(join(cacheDir, 'dashboard-02.mp4'))).toEqual(two)
    await layer.close()

    const offlineFetch = vi.fn(async () => { throw new TypeError('fetch failed') })
    const cached = createMediaLayer({ cacheDir, manifest: m, fetchImpl: offlineFetch as unknown as typeof fetch })
    const status = await cached.status()
    expect(status.phase).toBe('ready')
    expect(status.cacheHit).toBe(true)
    expect(status.source).toBe('cache')
    expect(status.readyCount).toBe(2)
    expect((await cached.list()).map((entry) => entry.name)).toEqual(['dashboard-01.mp4', 'dashboard-02.mp4'])
    expect(await cached.resolve('dashboard-01.mp4')).not.toBeNull()
    expect(await cached.resolve('../escape.mp4')).toBeNull()
    expect(offlineFetch).not.toHaveBeenCalled()
    expect((await cached.ensure()).phase).toBe('ready')
    await cached.close()
  })

  it('rejects same-size corrupted cache, falls back to the mirror URL, and retries after offline', async () => {
    const cacheDir = await tempDir()
    const body = Buffer.from('good-clip-bytes-0123456789')
    const m = manifest([asset('dashboard-01.mp4', body, 'https://primary.test/dashboard-01.mp4', ['https://mirror.test/dashboard-01.mp4'])])
    // Seed a same-size corrupt file: init must hash it, reject it, and redownload.
    await writeFile(join(cacheDir, 'dashboard-01.mp4'), Buffer.alloc(body.length, 0x78))
    let offline = true
    const fetchMock = vi.fn(async (url: string) => {
      if (offline) throw new TypeError('fetch failed')
      if (url.startsWith('https://primary.test/')) return new Response('missing', { status: 404 })
      return new Response(body, { status: 200 })
    })
    const layer = createMediaLayer({ cacheDir, manifest: m, fetchImpl: fetchMock as unknown as typeof fetch, maxAttempts: 2, retryDelayMs: 5 })
    const st = await layer.ensure()
    expect(st.phase).toBe('offline')
    expect(st.offline).toBe(true)
    expect(st.errorCode).toBe('offline')
    expect(st.retryable).toBe(true)
    expect(st.ready).toBe(false)
    expect(existsSync(join(cacheDir, 'dashboard-01.mp4'))).toBe(false)
    // Retry succeeds through the fallback mirror and verifies the bytes.
    offline = false
    fetchMock.mockClear()
    const retryStatus = await layer.retry()
    expect(['checking', 'downloading']).toContain(retryStatus.phase)
    const ready = await waitFor(async () => (await layer.status()).phase === 'ready')
    expect(ready).toBe(true)
    const after = await layer.status()
    expect(after.ready).toBe(true)
    expect(after.source).toBe('download')
    expect(fetchMock.mock.calls.some(([url]) => String(url).startsWith('https://mirror.test/'))).toBe(true)
    expect(await readFile(join(cacheDir, 'dashboard-01.mp4'))).toEqual(body)
    await layer.close()
  })

  it('reports integrity failure when the downloaded bytes do not match the manifest, then recovers on retry', async () => {
    const cacheDir = await tempDir()
    const body = Buffer.from('expected-exact-bytes')
    const m = manifest([asset('dashboard-07.mp4', body)])
    let serveWrong = true
    const fetchMock = vi.fn(async () => new Response(serveWrong ? Buffer.alloc(body.length, 0x61) : body, { status: 200 }))
    const layer = createMediaLayer({ cacheDir, manifest: m, fetchImpl: fetchMock as unknown as typeof fetch, maxAttempts: 2, retryDelayMs: 2 })
    const failed = await layer.ensure()
    expect(failed.phase).toBe('error')
    expect(failed.errorCode).toBe('integrity-failed')
    expect(failed.ready).toBe(false)
    expect(existsSync(join(cacheDir, 'dashboard-07.mp4'))).toBe(false)
    expect(existsSync(join(cacheDir, '.dashboard-07.mp4.partial'))).toBe(false)
    serveWrong = false
    await layer.retry()
    expect(await waitFor(async () => (await layer.status()).phase === 'ready')).toBe(true)
    expect(await readFile(join(cacheDir, 'dashboard-07.mp4'))).toEqual(body)
    await layer.close()
  })

  it('prepareMediaCache keeps existing verified cache when the npm package no longer contains videos', async () => {
    const cacheDir = await tempDir()
    const pluginRoot = await tempDir()
    const body = Buffer.from('cached-clip')
    const m = manifest([asset('dashboard-01.mp4', body)])
    await mkdir(join(pluginRoot, 'floating'), { recursive: true })
    await writeFile(join(pluginRoot, 'floating', 'media-manifest.json'), JSON.stringify(m))
    // No floating/media directory in the "package": existing cache must survive.
    await writeFile(join(cacheDir, 'dashboard-01.mp4'), body)
    const prepared = await prepareMediaCache({ cacheDir, pluginRoot, bundledManifest: m })
    expect(prepared.count).toBe(1)
    expect(prepared.imported).toBe(0)
    expect(prepared.reused).toBe(1)
    expect(await readFile(join(cacheDir, 'dashboard-01.mp4'))).toEqual(body)
    expect(JSON.parse(await readFile(join(cacheDir, '.manifest.json'), 'utf8')).schema).toBe('scidata-wallpaper-media/v1')
  })

  it('0.3.32: downloads the primary clip first, exposes it as a streaming entry, serves waiting Range reads, then verifies background clips', async () => {
    const cacheDir = await tempDir()
    const firstBody = Buffer.alloc(300 * 1024)
    for (let index = 0; index < firstBody.length; index += 1) firstBody[index] = index % 251
    const secondBody = Buffer.from('second-background-clip-'.repeat(512))
    const thirdBody = Buffer.from('third-background-clip-'.repeat(512))
    const m = manifest([
      asset('dashboard-01.mp4', firstBody, 'https://example.test/dashboard-01.mp4'),
      asset('dashboard-02.mp4', secondBody, 'https://example.test/dashboard-02.mp4'),
      asset('dashboard-03.mp4', thirdBody, 'https://example.test/dashboard-03.mp4'),
    ])
    const half = Math.floor(firstBody.length / 2)
    let releaseRest: (() => void) | null = null
    const calls: string[] = []
    const fetchMock = vi.fn(async (url: string) => {
      calls.push(String(url))
      const name = String(url).split('/').pop()
      const body = name === 'dashboard-01.mp4' ? firstBody : name === 'dashboard-02.mp4' ? secondBody : thirdBody
      if (name === 'dashboard-01.mp4') {
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(body.subarray(0, half))
            releaseRest = () => {
              controller.enqueue(body.subarray(half))
              controller.close()
            }
          },
        })
        return new Response(stream, { status: 200, headers: { 'content-length': String(body.length) } })
      }
      return new Response(body, { status: 200, headers: { 'content-length': String(body.length) } })
    })
    const layer = createMediaLayer({ cacheDir, manifest: m, fetchImpl: fetchMock as unknown as typeof fetch, retryDelayMs: 1 })
    try {
      const ensurePromise = layer.ensure()
      const streaming = await waitFor(async () => {
        const st = await layer.status()
        return st.phase === 'downloading'
          && st.streaming === true
          && st.streamingName === 'dashboard-01.mp4'
          && st.readyCount === 0
          && st.items[0]?.partialBytes === half
      })
      expect(streaming).toBe(true)
      expect(calls).toEqual(['https://example.test/dashboard-01.mp4'])

      const playable = await layer.playable()
      expect(playable.map((item) => item.name)).toEqual(['dashboard-01.mp4'])
      expect(playable[0]?.streaming).toBe(true)
      expect((await layer.resolvePlayable('dashboard-01.mp4'))?.streaming).toBe(true)
      expect(await layer.resolvePlayable('dashboard-02.mp4')).toBeNull()
      expect((await layer.list()).length).toBe(0)

      const fullIter = layer.streamRange('dashboard-01.mp4', 0, firstBody.length - 1)
      const firstChunk = await fullIter.next()
      expect(firstChunk.done).toBe(false)
      expect(Buffer.compare(firstChunk.value as Buffer, firstBody.subarray(0, half))).toBe(0)
      expect((await layer.status()).ready).toBe(false)

      // A Range request beyond the downloaded prefix waits for the downloader
      // to reach that offset instead of being rejected as unavailable.
      const rangeStart = half + 123
      const rangeEnd = rangeStart + 199
      const rangeIter = layer.streamRange('dashboard-01.mp4', rangeStart, rangeEnd)
      let rangeResolved = false
      const rangePending = rangeIter.next().then((result) => {
        rangeResolved = true
        return result
      })
      await new Promise((resolve) => setTimeout(resolve, 30))
      expect(rangeResolved).toBe(false)
      expect(typeof releaseRest).toBe('function')
      releaseRest!()
      const rangeChunk = await rangePending
      expect(rangeChunk.done).toBe(false)
      expect(Buffer.compare(rangeChunk.value as Buffer, firstBody.subarray(rangeStart, rangeEnd + 1))).toBe(0)
      await rangeIter.return(undefined)

      const chunks: Buffer[] = [firstChunk.value as Buffer]
      for (;;) {
        const next = await fullIter.next()
        if (next.done) break
        chunks.push(next.value as Buffer)
      }
      expect(Buffer.concat(chunks)).toEqual(firstBody)

      const final = await ensurePromise
      expect(final.phase).toBe('ready')
      expect(final.readyCount).toBe(3)
      expect(final.streaming).toBe(false)
      expect(final.streamingName).toBeNull()
      expect(calls).toEqual([
        'https://example.test/dashboard-01.mp4',
        'https://example.test/dashboard-02.mp4',
        'https://example.test/dashboard-03.mp4',
      ])
      const verified = await layer.playable()
      expect(verified.map((item) => item.name)).toEqual(['dashboard-01.mp4', 'dashboard-02.mp4', 'dashboard-03.mp4'])
      expect(verified.every((item) => !item.streaming)).toBe(true)
    } finally {
      await layer.close()
    }
  })
})

describe('floating server managed media cache (0.3.28)', () => {
  let originServer: Server
  let originUrl = ''
  let body = Buffer.alloc(0)
  const rangeRequests: string[] = []

  beforeAll(async () => {
    body = Buffer.from('0123456789abcdefghijklmnopqrstuvwxyz'.repeat(200))
    originServer = createServer((req, res) => {
      if (req.url === '/dashboard-01.mp4') {
        const range = String(req.headers.range ?? '')
        if (range) rangeRequests.push(range)
        const match = /^bytes=(\d+)-$/.exec(range)
        if (match) {
          const start = Number(match[1])
          if (start >= body.length) {
            res.writeHead(416, { 'content-range': `bytes */${body.length}` })
            res.end()
            return
          }
          const part = body.subarray(start)
          res.writeHead(206, { 'content-type': 'video/mp4', 'content-length': String(part.length), 'content-range': `bytes ${start}-${body.length - 1}/${body.length}` })
          res.end(part)
          return
        }
        res.writeHead(200, { 'content-type': 'video/mp4', 'content-length': String(body.length) })
        res.end(body)
        return
      }
      res.writeHead(404)
      res.end('not found')
    })
    await new Promise<void>((resolve) => originServer.listen(0, '127.0.0.1', () => resolve()))
    const address = originServer.address()
    if (!address || typeof address === 'string') throw new Error('no origin port')
    originUrl = `http://127.0.0.1:${address.port}`
  })

  afterAll(async () => {
    await new Promise<void>((resolve) => originServer.close(() => resolve()))
  })

  it('auto-downloads on first /api/media, reports progress status, serves verified bytes, then hits cache', async () => {
    const stateDir = await tempDir()
    const cacheDir = join(stateDir, 'media')
    const manifestPath = join(stateDir, 'staged-media-manifest.json')
    const m = manifest([asset('dashboard-01.mp4', body, `${originUrl}/dashboard-01.mp4`)])
    await writeFile(manifestPath, JSON.stringify(m))

    const server = await createFloatingServer({ stateDir, embedded: undefined, assets: { js: '', css: '' }, version: '0.3.28', mediaDir: cacheDir, mediaManifest: manifestPath })
    try {
      const first = await (await fetch(`${server.url}api/media`)).json() as Record<string, any>
      expect(first.ok).toBe(true)
      expect(first.status.schema).toBe('scidata-wallpaper-status/v1')
      expect(first.status.totalCount).toBe(1)
      expect(first.status.totalBytes).toBe(body.length)
      expect(['idle', 'checking', 'downloading', 'verifying', 'ready']).toContain(first.status.phase)
      expect(first.media.every((item: { url: string; streaming?: boolean }) => item.url !== '/media/dashboard-01.mp4' || first.status.ready || item.streaming === true)).toBe(true)
      const ready = await waitFor(async () => {
        const st = await (await fetch(`${server.url}api/media/status`)).json() as Record<string, any>
        return st.phase === 'ready' && st.ready === true
      }, 5000)
      expect(ready).toBe(true)
      const status = await (await fetch(`${server.url}api/media/status`)).json() as Record<string, any>
      expect(status.readyCount).toBe(1)
      expect(status.percent).toBe(100)
      expect(status.source).toBe('download')
      expect(status.downloadedBytes).toBe(body.length)
      const playlist = await (await fetch(`${server.url}api/media`)).json() as Record<string, any>
      expect(playlist.count).toBe(1)
      expect(playlist.media[0].name).toBe('dashboard-01.mp4')
      const video = await fetch(new URL(playlist.media[0].url, server.url))
      expect(video.status).toBe(200)
      expect(Buffer.from(await video.arrayBuffer())).toEqual(body)
      const health = await (await fetch(`${server.url}api/health`)).json() as Record<string, any>
      expect(health.mediaReady).toBe(true)
      expect(health.mediaPhase).toBe('ready')
      expect(health.mediaStatus.totalBytes).toBe(body.length)
      // Unknown / path traversal names never resolve.
      expect((await fetch(`${server.url}media/..%2Fsecret.mp4`)).status).toBe(404)
    } finally {
      await server.close()
    }

    // Second detached server with the same cache dir + unreachable manifest URL:
    // verified cache plays immediately with zero network dependency.
    const unreachable = manifest([asset('dashboard-01.mp4', body, 'http://127.0.0.1:9/dashboard-01.mp4')])
    const path2 = join(stateDir, 'unreachable-manifest.json')
    await writeFile(path2, JSON.stringify(unreachable))
    const second = await createFloatingServer({ stateDir, embedded: undefined, assets: { js: '', css: '' }, version: '0.3.28', mediaDir: cacheDir, mediaManifest: path2 })
    try {
      const playlist = await (await fetch(`${second.url}api/media`)).json() as Record<string, any>
      expect(playlist.status.phase).toBe('ready')
      expect(playlist.status.cacheHit).toBe(true)
      expect(playlist.count).toBe(1)
      const cachedStatus = await (await fetch(`${second.url}api/media/status`)).json() as Record<string, any>
      expect(cachedStatus.offline).toBe(false)
      expect(cachedStatus.source).toBe('cache')
    } finally {
      await second.close()
    }
  })

  it('offline manifest surfaces offline status + retry endpoint instead of failing the panel', async () => {
    const stateDir = await tempDir()
    const cacheDir = join(stateDir, 'media')
    const manifestPath = join(stateDir, 'offline-manifest.json')
    const m = manifest([asset('dashboard-02.mp4', Buffer.from('clip'), 'http://127.0.0.1:9/dashboard-02.mp4')])
    await writeFile(manifestPath, JSON.stringify(m))
    const server = await createFloatingServer({ stateDir, embedded: undefined, assets: { js: '', css: '' }, version: '0.3.28', mediaDir: cacheDir, mediaManifest: manifestPath })
    try {
      const first = await (await fetch(`${server.url}api/media`)).json() as Record<string, any>
      expect(first.ok).toBe(true)
      // 0.3.32: the primary clip may briefly appear as a streaming entry while
      // the initial attempt is still failing; once offline nothing is playable.
      expect([0, 1]).toContain(first.count)
      const offline = await waitFor(async () => {
        const st = await (await fetch(`${server.url}api/media/status`)).json() as Record<string, any>
        return st.phase === 'offline' && st.offline === true && st.retryable === true
      }, 8000)
      expect(offline).toBe(true)
      const afterOffline = await (await fetch(`${server.url}api/media`)).json() as Record<string, any>
      expect(afterOffline.count).toBe(0)
      expect(afterOffline.media).toEqual([])
      const status = await (await fetch(`${server.url}api/media/status`)).json() as Record<string, any>
      expect(status.errorCode).toBe('offline')
      expect(typeof status.error).toBe('string')
      expect(status.percent).toBe(0)
      const retried = await (await fetch(`${server.url}api/media/retry`, { method: 'POST' })).json() as Record<string, any>
      expect(retried.ok).toBe(true)
      expect(['checking', 'downloading', 'offline']).toContain(retried.phase)
    } finally {
      await server.close()
    }
  })

  it('0.3.32: /api/media exposes the primary clip as streaming and /media serves Range bytes before the download finishes', async () => {
    const stateDir = await tempDir()
    const cacheDir = join(stateDir, 'media')
    const manifestPath = join(stateDir, 'stream-manifest.json')
    const firstBody = Buffer.alloc(240 * 1024)
    for (let index = 0; index < firstBody.length; index += 1) firstBody[index] = (index * 7) % 251
    const secondBody = Buffer.from('second-video-body-'.repeat(200))
    const half = Math.floor(firstBody.length / 2)
    let releaseFirst: (() => void) | null = null
    const streamOrigin = createServer((req, res) => {
      if (req.url === '/dashboard-01.mp4') {
        res.writeHead(200, { 'content-type': 'video/mp4', 'content-length': String(firstBody.length) })
        res.write(firstBody.subarray(0, half))
        releaseFirst = () => {
          try {
            res.end(firstBody.subarray(half))
          } catch {
            res.destroy()
          }
        }
        return
      }
      if (req.url === '/dashboard-02.mp4') {
        res.writeHead(200, { 'content-type': 'video/mp4', 'content-length': String(secondBody.length) })
        res.end(secondBody)
        return
      }
      res.writeHead(404)
      res.end()
    })
    await new Promise<void>((resolve) => streamOrigin.listen(0, '127.0.0.1', () => resolve()))
    const originAddress = streamOrigin.address()
    if (!originAddress || typeof originAddress === 'string') throw new Error('no origin port')
    const streamBase = `http://127.0.0.1:${originAddress.port}`
    const streamManifest = manifest([
      asset('dashboard-01.mp4', firstBody, `${streamBase}/dashboard-01.mp4`),
      asset('dashboard-02.mp4', secondBody, `${streamBase}/dashboard-02.mp4`),
    ])
    await writeFile(manifestPath, JSON.stringify(streamManifest))
    const server = await createFloatingServer({ stateDir, embedded: undefined, assets: { js: '', css: '' }, version: '0.3.32', mediaDir: cacheDir, mediaManifest: manifestPath })
    try {
      const first = await (await fetch(`${server.url}api/media`)).json() as Record<string, any>
      expect(first.ok).toBe(true)
      expect(first.status.ready).toBe(false)
      expect(first.status.readyCount).toBe(0)
      expect(first.count).toBe(1)
      expect(first.media[0].name).toBe('dashboard-01.mp4')
      expect(first.media[0].streaming).toBe(true)

      const response = await fetch(new URL(first.media[0].url, server.url), {
        headers: { range: `bytes=0-${firstBody.length - 1}` },
      })
      expect(response.status).toBe(206)
      expect(response.headers.get('content-range')).toBe(`bytes 0-${firstBody.length - 1}/${firstBody.length}`)
      expect(response.headers.get('content-length')).toBe(String(firstBody.length))
      const reader = response.body!.getReader()
      const firstPart = await reader.read()
      expect(firstPart.done).toBe(false)
      const received = Buffer.from(firstPart.value!)
      expect(received.length).toBeGreaterThan(0)
      expect(received.length).toBeLessThanOrEqual(half)
      expect(Buffer.compare(received, firstBody.subarray(0, received.length))).toBe(0)

      const midStatus = await (await fetch(`${server.url}api/media/status`)).json() as Record<string, any>
      expect(midStatus.ready).toBe(false)
      expect(midStatus.readyCount).toBe(0)
      expect(midStatus.streaming).toBe(true)
      expect(midStatus.streamingName).toBe('dashboard-01.mp4')

      expect(typeof releaseFirst).toBe('function')
      releaseFirst!()
      const parts: Buffer[] = [received]
      for (;;) {
        const chunk = await reader.read()
        if (chunk.done) break
        parts.push(Buffer.from(chunk.value!))
      }
      expect(Buffer.concat(parts)).toEqual(firstBody)

      const ready = await waitFor(async () => {
        const st = await (await fetch(`${server.url}api/media/status`)).json() as Record<string, any>
        return st.phase === 'ready' && st.ready === true && st.readyCount === 2
      }, 6000)
      expect(ready).toBe(true)
      const playlist = await (await fetch(`${server.url}api/media`)).json() as Record<string, any>
      expect(playlist.count).toBe(2)
      expect(playlist.media.map((item: { name: string }) => item.name)).toEqual(['dashboard-01.mp4', 'dashboard-02.mp4'])
      expect(playlist.media.every((item: { streaming?: boolean }) => !item.streaming)).toBe(true)

      const ranged = await fetch(`${server.url}media/dashboard-01.mp4`, { headers: { range: 'bytes=0-9' } })
      expect(ranged.status).toBe(206)
      expect(ranged.headers.get('content-range')).toBe(`bytes 0-9/${firstBody.length}`)
      expect(Buffer.from(await ranged.arrayBuffer())).toEqual(firstBody.subarray(0, 10))
      const invalid = await fetch(`${server.url}media/dashboard-01.mp4`, { headers: { range: `bytes=${firstBody.length}-` } })
      expect(invalid.status).toBe(416)
    } finally {
      if (releaseFirst) (releaseFirst as unknown as () => void)()
      await server.close()
      await new Promise<void>((resolve) => streamOrigin.close(() => resolve()))
    }
  })
})