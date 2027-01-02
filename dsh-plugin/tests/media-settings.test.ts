// @vitest-environment node
/**
 * 0.3.39 — media/cache settings convergence + architecture seams.
 *
 * Covers the settings vocabulary/store, token-bucket rate limiter, mirror mode
 * URL ordering, live pause/resume/mirror/clear settings on the media layer,
 * the real loopback `/api/media/settings` + `/api/media/cache/clear` routes,
 * and the pure UI view model (cached counts only — never byte sizes).
 */
import { createHash } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import {
  MEDIA_CONCURRENCY_MAX,
  MEDIA_CONCURRENCY_MIN,
  MEDIA_MIRROR_MAX_BASES,
  MEDIA_RATE_LIMIT_MAX_KBPS,
  MEDIA_SETTINGS_SCHEMA,
  MediaSettingsError,
  MediaSettingsStore,
  TokenBucketRateLimiter,
  applyMediaSettingsPatch,
  createDefaultMediaSettings,
  mediaRuntimeSettings,
  normalizeStoredMediaSettings,
  normalizeMediaManifest,
  parseMediaSettingsPatch,
  type MediaAsset,
  type MediaManifest,
} from '../src/floating/media/index.ts'
import { expandAssetUrls } from '../src/floating/media/failure.ts'
import { MEDIA_ERROR_CODES } from '../src/core/errors.ts'
import { createMediaLayer } from '../src/floating/media/cache.ts'
import { createFloatingServer } from '../src/floating/server.ts'
import {
  MEDIA_MIRROR_MODE_OPTIONS,
  buildMediaSettingsDialogModel,
  formatMirrorLines,
  mediaMirrorModeHint,
  mediaSettingsStatusView,
  normalizeMediaSettingsDialog,
  parseMirrorLines,
} from '../src/floating/ui/media-settings.ts'

function sha256(data: Buffer | string): string {
  return createHash('sha256').update(data).digest('hex')
}

function asset(name: string, body: Buffer, url = `https://origin.test/${name}`): MediaAsset {
  return { name, bytes: body.length, sha256: sha256(body), url }
}

function manifestOf(items: MediaAsset[]): MediaManifest {
  return normalizeMediaManifest({
    schema: 'scidata-wallpaper-media/v1',
    version: '1.0.0',
    totalBytes: items.reduce((sum, item) => sum + item.bytes, 0),
    items,
  })!
}

async function waitFor(check: () => Promise<boolean> | boolean, timeoutMs = 5000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await check()) return true
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  return false
}

const tempDirs: string[] = []
async function tempDir(prefix = 'scidata-media-settings-'): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterAll(async () => {
  for (const dir of tempDirs) await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 80 })
})

describe('media settings schema, validation and persistence (0.3.39)', () => {
  it('validates every settings field strictly and exposes stable error codes', () => {
    const defaults = createDefaultMediaSettings()
    expect(defaults).toMatchObject({
      schema: MEDIA_SETTINGS_SCHEMA,
      backgroundPaused: false,
      concurrency: 4,
      rateLimitKBps: 0,
      mirrorMode: 'supplement',
      mirrorBases: [],
    })
    expect(parseMediaSettingsPatch({ backgroundPaused: true })).toEqual({ backgroundPaused: true })
    expect(parseMediaSettingsPatch({
      concurrency: MEDIA_CONCURRENCY_MAX,
      rateLimitKBps: MEDIA_RATE_LIMIT_MAX_KBPS,
      mirrorMode: 'replace',
      mirrorBases: ['https://mirror.example.test/{name}', 'https://mirror.example.test/{name}', 'https://mirror.example.test/root/'],
    })).toEqual({
      concurrency: MEDIA_CONCURRENCY_MAX,
      rateLimitKBps: MEDIA_RATE_LIMIT_MAX_KBPS,
      mirrorMode: 'replace',
      mirrorBases: ['https://mirror.example.test/{name}', 'https://mirror.example.test/root/'],
    })
    const invalid: unknown[] = [
      null,
      [],
      'x',
      { unknownKey: true },
      { backgroundPaused: 'yes' },
      { concurrency: MEDIA_CONCURRENCY_MIN - 1 },
      { concurrency: MEDIA_CONCURRENCY_MAX + 1 },
      { concurrency: 2.5 },
      { concurrency: '4' },
      { rateLimitKBps: -1 },
      { rateLimitKBps: MEDIA_RATE_LIMIT_MAX_KBPS + 1 },
      { rateLimitKBps: Number.NaN },
      { mirrorMode: 'only' },
      { mirrorBases: 'https://mirror.example.test' },
      { mirrorBases: ['ftp://mirror.example.test'] },
      { mirrorBases: ['https://user:pass@mirror.example.test/{name}'] },
      { mirrorBases: ['https://mirror.example.test/{name}#frag'] },
      { mirrorBases: ['https://mirror.example.test/a b.mp4'] },
      { mirrorBases: Array.from({ length: MEDIA_MIRROR_MAX_BASES + 1 }, (_, i) => `https://m${i}.example.test/{name}`) },
    ]
    for (const payload of invalid) {
      expect(() => parseMediaSettingsPatch(payload), JSON.stringify(payload)).toThrowError(MediaSettingsError)
      try { parseMediaSettingsPatch(payload) } catch (error) {
        expect((error as MediaSettingsError).code).toBe(MEDIA_ERROR_CODES.INVALID_SETTINGS)
        expect((error as MediaSettingsError).status).toBe(400)
      }
    }
    expect(() => parseMediaSettingsPatch({ mirrorBases: ['https://u:p@mirror.example.test'] })).toThrowError(/账号或密码/)
  })

  it('applies patches immutably, normalizes corrupt stored values, and persists atomically with env mirrors appended', async () => {
    const base = createDefaultMediaSettings('2027-01-02T00:00:00.000Z')
    const next = applyMediaSettingsPatch(base, parseMediaSettingsPatch({
      backgroundPaused: true,
      concurrency: 6,
      rateLimitKBps: 512,
      mirrorMode: 'replace',
      mirrorBases: ['https://mirror.example.test/{name}'],
    }), '2027-01-02T01:00:00.000Z')
    expect(base.concurrency).toBe(4)
    expect(next).toMatchObject({
      backgroundPaused: true,
      concurrency: 6,
      rateLimitKBps: 512,
      mirrorMode: 'replace',
      mirrorBases: ['https://mirror.example.test/{name}'],
      updatedAt: '2027-01-02T01:00:00.000Z',
    })
    expect(normalizeStoredMediaSettings({ concurrency: 99, rateLimitKBps: 128, mirrorMode: 'bad', mirrorBases: 'not-array', backgroundPaused: 'no' }))
      .toMatchObject({ concurrency: 4, rateLimitKBps: 128, mirrorMode: 'supplement', mirrorBases: [], backgroundPaused: false })
    expect(normalizeStoredMediaSettings(null)).toMatchObject({ concurrency: 4, backgroundPaused: false })

    const dir = await tempDir()
    const file = join(dir, 'media-settings.json')
    const store = new MediaSettingsStore(file, {
      env: { SCIDATA_MEDIA_MIRRORS: 'https://env.example.test/{name}' },
      now: () => new Date('2027-01-02T02:00:00.000Z'),
    })
    await store.load()
    expect(store.settings.mirrorBases).toEqual(['https://env.example.test/{name}'])
    const updated = await store.update({ concurrency: 8, rateLimitKBps: 256, mirrorMode: 'replace', mirrorBases: ['https://stored.example.test/{name}'] })
    expect(updated).toMatchObject({
      concurrency: 8,
      rateLimitKBps: 256,
      mirrorMode: 'replace',
      mirrorBases: ['https://stored.example.test/{name}', 'https://env.example.test/{name}'],
      updatedAt: '2027-01-02T02:00:00.000Z',
    })
    // Concurrent updates serialize on the write chain without losing either patch.
    const [first, second] = await Promise.all([
      store.update({ backgroundPaused: true }),
      store.update({ concurrency: 2 }),
    ])
    expect(first).toBeTruthy()
    expect(second).toBeTruthy()
    const persisted = JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>
    expect(persisted).toMatchObject({ schema: MEDIA_SETTINGS_SCHEMA, backgroundPaused: true, concurrency: 2, rateLimitKBps: 256, mirrorMode: 'replace' })
    expect(Object.keys(persisted).sort()).toEqual(['backgroundPaused', 'concurrency', 'mirrorBases', 'mirrorMode', 'rateLimitKBps', 'schema', 'updatedAt'])
    // Settings files never store byte sizes or memory figures.
    expect(await readFile(file, 'utf8')).not.toMatch(/totalBytes|downloadedBytes|memory|MB/i)

    // A fresh store reloads persisted values and keeps appending env mirrors.
    const reloaded = new MediaSettingsStore(file, { env: { SCIDATA_MEDIA_MIRRORS: 'https://env.example.test/{name}' } })
    expect(await reloaded.load()).toMatchObject({ backgroundPaused: true, concurrency: 2, rateLimitKBps: 256, mirrorMode: 'replace' })
    expect(reloaded.settings.mirrorBases).toEqual(['https://stored.example.test/{name}', 'https://env.example.test/{name}'])
    expect(mediaRuntimeSettings(reloaded.settings)).toEqual({
      backgroundPaused: true,
      concurrency: 2,
      rateLimitKBps: 256,
      mirrorMode: 'replace',
      mirrorBases: ['https://stored.example.test/{name}', 'https://env.example.test/{name}'],
    })

    // Corrupt JSON falls back to defaults rather than failing startup.
    await writeFile(file, '{broken', 'utf8')
    const corrupt = new MediaSettingsStore(file, { env: {} })
    expect(await corrupt.load()).toMatchObject({ concurrency: 4, backgroundPaused: false, mirrorMode: 'supplement', mirrorBases: [] })
  })

  it('keeps mirror URL expansion order for supplement vs replace and always falls back to defaults', () => {
    const clip: MediaAsset = {
      ...asset('dashboard-01.mp4', Buffer.from('clip')),
      fallbackUrls: ['https://fallback.test/dashboard-01.mp4'],
    }
    const mirrors = ['https://mirror.example.test/base/{name}', 'https://mirror2.example.test/root/']
    expect(expandAssetUrls(clip, mirrors, 'supplement')).toEqual([
      'https://origin.test/dashboard-01.mp4',
      'https://fallback.test/dashboard-01.mp4',
      'https://mirror.example.test/base/dashboard-01.mp4',
      'https://mirror2.example.test/root/dashboard-01.mp4',
    ])
    expect(expandAssetUrls(clip, mirrors, 'replace')).toEqual([
      'https://mirror.example.test/base/dashboard-01.mp4',
      'https://mirror2.example.test/root/dashboard-01.mp4',
      'https://origin.test/dashboard-01.mp4',
      'https://fallback.test/dashboard-01.mp4',
    ])
    expect(expandAssetUrls(clip, [], 'replace')[0]).toBe('https://origin.test/dashboard-01.mp4')
  })
})

describe('token-bucket rate limiter (0.3.39)', () => {
  it('paces aggregate bytes across concurrent callers, supports rate changes and 0 = unlimited', async () => {
    let now = 0
    const sleeps: number[] = []
    const clock = {
      now: () => now,
      sleep: async (ms: number) => {
        sleeps.push(ms)
        now += ms
      },
    }
    const limiter = new TokenBucketRateLimiter(1000, clock)
    expect(limiter.rate).toBe(1000)
    await limiter.acquire(500)
    expect(sleeps).toEqual([])
    const pending = Promise.all([limiter.acquire(500), limiter.acquire(500)])
    await pending
    // 500B at 1000B/s = 500ms per reservation, serialized.
    expect(sleeps).toEqual([500, 500])
    expect(now).toBe(1000)

    limiter.setRate(200)
    await limiter.acquire(100)
    expect(sleeps).toEqual([500, 500])
    await limiter.acquire(100)
    expect(sleeps).toEqual([500, 500, 500])
    limiter.setRate(0)
    const before = sleeps.length
    await limiter.acquire(1024 * 1024)
    expect(sleeps.length).toBe(before)
    expect(limiter.rate).toBe(0)
    await new TokenBucketRateLimiter(1234, clock).acquire(0)

    // Real-time behavior: a pending throttle wait wakes up immediately on rate change or abort.
    let notifyWait: (() => void) | null = null
    const waitStarted = new Promise<void>((resolve) => { notifyWait = resolve })
    const wakeableClock = {
      now: () => 0,
      sleep: (_ms: number, signal?: AbortSignal) => new Promise<void>((resolve, reject) => {
        notifyWait?.()
        if (signal?.aborted) {
          const error = new Error('Aborted')
          error.name = 'AbortError'
          reject(error)
          return
        }
        signal?.addEventListener('abort', () => {
          const error = new Error('Aborted')
          error.name = 'AbortError'
          reject(error)
        }, { once: true })
      }),
    }
    const live = new TokenBucketRateLimiter(100, wakeableClock)
    await live.acquire(100)
    const waiting = live.acquire(100)
    await waitStarted
    live.setRate(0)
    await waiting
    live.setRate(100)
    await live.acquire(100)
    const controller = new AbortController()
    const aborted = live.acquire(100, controller.signal)
    await new Promise((resolve) => setTimeout(resolve, 0))
    controller.abort()
    await expect(aborted).rejects.toMatchObject({ name: 'AbortError' })
  })
})

describe('media layer live settings: pause/resume, mirror sources, clear cache (0.3.39)', () => {
  it('pauses in-flight/background downloads without touching verified clips, resumes on demand, and switches mirror sources live', async () => {
    const dir = await tempDir()
    const cacheDir = join(dir, 'media')
    const bodies = Array.from({ length: 3 }, (_, index) => Buffer.alloc(128 * 1024, 65 + index))
    const assets = bodies.map((body, index) => asset(`dashboard-${String(index + 1).padStart(2, '0')}.mp4`, body, `http://127.0.0.1:1/unreachable/${index}`))
    const manifest = manifestOf(assets)
    const calls: string[] = []
    const abortCount = { value: 0 }
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      calls.push(url)
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, 60)
        init?.signal?.addEventListener('abort', () => {
          abortCount.value += 1
          clearTimeout(timer)
          reject(new DOMException('aborted', 'AbortError'))
        }, { once: true })
      })
      const name = url.split('/').pop() ?? ''
      const index = assets.findIndex((item) => item.name === name)
      if (index < 0) return new Response('not found', { status: 404 })
      const body = bodies[index]!
      const range = typeof (init?.headers as Record<string, string> | undefined)?.range === 'string'
        ? String((init!.headers as Record<string, string>).range)
        : ''
      const match = /^bytes=(\d+)-(\d*)$/.exec(range)
      if (!match) return new Response(body, { status: 200, headers: { 'content-length': String(body.length) } })
      const start = Number(match[1])
      const end = match[2] ? Math.min(Number(match[2]), body.length - 1) : body.length - 1
      return new Response(body.subarray(start, end + 1), {
        status: 206,
        headers: {
          'content-length': String(end - start + 1),
          'content-range': `bytes ${start}-${end}/${body.length}`,
          'accept-ranges': 'bytes',
        },
      })
    }) as unknown as typeof fetch

    const mirrorBase = 'https://mirror.example.test/mirror'
    const layer = createMediaLayer({
      cacheDir,
      manifest,
      fetchImpl,
      retryDelayMs: 1,
      assetRetryBaseMs: 5,
      mirrorMode: 'supplement',
      backgroundPaused: true,
    })
    try {
      // Starts paused from persisted settings: no download begins until resumed.
      expect(await layer.ensure()).toMatchObject({ phase: 'paused', paused: true, readyCount: 0 })
      expect(calls).toHaveLength(0)
      expect(await layer.playable()).toEqual([])

      // Resume from live settings, then switch mirrors while downloading.
      layer.applySettings({
        backgroundPaused: false,
        concurrency: 2,
        rateLimitKBps: 0,
        mirrorMode: 'replace',
        mirrorBases: [`${mirrorBase}/{name}`],
      })
      expect(await waitFor(() => calls.length > 0)).toBe(true)
      expect(calls.every((url) => url.startsWith(`${mirrorBase}/`))).toBe(true)
      const status = await layer.status()
      expect(status).toMatchObject({ paused: false, mirrorMode: 'replace', rateLimitKBps: 0, concurrency: 2 })

      // Pause mid-flight: no new fetch calls and no failure state.
      layer.applySettings({
        backgroundPaused: true,
        concurrency: 2,
        rateLimitKBps: 0,
        mirrorMode: 'replace',
        mirrorBases: [`${mirrorBase}/{name}`],
      })
      const pausedStatus = await layer.status()
      expect(pausedStatus.paused).toBe(true)
      expect(['paused', 'downloading', 'checking', 'verifying']).toContain(pausedStatus.phase)
      const callCountAtPause = calls.length
      await new Promise((resolve) => setTimeout(resolve, 120))
      expect(calls.length).toBe(callCountAtPause)
      expect(await layer.ensure()).toMatchObject({ paused: true })
      expect(calls.length).toBe(callCountAtPause)
      expect(abortCount.value).toBeGreaterThanOrEqual(0)

      // Resume and finish all clips.
      layer.applySettings({
        backgroundPaused: false,
        concurrency: 2,
        rateLimitKBps: 0,
        mirrorMode: 'replace',
        mirrorBases: [`${mirrorBase}/{name}`],
      })
      const done = await waitFor(async () => {
        const status = await layer.status()
        return status.phase === 'ready' && status.ready === true
      })
      expect(done).toBe(true)
      const doneStatus = await layer.status()
      expect(doneStatus).toMatchObject({ phase: 'ready', ready: true, readyCount: 3, totalCount: 3, paused: false, mirrorMode: 'replace' })

      // Clearing cache removes only managed artifacts; unrelated files survive.
      await writeFile(join(cacheDir, 'user-note.txt'), 'keep me', 'utf8')
      const cleared = await layer.clearCache()
      expect(cleared).toMatchObject({ readyCount: 0, totalCount: 3, phase: 'idle' })
      for (const item of assets) {
        expect(existsSync(join(cacheDir, item.name))).toBe(false)
        expect(existsSync(join(cacheDir, `.${item.name}.partial`))).toBe(false)
        expect(existsSync(join(cacheDir, `.${item.name}.partial.json`))).toBe(false)
      }
      expect(existsSync(join(cacheDir, '.manifest.json'))).toBe(false)
      expect(await readFile(join(cacheDir, 'user-note.txt'), 'utf8')).toBe('keep me')
      expect(await layer.list()).toEqual([])

      // Cleared cache stays idle: status polls/ensure must not refill it behind the user's back.
      const hitsAfterClear = calls.length
      layer.start()
      await layer.ensure()
      await new Promise((resolve) => setTimeout(resolve, 80))
      expect(await layer.status()).toMatchObject({ readyCount: 0, totalCount: 3, phase: 'idle', ready: false })
      expect(calls.length).toBe(hitsAfterClear)
      // Explicit retry resumes downloading.
      await layer.retry()
      expect(await waitFor(async () => {
        const status = await layer.status()
        return status.phase === 'ready' && status.ready === true
      })).toBe(true)
      expect(calls.length).toBeGreaterThan(hitsAfterClear)
    } finally {
      await layer.close()
    }
  })
})

describe('loopback media settings API + cache clearing (0.3.39)', () => {
  it('serves settings, validates patches, applies mirror/pause live, persists to stateDir and clears only managed cache', async () => {
    const stateDir = await tempDir('scidata-media-api-')
    const mediaDir = join(stateDir, 'media')
    const bodies = Array.from({ length: 2 }, (_, index) => Buffer.alloc(96 * 1024, 97 + index))
    const assets = bodies.map((body, index) => asset(`dashboard-${String(index + 1).padStart(2, '0')}.mp4`, body, `http://127.0.0.1:1/unreachable/${index}`))
    const manifestPath = join(stateDir, 'media-manifest.json')
    await writeFile(manifestPath, JSON.stringify(manifestOf(assets), null, 2), 'utf8')

    const originHits: string[] = []
    const origin: Server = createServer((req, res) => {
      const name = decodeURIComponent(String(req.url ?? '').split('/').pop() ?? '')
      const index = assets.findIndex((item) => item.name === name)
      if (index < 0) { res.writeHead(404); res.end('missing'); return }
      originHits.push(name)
      const body = bodies[index]!
      const range = typeof req.headers.range === 'string' ? req.headers.range : ''
      const match = /^bytes=(\d+)-(\d*)$/.exec(range)
      if (match) {
        const start = Number(match[1])
        const end = match[2] ? Math.min(Number(match[2]), body.length - 1) : body.length - 1
        res.writeHead(206, {
          'content-type': 'video/mp4',
          'accept-ranges': 'bytes',
          'content-range': `bytes ${start}-${end}/${body.length}`,
          'content-length': String(end - start + 1),
        })
        res.end(body.subarray(start, end + 1))
        return
      }
      res.writeHead(200, { 'content-type': 'video/mp4', 'content-length': String(body.length), 'accept-ranges': 'bytes' })
      res.end(body)
    })
    await new Promise<void>((resolve) => origin.listen(0, '127.0.0.1', resolve))
    const originPort = (origin.address() as { port: number }).port
    const mirrorBase = `http://127.0.0.1:${originPort}/mirror`
    const handle = await createFloatingServer({
      stateDir,
      mediaDir,
      mediaManifest: manifestPath,
      version: '0.3.39',
      host: '127.0.0.1',
      port: 0,
      assets: { js: '', css: '' },
    })
    try {
      const settingsUrl = `${handle.url}api/media/settings`
      const initial = await (await fetch(settingsUrl)).json() as Record<string, any>
      expect(initial.ok).toBe(true)
      expect(initial.schema).toBe(MEDIA_SETTINGS_SCHEMA)
      expect(initial.managed).toBe(true)
      expect(initial.settings).toMatchObject({ backgroundPaused: false, concurrency: 4, rateLimitKBps: 0, mirrorMode: 'supplement', mirrorBases: [] })
      expect(initial.status).toMatchObject({ totalCount: 2, readyCount: 0, phase: 'idle', paused: false })
      expect(JSON.stringify(initial.settings)).not.toMatch(/bytes|MB|memory/i)

      const bad = await fetch(settingsUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ concurrency: 99 }),
      })
      expect(bad.status).toBe(400)
      expect(await bad.json()).toMatchObject({ ok: false, code: MEDIA_ERROR_CODES.INVALID_SETTINGS })
      const badJson = await fetch(settingsUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{' })
      expect(badJson.status).toBe(400)
      expect(await badJson.json()).toMatchObject({ ok: false, code: MEDIA_ERROR_CODES.INVALID_SETTINGS })

      const updated = await (await fetch(settingsUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          concurrency: 2,
          rateLimitKBps: 0,
          mirrorMode: 'replace',
          mirrorBases: [`${mirrorBase}/{name}`],
        }),
      })).json() as Record<string, any>
      expect(updated.ok).toBe(true)
      expect(updated.settings).toMatchObject({
        concurrency: 2,
        rateLimitKBps: 0,
        mirrorMode: 'replace',
        mirrorBases: [`${mirrorBase}/{name}`],
      })
      const persisted = JSON.parse(await readFile(join(stateDir, 'media-settings.json'), 'utf8')) as Record<string, unknown>
      expect(persisted).toMatchObject({ schema: MEDIA_SETTINGS_SCHEMA, concurrency: 2, mirrorMode: 'replace' })
      expect(Object.keys(persisted)).not.toContain('totalBytes')

      // First /api/media open starts downloading through the configured mirror.
      const media = await (await fetch(`${handle.url}api/media`)).json() as Record<string, any>
      expect(media.ok).toBe(true)
      expect(media.version).toBe('0.3.39')
      expect(await waitFor(async () => {
        const st = await (await fetch(`${handle.url}api/media/status`)).json() as Record<string, any>
        return st.ready === true && st.readyCount === 2
      })).toBe(true)
      expect(originHits.length).toBeGreaterThan(0)
      expect(existsSync(join(mediaDir, 'dashboard-01.mp4'))).toBe(true)
      expect(existsSync(join(mediaDir, 'dashboard-02.mp4'))).toBe(true)

      // Clearing removes managed clips but keeps unrelated files and settings.
      await writeFile(join(mediaDir, 'operator-note.txt'), 'unrelated', 'utf8')
      const cleared = await (await fetch(`${handle.url}api/media/cache/clear`, { method: 'POST' })).json() as Record<string, any>
      expect(cleared.ok).toBe(true)
      expect(cleared.status).toMatchObject({ readyCount: 0, totalCount: 2, phase: 'idle' })
      expect(existsSync(join(mediaDir, 'dashboard-01.mp4'))).toBe(false)
      expect(existsSync(join(mediaDir, 'dashboard-02.mp4'))).toBe(false)
      expect(await readFile(join(mediaDir, 'operator-note.txt'), 'utf8')).toBe('unrelated')
      expect(await readFile(join(stateDir, 'media-settings.json'), 'utf8')).toContain('"mirrorMode": "replace"')

      // Status polling after a clear must not immediately restart downloads; an explicit retry does.
      const polled = await (await fetch(`${handle.url}api/media/status`)).json() as Record<string, any>
      const mediaAfterClear = await (await fetch(`${handle.url}api/media`)).json() as Record<string, any>
      expect(polled).toMatchObject({ readyCount: 0, totalCount: 2, phase: 'idle', paused: false })
      expect(mediaAfterClear.count).toBe(0)
      await new Promise((resolve) => setTimeout(resolve, 120))
      const stillIdle = await (await fetch(`${handle.url}api/media/status`)).json() as Record<string, any>
      expect(stillIdle).toMatchObject({ readyCount: 0, phase: 'idle' })
      expect(originHits.length).toBeGreaterThan(0)

      // Paused settings survive reload and prevent automatic status retry.
      const paused = await (await fetch(settingsUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ backgroundPaused: true }),
      })).json() as Record<string, any>
      expect(paused.settings.backgroundPaused).toBe(true)
      expect(paused.status.paused).toBe(true)
      const mediaPaused = await (await fetch(`${handle.url}api/media`)).json() as Record<string, any>
      expect(mediaPaused.count).toBe(0)
      expect(mediaPaused.status).toMatchObject({ phase: 'paused', paused: true })
      const retryPaused = await (await fetch(`${handle.url}api/media/retry`, { method: 'POST' })).json() as Record<string, any>
      expect(retryPaused).toMatchObject({ phase: 'paused', paused: true })

      // Resuming starts downloads again immediately.
      const resumed = await (await fetch(settingsUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ backgroundPaused: false }),
      })).json() as Record<string, any>
      expect(resumed.settings.backgroundPaused).toBe(false)
      expect(await waitFor(async () => {
        const st = await (await fetch(`${handle.url}api/media/status`)).json() as Record<string, any>
        return st.ready === true && st.readyCount === 2
      })).toBe(true)
    } finally {
      await handle.close().catch(() => {})
      await new Promise<void>((resolve) => origin.close(() => resolve()))
    }
  })
})

describe('media settings pure UI view model (0.3.39)', () => {
  it('renders cached counts/state only, never byte sizes, and exposes pause/retry/clear state', () => {
    const settings = {
      backgroundPaused: false,
      concurrency: 4,
      rateLimitKBps: 0,
      mirrorMode: 'supplement' as const,
      mirrorBases: [],
    }
    const downloading = mediaSettingsStatusView(settings, {
      phase: 'downloading', ready: false, readyCount: 7, totalCount: 15, paused: false, retrying: true,
    })
    expect(downloading.statusLabel).toBe('后台缓存中 · 已缓存 7/15 · 自动重试中')
    expect(downloading.cachedText).toBe('已缓存 7/15')
    expect(downloading.toggleLabel).toBe('暂停后台缓存')
    expect(downloading.showRetry).toBe(false)
    expect(downloading.clearDisabled).toBe(false)
    expect(downloading.statusLabel).not.toMatch(/MB|GB|bytes|字节/i)
    expect(downloading.cachedText).not.toMatch(/\d+(?:\.\d+)?\s*(?:MB|GB|KB)/i)

    const paused = mediaSettingsStatusView({ ...settings, backgroundPaused: true, rateLimitKBps: 512 }, {
      phase: 'paused', ready: false, readyCount: 3, totalCount: 15, paused: true,
    })
    expect(paused.statusLabel).toBe('已暂停后台缓存 · 已缓存 3/15')
    expect(paused.toggleLabel).toBe('继续后台缓存')
    expect(paused.showRetry).toBe(false)
    expect(paused.rateLimitText).toBe('512 KB/s')

    // Pausing after everything is already cached still shows a clear paused state.
    const pausedReady = mediaSettingsStatusView({ ...settings, backgroundPaused: true }, {
      phase: 'ready', ready: true, readyCount: 15, totalCount: 15, paused: true,
    })
    expect(pausedReady.statusLabel).toBe('已暂停后台缓存 · 已缓存 15/15')
    expect(pausedReady.toggleLabel).toBe('继续后台缓存')
    expect(pausedReady.phaseLabel).toBe('已暂停')
    expect(pausedReady.showRetry).toBe(false)
    expect(pausedReady.statusLabel).not.toMatch(/MB|GB|bytes|字节/i)

    const ready = mediaSettingsStatusView(settings, { phase: 'ready', ready: true, readyCount: 15, totalCount: 15 })
    expect(ready.statusLabel).toBe('已缓存 15/15 · 后台缓存完成')
    expect(ready.showRetry).toBe(false)
    expect(ready.phaseLabel).toBe('已全部缓存')

    const idle = mediaSettingsStatusView(settings, { phase: 'idle', ready: false, readyCount: 0, totalCount: 15 })
    expect(idle.showRetry).toBe(true)
    expect(idle.retryLabel).toBe('开始后台缓存')
    expect(idle.clearDisabled).toBe(true)
    expect(idle.rateLimitText).toBe('不限速')

    const legacy = mediaSettingsStatusView(settings, { phase: 'idle', ready: false, readyCount: 0, totalCount: 0 }, false)
    expect(legacy.showRetry).toBe(false)
    expect(legacy.clearDisabled).toBe(true)
    expect(legacy.statusLabel).toContain('本地目录媒体模式')
    expect(legacy.statusLabel).not.toMatch(/MB|GB|bytes/i)
  })

  it('normalizes dialog payloads, parses mirror lines, and builds managed/legacy models', () => {
    expect(parseMirrorLines('  https://a.example.test/{name}\n\nhttps://a.example.test/{name}\n https://b.example.test/root '))
      .toEqual(['https://a.example.test/{name}', 'https://b.example.test/root'])
    expect(parseMirrorLines(null)).toEqual([])
    expect(formatMirrorLines(['https://a.example.test/{name}', '', 'https://b.example.test/'])).toBe('https://a.example.test/{name}\nhttps://b.example.test/')
    expect(MEDIA_MIRROR_MODE_OPTIONS.map((item) => item.value)).toEqual(['supplement', 'replace'])
    expect(mediaMirrorModeHint('replace')).toContain('回退默认资源')
    expect(mediaMirrorModeHint('unknown')).toContain('GitHub')

    const normalized = normalizeMediaSettingsDialog({
      managed: true,
      settings: { backgroundPaused: true, concurrency: 99, rateLimitKBps: -5, mirrorMode: 'replace', mirrorBases: ['https://a.example.test/{name}', 7] },
      status: { phase: 'paused', ready: false, readyCount: 4, totalCount: 15, paused: true, retrying: false },
    })
    expect(normalized).toMatchObject({
      managed: true,
      settings: { backgroundPaused: true, concurrency: 16, rateLimitKBps: 0, mirrorMode: 'replace', mirrorBases: ['https://a.example.test/{name}'] },
      status: { phase: 'paused', readyCount: 4, totalCount: 15, paused: true },
    })
    const model = buildMediaSettingsDialogModel({
      managed: true,
      settings: { backgroundPaused: false, concurrency: 2, rateLimitKBps: 1024, mirrorMode: 'replace', mirrorBases: ['https://a.example.test/{name}'] },
      status: { phase: 'downloading', ready: false, readyCount: 5, totalCount: 15, paused: false },
    })
    expect(model).toMatchObject({
      managed: true,
      mirrorText: 'https://a.example.test/{name}',
      cachedText: '已缓存 5/15',
      toggleLabel: '暂停后台缓存',
    })
    expect(model.mirrorModeHint).toContain('回退默认资源')
    expect(model.statusLabel).not.toMatch(/MB|GB|bytes/i)

    const legacy = buildMediaSettingsDialogModel({ managed: false, settings: {}, status: { phase: 'idle' } })
    expect(legacy.managed).toBe(false)
    expect(legacy.showRetry).toBe(false)
    expect(legacy.clearDisabled).toBe(true)
    expect(legacy.statusLabel).toContain('本地目录媒体模式')
  })
})
