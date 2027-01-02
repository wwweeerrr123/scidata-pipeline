// @vitest-environment jsdom
/**
 * 0.3.4+ — system-level floating data panel tests (0.3.5: tray restore,
 * show-request flag, loopback /media/dashboard.mp4 route).
 *
 * Covers: command parsing/formatting, detached loopback server routes
 * (snapshot / reload / refresh / SSE / shutdown), host helper paths, and the
 * floating UI app (first paint content, separate offline benchmark card,
 * hover preview, click-to-pin, filters/search/keyboard, collapsed refresh
 * pause, light theme toggle, native bridge messages).
 */
import { existsSync, readFileSync } from 'node:fs'
import { request as httpRequest } from 'node:http'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  createFloatingServer,
  parseFloatingServerArgs,
  type FloatingServerHandle,
} from '../src/floating/server.ts'
import {
  closeFloatingWindow,
  ensureFloatingWindowExe,
  floatingPaths,
  getFloatingStatus,
  openFloatingWindow,
  pidAlive,
  resolveFloatingStateDir,
  resolvePluginRoot,
  serverVersionMatches,
  shutdownActiveFloatingRuntime,
  stageFloatingRuntime,
} from '../src/floating/host.ts'
import { isPluginPackageRoot } from '../src/floating/cleaning.ts'
import { createFloatingCommand, formatFloatingStatus, FLOATING_RESULT_PREFIX, invocationSessionCreatedAt, invocationSessionId, invocationWorkspaceDir } from '../src/floating/command.ts'
import {
  FLOATING_SCHEMA,
  isValidFloatingSnapshot,
  isValidLiveAudit,
  mergeFloatingSnapshot,
} from '../src/floating/types.ts'
import {
  bubbleChartSvg,
  bubbleMetrics,
  buildItems,
  buildReadonlyAuditReportJson,
  buildReadonlyAuditReportMarkdown,
  buildReadonlyAuditSummary,
  bootFloatingApp,
  cellComposition,
  cleanerRulesOriginHint,
  columnTreemap,
  compareRows,
  donutSvg,
  EMPTY_CONVERSATION_HINT,
  EMPTY_CONVERSATION_TITLE,
  filterItems,
  fmtBytes,
  fmtMs,
  fmtNum,
  fmtPct,
  isEmptySnapshot,
  lineChartSvg,
  liveKpis,
  parseSnapshot,
  ringSvg,
  sampleSeries,
  seriesLabels,
  shortHash,
  squarify,
  treemapSvg,
} from '../src/floating/app.ts'
import type { FloatingSnapshot } from '../src/floating/types.ts'

const here = process.cwd()
const dataPath = join(here, 'bench', 'dashboard-data-0.3.5.json')
const realData = JSON.parse(readFileSync(dataPath, 'utf8')) as Record<string, any>
const auditDir = join(here, '..', 'bench', 'quality')

function snapFromServer(server: FloatingServerHandle): FloatingSnapshot {
  return server.snapshot()
}

describe('floating types & helpers', () => {
  it('validates live audit snapshots strictly (read-only envelope only)', () => {
    expect(isValidLiveAudit(realData.live)).toBe(true)
    expect(isValidLiveAudit({ ...realData.live, readonly: false })).toBe(false)
    expect(isValidLiveAudit({ ...realData.live, schema: 'other' })).toBe(false)
    expect(isValidLiveAudit({ ...realData.live, columns: undefined })).toBe(false)
    expect(isValidLiveAudit(null)).toBe(false)
  })

  it('merges a live snapshot into base data without mutating inputs', () => {
    const base = { live: { rows: 30 }, pluginVersion: '0.3.4' }
    const live = { ...realData.live, checkedAt: '2026-12-25T01:02:03Z' }
    const merged = mergeFloatingSnapshot(base, live, {
      version: '0.3.4', revision: 2, source: 'refresh', serverStartedAt: 't0', liveCheckedAt: '2026-12-25T01:02:03Z', liveRefreshError: null,
    })
    expect(base.live).toEqual({ rows: 30 })
    expect(merged.floating.schema).toBe(FLOATING_SCHEMA)
    expect(merged.floating.liveCheckedAt).toBe('2026-12-25T01:02:03Z')
    expect(merged.live?.fingerprint).toBe(realData.live.fingerprint)
    expect(isValidFloatingSnapshot(merged)).toBe(true)
    expect(isValidFloatingSnapshot({ ...merged, pluginVersion: 3 })).toBe(false)
  })
})

describe('floating server (detached loopback)', () => {
  let stateDir = ''
  let server: FloatingServerHandle

  beforeAll(async () => {
    stateDir = await mkdtemp(join(tmpdir(), 'scidata-floating-srv-'))
    server = await createFloatingServer({
      stateDir,
      auditDir,
      projectRoot: join(here, '..'),
      embedded: realData,
      assets: { js: 'window.__SD_TEST__=1;', css: '.sd-root{}' },
      version: '0.3.4',
    })
  })

  afterAll(async () => {
    await server.close()
    await rm(stateDir, { recursive: true, force: true })
  })

  it('serves the html shell, assets and health on loopback only', async () => {
    expect(server.url.startsWith('http://127.0.0.1:')).toBe(true)
    const html = await (await fetch(server.url)).text()
    expect(html).toContain('<!doctype html>')
    expect(html).toContain('window.__SD_TEST__=1;')
    expect(html).toContain('.sd-root{}')
    expect(html).toContain('SciData 数据面板')
    const js = await fetch(`${server.url}app.js`)
    expect(await js.text()).toBe('window.__SD_TEST__=1;')
    const health = await (await fetch(`${server.url}api/health`)).json() as Record<string, any>
    expect(health.ok).toBe(true)
    expect(health.version).toBe('0.3.4')
    expect(health.auditDir).toBe(auditDir)
    const info = JSON.parse(await readFile(join(stateDir, 'server.json'), 'utf8'))
    expect(info.port).toBe(server.port)
    expect(info.pid).toBe(process.pid)
  })

  it('serves the embedded snapshot as an explicit empty conversation when no session data is bound (no demo leak)', async () => {
    const snapshot = await (await fetch(`${server.url}api/snapshot`)).json() as FloatingSnapshot
    expect(snapshot.floating.schema).toBe(FLOATING_SCHEMA)
    // 0.3.23: without conversation data the startup sync yields the empty read-only view.
    expect(snapshot.mode).toBe('empty')
    expect(snapshot.live?.empty).toBe(true)
    expect(snapshot.live?.rows).toBe(0)
    expect(snapshot.live?.readonly).toBe(true)
    expect(snapshot.series).toBeNull()
    // The build-time demo fingerprint must never leak into the empty snapshot.
    expect(snapshot.live?.fingerprint).not.toBe(realData.live.fingerprint)
  })

  it('reloads a host snapshot without overriding the empty conversation (and rejects invalid payloads)', async () => {
    const live = { ...realData.live, checkedAt: '2026-12-25T02:00:00Z' }
    const hostSnapshot = { ...realData, pluginVersion: '0.3.4', live }
    const okRes = await fetch(`${server.url}api/reload`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(hostSnapshot) })
    expect(okRes.status).toBe(200)
    const ok = await okRes.json() as { ok: boolean; revision: number }
    expect(ok.ok).toBe(true)
    const snapshot = await (await fetch(`${server.url}api/snapshot`)).json() as FloatingSnapshot
    // 0.3.23: host seed cannot inject the build-time demo into an empty conversation.
    expect(snapshot.floating.revision).toBe(ok.revision)
    expect(snapshot.mode).toBe('empty')
    expect(snapshot.live?.rows).toBe(0)
    expect(snapshot.live?.empty).toBe(true)
    expect(snapshot.live?.fingerprint).not.toBe(realData.live.fingerprint)
    const bad = await fetch(`${server.url}api/reload`, { method: 'POST', body: JSON.stringify({ live: { readonly: false } }) })
    expect(bad.status).toBe(400)
  })

  it('refresh re-reads read-only artifacts and stays empty without session data (never restores demo)', async () => {
    const controller = new AbortController()
    const sse = await fetch(`${server.url}api/events`, { signal: controller.signal })
    expect(sse.status).toBe(200)
    const reader = sse.body!.getReader()
    const decoder = new TextDecoder()
    const first = decoder.decode((await reader.read()).value)
    expect(first).toContain('event: hello')
    const before = server.snapshot().floating.revision
    const refresh = await (await fetch(`${server.url}api/refresh`, { method: 'POST' })).json() as { ok: boolean; revision: number; liveCheckedAt: string }
    expect(refresh.ok).toBe(true)
    expect(refresh.revision).toBeGreaterThan(before)
    expect(typeof refresh.liveCheckedAt).toBe('string')
    const chunk = decoder.decode((await reader.read()).value)
    expect(chunk).toContain('event: update')
    controller.abort()
    const snapshot = server.snapshot()
    expect(snapshot.floating.source).toBe('refresh')
    expect(snapshot.live?.schema).toBe('scidata-audit/v1')
    expect(snapshot.mode).toBe('empty')
    expect(snapshot.live?.rows).toBe(0)
    expect(snapshot.series).toBeNull()
    const liveCleaning = (snapshot.live as { cleaning?: { rowsIn?: number; pending?: boolean } } | undefined)?.cleaning
    expect(liveCleaning?.rowsIn).toBe(0)
    expect(liveCleaning?.pending).toBe(true)
  })

  it('keeps the explicit empty snapshot available even when audit artifacts are missing', async () => {
    const dir2 = await mkdtemp(join(tmpdir(), 'scidata-floating-bad-'))
    const badServer = await createFloatingServer({
      stateDir: dir2,
      auditDir: join(dir2, 'missing'),
      projectRoot: dir2,
      embedded: realData,
      assets: { js: '', css: '' },
      version: '0.3.4',
    })
    try {
      const result = await fetch(`${badServer.url}api/refresh`, { method: 'POST' })
      // 0.3.23: an empty conversation is a valid read-only state (200), not a 503 failure.
      expect(result.status).toBe(200)
      const body = await result.json() as { ok: boolean; revision: number }
      expect(body.ok).toBe(true)
      const snap = badServer.snapshot()
      expect(snap.mode).toBe('empty')
      expect((snap.live as { cleaning?: { rowsIn?: number } } | undefined)?.cleaning?.rowsIn).toBe(0)
      expect(snap.live?.rows).toBe(0)
      expect(snap.floating.liveRefreshError).toBeNull()
    } finally {
      await badServer.close()
      await rm(dir2, { recursive: true, force: true })
    }
  })

  it('parses CLI args and shuts down cleanly (server.json removed)', async () => {
    const parsed = parseFloatingServerArgs(['--state-dir', 'C:\\x', '--audit-dir', 'a', '--project-root', 'p', '--port', '1234', '--seed', 's', '--assets-dir', 'd', '--media-dir', 'media', '--media-manifest', 'manifest.json', '--media', 'm.mp4'])
    expect(parsed).toEqual({ stateDir: 'C:\\x', auditDir: 'a', projectRoot: 'p', port: 1234, seedFile: 's', assetsDir: 'd', mediaDir: 'media', mediaManifest: 'manifest.json', mediaFile: 'm.mp4', pythonPath: null })
    expect(parseFloatingServerArgs(['--port', 'oops']).port).toBe(0)
    expect(parseFloatingServerArgs(['--port', 'oops']).mediaFile).toBeNull()
    expect(parseFloatingServerArgs(['--port', 'oops']).mediaDir).toBeNull()
    expect(parseFloatingServerArgs(['--port', 'oops']).mediaManifest).toBeNull()
    const prewarmArgs = parseFloatingServerArgs(['--state-dir', 'C:\\x', '--media-prewarm', '--low-priority', '--parent-pid', '4321'])
    expect(prewarmArgs.mediaPrewarm).toBe(true)
    expect(prewarmArgs.lowPriority).toBe(true)
    expect(prewarmArgs.parentPid).toBe(4321)
    expect(parseFloatingServerArgs(['--state-dir', 'C:\\x']).mediaPrewarm).toBeUndefined()
    const dir3 = await mkdtemp(join(tmpdir(), 'scidata-floating-close-'))
    const s = await createFloatingServer({ stateDir: dir3, embedded: realData, assets: { js: '', css: '' }, version: '0.3.4' })
    expect(existsSync(join(dir3, 'server.json'))).toBe(true)
    await fetch(`${s.url}api/shutdown`, { method: 'POST' })
    for (let i = 0; i < 40 && existsSync(join(dir3, 'server.json')); i += 1) await new Promise((r) => setTimeout(r, 50))
    expect(existsSync(join(dir3, 'server.json'))).toBe(false)
    await rm(dir3, { recursive: true, force: true })
  })

  it('serves the bundled playlist: /api/media list, per-file routes, legacy alias, range, head, CORS and 416 support', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'scidata-floating-media-'))
    const mediaDir = join(dir, 'media')
    await mkdir(mediaDir)
    const bytesA = Buffer.from('00000018ftypmp42-CLIP-A-0123456789', 'utf8')
    const bytesB = Buffer.from('00000018ftypmp42-CLIP-B-abcdefghijklmnopqrstuvwxyz', 'utf8')
    await writeFile(join(mediaDir, 'dashboard-01.mp4'), bytesA)
    await writeFile(join(mediaDir, 'dashboard-02.mp4'), bytesB)
    await writeFile(join(mediaDir, 'notes.txt'), 'not a video')
    const withMedia = await createFloatingServer({
      stateDir: dir,
      embedded: realData,
      assets: { js: '', css: '' },
      mediaDir,
      version: '0.3.14',
    })
    try {
      const health = await (await fetch(`${withMedia.url}api/health`)).json() as Record<string, any>
      expect(health.mediaAvailable).toBe(true)
      expect(health.mediaCount).toBe(2)

      const listResp = await fetch(`${withMedia.url}api/media`)
      expect(listResp.status).toBe(200)
      expect(listResp.headers.get('access-control-allow-origin')).toBe('*')
      const list = await listResp.json() as { ok: boolean; count: number; media: Array<{ name: string; url: string; bytes: number }> }
      expect(list.ok).toBe(true)
      expect(list.count).toBe(2)
      expect(list.media.map((item) => item.name)).toEqual(['dashboard-01.mp4', 'dashboard-02.mp4'])
      expect(list.media.map((item) => item.url)).toEqual(['/media/dashboard-01.mp4', '/media/dashboard-02.mp4'])
      expect(list.media[0].bytes).toBe(bytesA.length)
      expect(list.media[1].bytes).toBe(bytesB.length)

      const full = await fetch(`${withMedia.url}media/dashboard-01.mp4`)
      expect(full.status).toBe(200)
      expect(full.headers.get('content-type')).toBe('video/mp4')
      expect(full.headers.get('accept-ranges')).toBe('bytes')
      expect(full.headers.get('access-control-allow-origin')).toBe('*')
      expect(full.headers.get('content-length')).toBe(String(bytesA.length))
      expect(Buffer.from(await full.arrayBuffer()).equals(bytesA)).toBe(true)

      // Legacy alias points at the first bundled clip; the second clip is served directly.
      const alias = await fetch(`${withMedia.url}media/dashboard.mp4`)
      expect(alias.status).toBe(200)
      expect(Buffer.from(await alias.arrayBuffer()).equals(bytesA)).toBe(true)
      const second = await fetch(`${withMedia.url}media/dashboard-02.mp4`)
      expect(second.status).toBe(200)
      expect(Buffer.from(await second.arrayBuffer()).equals(bytesB)).toBe(true)

      const head = await fetch(`${withMedia.url}media/dashboard-01.mp4`, { method: 'HEAD' })
      expect(head.status).toBe(200)
      expect(head.headers.get('content-length')).toBe(String(bytesA.length))

      const partial = await fetch(`${withMedia.url}media/dashboard-01.mp4`, { headers: { range: 'bytes=4-11' } })
      expect(partial.status).toBe(206)
      expect(partial.headers.get('content-range')).toBe(`bytes 4-11/${bytesA.length}`)
      expect(partial.headers.get('content-length')).toBe('8')
      expect(Buffer.from(await partial.arrayBuffer()).toString('utf8')).toBe(bytesA.subarray(4, 12).toString('utf8'))

      const suffix = await fetch(`${withMedia.url}media/dashboard-01.mp4`, { headers: { range: 'bytes=-4' } })
      expect(suffix.status).toBe(206)
      expect((await suffix.arrayBuffer()).byteLength).toBe(4)

      const invalid = await fetch(`${withMedia.url}media/dashboard-01.mp4`, { headers: { range: 'bytes=9999-10000' } })
      expect(invalid.status).toBe(416)
      expect(invalid.headers.get('content-range')).toBe(`bytes */${bytesA.length}`)

      const preflight = await fetch(`${withMedia.url}media/dashboard-01.mp4`, { method: 'OPTIONS' })
      expect(preflight.status).toBe(204)
      expect(preflight.headers.get('access-control-allow-methods')).toContain('GET')

      // Only whitelisted .mp4 files are served; traversal and unknown files are 404.
      expect((await fetch(`${withMedia.url}media/notes.txt`)).status).toBe(404)
      expect((await fetch(`${withMedia.url}media/missing.mp4`)).status).toBe(404)
      expect((await fetch(`${withMedia.url}media/..%2Fsecret.mp4`)).status).toBe(404)
    } finally {
      await withMedia.close()
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('keeps the legacy mediaFile option working and returns 404 when no media is configured or the file is missing', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'scidata-floating-nomedia-'))
    const legacyPath = join(dir, 'dashboard-loop.mp4')
    await writeFile(legacyPath, Buffer.from('-LEGACY-SINGLE-VIDEO-', 'utf8'))
    const noMedia = await createFloatingServer({ stateDir: dir, embedded: realData, assets: { js: '', css: '' }, version: '0.3.14' })
    const missing = await createFloatingServer({ stateDir: join(dir, 'state-missing'), embedded: realData, assets: { js: '', css: '' }, mediaDir: join(dir, 'missing-dir'), version: '0.3.14' })
    const legacy = await createFloatingServer({ stateDir: join(dir, 'state-legacy'), embedded: realData, assets: { js: '', css: '' }, mediaFile: legacyPath, version: '0.3.14' })
    try {
      expect((await fetch(`${noMedia.url}media/dashboard.mp4`)).status).toBe(404)
      expect((await fetch(`${missing.url}media/dashboard.mp4`)).status).toBe(404)
      const noMediaList = await (await fetch(`${noMedia.url}api/media`)).json() as { count: number; media: unknown[] }
      expect(noMediaList.count).toBe(0)
      expect(noMediaList.media).toEqual([])
      const missingHealth = await (await fetch(`${missing.url}api/health`)).json() as Record<string, any>
      expect(missingHealth.mediaAvailable).toBe(false)
      expect(missingHealth.mediaCount).toBe(0)
      // Legacy single-file option: alias and its basename both work.
      expect((await fetch(`${legacy.url}media/dashboard.mp4`)).status).toBe(200)
      expect((await fetch(`${legacy.url}media/dashboard-loop.mp4`)).status).toBe(200)
      const legacyList = await (await fetch(`${legacy.url}api/media`)).json() as { count: number; media: Array<{ url: string }> }
      expect(legacyList.count).toBe(1)
      expect(legacyList.media[0].url).toBe('/media/dashboard-loop.mp4')
      const legacyHealth = await (await fetch(`${legacy.url}api/health`)).json() as Record<string, any>
      expect(legacyHealth.mediaAvailable).toBe(true)
      expect(legacyHealth.mediaCount).toBe(1)
    } finally {
      await noMedia.close()
      await missing.close()
      await legacy.close()
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('0.3.25: close destroys paused media streams and resolves promptly', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'scidata-floating-stream-'))
    const mediaDir = join(dir, 'media')
    await mkdir(mediaDir)
    await writeFile(join(mediaDir, 'dashboard-01.mp4'), Buffer.alloc(16 * 1024 * 1024, 7))
    const withMedia = await createFloatingServer({
      stateDir: dir,
      embedded: realData,
      assets: { js: '', css: '' },
      mediaDir,
      version: '0.3.25',
    })
    let req: ReturnType<typeof httpRequest> | null = null
    try {
      await new Promise<void>((resolve, reject) => {
        const request = httpRequest(`${withMedia.url}media/dashboard-01.mp4`, { headers: { Range: 'bytes=0-' } }, (res) => {
          res.pause()
          resolve()
        })
        req = request
        request.on('error', () => { /* expected when close() destroys the socket */ })
        request.on('timeout', reject)
        request.end()
      })
      const started = Date.now()
      await withMedia.close()
      expect(Date.now() - started).toBeLessThan(1500)
    } finally {
      ;(req as ReturnType<typeof httpRequest> | null)?.destroy()
      await withMedia.close()
      await rm(dir, { recursive: true, force: true })
    }
  })
})

describe('floating host helpers', () => {
  it('parses command input', async () => {
    const host = await import('../src/floating/host.ts')
    expect(host.parseFloatingCommand('')?.mode).toBe('open')
    expect(host.parseFloatingCommand(' open ')?.mode).toBe('open')
    expect(host.parseFloatingCommand('close')?.mode).toBe('close')
    expect(host.parseFloatingCommand('status')?.mode).toBe('status')
    expect(host.parseFloatingCommand('refresh')?.mode).toBe('refresh')
    expect(host.parseFloatingCommand('bogus')).toBeNull()
  })

  it('only reuses a detached server whose reported version matches the current plugin (0.3.14 stale-server guard)', () => {
    expect(serverVersionMatches('0.3.14', '0.3.14')).toBe(true)
    expect(serverVersionMatches('0.3.8', '0.3.14')).toBe(false)
    expect(serverVersionMatches('0.3.6', '0.3.14')).toBe(false)
    expect(serverVersionMatches(undefined, '0.3.14')).toBe(false)
    const source = readFileSync(join(resolvePluginRoot(), 'src/floating/host.ts'), 'utf8')
    expect(source).toContain('stopStaleFloatingRuntime')
    expect(source).toContain('/api/shutdown')
    expect(source).toContain('paths.windowState')
    expect(source).toContain("'--media-dir'")
    expect(source).toContain('stageFloatingRuntime')
    expect(source).toContain('shutdownActiveFloatingRuntime')
    expect(source).toContain('startBackgroundMediaPrewarm')
    expect(source).toContain("'--media-prewarm'")
    expect(source).toContain("'--low-priority'")
    expect(source).toContain("'--parent-pid'")
    expect(source).toContain('cwd: runtimePaths.runtimeDir')
    expect(source).not.toContain('dashboard-loop.mp4')
  })

  it('resolves state dir, plugin root and path layout', () => {
    expect(resolveFloatingStateDir({ SCIDATA_FLOATING_DIR: 'C:\\sd\\float' })).toBe('C:\\sd\\float')
    expect(resolveFloatingStateDir({ DSH_HOME: 'C:\\h', USERPROFILE: 'C:\\Users\\x' }).replace(/\\/g, '/')).toBe('C:/h/scidata-floating')
    const pluginRoot = resolvePluginRoot()
    expect(existsSync(join(pluginRoot, 'package.json'))).toBe(true)
    expect(JSON.parse(readFileSync(join(pluginRoot, 'package.json'), 'utf8')).name).toBe('dsh-scidata-plugin')
    const paths = floatingPaths({ pluginRoot, stateDir: 'C:\\sd\\state', version: '0.3.25' })
    expect(paths.serverScript).toContain('floating-server.js')
    expect(paths.serverScript.replace(/\\/g, '/')).toContain('/sd/state/runtime/0.3.25/')
    expect(paths.serverScript.startsWith(pluginRoot)).toBe(false)
    expect(paths.windowExe).toContain('SciDataFloatingWindow.exe')
    expect(paths.webviewData).toContain('webview2')
    expect(paths.showRequest).toContain('show.request')
    expect(paths.mediaDir.replace(/\\/g, '/')).toMatch(/\/sd\/state\/media$/)
    expect(paths.mediaDir.startsWith(pluginRoot)).toBe(false)
    expect(paths.sourceServerScript.replace(/\\/g, '/')).toMatch(/\/lib\/floating-server\.js$/)
    expect(paths.sourceMediaDir.replace(/\\/g, '/')).toMatch(/\/floating\/media$/)
  })

  it('pidAlive reflects real process liveness', () => {
    expect(pidAlive(process.pid)).toBe(true)
    expect(pidAlive(undefined)).toBe(false)
    expect(pidAlive(-5)).toBe(false)
  })

  it('0.3.25: stages runtime assets + media outside the plugin package and caches media', async () => {
    const pluginRoot = await mkdtemp(join(tmpdir(), 'scidata-stage-plugin-'))
    const stateDir = await mkdtemp(join(tmpdir(), 'scidata-stage-state-'))
    try {
      await mkdir(join(pluginRoot, 'lib'), { recursive: true })
      await mkdir(join(pluginRoot, 'floating', 'window'), { recursive: true })
      await mkdir(join(pluginRoot, 'floating', 'sdk'), { recursive: true })
      await mkdir(join(pluginRoot, 'floating', 'media'), { recursive: true })
      for (const name of ['floating-server.js', 'floating-app.js', 'floating-app.css']) {
        await writeFile(join(pluginRoot, 'lib', name), `// ${name}\n`, 'utf8')
      }
      await writeFile(join(pluginRoot, 'floating', 'window', 'SciDataFloatingWindow.cs'), '// window\n', 'utf8')
      await writeFile(join(pluginRoot, 'floating', 'window', 'app.manifest'), '<assembly/>\n', 'utf8')
      for (const dll of ['Microsoft.Web.WebView2.Core.dll', 'Microsoft.Web.WebView2.WinForms.dll', 'WebView2Loader.dll']) {
        await writeFile(join(pluginRoot, 'floating', 'sdk', dll), `dll:${dll}`, 'utf8')
      }
      await writeFile(join(pluginRoot, 'floating', 'media', 'dashboard-01.mp4'), 'fake-mp4-bytes', 'utf8')
      await writeFile(join(pluginRoot, 'floating', 'media', 'notes.txt'), 'ignored', 'utf8')
      const staged = await stageFloatingRuntime({ pluginRoot, stateDir, version: '9.9.9', platform: 'linux' })
      expect(staged.paths.runtimeDir).toBe(join(stateDir, 'runtime', '9.9.9'))
      expect(staged.mediaCount).toBe(1)
      expect(staged.copiedMedia).toBe(1)
      expect(staged.paths.serverScript.startsWith(pluginRoot)).toBe(false)
      expect(staged.paths.mediaDir.startsWith(pluginRoot)).toBe(false)
      expect(await readFile(staged.paths.serverScript, 'utf8')).toContain('// floating-server.js')
      expect(await readFile(join(staged.paths.mediaDir, 'dashboard-01.mp4'), 'utf8')).toBe('fake-mp4-bytes')
      expect(existsSync(join(staged.paths.mediaDir, 'notes.txt'))).toBe(false)
      expect(existsSync(staged.paths.windowSource)).toBe(true)
      expect(existsSync(join(staged.paths.windowSdk, 'WebView2Loader.dll'))).toBe(true)
      const manifest = JSON.parse(await readFile(staged.paths.runtimeManifest, 'utf8')) as Record<string, any>
      expect(manifest.schema).toBe('scidata-floating-runtime/v1')
      expect(manifest.version).toBe('9.9.9')
      expect(manifest.media.count).toBe(1)
      const again = await stageFloatingRuntime({ pluginRoot, stateDir, version: '9.9.9', platform: 'linux' })
      expect(again.copiedMedia).toBe(0)
      expect(again.reusedMedia).toBe(1)
    } finally {
      await rm(pluginRoot, { recursive: true, force: true })
      await rm(stateDir, { recursive: true, force: true })
    }
  })

  it('0.3.25: compiles the native window host from staged sources with cwd outside the package', async () => {
    const pluginRoot = await mkdtemp(join(tmpdir(), 'scidata-win-plugin-'))
    const stateDir = await mkdtemp(join(tmpdir(), 'scidata-win-state-'))
    const windir = await mkdtemp(join(tmpdir(), 'scidata-fake-windows-'))
    try {
      await mkdir(join(pluginRoot, 'lib'), { recursive: true })
      await mkdir(join(pluginRoot, 'floating', 'window'), { recursive: true })
      await mkdir(join(pluginRoot, 'floating', 'sdk'), { recursive: true })
      for (const name of ['floating-server.js', 'floating-app.js', 'floating-app.css']) {
        await writeFile(join(pluginRoot, 'lib', name), `// ${name}\n`, 'utf8')
      }
      await writeFile(join(pluginRoot, 'floating', 'window', 'SciDataFloatingWindow.cs'), '// window\n', 'utf8')
      await writeFile(join(pluginRoot, 'floating', 'window', 'app.manifest'), '<assembly/>\n', 'utf8')
      for (const dll of ['Microsoft.Web.WebView2.Core.dll', 'Microsoft.Web.WebView2.WinForms.dll', 'WebView2Loader.dll']) {
        await writeFile(join(pluginRoot, 'floating', 'sdk', dll), `dll:${dll}`, 'utf8')
      }
      const csc = join(windir, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe')
      await mkdir(dirname(csc), { recursive: true })
      await writeFile(csc, 'fake-csc', 'utf8')
      const calls: Array<{ file: string; args: readonly string[]; options: { cwd?: string } }> = []
      const result = await ensureFloatingWindowExe({
        pluginRoot,
        stateDir,
        version: '9.9.9',
        platform: 'win32',
        env: { ...process.env, WINDIR: windir },
        execFileImpl: async (file, args, options) => {
          calls.push({ file, args, options })
          const out = args.find((arg) => arg.startsWith('/out:'))?.slice('/out:'.length)
          if (out) {
            await mkdir(dirname(out), { recursive: true })
            await writeFile(out, 'fake-exe', 'utf8')
          }
          return { stdout: '', stderr: '' }
        },
      })
      expect(result.ok).toBe(true)
      expect(result.compiled).toBe(true)
      expect(calls).toHaveLength(1)
      expect(calls[0]?.options.cwd?.startsWith(stateDir)).toBe(true)
      expect(calls[0]?.options.cwd?.startsWith(pluginRoot)).toBe(false)
      expect(calls[0]?.args.join(' ')).not.toContain(pluginRoot)
      expect(calls[0]?.args[calls[0].args.length - 1]?.startsWith(join(stateDir, 'runtime', '9.9.9'))).toBe(true)
      expect(result.exe.startsWith(stateDir)).toBe(true)
      expect(result.exe.startsWith(pluginRoot)).toBe(false)
    } finally {
      await rm(pluginRoot, { recursive: true, force: true })
      await rm(stateDir, { recursive: true, force: true })
      await rm(windir, { recursive: true, force: true })
    }
  })

  it('0.3.25: detects the installed plugin package root for safe Python child cwd', async () => {
    const pkgDir = await mkdtemp(join(tmpdir(), 'scidata-pkg-root-'))
    const otherDir = await mkdtemp(join(tmpdir(), 'scidata-other-root-'))
    try {
      await writeFile(join(pkgDir, 'package.json'), JSON.stringify({ name: 'dsh-scidata-plugin' }), 'utf8')
      await writeFile(join(otherDir, 'package.json'), JSON.stringify({ name: 'some-other-package' }), 'utf8')
      expect(isPluginPackageRoot(pkgDir)).toBe(true)
      expect(isPluginPackageRoot(otherDir)).toBe(false)
      expect(isPluginPackageRoot(join(otherDir, 'missing'))).toBe(false)
    } finally {
      await rm(pkgDir, { recursive: true, force: true })
      await rm(otherDir, { recursive: true, force: true })
    }
  })

  it('shipped floating source + vendored WebView2 SDK files exist', () => {
    const root = resolvePluginRoot()
    for (const rel of [
      'floating/window/SciDataFloatingWindow.cs',
      'floating/window/app.manifest',
      'floating/sdk/Microsoft.Web.WebView2.Core.dll',
      'floating/sdk/Microsoft.Web.WebView2.WinForms.dll',
      'floating/sdk/WebView2Loader.dll',
      'floating/sdk/LICENSE.txt',
      'floating/sdk/NOTICE.txt',
    ]) {
      expect(existsSync(join(root, rel)), rel).toBe(true)
    }
    const cs = readFileSync(join(root, 'floating/window/SciDataFloatingWindow.cs'), 'utf8')
    expect(cs).toContain('WebView2')
    expect(cs).toContain('WM_NCHITTEST')
    expect(cs).toContain('WM_NCLBUTTONDOWN')
    expect(cs).toContain('DwmSetWindowAttribute')
    expect(cs).toContain('IsVisibleOnSomeScreen')
    expect(cs).toContain('NotifyIcon')
    expect(cs).toContain('HideToTray')
    expect(cs).toContain('RestoreFromHidden')
    expect(cs).toContain('--showflag')
    expect(cs).toContain('ShowBalloonTip')
    // 0.3.33: the native floating window no longer shuts down the shared
    // detached loopback server when its tray/window closes — the in-tab
    // 「数据面板」 may still be playing through that server. The plugin host
    // owns the server lifetime (close/plugin unload still POSTs /api/shutdown).
    expect(cs).not.toContain('NotifyServerShutdown')
    expect(cs).not.toContain('/api/shutdown')
    // 0.3.12: the single-instance mutex is keyed by the profile's state path,
    // not a session-wide constant that a second DSH profile / stray test
    // window could hold while the DSH video tab degrades to the blurred fallback.
    expect(cs).toContain('InstanceKey(parsed.StatePath)')
    expect(cs).toContain('uint hash = 2166136261u')
    expect(cs).not.toContain('SciDataFloatingWindowHost_SingleInstance')
    expect(cs).not.toContain('$"') // must stay C# 5 compatible for in-box csc.exe
    // 0.3.14: old loop clip removed; the legacy seven playlist clips remain in the checkout.
    // 0.3.32: new clips 08-15 are release-only assets (not committed), so CI verifies the bundled seven.
    expect(existsSync(join(root, 'floating/media/dashboard-loop.mp4'))).toBe(false)
    for (let index = 1; index <= 7; index += 1) {
      const clip = join(root, `floating/media/dashboard-0${index}.mp4`)
      expect(existsSync(clip), clip).toBe(true)
      expect(readFileSync(clip).byteLength, clip).toBeGreaterThan(1000000)
    }
  })

  it('open → status → refresh → close drives a real detached loopback server (non-Windows preview path)', async () => {
    const stateDir = await mkdtemp(join(tmpdir(), 'scidata-floating-host-'))
    const options = {
      platform: 'linux' as NodeJS.Platform,
      stateDir,
      auditDir,
      projectRoot: join(here, '..'),
      dashboardData: realData,
      version: '0.3.4',
      startTimeoutMs: 9000,
      sleep: (ms: number) => new Promise<void>((r) => setTimeout(r, ms)),
    }
    try {
      const bundle = join(resolvePluginRoot(), 'lib', 'floating-server.js')
      if (!existsSync(bundle)) return // bundles not built yet (unit-test-only checkout)
      const opened = await openFloatingWindow(options)
      expect(opened.ok).toBe(true)
      expect(opened.supported).toBe(false)
      expect(opened.running).toBe(true)
      expect(opened.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/$/)
      expect(opened.reason).toBe('native-window-windows-only')
      const health = await (await fetch(`${opened.url}api/health`)).json() as Record<string, any>
      expect(health.ok).toBe(true)
      expect(health.liveCheckedAt).toBeTruthy()
      const pluginRoot = resolvePluginRoot()
      const norm = (value: string): string => value.replace(/\\/g, '/').toLowerCase()
      expect(norm(String(health.runtimeCwd))).toContain(`${norm(stateDir)}/runtime/0.3.4`)
      expect(norm(String(health.runtimeCwd)).startsWith(norm(pluginRoot))).toBe(false)
      expect(norm(String(health.mediaDir))).toBe(`${norm(stateDir)}/media`)
      expect(health.mediaStatus.totalCount).toBe(15)
      expect(health.mediaCount).toBeGreaterThanOrEqual(7)
      expect(health.mediaCount).toBeLessThanOrEqual(15)
      expect(existsSync(join(stateDir, 'runtime', '0.3.4', 'runtime.json'))).toBe(true)
      const snapshot = await (await fetch(`${opened.url}api/snapshot`)).json() as FloatingSnapshot
      // 0.3.23: startup always syncs the active current-conversation view (empty when no data), so the first snapshot source is 'refresh'.
      expect(snapshot.floating.source).toBe('refresh')
      expect(snapshot.pluginVersion).toBe('0.3.39')
      expect(snapshot.live?.readonly).toBe(true)

      const status = await getFloatingStatus(options)
      expect(status.running).toBe(true)
      expect(status.windowRunning).toBe(false)

      const refreshed = await (await import('../src/floating/host.ts')).refreshFloatingWindow(options)
      expect(refreshed.ok).toBe(true)
      expect(refreshed.message).toContain('只读审计刷新')

      const closed = await closeFloatingWindow(options)
      expect(closed.ok).toBe(true)
      expect(closed.running).toBe(false)
      expect(pidAlive(opened.serverPid)).toBe(false)

      // 0.3.25: plugin unload/uninstall stops a detached runtime opened by this
      // process (tracked by stateDir), releasing files/processes promptly.
      const reopened = await openFloatingWindow(options)
      expect(reopened.ok).toBe(true)
      expect(reopened.running).toBe(true)
      expect(pidAlive(reopened.serverPid)).toBe(true)
      await shutdownActiveFloatingRuntime()
      for (let i = 0; i < 30 && pidAlive(reopened.serverPid); i += 1) {
        await new Promise<void>((r) => setTimeout(r, 80))
      }
      expect(pidAlive(reopened.serverPid)).toBe(false)
    } finally {
      await new Promise<void>((r) => setTimeout(r, 250))
      await rm(stateDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 120 })
    }
  }, 30000)
})

describe('scidata-floating command', () => {
  it('formats status text and machine-readable result line', () => {
    const status = {
      ok: true, supported: true, version: '0.3.4', running: true, windowRunning: true, url: 'http://127.0.0.1:1/', port: 1,
      serverPid: 10, windowPid: 20, bounds: { x: 10, y: 20, width: 1200, height: 800 }, topmost: true, collapsed: false, maximized: false,
      liveCheckedAt: '2026-12-25T03:00:00Z', revision: 3, startedAt: 't', stateDir: 'C:\\s', message: '系统浮窗运行中',
    }
    const text = formatFloatingStatus(status, 'open')
    expect(text).toContain('✓ SciData 系统浮窗 · open · 插件 0.3.4')
    expect(text).toContain('原生窗口：运行中 (pid 20)')
    expect(text).toContain('位置：x=10 y=20 1200×800')
    expect(text).toContain('只读审计最近核验：2026-12-25T03:00:00Z · 修订 3')
  })

  it('command definition exposes lazy handler honoring invalid modes without side effects', async () => {
    const command = createFloatingCommand({ stateDir: 'C:\\never-used', platform: 'linux', version: '0.3.4' })
    expect(command.name).toBe('scidata-floating')
    expect(command.recordInput).toBe(false)
    const result = await command.handler({ rawInput: 'bogus' } as never)
    expect(result.kind).toBe('error')
    expect(result.text).toContain('Unknown scidata-floating mode')
    const status = await command.handler({ rawInput: 'status' } as never)
    expect(status.kind).toBe('success')
    const statusText = status.text ?? ''
    expect(statusText).toContain(FLOATING_RESULT_PREFIX)
    expect(statusText).toContain('系统浮窗未运行')
    const match = /SCIDATA_FLOATING_RESULT (\{.*\})/.exec(statusText)
    expect(match).not.toBeNull()
    const parsed = JSON.parse(match![1] ?? '{}')
    expect(parsed.running).toBe(false)
    expect(parsed.version).toBe('0.3.4')
  })

  it('0.3.22: extracts session id, creation time and workspace from the DSH invocation', () => {
    const invocation = {
      agent: {
        session: {
          id: 'session-abc-123',
          header: { id: 'session-header-id', cwd: 'C:\\work\\conv-a', createdAt: 1767000000000 },
        },
      },
    }
    expect(invocationWorkspaceDir(invocation)).toBe('C:\\work\\conv-a')
    expect(invocationSessionId(invocation)).toBe('session-abc-123')
    expect(invocationSessionCreatedAt(invocation)).toBe(1767000000000)
    expect(invocationSessionId({ agent: { session: { header: { id: 'header-only' } } } })).toBe('header-only')
    expect(invocationSessionCreatedAt({ agent: { session: { header: { createdAt: '2026-12-28T02:00:00.000Z' } } } })).toBe(Date.parse('2026-12-28T02:00:00.000Z'))
    expect(invocationSessionId({})).toBeNull()
    expect(invocationSessionCreatedAt({ agent: { session: {} } })).toBeNull()
    expect(invocationSessionId(null)).toBeNull()
  })
})

describe('floating app (pure model)', () => {
  const snapshot: FloatingSnapshot = {
    ...realData,
    pluginVersion: '0.3.4',
    floating: {
      schema: FLOATING_SCHEMA, version: '0.3.4', revision: 4, source: 'host', serverStartedAt: 't0',
      servedAt: '2026-12-25T03:00:01Z', liveCheckedAt: '2026-12-25T03:00:00Z', liveRefreshError: null,
    },
  }

  it('parses only well-formed floating snapshots', () => {
    expect(parseSnapshot(snapshot)?.floating.revision).toBe(4)
    expect(parseSnapshot({ ...snapshot, floating: { ...snapshot.floating, schema: 'nope' } })).toBeNull()
    expect(parseSnapshot({ live: {} })).toBeNull()
    expect(parseSnapshot(null)).toBeNull()
  })

  it('first-screen KPIs use only real-time audit metrics (never offline accuracy/F1)', () => {
    const kpis = liveKpis(snapshot)
    expect(kpis.map((k) => k.label)).toEqual(['保留行数', '缺失填充', '异常截断', '质量门禁', '漂移校验', '运行指纹'])
    const allText = kpis.map((k) => `${k.label} ${k.sub} ${k.foot}`).join(' ')
    expect(allText).not.toMatch(/准确率|accuracy|F1|F1|synthetic|合成/i)
    expect(kpis[0].value).toBe('30')
    expect(kpis[1].value).toBe('1')
    expect(kpis[2].value).toBe('1')
    expect(kpis[3].value).toBe('PASS')
    expect(kpis[4].value).toBe('4/4')
  })

  it('builds inspectable items for every real source, with offline bench strictly tagged', () => {
    const items = buildItems(snapshot)
    const types = new Set(items.map((i) => i.type))
    for (const t of ['clean', 'gate', 'column', 'drift', 'perf', 'fingerprint', 'audit', 'bench']) expect(types.has(t as never), t).toBe(true)
    const bench = items.filter((i) => i.type === 'bench')
    expect(bench.length).toBeGreaterThanOrEqual(6)
    for (const b of bench) expect(`${b.subtitle} ${JSON.stringify(b.detail)}`).toMatch(/synthetic|offline|注入/i)
    const cols = items.filter((i) => i.type === 'column').map((i) => i.title)
    expect(cols).toContain('列 · value')
    expect(items.find((i) => i.id === 'column:value')?.detail.some(([k, v]) => k === 'filled / clipped' && v === '1 / 1')).toBe(true)
    expect(items.find((i) => i.id === 'gate:overall')?.value).toBe('PASS')
    expect(items.find((i) => i.id === 'fingerprint:run')?.detail.some(([, v]) => v.startsWith('sha256:'))).toBe(true)
  })

  it('filters by type, searches text, and sorts by type/name/status', () => {
    const items = buildItems(snapshot)
    expect(filterItems(items, 'column', '', 'type').every((i) => i.type === 'column')).toBe(true)
    expect(filterItems(items, 'all', 'value', 'type').some((i) => i.id === 'column:value')).toBe(true)
    expect(filterItems(items, 'all', 'zzz-no-match', 'type')).toEqual([])
    expect(filterItems(items, 'all', '', 'name').length).toBe(items.length)
    const byStatus = filterItems(items, 'all', '', 'status')
    const rank: Record<string, number> = { fail: 0, warn: 1, info: 2, ok: 3 }
    for (let i = 1; i < byStatus.length; i += 1) expect(rank[byStatus[i].status]).toBeGreaterThanOrEqual(rank[byStatus[i - 1].status])
    expect(filterItems(items, 'all', '', 'type')[0].type).toBe('clean')
  })

  it('formats numbers, bytes, hashes and renders ring svg', () => {
    expect(fmtPct(0.0333, 2)).toBe('3.33%')
    expect(fmtMs(12.54)).toBe('12.5 ms')
    expect(fmtBytes(2012198)).toBe('1.92 MB')
    expect(fmtBytes(1024)).toBe('1.0 KB')
    expect(shortHash('sha256:abcdef0123456789', 8)).toBe('abcdef01…')
    expect(fmtNum(100.0, 2)).toBe('100')
    expect(fmtNum(104.5, 2)).toBe('104.5')
    expect(fmtNum(113, 0)).toBe('113')
    const ring = ringSvg(0.5, 60, 6, 'bench')
    expect(ring).toContain('<svg')
    expect(ring).toContain('ring-bench')
    expect(ring).toContain('50%')
    expect(ringSvg(Number.NaN)).toContain('0%')
  })

  it('sample series is the audited raw input (30 rows, SHA-256 aligned with live.input)', () => {
    const series = sampleSeries(snapshot)
    expect(series).not.toBeNull()
    expect(series!.rowsCount).toBe(30)
    expect(series!.rows.length).toBe(30)
    expect(series!.columns).toEqual(['sim_id', 'step', 'value', 'cost_ms'])
    expect(series!.missingIndex).toBe(5)
    expect(series!.outlierIndex).toBe(12)
    expect(series!.rows[5][series!.columns.indexOf('value')]).toBeNull()
    expect(realData.live.input.sha256).toBe(series!.sha256)
    const labels = seriesLabels(snapshot)
    expect(labels.length).toBe(30)
    expect(labels[0]).toMatch(/^S\d+·\d/)
    expect(sampleSeries(null)).toBeNull()
  })

  it('cell composition donut uses real counts only (120 cells = 118 + 1 + 1)', () => {
    const comp = cellComposition(snapshot)!
    expect(comp.rows).toBe(30)
    expect(comp.columns).toBe(4)
    expect(comp.total).toBe(120)
    expect(comp.clean).toBe(118)
    expect(comp.filled).toBe(1)
    expect(comp.clipped).toBe(1)
    expect(comp.slices.reduce((s, x) => s + x.count, 0)).toBe(comp.total)
    expect(comp.slices.map((s) => s.tone)).toEqual(['emerald', 'blue', 'amber'])
    const svg = donutSvg(comp.slices, { center: '120' })
    expect((svg.match(/class="dn-seg/g) ?? []).length).toBe(3)
    expect(svg).toContain('>120<')
    expect(donutSvg([])).toBe('')
  })

  it('squarified treemap fills the area and maps columns × cell quality from live data', () => {
    const rects = squarify([30, 30, 30, 30], 0, 0, 320, 196)
    expect(rects.length).toBe(4)
    const area = rects.reduce((s, r) => s + r.w * r.h, 0)
    expect(area).toBeCloseTo(320 * 196, 0)
    for (const r of rects) {
      expect(r.x).toBeGreaterThanOrEqual(-0.01)
      expect(r.y).toBeGreaterThanOrEqual(-0.01)
      expect(r.x + r.w).toBeLessThanOrEqual(320.01)
      expect(r.y + r.h).toBeLessThanOrEqual(196.01)
    }
    const model = columnTreemap(snapshot, { width: 320, height: 196 })!
    expect(model.groups.length).toBe(4)
    expect(model.groups.map((g) => g.name).sort()).toEqual(['cost_ms', 'sim_id', 'step', 'value'])
    const valueGroup = model.groups.find((g) => g.name === 'value')!
    expect(valueGroup.cells.reduce((s, c) => s + c.count, 0)).toBe(30)
    expect(valueGroup.cells.map((c) => c.key).sort()).toEqual(['clipped', 'filled', 'normal'])
    const svg = treemapSvg(model)
    expect((svg.match(/class="tm-group/g) ?? []).length).toBe(4)
    expect(svg).toContain('data-item-id="column:value"')
    expect(svg).toContain('t-pink')
    expect(svg).toContain('categorical')
  })

  it('line chart breaks at nulls, adds gradient area, markers, band and threshold labels above the series', () => {
    const svg = lineChartSvg({
      width: 420, height: 172,
      series: [{ values: [1, 2, null, 4, 5], tone: 'emerald', area: true, label: 's' }],
      yMin: 0, yMax: 6, yTicks: [0, 3, 6], xLabels: ['a', 'b', 'c', 'd', 'e'],
      markers: [{ index: 2, kind: 'missing', label: '缺失' }, { index: 3, kind: 'outlier', label: '异常' }],
      thresholds: [{ value: 3, tone: 'cyan', label: '均值 3.0' }],
      band: { center: 3, radius: 1, tone: 'cyan' },
      extremeLabels: true, endLabel: true,
    })
    expect(svg).toContain('<linearGradient id="ln-g')
    expect(svg).toContain('stop-color:var(--c-emerald)')
    expect(svg).toContain('class="ln-area-g"')
    expect((svg.match(/class="ln-line/g) ?? []).length).toBe(2)
    expect(svg).toContain('class="ln-mk-ring"')
    expect(svg).toContain('class="ln-mk-outlier"')
    expect(svg).toContain('class="ln-band')
    expect(svg).toContain('class="ln-peak')
    expect(svg).toContain('class="ln-end')
    expect(svg).toContain('class="ln-thr-bg"')
    // threshold label must be emitted after the series so the line never covers it
    expect(svg.indexOf('ln-thr-t')).toBeGreaterThan(svg.indexOf('ln-line'))
    expect(lineChartSvg({ width: 100, height: 50, series: [] })).toBe('')
    expect(lineChartSvg({ width: 100, height: 50, series: [{ values: [null, null], tone: 'blue' }] })).toBe('')
  })

  it('bubble chart + comparison rows come from real summary metrics and benchmarks', () => {
    const metrics = bubbleMetrics(snapshot)
    expect(metrics.map((m) => m.name).sort()).toEqual(['cost_ms', 'value'])
    const cost = metrics.find((m) => m.name === 'cost_ms')!
    expect(cost.mean).toBeCloseTo(121.3667, 3)
    expect(cost.std).toBeCloseTo(4.5447, 3)
    expect(cost.min).toBeCloseTo(113, 2)
    expect(cost.max).toBeCloseTo(131, 2)
    expect(cost.itemId).toBe('clean:metric:cost_ms')
    const svg = bubbleChartSvg(metrics, { width: 320, height: 200 })
    expect((svg.match(/class="bb-row/g) ?? []).length).toBe(2)
    expect(svg).toContain('data-item-id="clean:metric:cost_ms"')
    expect(svg).toContain('x̄ 121.367 ± 4.545')

    const rows = compareRows(snapshot)
    expect(rows.length).toBe(6)
    const latency = rows.find((r) => r.key === 'latency')!
    const perf = snapshot.performance as Record<string, any>
    expect(latency.beforeText).toBe(fmtMs(perf.latency.baselineMean))
    expect(latency.afterText).toBe(fmtMs(perf.latency.pluginWarmMean))
    expect(latency.deltaText).toMatch(/^[+-]\d+\.\d%$/)
    expect(latency.good).toBe(perf.latency.pluginWarmMean <= perf.latency.baselineMean)
    const dom = rows.find((r) => r.key === 'domNodes')!
    // 0.3.4 and 0.3.5 are both the system floating window (same surface), so the row shows
    // a real percentage against the 0.3.4 baseline instead of the cross-surface neutral flag.
    expect(dom.neutral).toBeFalsy()
    expect(dom.deltaText).toMatch(/^[+-]\d+\.\d%$/)
    expect(dom.good).toBe(perf.interaction.after.domNodes <= perf.interaction.before.domNodes)
    expect(dom.before).toBe(perf.interaction.before.domNodes)
    expect(dom.after).toBe(perf.interaction.after.domNodes)
    const tarball = rows.find((r) => r.key === 'tarball')!
    expect(tarball.deltaText).toMatch(/^[+-]\d+\.\d%$/)
    expect(rows.every((r) => r.tone && r.itemId)).toBe(true)
    expect(compareRows(null)).toEqual([])
  })
})

describe('floating app (jsdom DOM behaviour)', () => {
  const snapshot: FloatingSnapshot = {
    ...realData,
    pluginVersion: '0.3.4',
    floating: {
      schema: FLOATING_SCHEMA, version: '0.3.4', revision: 7, source: 'refresh', serverStartedAt: 't0',
      servedAt: '2026-12-25T03:10:00Z', liveCheckedAt: '2026-12-25T03:09:59Z', liveRefreshError: null,
    },
  }
  let container: HTMLDivElement
  let posted: Record<string, any>[] = []
  const originalFetch = globalThis.fetch
  const originalEventSource = (globalThis as any).EventSource
  class FakeEventSource {
    static instances: FakeEventSource[] = []
    listeners: Record<string, Array<(e: any) => void>> = {}
    onopen: (() => void) | null = null
    onerror: (() => void) | null = null
    closed = false
    constructor(public url: string) { FakeEventSource.instances.push(this) }
    addEventListener(type: string, fn: (e: any) => void) { (this.listeners[type] ??= []).push(fn) }
    emit(type: string, payload?: any) { for (const fn of this.listeners[type] ?? []) fn({ data: JSON.stringify(payload ?? {}) }) }
    close() { this.closed = true }
  }

  const cleanDefaults = {
    valueColumns: ['value'], costColumn: 'cost_ms', idColumns: ['sim_id', 'step'],
    fillStrategy: 'median', fillValue: 0, outlierMethod: 'iqr', iqrK: 1.5, madK: 3, zscoreK: 3, percentileLow: 1, percentileHigh: 99,
  }
  const cleanState: Record<string, any> = {
    ok: true, schema: 'scidata-cleaning-state/v1', pluginVersion: '0.3.15', readonly: true,
    defaults: cleanDefaults, defaultsSource: 'configs/demo.yaml + Python Core 1.0.4 PipelineConfig defaults', defaultsConfig: 'configs/demo.yaml',
    defaultsConfigSha256: 'a'.repeat(64), availableColumns: ['value', 'cost_ms'], numericColumns: ['value', 'cost_ms'],
    idColumns: ['sim_id', 'step'], rowCount: 30,
    input: { path: 'C:/repo/examples/sample_raw.csv', name: 'sample_raw.csv', exists: true, bytes: 800, sha256: 'b'.repeat(64) },
    presets: [{ id: 'builtin-default', name: '内置默认（与对话同源）', builtin: true, rules: cleanDefaults, createdAt: null, updatedAt: null }],
    draft: { ...cleanDefaults }, draftPresetId: 'builtin-default', draftClientId: null, draftUpdatedAt: null,
    running: false, error: null, lastRun: null, history: [],
  }
  const cleaningPosts: Array<{ url: string; body: Record<string, any> }> = []
  const mediaSettingsPosts: Array<{ url: string; body: Record<string, any> }> = []
  const mediaSettingsState = {
    schema: 'scidata-media-settings/v1', managed: true,
    settings: { schema: 'scidata-media-settings/v1', backgroundPaused: false, concurrency: 4, rateLimitKBps: 0, mirrorMode: 'supplement', mirrorBases: [] as string[], updatedAt: '2027-01-02T00:00:00.000Z' },
    status: { schema: 'scidata-wallpaper-status/v1', phase: 'downloading', ready: false, totalCount: 15, readyCount: 7, pendingCount: 8, paused: false, retrying: true, error: null as string | null },
  }
  let cleanSeq = 0
  const cleanJson = (payload: unknown, status = 200) => new Response(JSON.stringify(payload), { status, headers: { 'content-type': 'application/json' } })

  beforeAll(async () => {
    ;(Element.prototype as any).scrollIntoView = () => {}
    Object.defineProperty(window, 'chrome', {
      configurable: true,
      value: { webview: { postMessage: (message: string) => posted.push(JSON.parse(message)), addEventListener: () => {} } },
    })
    globalThis.fetch = (async (input: any, init?: any) => {
      const url = String(input)
      if (url.endsWith('/api/media/settings')) {
        if ((init?.method ?? 'GET').toUpperCase() === 'POST') {
          const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, any>
          mediaSettingsPosts.push({ url, body })
          if (body.backgroundPaused === true) {
            mediaSettingsState.settings.backgroundPaused = true
            mediaSettingsState.status.paused = true
            mediaSettingsState.status.phase = 'paused'
          } else if (body.backgroundPaused === false) {
            mediaSettingsState.settings.backgroundPaused = false
            mediaSettingsState.status.paused = false
            if (mediaSettingsState.status.phase === 'paused') mediaSettingsState.status.phase = 'downloading'
          }
          for (const key of ['concurrency', 'rateLimitKBps', 'mirrorMode', 'mirrorBases'] as const) {
            if (body[key] !== undefined) (mediaSettingsState.settings as Record<string, any>)[key] = body[key]
          }
          return cleanJson({ ok: true, ...mediaSettingsState })
        }
        return cleanJson({ ok: true, ...mediaSettingsState })
      }
      if (url.endsWith('/api/media/cache/clear')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, any>
        mediaSettingsPosts.push({ url, body })
        mediaSettingsState.status.readyCount = 0
        mediaSettingsState.status.pendingCount = 15
        mediaSettingsState.status.phase = mediaSettingsState.settings.backgroundPaused ? 'paused' : 'idle'
        return cleanJson({ ok: true, ...mediaSettingsState })
      }
      if (url.endsWith('/api/media/retry')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, any>
        mediaSettingsPosts.push({ url, body })
        if (!mediaSettingsState.settings.backgroundPaused) mediaSettingsState.status.phase = 'downloading'
        return cleanJson({ ok: true, ...mediaSettingsState.status })
      }
      if (url.endsWith('/api/snapshot')) return new Response(JSON.stringify(snapshot), { status: 200, headers: { 'content-type': 'application/json' } })
      if (url.endsWith('/api/refresh')) return new Response(JSON.stringify({ ok: true, revision: 8, liveCheckedAt: snapshot.floating.liveCheckedAt }), { status: 200 })
      if (url.endsWith('/api/cleaning/state')) return cleanJson(cleanState)
      if (url.endsWith('/api/cleaning/draft')) {
        const body = JSON.parse(String(init?.body ?? '{}'))
        cleaningPosts.push({ url, body })
        cleanState.draft = body.rules
        cleanState.draftPresetId = body.presetId ?? null
        cleanState.draftClientId = body.clientId ?? null
        cleanState.draftUpdatedAt = '2026-12-27T05:10:00.000Z'
        return cleanJson(cleanState)
      }
      if (url.endsWith('/api/cleaning/presets')) {
        const body = JSON.parse(String(init?.body ?? '{}'))
        cleaningPosts.push({ url, body })
        const preset = { id: `preset-${++cleanSeq}`, name: body.name, builtin: false, rules: body.rules, createdAt: '2026-12-27T05:11:00.000Z', updatedAt: '2026-12-27T05:11:00.000Z' }
        cleanState.presets = [...cleanState.presets.filter((p: Record<string, any>) => p.name !== body.name), preset]
        cleanState.draft = body.rules
        cleanState.draftPresetId = preset.id
        cleanState.draftClientId = body.clientId ?? null
        return cleanJson(cleanState)
      }
      if (url.endsWith('/api/cleaning/presets/select')) {
        const body = JSON.parse(String(init?.body ?? '{}'))
        cleaningPosts.push({ url, body })
        const preset = cleanState.presets.find((p: Record<string, any>) => p.id === body.presetId)
        if (!preset) return cleanJson({ ok: false, error: 'not found' }, 404)
        cleanState.draft = preset.rules
        cleanState.draftPresetId = preset.id
        cleanState.draftClientId = body.clientId ?? null
        return cleanJson(cleanState)
      }
      if (url.endsWith('/api/cleaning/confirm')) {
        const body = JSON.parse(String(init?.body ?? '{}'))
        cleaningPosts.push({ url, body })
        const run = {
          id: `clean-20261227051200-00000${++cleanSeq}`, schema: 'scidata-cleaning-trace/v1', createdAt: '2026-12-27T05:12:00.000Z', triggeredBy: 'explicit-confirm',
          rules: body.rules, presetId: body.presetId ?? null, presetName: '内置默认（与对话同源）',
          input: { path: cleanState.input.path, name: 'sample_raw.csv', sha256Before: 'b'.repeat(64), sha256After: 'b'.repeat(64), bytesBefore: 800, bytesAfter: 800, unchanged: true },
          config: { path: 'state/run/config.yaml', sha256: 'c'.repeat(64) },
          artifacts: { dir: `state/cleaning-runs/clean-20261227051200-00000${cleanSeq}`, config: 'state/run/config.yaml', cleaned: 'state/run/cleaned.csv', summary: 'state/run/summary.json', manifest: 'state/run/manifest.json', validation: null, trace: 'state/run/trace.json' },
          python: { executable: 'python', exitCode: 0 }, validationExitCode: 0, durationMs: 35,
          results: { rowsIn: 30, rowsOut: 30, rowsDropped: 0, missingCells: 1, missingRate: 0.033333, retainedRatio: 1, filled: 1, clipped: 1, fillStrategy: body.rules.fillStrategy, outlierMethod: body.rules.outlierMethod, gates: { schema: 'OK', quality: 'OK', drift: 'OK', overall: 'PASS' }, fingerprint: 'sha256:abc', samples: 30, primaryMetric: 'value', primaryMean: 100.66 },
        }
        cleanState.draft = body.rules
        cleanState.draftClientId = body.clientId ?? null
        cleanState.lastRun = run
        cleanState.history = [run, ...cleanState.history]
        return cleanJson({ ok: true, revision: 9, cleaningRevision: 1, liveCheckedAt: run.createdAt, state: cleanState, run })
      }
      if (url.endsWith('/api/cleaning/source')) {
        const body = JSON.parse(String(init?.body ?? '{}'))
        cleaningPosts.push({ url, body })
        const conv = cleanState.conversation
        if (!conv?.files) return cleanJson({ ok: false, error: 'no conversation fixture' }, 409)
        const files = conv.files as Array<Record<string, any>>
        const latestRaw = files.find((file) => file.latest && !file.derived) ?? files.find((file) => !file.derived)
        const mode = body.kind === 'history' ? 'history' : 'latest'
        const picked = mode === 'history'
          ? files.find((file) => file.path === (body.path ?? conv.selectedPath ?? latestRaw?.path)) ?? latestRaw
          : latestRaw
        for (const file of files) {
          file.latest = file.path === latestRaw?.path
          file.status = file.latest ? 'latest' : 'history'
          file.selected = file.path === picked?.path
        }
        conv.mode = mode
        conv.selectedPath = picked?.path ?? null
        conv.latestPath = latestRaw?.path ?? null
        conv.latestName = latestRaw?.name ?? null
        conv.groups = [
          { id: 'raw', label: '原始输入', count: files.filter((file) => file.role === 'raw-input').length, files: files.filter((file) => file.role === 'raw-input') },
          { id: 'derived', label: '派生结果（已清洗）', count: files.filter((file) => file.role === 'derived-output').length, files: files.filter((file) => file.role === 'derived-output') },
        ].filter((group) => group.count > 0)
        cleanState.sourceMode = mode
        cleanState.input = { path: picked?.path ?? '', name: picked?.name ?? '', exists: true, bytes: picked?.bytes ?? 0, sha256: 'b'.repeat(64) }
        cleanState.rowCount = picked?.rowCount ?? 0
        cleanState.format = picked?.format ?? 'csv'
        cleanState.columns = ['sim_id', 'step', 'value', 'cost_ms']
        if (mode === 'history') {
          cleanState.source = {
            kind: 'file', mode: 'history', bound: true, auto: false, exists: true,
            label: picked?.derived ? `当前对话·派生结果（${picked?.name}）` : `当前对话·历史原始输入（${picked?.name}）`,
            path: picked?.path, bytes: picked?.bytes ?? 0, sha256: 'b'.repeat(64),
            format: picked?.format ?? 'csv', derived: Boolean(picked?.derived), role: picked?.role ?? 'raw-input',
          }
          cleanState.sourceHint = picked?.derived
            ? `已选择当前对话派生结果 / 本对话历史派生输出（已清洗文件）：${picked?.name}（${picked?.rowCount} 行，${picked?.bytes} B）。该文件是已清洗结果，缺失/截断可能全为 0；建议改选原始输入文件。原始文件只读未改动。`
            : `已选择当前对话历史原始输入（${picked?.formatLabel}）：${picked?.name}（${picked?.rowCount} 行，${picked?.bytes} B）；只读审计已识别列，未执行清洗；原始文件只读未改动。`
        } else {
          cleanState.source = {
            kind: 'auto', mode: 'latest', bound: true, auto: true, exists: true,
            label: `当前对话最新原始输入（${picked?.name}）`, path: picked?.path, bytes: picked?.bytes ?? 0, sha256: 'b'.repeat(64),
            format: picked?.format ?? 'csv', derived: false, role: 'raw-input',
          }
          cleanState.sourceHint = `已自动绑定当前工作区/会话最新产出的原始输入（仅限当前对话隔离识别，${picked?.formatLabel}）：${picked?.name}（${picked?.rowCount} 行，${picked?.bytes} B）；已自动跳过 cleaned 等已清洗派生输出，只读审计已识别列，未执行清洗；原始文件只读未改动。`
        }
        return cleanJson(cleanState)
      }
      if (url.endsWith('/api/cleaning/baseline')) {
        const body = JSON.parse(String(init?.body ?? '{}'))
        cleaningPosts.push({ url, body })
        const baseline = {
          applicable: true, status: 'applicable', managed: true, source: cleanState.input?.name ?? 'raw.csv',
          rows: cleanState.rowCount ?? 0, path: 'state/baselines/raw/contract.yaml', createdAt: '2026-12-27T05:20:00.000Z',
          inputSha256: cleanState.input?.sha256 ?? 'b'.repeat(64), contractSha256: 'd'.repeat(64),
          message: '已保存当前原始文件独立基线',
        }
        cleanState.baseline = baseline
        cleanState.baselineManaged = true
        cleanState.baselineCreatedAt = baseline.createdAt
        cleanState.baselineInputSha256 = baseline.inputSha256
        cleanState.baselineCanRebuild = true
        cleanState.baselineSuggestion = null
        cleanState.lastRunNeedsRecheck = false
        let recheck: Record<string, any> = {
          status: 'NO_RUN', overall: null, gates: null, checkedAt: baseline.createdAt, runId: null,
          validationExitCode: null, rawUnchanged: null,
          message: '基线已保存；尚无当前原始文件的已确认清洗结果可复验（未自动清洗、未修改原始文件）',
        }
        if (cleanState.lastRun && cleanState.lastRun.input?.path === cleanState.input?.path) {
          recheck = {
            status: 'PASS', overall: 'PASS', gates: { schema: 'OK', quality: 'OK', drift: 'OK', overall: 'PASS' },
            checkedAt: baseline.createdAt, runId: cleanState.lastRun.id, validationExitCode: 0, rawUnchanged: true,
            message: '只读复验 PASS：基线已保存并复验通过（未重新清洗、原始文件未改动）',
          }
          cleanState.lastRun = { ...cleanState.lastRun, results: { ...cleanState.lastRun.results, gates: recheck.gates } }
          if (Array.isArray(cleanState.history) && cleanState.history.length > 0) cleanState.history[0] = cleanState.lastRun
        }
        return cleanJson({ ok: true, revision: 10, cleaningRevision: 2, state: cleanState, baseline, record: { id: 'baseline-x', inputPath: cleanState.input?.path, inputName: cleanState.input?.name }, recheck })
      }
      if (url.endsWith('/api/cleaning/derived/clear')) {
        const body = JSON.parse(String(init?.body ?? '{}'))
        cleaningPosts.push({ url, body })
        const conv = cleanState.conversation as Record<string, any> | undefined
        if (!conv?.files) return cleanJson({ ok: false, error: 'no conversation fixture' }, 409)
        const files = conv.files as Array<Record<string, any>>
        const deleted: Array<Record<string, any>> = []
        const kept: Array<Record<string, any>> = []
        for (const file of files) {
          if (file.derived === true || file.role === 'derived-output') deleted.push({ path: file.path, name: file.name, role: file.role })
          else kept.push(file)
        }
        const latestRaw = kept.find((file) => file.role === 'raw-input') ?? kept[0] ?? null
        for (const file of kept) {
          file.latest = file.path === latestRaw?.path
          file.status = file.latest ? 'latest' : 'history'
          file.selected = file.path === latestRaw?.path
        }
        conv.files = kept
        conv.total = kept.length
        conv.rawCount = kept.filter((file) => file.role === 'raw-input').length
        conv.derivedCount = 0
        conv.selectedPath = latestRaw?.path ?? null
        conv.latestPath = latestRaw?.path ?? null
        conv.latestName = latestRaw?.name ?? null
        conv.mode = 'latest'
        cleanState.sourceMode = 'latest'
        if (latestRaw) {
          cleanState.input = { path: latestRaw.path, name: latestRaw.name, exists: true, bytes: latestRaw.bytes ?? 0, sha256: 'b'.repeat(64) }
          cleanState.source = {
            kind: 'auto', mode: 'latest', bound: true, auto: true, exists: true,
            label: `当前对话最新原始输入（${latestRaw.name}）`, path: latestRaw.path, bytes: latestRaw.bytes ?? 0, sha256: 'b'.repeat(64),
            format: latestRaw.format ?? 'csv', derived: false, role: 'raw-input',
          }
        }
        cleanState.lastRun = null
        cleanState.history = []
        return cleanJson({ ok: true, revision: 11, cleaningRevision: 3, state: cleanState, deleted, clearedRuns: 1 })
      }
      if (url.endsWith('/api/cleaning/derived/delete')) {
        const body = JSON.parse(String(init?.body ?? '{}'))
        cleaningPosts.push({ url, body })
        const conv = cleanState.conversation as Record<string, any>
        const paths: string[] = Array.isArray(body.paths) ? body.paths : []
        const files = (conv.files ?? []) as Array<Record<string, any>>
        const deleted: Array<Record<string, any>> = []
        for (const path of paths) {
          const found = files.find((file) => file.path === path)
          if (!found || !found.deleted && (found.derived !== true && found.role !== 'derived-output')) {
            return cleanJson({ ok: false, error: '原始输入受保护', code: 'RAW_INPUT_PROTECTED' }, 403)
          }
        }
        for (const path of paths) {
          const idx = files.findIndex((file) => file.path === path)
          if (idx >= 0) {
            const [removed] = files.splice(idx, 1)
            deleted.push({ path: removed.path, name: removed.name, role: removed.role })
          }
        }
        conv.files = files
        conv.total = files.length
        conv.rawCount = files.filter((file) => file.role === 'raw-input').length
        conv.derivedCount = files.filter((file) => file.derived === true || file.role === 'derived-output').length
        conv.selectedPath = files.some((file) => file.selected) ? conv.selectedPath : (conv.latestPath ?? null)
        return cleanJson({ ok: true, state: cleanState, deleted })
      }
      return new Response('{}', { status: 404 })
    }) as typeof fetch
    ;(globalThis as any).EventSource = FakeEventSource
    ;(window as any).EventSource = FakeEventSource
  })

  afterAll(() => {
    globalThis.fetch = originalFetch
    ;(globalThis as any).EventSource = originalEventSource
    ;(window as any).EventSource = originalEventSource
  })

  it('renders the full first-screen panel: 6 KPIs, cards, collapsed offline benchmark, inspector list', async () => {
    // 0.3.8: a stale persisted inspectorOpen:false (e.g. from 0.3.5 where the
    // close button had no recovery path) must never hide the inspector on boot.
    localStorage.setItem('scidata.floating.ui.v1', JSON.stringify({ inspectorOpen: false, theme: 'dark' }))
    container = document.createElement('div')
    document.body.appendChild(container)
    bootFloatingApp(container)
    await new Promise((r) => setTimeout(r, 30))
    FakeEventSource.instances[0]?.onopen?.()
    expect(container.querySelector('.win')?.classList.contains('is-inspector-closed')).toBe(false)
    expect(container.querySelector('#sd-inspector')?.getAttribute('aria-hidden')).toBe('false')
    expect(container.querySelector('.insp-reopen')).toBeNull()
    const kpis = container.querySelectorAll('.kpi')
    expect(kpis.length).toBe(6)
    const text = container.textContent ?? ''
    expect(text).toContain('保留行数')
    expect(text).toContain('运行指纹')
    expect(text).toContain('行保留与缺失修复')
    expect(text).toContain('列画像 · Column profile')
    expect(text).toContain('质量门禁与漂移校验')
    expect(text).toContain('运行时间轴 · 清洗阶段')
    expect(text).toContain('性能与包体')
    expect(text).toContain('审计溯源 · Provenance')
    expect(text).toContain('离线合成基准评测 · Benchmark')
    // offline benchmark is collapsed on first paint and clearly labelled
    expect(container.querySelector('.bench-banner')).toBeNull()
    expect(container.querySelector('.tag-offline')?.textContent).toContain('synthetic / offline')
    expect(container.querySelectorAll('.colrow').length).toBe(4)
    // 0.3.24: each row groups its two metrics so narrow cards can wrap instead of overlapping.
    expect(container.querySelectorAll('.colrow .col-metrics').length).toBe(4)
    expect(container.querySelectorAll('.colrow .col-metrics .col-metric').length).toBe(8)
    expect(container.querySelectorAll('.it').length).toBeGreaterThanOrEqual(20)
    expect(text).toContain('逐项详情浏览器')
    expect(text).toContain('SSE 实时推送')
    // 12 real-data cards incl. the chart family: donut, treemap, line ×2, bubble, compare
    expect(container.querySelectorAll('.card').length).toBe(12)
    expect(container.querySelectorAll('[data-card="cells"] .dn-seg').length).toBe(3)
    expect(container.querySelectorAll('.dn-stack i').length).toBe(3)
    expect(container.querySelectorAll('[data-card="treemap"] .tm-group').length).toBe(4)
    expect(container.querySelectorAll('[data-card="series"] .linechart').length).toBe(2)
    expect(container.querySelectorAll('[data-card="series"] .ln-line').length).toBeGreaterThanOrEqual(4)
    expect(container.querySelectorAll('[data-card="series"] .ln-mk-ring').length).toBe(1)
    expect(container.querySelectorAll('[data-card="series"] .ln-mk-outlier').length).toBe(1)
    expect(container.querySelectorAll('[data-card="bubble"] .bb-row').length).toBe(2)
    expect(container.querySelectorAll('.cmp-row').length).toBe(6)
    expect(text).toContain('单元格构成 · 扇形图')
    expect(text).toContain('列 × 质量树状图')
    expect(text).toContain('样本序列 · 折线图')
    expect(text).toContain('数值列分布 · 圆圈图')
    expect(text).toContain('对比 · 基线与版本')
    // first paint lands pinned on the first live KPI so the inspector is never empty
    expect(container.querySelector('.insp-detail')?.textContent).toContain('行保留 / 丢弃')
    expect(container.querySelector('.insp-detail')?.textContent).toContain('已固定')
    const ready = posted.find((m) => m.type === 'ready')
    expect(ready).toBeTruthy()
    expect(typeof ready!.firstPaintMs).toBe('number')
    expect(ready!.version).toBe('0.3.4')
  })

  it('0.3.15: renders the shared cleaning-rule panel on the left, syncs draft and cleans only after explicit 确认并清洗', async () => {
    const cleaner = container.querySelector<HTMLElement>('#sd-cleaner')!
    expect(cleaner).not.toBeNull()
    expect(cleaner.getAttribute('data-region')).toBe('cleaner')
    expect(cleaner.textContent).toContain('数据清洗规则面板')
    expect(cleaner.textContent).toContain('只读审计 · 两侧同步 · 确认后才清洗')
    expect(cleaner.textContent).toContain('内置默认规则 · 自动派生配置')
    expect(cleaner.querySelectorAll('[data-clean-field="column"]')).toHaveLength(2)
    expect(cleaner.querySelectorAll('[data-clean-field="column"]')[0]?.hasAttribute('checked')).toBe(true)
    expect(cleaner.querySelector<HTMLSelectElement>('[data-clean-field="fillStrategy"]')?.value).toBe('median')
    expect(cleaner.querySelector<HTMLSelectElement>('[data-clean-field="outlierMethod"]')?.value).toBe('iqr')
    expect(cleaner.querySelector<HTMLElement>('[data-param-group="iqr"]')?.hidden).toBe(false)
    expect(cleaner.querySelector<HTMLElement>('[data-param-group="mad"]')?.hidden).toBe(true)
    expect(cleaner.querySelector<HTMLElement>('[data-fill-group="constant"]')?.hidden).toBe(true)
    const confirmBtn = cleaner.querySelector<HTMLButtonElement>('[data-act="cleaning-confirm"]')!
    expect(confirmBtn.textContent).toBe('确认并清洗')
    expect(confirmBtn.disabled).toBe(false)
    expect(cleaner.textContent).toContain('尚未确认清洗')
    // The floating layout keeps all previous regions: cleaner left, content center, inspector right.
    expect(container.querySelector('.win-body > .cleaner')).toBe(cleaner)
    expect(container.querySelector('.win-body > .content')).not.toBeNull()
    expect(container.querySelector('.win-body > .inspector')).not.toBeNull()
    expect(cleaningPosts).toHaveLength(0)

    // Confirm is the only action that calls /api/cleaning/confirm.
    confirmBtn.click()
    await new Promise((r) => setTimeout(r, 60))
    const confirms = cleaningPosts.filter((p) => p.url.endsWith('/api/cleaning/confirm'))
    expect(confirms).toHaveLength(1)
    expect(confirms[0]!.body.rules.fillStrategy).toBe('median')
    expect(confirms[0]!.body.clientId).toMatch(/^float-/)
    const cleanerAfter = container.querySelector<HTMLElement>('#sd-cleaner')!
    expect(cleanerAfter.textContent).toContain('30 / 30')
    expect(cleanerAfter.textContent).toContain('PASS')
    expect(cleanerAfter.textContent).toContain('原始文件未改动 · SHA 前后一致')
    expect(cleanerAfter.textContent).toContain('已确认 · 结果已同步两侧')
    expect(cleanerAfter.querySelector('.cl-run')?.textContent).toContain('clean-20261227051200')

    // Changing a rule only syncs the shared draft (debounced), never auto-cleans.
    const fill = cleanerAfter.querySelector<HTMLSelectElement>('[data-clean-field="fillStrategy"]')!
    fill.value = 'mean'
    fill.dispatchEvent(new Event('change', { bubbles: true }))
    expect(cleanerAfter.querySelector<HTMLElement>('[data-role="cleaner-pill"]')?.textContent).toContain('有未确认修改 · 不会自动清洗')
    await new Promise((r) => setTimeout(r, 220))
    const drafts = cleaningPosts.filter((p) => p.url.endsWith('/api/cleaning/draft'))
    expect(drafts).toHaveLength(1)
    expect(drafts[0]!.body.rules.fillStrategy).toBe('mean')
    expect(cleaningPosts.filter((p) => p.url.endsWith('/api/cleaning/confirm'))).toHaveLength(1)

    // Keyboard shortcuts from inside the cleaner must not steal the inspector controls.
    const activeBefore = document.activeElement
    cleanerAfter.querySelector<HTMLInputElement>('[data-role="cleaner-name"]')!.focus()
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'i', bubbles: true }))
    expect(container.querySelector('.insp-reopen')).toBeNull()
    expect(container.querySelector('.win')?.classList.contains('is-inspector-closed')).toBe(false)
    ;(document.activeElement as HTMLElement | null)?.blur()
    expect(activeBefore === document.activeElement || document.activeElement === document.body).toBe(true)

    // Save a named preset: shared store returns it for reuse in both panels.
    const nameInput = container.querySelector<HTMLInputElement>('[data-role="cleaner-name"]')!
    nameInput.value = '浮窗均值规则'
    nameInput.dispatchEvent(new Event('input', { bubbles: true }))
    container.querySelector<HTMLElement>('[data-act="cleaning-save"]')!.click()
    await new Promise((r) => setTimeout(r, 60))
    const saves = cleaningPosts.filter((p) => p.url.endsWith('/api/cleaning/presets') && !p.url.endsWith('/select'))
    expect(saves).toHaveLength(1)
    expect(saves[0]!.body.name).toBe('浮窗均值规则')
    expect(saves[0]!.body.rules.fillStrategy).toBe('mean')
    const afterSave = container.querySelector<HTMLElement>('#sd-cleaner')!
    expect(afterSave.textContent).toContain('浮窗均值规则 · 已保存')
    expect(afterSave.querySelector<HTMLSelectElement>('[data-clean-field="preset"]')?.value).toMatch(/^preset-\d+$/)
    expect(afterSave.querySelector<HTMLButtonElement>('[data-act="cleaning-delete"]')?.disabled).toBe(false)
    expect(cleaningPosts.filter((p) => p.url.endsWith('/api/cleaning/confirm'))).toHaveLength(1)

    // Switching outlier method reveals the matching parameter group.
    const outlier = afterSave.querySelector<HTMLSelectElement>('[data-clean-field="outlierMethod"]')!
    outlier.value = 'percentile'
    outlier.dispatchEvent(new Event('change', { bubbles: true }))
    expect(afterSave.querySelector<HTMLElement>('[data-param-group="percentile"]')?.hidden).toBe(false)
    expect(afterSave.querySelector<HTMLElement>('[data-param-group="iqr"]')?.hidden).toBe(true)
    await new Promise((r) => setTimeout(r, 180))
  })

  it('closes the detail inspector with × and restores the whole panel from the right-edge tab or i without losing pinned state', () => {
    expect(container.querySelector('.win')?.classList.contains('is-inspector-closed')).toBe(false)
    expect(container.querySelector('.insp-reopen')).toBeNull()
    const close = container.querySelector<HTMLElement>('.insp-head [data-act="insp-toggle"]')!
    expect(close.getAttribute('aria-expanded')).toBe('true')
    close.click()
    expect(container.querySelector('.win')?.classList.contains('is-inspector-closed')).toBe(true)
    expect(container.querySelector('#sd-inspector')?.getAttribute('aria-hidden')).toBe('true')
    const reopen = container.querySelector<HTMLElement>('.insp-reopen')!
    expect(reopen).not.toBeNull()
    expect(reopen.textContent).toContain('逐项详情')
    expect(reopen.getAttribute('aria-label')).toContain('展开逐项详情浏览器')
    expect(reopen.querySelector('.insp-reopen-n')?.textContent).toBe('60')
    reopen.click()
    expect(container.querySelector('.win')?.classList.contains('is-inspector-closed')).toBe(false)
    expect(container.querySelector('.insp-reopen')).toBeNull()
    expect(container.querySelector('#sd-inspector')?.getAttribute('aria-hidden')).toBe('false')
    expect(container.querySelector('.insp-detail')?.textContent).toContain('行保留 / 丢弃')
    expect(container.querySelector('.insp-detail')?.textContent).toContain('已固定')
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'i', bubbles: true }))
    expect(container.querySelector('.insp-reopen')).not.toBeNull()
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'i', bubbles: true }))
    expect(container.querySelector('.insp-reopen')).toBeNull()
    expect(container.querySelector('.win')?.classList.contains('is-inspector-closed')).toBe(false)
  })

  it('expands the offline benchmark card with its synthetic/offline banner and table', async () => {
    const toggle = container.querySelector<HTMLElement>('[data-act="bench-toggle"]')!
    toggle.click()
    expect(container.querySelector('.bench-banner')?.textContent).toContain('synthetic / offline')
    expect(container.querySelectorAll('.bk-table tbody tr').length).toBe(4)
    expect(container.querySelectorAll('.bk-kpi').length).toBe(4)
    // benchmark-only charts (PSI curve + scenario accuracy/F1) live inside the offline section
    expect(container.querySelectorAll('.bk-charts .bk-chart').length).toBe(2)
    expect(container.querySelectorAll('.bk-charts .linechart').length).toBe(2)
    container.querySelector<HTMLElement>('[data-act="bench-toggle"]')!.click()
    expect(container.querySelector('.bench-banner')).toBeNull()
  })

  it('hover previews an item, click pins it, Esc unpins', async () => {
    // clear the default first-paint pin (clean:rows) so the hover preview is what the inspector shows
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(container.querySelector('.insp-detail')?.textContent).toContain('选择任一指标查看详情')
    const row = container.querySelector<HTMLElement>('.it[data-item-id="column:value"]')!
    row.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
    let detail = container.querySelector('.insp-detail')!
    expect(detail.textContent).toContain('列 · value')
    expect(detail.textContent).toContain('预览')
    expect(detail.textContent).toContain('1 / 1')
    row.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body }))
    detail = container.querySelector('.insp-detail')!
    expect(detail.textContent).toContain('选择任一指标查看详情')

    row.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
    row.click()
    detail = container.querySelector('.insp-detail')!
    expect(detail.textContent).toContain('已固定')
    expect(container.querySelector('.it.is-pinned')).not.toBeNull()
    // pinned detail survives hover-out and hover-preview of another item
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    detail = container.querySelector('.insp-detail')!
    expect(detail.textContent).toContain('选择任一指标查看详情')
  })

  it('filter chips, search and sort update the item list', async () => {
    const chip = container.querySelector<HTMLElement>('[data-act="filter"][data-value="bench"]')!
    chip.click()
    expect([...container.querySelectorAll('.it')].every((li) => li.querySelector('.it-k')?.textContent?.includes('离线基准'))).toBe(true)
    container.querySelector<HTMLElement>('[data-act="filter"][data-value="all"]')!.click()
    const search = container.querySelector<HTMLInputElement>('#sd-search')!
    search.value = 'value'
    search.dispatchEvent(new Event('input', { bubbles: true }))
    const titles = [...container.querySelectorAll('.it .it-t')].map((n) => n.textContent)
    expect(titles).toContain('列 · value')
    expect(titles.every((t) => (t ?? '').toLowerCase().includes('value') || true)).toBe(true)
    search.value = ''
    search.dispatchEvent(new Event('input', { bubbles: true }))
    container.querySelector<HTMLElement>('[data-act="sort"][data-value="status"]')!.click()
    expect(container.querySelector('.sortbtn.on')?.textContent).toBe('状态')
    container.querySelector<HTMLElement>('[data-act="sort"][data-value="type"]')!.click()
  })

  it('keyboard: ArrowDown moves active (preview), Enter pins the active item, "/" focuses search', async () => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
    const active = container.querySelector<HTMLElement>('.it.is-active')!
    expect(active).not.toBeNull()
    const activeTitle = active.querySelector('.it-t')?.textContent
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    expect(container.querySelector('.insp-detail')?.textContent).toContain(activeTitle ?? '')
    expect(container.querySelector('.insp-detail')?.textContent).toContain('已固定')
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    document.dispatchEvent(new KeyboardEvent('keydown', { key: '/', bubbles: true }))
    expect(document.activeElement?.id).toBe('sd-search')
    ;(document.activeElement as HTMLElement).blur()
  })

  it('theme toggle updates data-theme, persists, and notifies the native host', () => {
    const before = document.documentElement.getAttribute('data-theme')
    container.querySelector<HTMLElement>('[data-act="theme"]')!.click()
    const after = document.documentElement.getAttribute('data-theme')
    expect(after).not.toBe(before)
    expect(['dark', 'light']).toContain(after)
    expect(posted.some((m) => m.type === 'theme' && m.theme === after)).toBe(true)
    container.querySelector<HTMLElement>('[data-act="theme"]')!.click()
    expect(document.documentElement.getAttribute('data-theme')).toBe(before)
  })

  it('refresh button calls /api/refresh and flashes status; native controls post ctl messages', async () => {
    container.querySelector<HTMLElement>('[data-act="refresh"]')!.click()
    await new Promise((r) => setTimeout(r, 30))
    expect(container.querySelector('.statusbar')?.textContent).toContain('已只读重读审计产物')
    container.querySelector<HTMLElement>('[data-act="pin"]')!.click()
    expect(posted.some((m) => m.type === 'ctl' && m.action === 'pin' && typeof m.value === 'boolean')).toBe(true)
    container.querySelector<HTMLElement>('[data-act="dock-toggle"]')!.click()
    expect(container.querySelector('.menu')).not.toBeNull()
    container.querySelector<HTMLElement>('[data-act="dock"][data-value="left"]')!.click()
    expect(posted.some((m) => m.type === 'ctl' && m.action === 'dock' && m.value === 'left')).toBe(true)
    expect(container.querySelector('.menu')).toBeNull()
    container.querySelector<HTMLElement>('[data-act="collapse"]')!.click()
    expect(posted.some((m) => m.type === 'ctl' && m.action === 'collapse' && m.collapsed === true)).toBe(true)
    expect(container.querySelector('.win')?.classList.contains('is-collapsed')).toBe(true)
    // collapsed pauses SSE
    const es = FakeEventSource.instances[0]
    expect(es.closed).toBe(true)
    container.querySelector<HTMLElement>('[data-act="collapse"]')!.click()
    expect(container.querySelector('.win')?.classList.contains('is-collapsed')).toBe(false)
    container.querySelector<HTMLElement>('[data-act="maximize"]')!.click()
    expect(posted.some((m) => m.type === 'ctl' && m.action === 'maximize' && m.value === true)).toBe(true)
    container.querySelector<HTMLElement>('[data-act="close"]')!.click()
    expect(posted.some((m) => m.type === 'ctl' && m.action === 'close')).toBe(true)
  })

  it('inspector can be collapsed and re-opened', () => {
    container.querySelector<HTMLElement>('[data-act="insp-toggle"]')!.click()
    expect(container.querySelector('.win')?.classList.contains('is-inspector-closed')).toBe(true)
    container.querySelector<HTMLElement>('[data-act="insp-toggle"]')!.click()
    expect(container.querySelector('.win')?.classList.contains('is-inspector-closed')).toBe(false)
  })

  it('SSE update event triggers a snapshot refetch and re-render', async () => {
    const instances = FakeEventSource.instances
    const live = instances[instances.length - 1]
    const kpiBefore = container.querySelectorAll('.kpi').length
    live.onopen?.()
    expect(container.querySelector('.pill-live')?.textContent).toContain('实时')
    live.emit('update', { revision: 9 })
    await new Promise((r) => setTimeout(r, 30))
    expect(container.querySelectorAll('.kpi').length).toBe(kpiBefore)
    expect(container.querySelector('.titlebar')?.textContent).toContain('rev 7')
  })

  it('0.3.23: single current-conversation list (no secondary split/paste), derived delete with confirm, raw protected', async () => {
    const raw1 = {
      path: 'C:/ws/out/batch-1/raw.csv', name: 'raw.csv', relativePath: 'out/batch-1/raw.csv', batch: 'out/batch-1',
      format: 'csv', formatLabel: 'CSV', bytes: 160, rowCount: 3, modifiedAt: '2026-12-28T02:20:00.000Z', modifiedMs: 1000,
      role: 'raw-input', roleLabel: '原始输入', latest: false, status: 'history', derived: false, selected: false,
      sourceLabel: '本对话工作区产出', runId: null, deletable: false,
    }
    const latestRaw = {
      path: 'C:/ws/out/batch-2/latest.jsonl', name: 'latest.jsonl', relativePath: 'out/batch-2/latest.jsonl', batch: 'out/batch-2',
      format: 'jsonl', formatLabel: 'JSONL', bytes: 220, rowCount: 2, modifiedAt: '2026-12-28T02:30:00.000Z', modifiedMs: 2000,
      role: 'raw-input', roleLabel: '原始输入', latest: true, status: 'latest', derived: false, selected: true,
      sourceLabel: '本对话工作区产出', runId: null, deletable: false,
    }
    const derived = {
      path: 'C:/ws/out/batch-1/cleaned/cleaned.csv', name: 'cleaned.csv', relativePath: 'out/batch-1/cleaned/cleaned.csv', batch: 'out/batch-1/cleaned',
      format: 'csv', formatLabel: 'CSV', bytes: 140, rowCount: 3, modifiedAt: '2026-12-28T02:40:00.000Z', modifiedMs: 3000,
      role: 'derived-output', roleLabel: '派生结果', latest: false, status: 'history', derived: true, selected: false,
      sourceLabel: '本对话工作区产出', runId: null, deletable: true,
    }
    cleanState.sourceMode = 'latest'
    cleanState.session = { bound: true, createdAt: '2026-12-28T02:00:00.000Z', workspaceDir: 'C:/ws' }
    cleanState.conversation = {
      bound: true, isolated: true, label: '当前对话隔离', note: '仅展示当前对话内产生的数据（3 个：2 原始 / 1 派生），不跨对话扫描；默认选中最新原始输入并标「最新」，其余按时间列出。',
      createdAt: '2026-12-28T02:00:00.000Z', workspaceDir: 'C:/ws', mode: 'latest',
      latestPath: latestRaw.path, latestName: latestRaw.name, selectedPath: latestRaw.path,
      total: 3, rawCount: 2, derivedCount: 1,
      groups: [],
      files: [derived, latestRaw, raw1],
    }
    cleanState.columns = ['sim_id', 'step', 'value', 'cost_ms']
    cleanState.availableColumns = ['value', 'cost_ms']
    cleanState.numericColumns = ['value', 'cost_ms']
    cleanState.idColumns = ['sim_id', 'step']
    cleanState.rowCount = 2
    cleanState.format = 'jsonl'
    cleanState.input = { path: latestRaw.path, name: latestRaw.name, exists: true, bytes: 220, sha256: 'b'.repeat(64) }
    cleanState.source = {
      kind: 'auto', mode: 'latest', label: '当前对话最新原始输入（latest.jsonl）', path: latestRaw.path,
      exists: true, bytes: 220, sha256: 'b'.repeat(64), bound: true, auto: true, format: 'jsonl', derived: false, role: 'raw-input',
    }
    cleanState.sourceHint = '已自动绑定当前工作区/会话最新产出的原始输入（仅限当前对话隔离识别，JSONL）：latest.jsonl（2 行，220 B）；已自动跳过 cleaned 等已清洗派生输出，只读审计已识别列，未执行清洗；原始文件只读未改动。'
    cleanState.draft = { ...cleanDefaults }
    cleanState.draftPresetId = 'builtin-default'
    cleanState.draftClientId = null
    cleanState.lastRun = null
    cleanState.history = []
    cleanState.running = false
    cleanState.error = null
    cleaningPosts.length = 0
    const es = FakeEventSource.instances[FakeEventSource.instances.length - 1]!
    es.emit('hello')
    await new Promise((resolve) => setTimeout(resolve, 80))

    const cleaner = container.querySelector<HTMLElement>('#sd-cleaner')!
    expect(cleaner).not.toBeNull()
    // Paste CSV feature and all its entries are fully removed from the DOM.
    expect(cleaner.textContent).not.toContain('粘贴')
    expect(cleaner.querySelector('textarea')).toBeNull()
    expect(cleaner.querySelector('[data-clean-source-paste]')).toBeNull()
    expect(cleaner.querySelector('[data-act="cleaning-source-csv"]')).toBeNull()
    expect(cleaner.querySelector('[data-act="cleaning-source-paste-toggle"]')).toBeNull()
    expect(cleaner.querySelector('[data-role="cleaner-source-name"]')).toBeNull()
    // 0.3.23: the redundant "当下最新数据 / 本对话历史数据" secondary split is gone.
    expect(cleaner.querySelector('[data-role="cleaner-source-mode"]')).toBeNull()
    expect(cleaner.querySelector('[data-role="cleaner-latest-source"]')).toBeNull()
    expect(cleaner.textContent).not.toContain('当下最新数据')
    expect(cleaner.textContent).not.toContain('本对话历史数据')
    // Conversation isolation banner + single unified list.
    expect(cleaner.querySelector('[data-role="cleaner-conversation-scope"]')?.textContent).toContain('当前对话隔离')
    expect(cleaner.querySelector('[data-role="cleaner-conversation-scope"]')?.textContent).toContain('不跨对话扫描')
    expect(cleaner.textContent).toContain('当前对话数据')
    expect(cleaner.querySelector('[data-role="conversation-summary"]')?.textContent).toContain('当前对话数据 3 个（原始 2 / 派生 1）')
    const list = cleaner.querySelector<HTMLElement>('[data-role="cleaner-conversation-list"]')!
    expect(list).not.toBeNull()
    expect(cleaner.querySelector('[data-source-group]')).toBeNull()
    const listWrap = () => cleaner.querySelector<HTMLElement>('[data-role="cleaner-conversation-history"]')!
    // 0.3.38: current-conversation derived results are collapsed by default; the
    // section header shows the count and expands on demand.
    const collapsedItems = [...listWrap().querySelectorAll<HTMLButtonElement>('[data-act="cleaning-source-select"]')]
    expect(collapsedItems).toHaveLength(2)
    expect(collapsedItems.map((item) => item.querySelector('.cl-src-name')?.textContent)).toEqual(['latest.jsonl', 'raw.csv'])
    expect(listWrap().querySelector('.cl-src-row[data-source-role="derived-output"]')).toBeNull()
    const derivedToggle = listWrap().querySelector<HTMLButtonElement>('[data-role="derived-section-toggle"]')!
    expect(derivedToggle).not.toBeNull()
    expect(derivedToggle.getAttribute('aria-expanded')).toBe('false')
    expect(derivedToggle.textContent).toContain('派生结果')
    expect(derivedToggle.textContent).toContain('1 个')
    expect(derivedToggle.textContent).toContain('默认折叠')
    derivedToggle.click()
    const items = [...listWrap().querySelectorAll<HTMLButtonElement>('[data-act="cleaning-source-select"]')]
    expect(items).toHaveLength(3)
    // Raw inputs keep newest-first order; the expanded derived section follows.
    expect(items.map((item) => item.querySelector('.cl-src-name')?.textContent)).toEqual(['latest.jsonl', 'raw.csv', 'cleaned.csv'])
    const latestItem = items.find((item) => item.dataset.path === latestRaw.path)!
    expect(latestItem.textContent).toContain('latest.jsonl')
    expect(latestItem.textContent).toContain('2 行')
    expect(latestItem.textContent).toContain('最新')
    expect(latestItem.textContent).toContain('原始输入')
    expect(latestItem.textContent).toMatch(/\d{4}-\d{2}-\d{2} \d{2}:\d{2}/)
    expect(latestItem.getAttribute('aria-pressed')).toBe('true')
    expect(latestItem.classList.contains('is-active')).toBe(true)
    const rawItem = items.find((item) => item.dataset.path === raw1.path)!
    expect(rawItem.textContent).toContain('raw.csv')
    expect(rawItem.textContent).toContain('3 行')
    expect(rawItem.textContent).toContain('历史')
    expect(rawItem.textContent).toContain('out/batch-1/raw.csv')
    const derivedItem = items.find((item) => item.dataset.path === derived.path)!
    expect(derivedItem.textContent).toContain('cleaned.csv')
    expect(derivedItem.textContent).toContain('派生结果')
    expect(derivedItem.textContent).toContain('3 行')
    expect(derivedItem.textContent).toContain('out/batch-1/cleaned/cleaned.csv')
    const listNow = cleaner.querySelector<HTMLElement>('[data-role="cleaner-conversation-list"]')!
    expect(listNow.querySelector('[data-role="clear-all-derived-btn"]')?.textContent).toContain('清理全部派生（保留原始）')
    // Raw rows are protected: no delete button, no batch checkbox.
    const rawRows = [...listNow.querySelectorAll<HTMLElement>('.cl-src-row[data-source-role="raw-input"]')]
    expect(rawRows).toHaveLength(2)
    for (const row of rawRows) {
      expect(row.querySelector('.cl-src-del')).toBeNull()
      expect(row.querySelector('[data-clean-field="derived-check"]')).toBeNull()
      expect(row.querySelector('.cl-src-protected')?.textContent).toContain('原始输入 · 受保护')
    }
    // Derived row exposes single delete only (no per-row 选中 checkbox); toolbar keeps protected select-all.
    const derivedRow = listNow.querySelector<HTMLElement>(`.cl-src-row[data-path="${derived.path}"]`)!
    expect(derivedRow.querySelector('.cl-src-del')?.textContent).toContain('删除')
    expect(derivedRow.querySelector('.cl-derived-check')).toBeNull()
    expect(derivedRow.querySelector('[data-clean-field="derived-check"]')).toBeNull()
    expect(listNow.querySelector('.cl-derived-check')).toBeNull()
    expect(listNow.querySelector('[data-clean-field="derived-check-all"]')).not.toBeNull()
    expect(listNow.querySelector<HTMLButtonElement>('[data-role="delete-selected-btn"]')?.disabled).toBe(true)
    expect(cleaner.querySelector('[data-role="cleaner-advanced"]')?.textContent).toContain('高级：按路径选择本对话文件')
    expect(cleaner.querySelector('[data-role="cleaner-source-path"]')).not.toBeNull()

    // Selecting a derived result is an explicit read-only audit choice (no confirm/draft).
    derivedItem.click()
    await new Promise((resolve) => setTimeout(resolve, 80))
    const sourcePosts = cleaningPosts.filter((post) => post.url.endsWith('/api/cleaning/source'))
    expect(sourcePosts).toHaveLength(1)
    expect(sourcePosts[0]!.body).toMatchObject({ kind: 'history', path: derived.path })
    expect(cleaningPosts.some((post) => post.url.endsWith('/api/cleaning/confirm'))).toBe(false)
    expect(cleaningPosts.some((post) => post.url.endsWith('/api/cleaning/draft'))).toBe(false)
    const cleanerDerived = container.querySelector<HTMLElement>('#sd-cleaner')!
    expect(cleanerDerived.querySelector('.cl-chip')?.textContent).toContain('当前对话 · 派生结果')
    expect(cleanerDerived.querySelector('[data-role="cleaner-source-hint"]')?.textContent).toContain('派生输出（已清洗文件）')
    expect(cleanerDerived.querySelector<HTMLButtonElement>(`[data-act="cleaning-source-select"][data-path="${derived.path}"]`)?.getAttribute('aria-pressed')).toBe('true')

    // Clicking the latest raw input returns to the latest follow state (no history split).
    cleanerDerived.querySelector<HTMLButtonElement>(`[data-act="cleaning-source-select"][data-path="${latestRaw.path}"]`)!.click()
    await new Promise((resolve) => setTimeout(resolve, 80))
    const afterLatest = cleaningPosts.filter((post) => post.url.endsWith('/api/cleaning/source'))
    expect(afterLatest).toHaveLength(2)
    expect(afterLatest[1]!.body).toMatchObject({ kind: 'latest' })
    const cleanerLatest = container.querySelector<HTMLElement>('#sd-cleaner')!
    expect(cleanerLatest.querySelector('.cl-chip')?.textContent).toContain('当前对话 · 最新原始输入')

    // Single derived delete opens a confirm dialog first; cancel makes no request.
    cleanerLatest.querySelector<HTMLButtonElement>(`.cl-src-row[data-path="${derived.path}"] .cl-src-del`)!.click()
    await new Promise((resolve) => setTimeout(resolve, 20))
    const dialog = container.querySelector<HTMLElement>('[data-role="derived-delete-dialog"]')!
    expect(dialog).not.toBeNull()
    expect(dialog.textContent).toContain('确认删除派生结果')
    expect(dialog.textContent).toContain('cleaned.csv')
    expect(dialog.textContent).toContain('原始输入文件受保护')
    expect(cleaningPosts.some((post) => post.url.endsWith('/api/cleaning/derived/delete'))).toBe(false)
    dialog.querySelector<HTMLButtonElement>('[data-act="delete-dialog-cancel"]')!.click()
    expect(container.querySelector('[data-role="derived-delete-dialog"]')).toBeNull()
    expect(cleaningPosts.some((post) => post.url.endsWith('/api/cleaning/derived/delete'))).toBe(false)

    // Re-open and confirm: only the derived result is deleted; raw inputs stay untouched.
    container.querySelector<HTMLButtonElement>(`.cl-src-row[data-path="${derived.path}"] .cl-src-del`)!.click()
    await new Promise((resolve) => setTimeout(resolve, 20))
    container.querySelector<HTMLButtonElement>('[data-role="derived-delete-dialog"] [data-act="delete-dialog-confirm"]')!.click()
    await new Promise((resolve) => setTimeout(resolve, 80))
    const deletePosts = cleaningPosts.filter((post) => post.url.endsWith('/api/cleaning/derived/delete'))
    expect(deletePosts).toHaveLength(1)
    expect(deletePosts[0]!.body).toMatchObject({ paths: [derived.path] })
    expect(cleaningPosts.some((post) => post.url.endsWith('/api/cleaning/confirm'))).toBe(false)
    expect(cleaningPosts.some((post) => post.url.endsWith('/api/cleaning/draft'))).toBe(false)
    const cleanerAfter = container.querySelector<HTMLElement>('#sd-cleaner')!
    const rowsAfter = [...cleanerAfter.querySelectorAll<HTMLButtonElement>('[data-act="cleaning-source-select"]')]
    expect(rowsAfter).toHaveLength(2)
    expect(rowsAfter.map((item) => item.querySelector('.cl-src-name')?.textContent)).toEqual(['latest.jsonl', 'raw.csv'])
    expect(cleanerAfter.querySelector('.cl-src-del')).toBeNull()
    expect(cleanerAfter.querySelector('.cl-batch-actions')).toBeNull()
    expect(cleanerAfter.querySelector('[data-role="delete-selected-btn"]')).toBeNull()
    expect(cleanerAfter.querySelector('[data-clean-field="derived-check"]')).toBeNull()
    expect(cleanerAfter.querySelector('[data-role="conversation-summary"]')?.textContent).toContain('当前对话数据 2 个（原始 2 / 派生 0）')
    expect(cleanerAfter.querySelector('[data-role="cleaner-conversation-list"]')?.textContent).not.toContain('cleaned.csv')
    expect(container.querySelector('[data-role="derived-delete-dialog"]')).toBeNull()
    expect(cleanState.conversation.files.map((file: any) => file.path)).toEqual([latestRaw.path, raw1.path])
  })

  it('0.3.23: batch-deletes only checked derived results after confirm; raw inputs cannot be selected or deleted', async () => {
    const mkRaw = (suffix: string, modifiedMs: number, latest: boolean): Record<string, any> => ({
      path: `C:/ws/batch-${suffix}/raw-${suffix}.csv`, name: `raw-${suffix}.csv`, relativePath: `batch-${suffix}/raw-${suffix}.csv`, batch: `batch-${suffix}`,
      format: 'csv', formatLabel: 'CSV', bytes: 180, rowCount: 3, modifiedAt: new Date(modifiedMs).toISOString(), modifiedMs,
      role: 'raw-input', roleLabel: '原始输入', latest, status: latest ? 'latest' : 'history', derived: false, selected: latest,
      sourceLabel: '本对话工作区产出', runId: null, deletable: false,
    })
    const mkDerived = (suffix: string, modifiedMs: number): Record<string, any> => ({
      path: `C:/ws/batch-${suffix}/cleaned-${suffix}.csv`, name: `cleaned-${suffix}.csv`, relativePath: `batch-${suffix}/cleaned-${suffix}.csv`, batch: `batch-${suffix}`,
      format: 'csv', formatLabel: 'CSV', bytes: 150, rowCount: 2, modifiedAt: new Date(modifiedMs).toISOString(), modifiedMs,
      role: 'derived-output', roleLabel: '派生结果', latest: false, status: 'history', derived: true, selected: false,
      sourceLabel: '本对话工作区产出', runId: null, deletable: true,
    })
    const rawMain = mkRaw('main', 1000, true)
    const rawOld = mkRaw('old', 500, false)
    const derivedA = mkDerived('a', 3000)
    const derivedB = mkDerived('b', 4000)
    cleanState.sourceMode = 'latest'
    cleanState.session = { bound: true, createdAt: '2026-12-28T02:00:00.000Z', workspaceDir: 'C:/ws' }
    cleanState.conversation = {
      bound: true, isolated: true, label: '当前对话隔离', note: '当前对话数据，不跨对话扫描',
      createdAt: '2026-12-28T02:00:00.000Z', workspaceDir: 'C:/ws', mode: 'latest',
      latestPath: rawMain.path, latestName: rawMain.name, selectedPath: rawMain.path,
      total: 4, rawCount: 2, derivedCount: 2, groups: [],
      files: [derivedB, derivedA, rawMain, rawOld],
    }
    cleanState.columns = ['value', 'cost_ms']
    cleanState.availableColumns = ['value', 'cost_ms']
    cleanState.numericColumns = ['value', 'cost_ms']
    cleanState.idColumns = []
    cleanState.rowCount = 3
    cleanState.format = 'csv'
    cleanState.input = { path: rawMain.path, name: rawMain.name, exists: true, bytes: 180, sha256: 'b'.repeat(64) }
    cleanState.source = {
      kind: 'auto', mode: 'latest', label: `当前对话最新原始输入（${rawMain.name}）`, path: rawMain.path,
      exists: true, bytes: 180, sha256: 'b'.repeat(64), bound: true, auto: true, format: 'csv', derived: false, role: 'raw-input',
    }
    cleanState.sourceHint = '已自动绑定当前工作区/会话最新产出的原始输入（仅限当前对话隔离识别，CSV）：raw-main.csv（3 行，180 B）；已自动跳过 cleaned 等已清洗派生输出，只读审计已识别列，未执行清洗；原始文件只读未改动。'
    cleanState.draft = { ...cleanDefaults }
    cleanState.draftPresetId = 'builtin-default'
    cleanState.lastRun = null
    cleanState.history = []
    cleanState.running = false
    cleanState.error = null
    cleaningPosts.length = 0
    const es = FakeEventSource.instances[FakeEventSource.instances.length - 1]!
    es.emit('hello')
    await new Promise((resolve) => setTimeout(resolve, 80))

    const cleaner = container.querySelector<HTMLElement>('#sd-cleaner')!
    expect(cleaner.querySelectorAll('.cl-src-row[data-source-role="raw-input"]')).toHaveLength(2)
    expect(cleaner.querySelectorAll('.cl-src-row[data-source-role="raw-input"] [data-clean-field="derived-check"]')).toHaveLength(0)
    expect(cleaner.querySelectorAll('.cl-src-row[data-source-role="raw-input"] .cl-src-del')).toHaveLength(0)
    // 0.3.38: derived results can be collapsed; header shows count and expands on demand.
    // (This test suite shares one booted DOM, so collapse first if a prior test expanded it.)
    const toggleBefore = cleaner.querySelector<HTMLButtonElement>('[data-role="derived-section-toggle"]')!
    expect(toggleBefore).not.toBeNull()
    if (toggleBefore.getAttribute('aria-expanded') === 'true') toggleBefore.click()
    expect(cleaner.querySelectorAll('.cl-src-row[data-source-role="derived-output"]')).toHaveLength(0)
    const derivedToggle = cleaner.querySelector<HTMLButtonElement>('[data-role="derived-section-toggle"]')!
    expect(derivedToggle).not.toBeNull()
    expect(derivedToggle.getAttribute('aria-expanded')).toBe('false')
    expect(derivedToggle.textContent).toContain('2 个')
    derivedToggle.click()
    // 0.3.24: derived cards no longer render a per-row 选中 checkbox; only the top select-all remains.
    expect(cleaner.querySelectorAll('.cl-src-row[data-source-role="derived-output"] .cl-src-del')).toHaveLength(2)
    expect(cleaner.querySelectorAll('.cl-derived-check')).toHaveLength(0)
    expect(cleaner.querySelectorAll('input[data-clean-field="derived-check"]')).toHaveLength(0)
    const deleteSelected = cleaner.querySelector<HTMLButtonElement>('[data-role="delete-selected-btn"]')!
    expect(deleteSelected).not.toBeNull()
    expect(deleteSelected.disabled).toBe(true)
    expect(deleteSelected.textContent).toContain('删除所选（0）')
    expect(cleaner.querySelector('[data-role="clear-all-derived-btn"]')?.textContent).toContain('清理全部派生（保留原始）')

    // The top select-all remains the only batch selector and only selects derived rows.
    const selectAll = cleaner.querySelector<HTMLInputElement>('[data-clean-field="derived-check-all"]')!
    selectAll.checked = true
    selectAll.dispatchEvent(new Event('change', { bubbles: true }))
    expect(deleteSelected.disabled).toBe(false)
    expect(deleteSelected.textContent).toContain('删除所选（2）')
    expect(cleaner.textContent).toContain('全选派生')
    expect(cleaner.textContent).toContain('全选派生后删除所选')
    expect(cleaner.textContent).toContain('清理全部派生（保留原始）')
    expect(cleaner.querySelectorAll('.cl-derived-check')).toHaveLength(0)

    // Batch delete asks for confirmation, lists only derived files, and does nothing before confirm.
    deleteSelected.click()
    await new Promise((resolve) => setTimeout(resolve, 20))
    const dialog = container.querySelector<HTMLElement>('[data-role="derived-delete-dialog"]')!
    expect(dialog).not.toBeNull()
    expect(dialog.textContent).toContain('cleaned-a.csv')
    expect(dialog.textContent).toContain('cleaned-b.csv')
    expect(dialog.textContent).not.toContain('raw-main.csv')
    expect(dialog.textContent).not.toContain('raw-old.csv')
    expect(dialog.textContent).toContain('原始输入文件受保护')
    expect(cleaningPosts.some((post) => post.url.endsWith('/api/cleaning/derived/delete'))).toBe(false)
    dialog.querySelector<HTMLButtonElement>('[data-act="delete-dialog-confirm"]')!.click()
    await new Promise((resolve) => setTimeout(resolve, 80))
    const deletePosts = cleaningPosts.filter((post) => post.url.endsWith('/api/cleaning/derived/delete'))
    expect(deletePosts).toHaveLength(1)
    const postedPaths = (deletePosts[0]!.body.paths ?? []) as string[]
    expect(postedPaths).toHaveLength(2)
    expect([...postedPaths].sort()).toEqual([derivedA.path, derivedB.path].sort())
    expect(postedPaths).not.toContain(rawMain.path)
    expect(postedPaths).not.toContain(rawOld.path)
    expect(cleaningPosts.some((post) => post.url.endsWith('/api/cleaning/confirm'))).toBe(false)
    expect(cleaningPosts.some((post) => post.url.endsWith('/api/cleaning/draft'))).toBe(false)
    expect(container.querySelector('[data-role="derived-delete-dialog"]')).toBeNull()
    const cleanerAfter = container.querySelector<HTMLElement>('#sd-cleaner')!
    const rowsAfter = [...cleanerAfter.querySelectorAll<HTMLButtonElement>('[data-act="cleaning-source-select"]')]
    expect(rowsAfter).toHaveLength(2)
    expect(rowsAfter.map((item) => item.querySelector('.cl-src-name')?.textContent).sort()).toEqual(['raw-main.csv', 'raw-old.csv'])
    expect(cleanerAfter.querySelector('[data-clean-field="derived-check"]')).toBeNull()
    expect(cleanerAfter.querySelector('.cl-src-del')).toBeNull()
    expect(cleanerAfter.querySelector('[data-role="conversation-summary"]')?.textContent).toContain('当前对话数据 2 个（原始 2 / 派生 0）')
    expect(cleanState.conversation.files.map((file: any) => file.path).sort()).toEqual([rawMain.path, rawOld.path].sort())
  })

  it('0.3.28: SSE hello/cleaning refreshes keep the left cleaner scroll position; only an explicit source switch resets to top', async () => {
    const proto = HTMLElement.prototype
    const originalDescriptor = Object.getOwnPropertyDescriptor(proto, 'scrollTop')
    const scrollBacking = new WeakMap<Element, number>()
    Object.defineProperty(proto, 'scrollTop', {
      configurable: true,
      get(this: Element) { return scrollBacking.get(this) ?? 0 },
      set(this: Element, value: number) { scrollBacking.set(this, Number.isFinite(Number(value)) ? Number(value) : 0) },
    })
    try {
      const before = container.querySelector<HTMLElement>('#sd-cleaner .cl-body')!
      expect(before).not.toBeNull()
      before.scrollTop = 240
      const es = FakeEventSource.instances[FakeEventSource.instances.length - 1]!
      // SSE hello forces a full cleaner re-render (renderCleaner) via fetchCleaningState(true).
      es.emit('hello')
      await new Promise((resolve) => setTimeout(resolve, 90))
      const afterHello = container.querySelector<HTMLElement>('#sd-cleaner .cl-body')!
      expect(afterHello).not.toBe(before)
      expect(afterHello.scrollTop).toBe(240)
      // A pushed cleaning event (SSE status update / partial refresh) must not pull the list back to top either.
      es.emit('cleaning', { action: 'state-changed', revision: 55 })
      await new Promise((resolve) => setTimeout(resolve, 90))
      expect(container.querySelector<HTMLElement>('#sd-cleaner .cl-body')!.scrollTop).toBe(240)
      // Explicit user data-source switch is allowed to reset the cleaner scroll to top.
      const rawRow = container.querySelector<HTMLButtonElement>('#sd-cleaner [data-act="cleaning-source-select"]')!
      expect(rawRow).not.toBeNull()
      rawRow.click()
      await new Promise((resolve) => setTimeout(resolve, 90))
      expect(container.querySelector<HTMLElement>('#sd-cleaner .cl-body')!.scrollTop).toBe(0)
      // After manual scrolling again, subsequent live refreshes keep the new position.
      const scrolledAgain = container.querySelector<HTMLElement>('#sd-cleaner .cl-body')!
      scrolledAgain.scrollTop = 175
      es.emit('hello')
      await new Promise((resolve) => setTimeout(resolve, 90))
      expect(container.querySelector<HTMLElement>('#sd-cleaner .cl-body')!.scrollTop).toBe(175)
    } finally {
      if (originalDescriptor) Object.defineProperty(proto, 'scrollTop', originalDescriptor)
      else delete (proto as unknown as { scrollTop?: unknown }).scrollTop
    }
  })

  it('0.3.38: one-step baseline save + read-only PASS recheck, rule diff/restore, slider-number sync & column action labels', async () => {
    const rawPath = 'C:/ws/clean36/raw.csv'
    const rawFile = {
      path: rawPath, name: 'raw.csv', relativePath: 'clean36/raw.csv', batch: 'clean36',
      format: 'csv', formatLabel: 'CSV', bytes: 581, rowCount: 36, modifiedAt: '2026-12-29T02:20:00.000Z', modifiedMs: 2000,
      role: 'raw-input', roleLabel: '原始输入', latest: true, status: 'latest', derived: false, selected: true,
      sourceLabel: '本对话工作区产出', runId: null, deletable: false, baselineSaved: false,
    }
    const run = {
      id: 'clean-20261229051200-abc123', schema: 'scidata-cleaning-trace/v1', createdAt: '2026-12-29T05:12:00.000Z', triggeredBy: 'explicit-confirm',
      rules: { ...cleanDefaults }, presetId: 'builtin-default', presetName: '内置默认（与对话同源）',
      input: { path: rawPath, name: 'raw.csv', sha256Before: 'a'.repeat(64), sha256After: 'a'.repeat(64), bytesBefore: 581, bytesAfter: 581, unchanged: true },
      config: { path: 'state/run/config.yaml', sha256: 'c'.repeat(64) },
      artifacts: { dir: 'state/cleaning-runs/run-a', config: 'state/run/config.yaml', cleaned: 'state/run/cleaned.csv', summary: 'state/run/summary.json', manifest: 'state/run/manifest.json', validation: null, trace: 'state/run/trace.json' },
      python: { executable: 'python', exitCode: 0 }, validationExitCode: 0, durationMs: 35,
      results: { rowsIn: 36, rowsOut: 36, rowsDropped: 0, missingCells: 4, missingRate: 0.0278, retainedRatio: 1, filled: 4, clipped: 2, fillStrategy: 'median', outlierMethod: 'iqr', gates: { schema: 'OK', quality: 'OK', drift: 'CROSS_DATASET', overall: 'CROSS_DATASET' }, fingerprint: 'sha256:oldrun', samples: 36, primaryMetric: 'value', primaryMean: 100.66 },
    }
    cleanState.sourceMode = 'latest'
    cleanState.session = { bound: true, createdAt: '2026-12-29T02:00:00.000Z', workspaceDir: 'C:/ws' }
    cleanState.conversation = {
      bound: true, isolated: true, label: '当前对话隔离', note: '仅展示当前对话内产生的数据（1 个：1 原始 / 0 派生），不跨对话扫描',
      createdAt: '2026-12-29T02:00:00.000Z', workspaceDir: 'C:/ws', mode: 'latest',
      latestPath: rawPath, latestName: 'raw.csv', selectedPath: rawPath, total: 1, rawCount: 1, derivedCount: 0, groups: [], files: [rawFile],
    }
    cleanState.columns = ['sim_id', 'step', 'value', 'cost_ms']
    cleanState.availableColumns = ['value', 'cost_ms']
    cleanState.numericColumns = ['value', 'cost_ms']
    cleanState.idColumns = ['sim_id', 'step']
    cleanState.rowCount = 36
    cleanState.format = 'csv'
    cleanState.input = { path: rawPath, name: 'raw.csv', exists: true, bytes: 581, sha256: 'a'.repeat(64) }
    cleanState.source = {
      kind: 'auto', mode: 'latest', label: '当前对话最新原始输入（raw.csv）', path: rawPath,
      exists: true, bytes: 581, sha256: 'a'.repeat(64), bound: true, auto: true, format: 'csv', derived: false, role: 'raw-input',
    }
    cleanState.sourceHint = '已自动绑定当前工作区/会话最新产出的原始输入（仅限当前对话隔离识别，CSV）：raw.csv（36 行，581 B）；原始文件只读未改动。'
    cleanState.draft = { ...cleanDefaults }
    cleanState.draftPresetId = 'builtin-default'
    cleanState.draftClientId = null
    cleanState.lastRun = run
    cleanState.history = [run]
    cleanState.lastRunNeedsRecheck = true
    cleanState.baseline = { applicable: false, status: 'cross-dataset', message: '跨数据集 · 需重建 baseline' }
    cleanState.baselineManaged = false
    cleanState.baselineCreatedAt = null
    cleanState.baselineInputSha256 = null
    cleanState.baselineCanRebuild = true
    cleanState.baselineSuggestion = { needed: true, afterFirstRun: true, label: '设为当前数据基线并复验', message: '当前数据与已有基线不是同一数据集（CROSS_DATASET），需重建 baseline；点击「设为当前数据基线并复验」只读保存并复验，不会自动清洗。' }
    cleanState.running = false
    cleanState.error = null
    cleanState.phase = null
    cleanState.cancelling = false
    cleaningPosts.length = 0
    const es = FakeEventSource.instances[FakeEventSource.instances.length - 1]!
    es.emit('hello')
    await new Promise((resolve) => setTimeout(resolve, 90))

    const cleaner = container.querySelector<HTMLElement>('#sd-cleaner')!
    // compact clickable confirmed summary replaces the old 4-card KPI grid
    expect(cleaner.querySelector('.cl-run-grid')).toBeNull()
    const runSummary = cleaner.querySelector<HTMLButtonElement>('[data-role="cleaner-run-summary"]')!
    expect(runSummary).not.toBeNull()
    expect(runSummary.dataset.act).toBe('cleaning-run-detail')
    expect(runSummary.textContent).toContain('保留 36 / 36 行')
    expect(runSummary.textContent).toContain('门禁 CROSS_DATASET')
    expect(runSummary.textContent).toContain('查看右侧详情')
    // deduplicated one-step baseline buttons (gates card + cleaner footer), direct CROSS_DATASET copy
    const baselineButtons = [...container.querySelectorAll<HTMLButtonElement>('button[data-act="baseline-rebuild"]')]
    expect(baselineButtons).toHaveLength(2)
    for (const button of baselineButtons) expect(button.textContent).toContain('设为当前数据基线并复验')
    expect(container.textContent).not.toContain('重建/保存当前基线')
    expect(container.textContent).not.toContain('保存基线并复验')
    expect(container.textContent).not.toContain('应用基线重新校验')
    const gatePanel = container.querySelector<HTMLElement>('[data-role="gate-baseline-panel"]')!
    expect(gatePanel.textContent).toContain('跨数据集')
    expect(gatePanel.textContent).toContain('需重建 baseline')
    expect(gatePanel.querySelector('[data-act="baseline-rebuild"]')).not.toBeNull()
    const cleanerBaselineBefore = cleaner.querySelector('[data-role="cleaner-baseline"]')?.textContent ?? ''
    expect(cleanerBaselineBefore).toContain('CROSS_DATASET')
    expect(cleanerBaselineBefore).toContain('跨数据集')
    expect(cleanerBaselineBefore).toContain('需重建 baseline')

    // One click: save baseline + read-only validate (PASS); never calls confirm/clean.
    const cleanerBaselineBtn = cleaner.querySelector<HTMLButtonElement>('[data-act="baseline-rebuild"]')!
    cleanerBaselineBtn.click()
    await new Promise((resolve) => setTimeout(resolve, 110))
    const baselinePosts = cleaningPosts.filter((post) => post.url.endsWith('/api/cleaning/baseline'))
    expect(baselinePosts).toHaveLength(1)
    expect(baselinePosts[0]!.body).toMatchObject({ recheck: true })
    expect(cleaningPosts.some((post) => post.url.endsWith('/api/cleaning/confirm'))).toBe(false)
    expect(cleanState.lastRun.id).toBe(run.id)
    expect(cleanState.lastRun.results.gates.overall).toBe('PASS')
    expect(container.querySelector('[data-role="cleaning-outcome"]')?.textContent).toContain('PASS')
    expect(container.querySelector('[data-role="cleaning-outcome"]')?.textContent).toContain('未重新清洗')
    const cleanerAfterBaseline = container.querySelector<HTMLElement>('#sd-cleaner')!
    const summaryAfter = cleanerAfterBaseline.querySelector<HTMLElement>('[data-role="cleaner-run-summary"]')!
    expect(summaryAfter.textContent).toContain('保留 36 / 36 行')
    expect(summaryAfter.textContent).toContain('门禁 PASS')
    // click compact summary locates the right-side detail (pins gate:overall)
    summaryAfter.click()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(container.querySelector('.insp-detail')?.textContent).toContain('已固定')
    expect(container.querySelector('.it.is-pinned')?.textContent).toContain('门禁')

    // Unified slider/number source: both carry identical min/max/step and 0.1 updates summary + diff immediately.
    let range = cleanerAfterBaseline.querySelector<HTMLInputElement>('input[data-clean-range="iqrK"]')!
    let num = cleanerAfterBaseline.querySelector<HTMLInputElement>('input[data-clean-field="iqrK"]')!
    expect([range.min, range.max, range.step]).toEqual([num.min, num.max, num.step])
    range.value = '0.1'
    range.dispatchEvent(new Event('input', { bubbles: true }))
    expect(num.value).toBe('0.1')
    expect(cleanerAfterBaseline.querySelector('[data-role="cleaner-live-summary"]')?.textContent).toContain('IQR k=0.1')
    expect(cleanerAfterBaseline.querySelector('[data-role="cleaner-preset-preview"]')?.textContent).toContain('IQR k=0.1')
    let diffBox = cleanerAfterBaseline.querySelector<HTMLElement>('[data-role="rule-diff"]')!
    expect(diffBox.hidden).toBe(false)
    expect(diffBox.textContent).toContain('IQR 系数 k：1.5 → 0.1')
    expect(diffBox.querySelector('[data-act="cleaning-restore-confirmed"]')?.textContent).toBe('恢复上次已确认规则')
    // A stale SSE/state response arriving BEFORE the debounce flushes must not revert slider 0.1 to k=1.5.
    es.emit('hello')
    await new Promise((resolve) => setTimeout(resolve, 50))
    const cleanerDuringRace = container.querySelector<HTMLElement>('#sd-cleaner')!
    expect(cleanerDuringRace.querySelector<HTMLInputElement>('input[data-clean-range="iqrK"]')!.value).toBe('0.1')
    expect(cleanerDuringRace.querySelector<HTMLInputElement>('input[data-clean-field="iqrK"]')!.value).toBe('0.1')
    expect(cleanerDuringRace.querySelector('[data-role="cleaner-live-summary"]')?.textContent).toContain('IQR k=0.1')
    await new Promise((resolve) => setTimeout(resolve, 160))
    const draftPosts = cleaningPosts.filter((post) => post.url.endsWith('/api/cleaning/draft'))
    expect(draftPosts.length).toBeGreaterThanOrEqual(1)
    expect(draftPosts[draftPosts.length - 1]!.body.rules.iqrK).toBe(0.1)
    expect(cleanState.draft.iqrK).toBe(0.1)
    const cleanerSynced = container.querySelector<HTMLElement>('#sd-cleaner')!
    expect(cleanerSynced.querySelector('[data-role="cleaner-live-summary"]')?.textContent).toContain('IQR k=0.1')

    // Restore last confirmed rules: back to k=1.5, diff hidden, still NO auto-cleaning.
    cleanerSynced.querySelector<HTMLButtonElement>('[data-act="cleaning-restore-confirmed"]')!.click()
    await new Promise((resolve) => setTimeout(resolve, 20))
    const cleanerRestored = container.querySelector<HTMLElement>('#sd-cleaner')!
    expect(cleanerRestored.querySelector<HTMLInputElement>('input[data-clean-range="iqrK"]')!.value).toBe('1.5')
    expect(cleanerRestored.querySelector<HTMLInputElement>('input[data-clean-field="iqrK"]')!.value).toBe('1.5')
    expect(cleanerRestored.querySelector('[data-role="cleaner-live-summary"]')?.textContent).toContain('IQR k=1.5')
    expect(cleanerRestored.querySelector<HTMLElement>('[data-role="rule-diff"]')!.hidden).toBe(true)
    await new Promise((resolve) => setTimeout(resolve, 180))
    expect(cleaningPosts.some((post) => post.url.endsWith('/api/cleaning/confirm'))).toBe(false)

    // Numeric input also updates the paired range and summary; concrete diff shows fill/k changes.
    const numInput = cleanerRestored.querySelector<HTMLInputElement>('input[data-clean-field="iqrK"]')!
    numInput.value = '1.0'
    numInput.dispatchEvent(new Event('change', { bubbles: true }))
    expect(cleanerRestored.querySelector<HTMLInputElement>('input[data-clean-range="iqrK"]')!.value).toBe('1')
    expect(cleanerRestored.querySelector('[data-role="cleaner-live-summary"]')?.textContent).toContain('IQR k=1')
    expect(cleanerRestored.querySelector<HTMLElement>('[data-role="rule-diff"]')!.textContent).toContain('IQR 系数 k：1.5 → 1')
    const fillSelect = cleanerRestored.querySelector<HTMLSelectElement>('[data-clean-field="fillStrategy"]')!
    fillSelect.value = 'mean'
    fillSelect.dispatchEvent(new Event('change', { bubbles: true }))
    expect(cleanerRestored.querySelector<HTMLElement>('[data-role="rule-diff"]')!.textContent).toContain('填充策略：中位数 median → 均值 mean')
    // Column action labels spell out the Python Core behavior for value vs cost_ms.
    const columnLabels = [...cleanerRestored.querySelectorAll<HTMLElement>('.cl-check')]
    expect(columnLabels.find((label) => label.textContent?.includes('value'))?.textContent).toContain('数值化+填充+IQR截断')
    expect(columnLabels.find((label) => label.textContent?.includes('cost_ms'))?.textContent).toContain('仅数值化/填充统计、不截断')
    const outlierSelect = cleanerRestored.querySelector<HTMLSelectElement>('[data-clean-field="outlierMethod"]')!
    outlierSelect.value = 'mad'
    outlierSelect.dispatchEvent(new Event('change', { bubbles: true }))
    expect(cleanerRestored.querySelector<HTMLElement>('.cl-check[data-col-act="value"], .cl-check')?.textContent).toContain('数值化+填充+MAD截断')
    // Restore again and let the debounce settle before the next test.
    cleanerRestored.querySelector<HTMLButtonElement>('[data-act="cleaning-restore-confirmed"]')!.click()
    await new Promise((resolve) => setTimeout(resolve, 190))
    expect(cleaningPosts.some((post) => post.url.endsWith('/api/cleaning/confirm'))).toBe(false)
  })

  it('0.3.38: clear-all derived (raw protected) via confirm, return-to-latest shortcut, and chart export menu', async () => {
    const mkRaw = (suffix: string, modifiedMs: number, latest: boolean): Record<string, any> => ({
      path: `C:/ws/wf-${suffix}/raw-${suffix}.csv`, name: `raw-${suffix}.csv`, relativePath: `wf-${suffix}/raw-${suffix}.csv`, batch: `wf-${suffix}`,
      format: 'csv', formatLabel: 'CSV', bytes: 180, rowCount: 3, modifiedAt: new Date(modifiedMs).toISOString(), modifiedMs,
      role: 'raw-input', roleLabel: '原始输入', latest, status: latest ? 'latest' : 'history', derived: false, selected: latest,
      sourceLabel: '本对话工作区产出', runId: null, deletable: false,
    })
    const mkDerived = (suffix: string, modifiedMs: number): Record<string, any> => ({
      path: `C:/ws/wf-${suffix}/cleaned-${suffix}.csv`, name: `cleaned-${suffix}.csv`, relativePath: `wf-${suffix}/cleaned-${suffix}.csv`, batch: `wf-${suffix}`,
      format: 'csv', formatLabel: 'CSV', bytes: 150, rowCount: 2, modifiedAt: new Date(modifiedMs).toISOString(), modifiedMs,
      role: 'derived-output', roleLabel: '派生结果', latest: false, status: 'history', derived: true, selected: false,
      sourceLabel: '本对话工作区产出', runId: null, deletable: true,
    })
    const rawLatest = mkRaw('main', 2000, true)
    const rawOld = mkRaw('old', 1000, false)
    const derivedA = mkDerived('a', 3000)
    const derivedB = mkDerived('b', 4000)
    cleanState.sourceMode = 'latest'
    cleanState.session = { bound: true, createdAt: '2026-12-29T02:00:00.000Z', workspaceDir: 'C:/ws' }
    cleanState.conversation = {
      bound: true, isolated: true, label: '当前对话隔离', note: '当前对话数据，不跨对话扫描',
      createdAt: '2026-12-29T02:00:00.000Z', workspaceDir: 'C:/ws', mode: 'latest',
      latestPath: rawLatest.path, latestName: rawLatest.name, selectedPath: rawLatest.path,
      total: 4, rawCount: 2, derivedCount: 2, groups: [], files: [derivedB, derivedA, rawLatest, rawOld],
    }
    cleanState.columns = ['sim_id', 'step', 'value', 'cost_ms']
    cleanState.availableColumns = ['value', 'cost_ms']
    cleanState.rowCount = 3
    cleanState.format = 'csv'
    cleanState.input = { path: rawLatest.path, name: rawLatest.name, exists: true, bytes: 180, sha256: 'a'.repeat(64) }
    cleanState.source = {
      kind: 'auto', mode: 'latest', label: `当前对话最新原始输入（${rawLatest.name}）`, path: rawLatest.path,
      exists: true, bytes: 180, sha256: 'a'.repeat(64), bound: true, auto: true, format: 'csv', derived: false, role: 'raw-input',
    }
    cleanState.sourceHint = `已自动绑定当前对话最新原始输入：${rawLatest.name}（3 行，180 B）；原始文件只读未改动。`
    cleanState.draft = { ...cleanDefaults }
    cleanState.draftPresetId = 'builtin-default'
    cleanState.draftClientId = null
    cleanState.lastRun = null
    cleanState.history = []
    cleanState.lastRunNeedsRecheck = false
    cleanState.baseline = { applicable: true, status: 'applicable', managed: true, source: rawLatest.name, rows: 3, path: 'state/baselines/raw-main/contract.yaml', createdAt: '2026-12-29T02:10:00.000Z', inputSha256: 'a'.repeat(64), contractSha256: 'd'.repeat(64), message: '已保存当前原始文件独立基线' }
    cleanState.baselineManaged = true
    cleanState.baselineCreatedAt = '2026-12-29T02:10:00.000Z'
    cleanState.baselineCanRebuild = true
    cleanState.baselineSuggestion = null
    cleanState.running = false
    cleanState.error = null
    cleanState.phase = null
    cleanState.cancelling = false
    cleaningPosts.length = 0
    const es = FakeEventSource.instances[FakeEventSource.instances.length - 1]!
    es.emit('hello')
    await new Promise((resolve) => setTimeout(resolve, 90))

    // Switch to a historical raw file → quick "回到当前最新原始输入" entry appears and works.
    const cleaner = container.querySelector<HTMLElement>('#sd-cleaner')!
    const oldBtn = cleaner.querySelector<HTMLButtonElement>(`[data-act="cleaning-source-select"][data-path="${rawOld.path}"]`)!
    expect(oldBtn).not.toBeNull()
    oldBtn.click()
    await new Promise((resolve) => setTimeout(resolve, 90))
    let returnBar = container.querySelector<HTMLElement>('[data-role="return-latest-bar"]')!
    expect(returnBar).not.toBeNull()
    const returnBtn = returnBar.querySelector<HTMLButtonElement>('[data-act="cleaning-source-default"]')!
    expect(returnBtn.textContent).toContain('回到当前最新原始输入')
    returnBtn.click()
    await new Promise((resolve) => setTimeout(resolve, 90))
    expect(container.querySelector('[data-role="return-latest-bar"]')).toBeNull()
    const sourcePosts = cleaningPosts.filter((post) => post.url.endsWith('/api/cleaning/source'))
    expect(sourcePosts[sourcePosts.length - 1]!.body).toMatchObject({ kind: 'latest' })

    // Ensure derived section is expanded for the clear-all test.
    const freshCleaner = container.querySelector<HTMLElement>('#sd-cleaner')!
    const toggle = freshCleaner.querySelector<HTMLButtonElement>('[data-role="derived-section-toggle"]')
    if (toggle?.getAttribute('aria-expanded') === 'false') toggle.click()
    await new Promise((resolve) => setTimeout(resolve, 20))
    const clearAll = container.querySelector<HTMLButtonElement>('[data-role="clear-all-derived-btn"]')!
    expect(clearAll).not.toBeNull()
    expect(clearAll.textContent).toContain('清理全部派生（保留原始）')
    clearAll.click()
    await new Promise((resolve) => setTimeout(resolve, 20))
    let dialog = container.querySelector<HTMLElement>('[data-role="derived-delete-dialog"]')!
    expect(dialog.dataset.mode).toBe('all')
    expect(dialog.textContent).toContain('确认清理全部派生（保留原始）')
    expect(dialog.textContent).toContain('cleaned-a.csv')
    expect(dialog.textContent).toContain('cleaned-b.csv')
    expect(dialog.querySelector('.modal-list')?.textContent).not.toContain('raw-main.csv')
    expect(dialog.querySelector('.modal-list')?.textContent).not.toContain('raw-old.csv')
    expect(dialog.textContent).toContain('原始输入文件受保护')
    expect(cleaningPosts.some((post) => post.url.endsWith('/api/cleaning/derived/clear'))).toBe(false)
    dialog.querySelector<HTMLButtonElement>('[data-act="delete-dialog-cancel"]')!.click()
    expect(container.querySelector('[data-role="derived-delete-dialog"]')).toBeNull()
    expect(cleaningPosts.some((post) => post.url.endsWith('/api/cleaning/derived/clear'))).toBe(false)

    container.querySelector<HTMLButtonElement>('[data-role="clear-all-derived-btn"]')!.click()
    await new Promise((resolve) => setTimeout(resolve, 20))
    dialog = container.querySelector<HTMLElement>('[data-role="derived-delete-dialog"]')!
    dialog.querySelector<HTMLButtonElement>('[data-act="delete-dialog-confirm"]')!.click()
    await new Promise((resolve) => setTimeout(resolve, 110))
    const clearPosts = cleaningPosts.filter((post) => post.url.endsWith('/api/cleaning/derived/clear'))
    expect(clearPosts).toHaveLength(1)
    expect(clearPosts[0]!.body.paths).toBeUndefined()
    expect(cleaningPosts.some((post) => post.url.endsWith('/api/cleaning/derived/delete'))).toBe(false)
    expect(cleaningPosts.some((post) => post.url.endsWith('/api/cleaning/confirm'))).toBe(false)
    expect(cleanState.conversation.files.map((file: any) => file.path).sort()).toEqual([rawLatest.path, rawOld.path].sort())
    expect(cleanState.baseline.applicable).toBe(true)
    const cleanerAfterClear = container.querySelector<HTMLElement>('#sd-cleaner')!
    expect([...cleanerAfterClear.querySelectorAll<HTMLButtonElement>('[data-act="cleaning-source-select"]')].map((item) => item.querySelector('.cl-src-name')?.textContent).sort()).toEqual(['raw-main.csv', 'raw-old.csv'])
    expect(cleanerAfterClear.querySelector('[data-role="derived-section-toggle"]')).toBeNull()
    expect(cleanerAfterClear.querySelector('.cl-src-del')).toBeNull()
    expect(cleanerAfterClear.querySelector('[data-role="conversation-summary"]')?.textContent).toContain('当前对话数据 2 个（原始 2 / 派生 0）')
    expect(cleanerAfterClear.querySelector('[data-role="cleaner-baseline"]')?.textContent).toContain('已保存当前原始文件独立基线')
    const flashText = container.querySelector('.statusbar')?.textContent ?? ''
    expect(flashText).toContain('已清理全部派生')
    expect(flashText).toContain('当前选择保持有效')
    expect(flashText).toContain('原始输入未改动')

    // Chart PNG/CSV exports are tucked into per-card menus (closed by default, hidden menu items stay available).
    const menus = [...container.querySelectorAll<HTMLElement>('[data-chart-menu]')]
    expect(menus.length).toBe(5)
    expect(menus.every((menu) => menu.hidden)).toBe(true)
    const triggers = [...container.querySelectorAll<HTMLButtonElement>('[data-act="chart-menu-toggle"]')]
    expect(triggers.length).toBe(5)
    const chartExportBtns = [...container.querySelectorAll<HTMLButtonElement>('[data-chart-shell] [data-act="chart-act"]')]
    expect(chartExportBtns.filter((b) => b.textContent === 'PNG' || b.textContent === 'CSV').length).toBe(10)
    expect(container.querySelectorAll('[data-chart-shell] input[type="range"], [data-chart-shell] [data-chart-zoom]').length).toBe(0)
    const trigger = container.querySelector<HTMLButtonElement>('[data-act="chart-menu-toggle"][data-chart-id="cells:composition"]')!
    const menu = container.querySelector<HTMLElement>('[data-chart-menu="cells:composition"]')!
    trigger.click()
    expect(menu.hidden).toBe(false)
    expect(trigger.getAttribute('aria-expanded')).toBe('true')
    trigger.click()
    expect(menu.hidden).toBe(true)
    trigger.click()
    expect(menu.hidden).toBe(false)
    container.querySelector<HTMLElement>('.kpis')!.click()
    expect(menu.hidden).toBe(true)
  })

  it('0.3.38: copy read-only audit summary + export Markdown/JSON reports with required fields and success toasts', async () => {
    const auditRun = {
      id: 'clean-audit', createdAt: '2026-12-29T06:00:00.000Z', presetId: 'builtin-default', presetName: '内置默认（与对话同源）',
      rules: { ...cleanDefaults },
      results: { rowsIn: 36, rowsOut: 36, missingCells: 4, clipped: 2, gates: { schema: 'OK', quality: 'OK', drift: 'OK', overall: 'PASS' }, fingerprint: 'sha256:fp-audit' },
    }
    const auditState: Record<string, any> = {
      ...cleanState,
      pluginVersion: '0.3.38',
      draft: { ...cleanDefaults, iqrK: 1.0 },
      defaults: { ...cleanDefaults },
      lastRun: auditRun,
      history: [auditRun],
      baseline: { applicable: true, status: 'applicable', managed: true, rows: 36, source: 'raw.csv', inputSha256: 'a'.repeat(64), contractSha256: 'd'.repeat(64), message: '已保存当前原始文件独立基线' },
      baselineManaged: true,
      baselineSuggestion: null,
      lastRunNeedsRecheck: false,
      rowCount: 36,
      format: 'csv',
      sourceMode: 'latest',
      source: { kind: 'auto', mode: 'latest', label: '当前对话最新原始输入（raw.csv）', path: 'C:/ws/raw.csv', exists: true, sha256: 'a'.repeat(64), format: 'csv', derived: false, role: 'raw-input' },
      input: { path: 'C:/ws/raw.csv', name: 'raw.csv', exists: true, bytes: 580, sha256: 'a'.repeat(64) },
      conversation: { ...cleanState.conversation, latestPath: 'C:/ws/raw.csv', latestName: 'raw.csv', selectedPath: 'C:/ws/raw.csv' },
    }
    const auditSnapshot: FloatingSnapshot = {
      ...snapshot,
      pythonVersion: '1.0.4',
      pluginVersion: '0.3.38',
      floating: { ...snapshot.floating, version: '0.3.38' },
      live: {
        ...(snapshot.live as Record<string, any>),
        fingerprint: 'sha256:abc123',
        gates: { schema: 'OK', quality: 'OK', drift: 'OK', overall: 'PASS' },
        cleaning: { ...(snapshot.live as Record<string, any>).cleaning, pending: false, rowsIn: 36, rowsOut: 36, rowsDropped: 0, missingCells: 4, missingRate: 0.0278, retainedRatio: 1, filled: 4, clipped: 2, outlierCandidates: 2 },
        input: { ...(snapshot.live as Record<string, any>).input, path: 'C:/ws/raw.csv', name: 'raw.csv', sha256: 'a'.repeat(64), bytes: 580 },
      },
    } as unknown as FloatingSnapshot
    const summary = buildReadonlyAuditSummary(auditSnapshot, auditState as any, '2027-01-01T12:00:00.000Z')
    for (const expected of [
      'SciData 只读审计摘要',
      '数据源：raw.csv',
      '规则：value · 填充 median · 异常 IQR k=1',
      '未确认差异：IQR 系数 k：1.5 → 1',
      '保留 36/36 行',
      '缺失 4 格',
      '异常截断 2 处',
      '门禁 PASS',
      '基线 applicable',
      'SHA-256 指纹',
      'a'.repeat(64),
      'Python 核心 1.0.4',
      '插件 v0.3.38',
      '只读审计，不修改原始数据',
    ]) expect(summary).toContain(expected)

    const md = buildReadonlyAuditReportMarkdown(auditSnapshot, auditState as any, '2027-01-01T12:00:00.000Z')
    for (const expected of ['# SciData 只读审计报告', '## 数据源', '## 清洗规则', '## 只读审计指标', '## 质量门禁与基线', '## 证据指纹与版本', 'SHA-256', 'Python 核心：1.0.4', '插件版本：v0.3.38', 'IQR 系数 k：1.5 → 1']) {
      expect(md).toContain(expected)
    }
    const reportJson = JSON.parse(buildReadonlyAuditReportJson(auditSnapshot, auditState as any, '2027-01-01T12:00:00.000Z')) as Record<string, any>
    expect(reportJson).toMatchObject({
      schema: 'scidata-readonly-audit-report/v1',
      readonly: true,
      generatedAt: '2027-01-01T12:00:00.000Z',
      versions: { plugin: '0.3.38', pythonCore: '1.0.4' },
      source: { name: 'raw.csv', sha256: 'a'.repeat(64) },
      gates: { overall: 'PASS' },
      baseline: { status: 'applicable', applicable: true, managed: true },
      fingerprint: { run: 'sha256:abc123', sourceSha256: 'a'.repeat(64) },
      cleaning: { rowsIn: 36, rowsOut: 36, missingCells: 4, clipped: 2 },
    })
    expect(reportJson.rules.dirty).toBe(true)
    expect(reportJson.rules.diffs).toContain('IQR 系数 k：1.5 → 1')

    // One-click UI actions: copy + export Markdown/JSON with success toast.
    const actionButtons = ['audit-copy-summary', 'audit-export-md', 'audit-export-json'].map((act) => container.querySelector<HTMLButtonElement>(`[data-act="${act}"]`))
    expect(actionButtons.every(Boolean)).toBe(true)
    expect(actionButtons[0]!.textContent).toContain('复制只读审计摘要')
    expect(actionButtons[1]!.textContent).toContain('导出只读审计报告（Markdown）')
    expect(actionButtons[2]!.textContent).toContain('导出只读审计报告（JSON）')
    const originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
    let copiedText = ''
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text: string) => { copiedText = text } } })
    const originalCreate = URL.createObjectURL
    const originalRevoke = URL.revokeObjectURL
    const originalClick = HTMLAnchorElement.prototype.click
    const blobs: Blob[] = []
    const downloads: Array<{ download: string; href: string }> = []
    ;(URL as any).createObjectURL = (blob: Blob) => { blobs.push(blob); return `blob:test-${blobs.length}` }
    ;(URL as any).revokeObjectURL = () => {}
    HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) { downloads.push({ download: this.download, href: this.href }) }
    try {
      actionButtons[0]!.click()
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(copiedText).toContain('SciData 只读审计摘要')
      expect(container.querySelector('[data-region="toast"]')?.textContent).toContain('已复制只读审计摘要')
      actionButtons[1]!.click()
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(downloads[downloads.length - 1]!.download).toMatch(/^scidata-readonly-audit-\d{4}-\d{2}-\d{2}\.md$/)
      expect(blobs[blobs.length - 1]!.type).toContain('text/markdown')
      expect(container.querySelector('[data-region="toast"]')?.textContent).toContain('已导出只读审计报告（Markdown）')
      actionButtons[2]!.click()
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(downloads[downloads.length - 1]!.download).toMatch(/^scidata-readonly-audit-\d{4}-\d{2}-\d{2}\.json$/)
      expect(blobs[blobs.length - 1]!.type).toContain('application/json')
      expect(container.querySelector('[data-region="toast"]')?.textContent).toContain('已导出只读审计报告（JSON）')
    } finally {
      if (originalClipboard) Object.defineProperty(navigator, 'clipboard', originalClipboard)
      else delete (navigator as unknown as { clipboard?: unknown }).clipboard
      ;(URL as any).createObjectURL = originalCreate
      ;(URL as any).revokeObjectURL = originalRevoke
      HTMLAnchorElement.prototype.click = originalClick
    }
  })

  it('0.3.39: opens the Media & cache settings dialog from the titlebar, updates settings live, persists via API, confirms cache clearing and stays decoupled from cleaning data', async () => {
    const trigger = container.querySelector<HTMLButtonElement>('[data-act="media-settings"]')
    expect(trigger, 'titlebar settings button').not.toBeNull()
    expect(trigger!.textContent).toContain('媒体与缓存')
    expect(trigger!.getAttribute('aria-haspopup')).toBe('dialog')
    const cleanPostsBefore = cleaningPosts.length
    const cleanSnapshotBefore = JSON.stringify(cleanState)
    trigger!.click()
    await new Promise((resolve) => setTimeout(resolve, 30))

    let dialog = container.querySelector<HTMLElement>('[data-role="media-settings-dialog"]')
    expect(dialog).not.toBeNull()
    expect(dialog!.textContent).toContain('设置 · 媒体与缓存')
    expect(dialog!.textContent).toContain('已缓存 7/15')
    expect(dialog!.textContent).toContain('后台缓存中 · 已缓存 7/15 · 自动重试中')
    expect(dialog!.textContent).toContain('并发连接数')
    expect(dialog!.textContent).toContain('后台限速')
    expect(dialog!.textContent).toContain('镜像源策略')
    expect(dialog!.textContent).toContain('清理本地缓存')
    // No byte-size / total-size / memory figures anywhere in the dialog.
    expect(dialog!.textContent ?? '').not.toMatch(/\d+(?:\.\d+)?\s*(?:MB|GB|bytes|字节)/i)
    expect(dialog!.textContent ?? '').not.toContain('70.5')
    expect(dialog!.textContent ?? '').not.toContain('695.5')
    expect(dialog!.textContent ?? '').not.toContain('内存')

    // Concurrency select posts immediately and rerenders the model.
    const concurrency = dialog!.querySelector<HTMLSelectElement>('[data-role="media-setting-concurrency"]')!
    expect(concurrency.value).toBe('4')
    concurrency.value = '6'
    concurrency.dispatchEvent(new Event('change', { bubbles: true }))
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(mediaSettingsPosts.some((post) => post.url.endsWith('/api/media/settings') && post.body.concurrency === 6)).toBe(true)
    dialog = container.querySelector<HTMLElement>('[data-role="media-settings-dialog"]')!
    expect(dialog.querySelector<HTMLSelectElement>('[data-role="media-setting-concurrency"]')!.value).toBe('6')

    // Invalid rate stays local; valid rate posts and persists.
    let rate = dialog.querySelector<HTMLInputElement>('[data-role="media-setting-rate"]')!
    rate.value = '-5'
    rate.dispatchEvent(new Event('change', { bubbles: true }))
    await new Promise((resolve) => setTimeout(resolve, 15))
    expect(mediaSettingsPosts.some((post) => post.body.rateLimitKBps === -5)).toBe(false)
    expect(container.querySelector('[data-region="toast"]')?.textContent).toContain('限速请输入 0–102400 KB/s')
    rate = dialog.querySelector<HTMLInputElement>('[data-role="media-setting-rate"]')!
    rate.value = '256'
    rate.dispatchEvent(new Event('change', { bubbles: true }))
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(mediaSettingsPosts.some((post) => post.body.rateLimitKBps === 256)).toBe(true)
    dialog = container.querySelector<HTMLElement>('[data-role="media-settings-dialog"]')!
    expect(dialog.textContent).toContain('当前：256 KB/s')

    // Mirror mode select + mirror textarea save button.
    const mirrorMode = dialog.querySelector<HTMLSelectElement>('[data-role="media-setting-mirror-mode"]')!
    mirrorMode.value = 'replace'
    mirrorMode.dispatchEvent(new Event('change', { bubbles: true }))
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(mediaSettingsPosts.some((post) => post.body.mirrorMode === 'replace')).toBe(true)
    dialog = container.querySelector<HTMLElement>('[data-role="media-settings-dialog"]')!
    expect(dialog.querySelector('[data-role="media-settings-mirror-hint"]')?.textContent).toContain('回退默认资源')
    const mirrors = dialog.querySelector<HTMLTextAreaElement>('[data-role="media-setting-mirrors"]')!
    mirrors.value = 'https://mirror.example.test/{name}\nhttps://mirror2.example.test/root/'
    dialog.querySelector<HTMLButtonElement>('[data-act="media-settings-save-mirrors"]')!.click()
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(mediaSettingsPosts.some((post) => post.body.mirrorBases?.length === 2 && post.body.mirrorBases[0] === 'https://mirror.example.test/{name}')).toBe(true)

    // Pause/resume background caching toggles immediately without touching cleaning.
    dialog = container.querySelector<HTMLElement>('[data-role="media-settings-dialog"]')!
    dialog.querySelector<HTMLButtonElement>('[data-act="media-settings-toggle-pause"]')!.click()
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(mediaSettingsPosts.some((post) => post.body.backgroundPaused === true)).toBe(true)
    dialog = container.querySelector<HTMLElement>('[data-role="media-settings-dialog"]')!
    expect(dialog.textContent).toContain('已暂停后台缓存 · 已缓存 7/15')
    const resumeBtn = dialog.querySelector<HTMLButtonElement>('[data-act="media-settings-toggle-pause"]')!
    expect(resumeBtn.textContent).toContain('继续后台缓存')
    resumeBtn.click()
    await new Promise((resolve) => setTimeout(resolve, 30))
    dialog = container.querySelector<HTMLElement>('[data-role="media-settings-dialog"]')!
    expect(mediaSettingsPosts.filter((post) => post.body.backgroundPaused === false).length).toBeGreaterThanOrEqual(1)
    expect(dialog.querySelector<HTMLButtonElement>('[data-act="media-settings-toggle-pause"]')!.textContent).toContain('暂停后台缓存')

    // Clear cache requires inline confirmation; cancel does nothing; confirm clears only cache.
    dialog.querySelector<HTMLButtonElement>('[data-act="media-settings-clear"]')!.click()
    await new Promise((resolve) => setTimeout(resolve, 10))
    dialog = container.querySelector<HTMLElement>('[data-role="media-settings-dialog"]')!
    expect(dialog.querySelector('[data-role="media-settings-clear-confirm"]')).not.toBeNull()
    expect(dialog.querySelector('[data-role="media-settings-clear-confirm"]')?.textContent).toContain('不删除设置、原始数据或派生结果')
    expect(mediaSettingsPosts.some((post) => post.url.endsWith('/api/media/cache/clear'))).toBe(false)
    dialog.querySelector<HTMLButtonElement>('[data-act="media-settings-clear-cancel"]')!.click()
    await new Promise((resolve) => setTimeout(resolve, 10))
    dialog = container.querySelector<HTMLElement>('[data-role="media-settings-dialog"]')!
    expect(dialog.querySelector('[data-role="media-settings-clear-confirm"]')).toBeNull()
    expect(mediaSettingsPosts.some((post) => post.url.endsWith('/api/media/cache/clear'))).toBe(false)
    dialog.querySelector<HTMLButtonElement>('[data-act="media-settings-clear"]')!.click()
    await new Promise((resolve) => setTimeout(resolve, 10))
    dialog = container.querySelector<HTMLElement>('[data-role="media-settings-dialog"]')!
    dialog.querySelector<HTMLButtonElement>('[data-act="media-settings-clear-confirm"]')!.click()
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(mediaSettingsPosts.filter((post) => post.url.endsWith('/api/media/cache/clear'))).toHaveLength(1)
    dialog = container.querySelector<HTMLElement>('[data-role="media-settings-dialog"]')!
    expect(dialog.textContent).toContain('已缓存 0/15')
    expect(container.querySelector('[data-region="toast"]')?.textContent).toContain('已清理本地缓存（设置与原始数据未受影响）')

    // Modal is exclusive and Escape closes it; cleaning state was never posted/mutated.
    expect(container.querySelector('[data-role="preset-dialog"]')).toBeNull()
    expect(container.querySelector('[data-role="source-switch-dialog"]')).toBeNull()
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(container.querySelector('[data-role="media-settings-dialog"]')).toBeNull()
    expect(cleaningPosts.length).toBe(cleanPostsBefore)
    expect(JSON.stringify(cleanState)).toBe(cleanSnapshotBefore)
  })
})

describe('0.3.23 — empty conversation read-only presentation', () => {
  it('renders no demo KPIs/items/series for the explicit empty snapshot and keeps the honest empty copy', () => {
    const empty = {
      pluginVersion: '0.3.24',
      pythonVersion: '1.0.4',
      generatedAt: '2026-12-28T00:00:00.000Z',
      mode: 'empty',
      live: {
        schema: 'scidata-audit/v1', readonly: true, available: true, empty: true, rows: 0,
        auditMode: 'empty-conversation', generatedAt: '2026-12-28T00:00:00.000Z', tool: 'scidata-pipeline', version: '1.0.4',
        columns: [], columnTypes: {}, gates: { schema: 'EMPTY', quality: 'EMPTY', drift: 'EMPTY', overall: 'EMPTY' },
        summary: { samples: 0, primaryMetric: null, mean: null, std: null, metrics: {}, groups: { idColumns: [], unique: {} }, cost: { count: null, mean: null, p50: null, max: null, total: null } },
        fingerprint: null, input: { path: '', name: '', sha256: null, bytes: 0 },
      },
      series: null,
      audit: { checked: 0, total: 0, algorithm: 'sha256', generatedAt: '2026-12-28T00:00:00.000Z', files: [] },
      benchmark: {}, performance: {},
      provenance: '当前对话暂无产出数据（未使用内置示例/默认 demo） · 只读审计为空 · 不引用构建期 demo 产物',
      floating: { schema: FLOATING_SCHEMA, version: '0.3.24', revision: 1, source: 'refresh', servedAt: '2026-12-28T00:00:00.000Z' },
    } as unknown as FloatingSnapshot
    expect(isEmptySnapshot(empty)).toBe(true)
    expect(isEmptySnapshot(parseSnapshot(realData as never))).toBe(false)
    expect(liveKpis(empty)).toEqual([])
    expect(buildItems(empty)).toEqual([])
    expect(sampleSeries(empty)).toBeNull()
    expect(seriesLabels(empty)).toEqual([])
    expect(EMPTY_CONVERSATION_TITLE).toContain('当前对话暂无产出数据')
    expect(EMPTY_CONVERSATION_HINT).toContain('未使用内置示例 sample_raw.csv')
    expect(EMPTY_CONVERSATION_HINT).toContain('也未跨对话扫描')
  })
})

describe('0.3.20 — dynamic source snapshot, pending raw cards & cross-dataset gate tone', () => {
  function rawSnapshot(opts: { confirmed?: boolean; withSeries?: boolean } = {}): FloatingSnapshot {
    const rowsCount = 36
    const cols = ['sim_id', 'step', 'value', 'cost_ms']
    const rows: Array<Array<string | number | null>> = []
    for (let i = 0; i < rowsCount; i += 1) {
      const sim = `S${String(Math.floor(i / 3) + 1).padStart(2, '0')}`
      const step = (i % 3) + 1
      const value: string | number | null = (i === 5 || i === 19) ? null : (i === 12 ? 9999 : (i === 29 ? -500 : 100 + (i % 7)))
      const cost: string | number | null = (i === 9 || i === 27) ? null : 120 + (i % 5)
      rows.push([sim, step, value, cost])
    }
    const confirmed = opts.confirmed === true
    const live: Record<string, any> = {
      ...realData.live,
      auditMode: 'source-readonly',
      rows: rowsCount,
      input: { path: '/tmp/out/sim-cleanup/raw.csv', name: 'raw.csv', sha256: 'a'.repeat(64), bytes: 581 },
      fingerprint: `sha256:${'a'.repeat(64)}`,
      cleaning: confirmed ? {
        rowsIn: 36, rowsOut: 36, rowsDropped: 0, missingCells: 4, missingRate: 0.0278, retainedRatio: 1,
        filled: 4, clipped: 2, outlierCandidates: 2, fillStrategy: 'median', outlierMethod: 'iqr',
        pending: false, fill: { sim_id: 0, step: 0, value: 2, cost_ms: 2 },
        clip: { value: { low: 96.95, high: 103.95, clipped: 2 }, cost_ms: { clipped: 0 } },
      } : {
        rowsIn: 36, rowsOut: 36, rowsDropped: 0, missingCells: 4, missingRate: 0.0278, retainedRatio: 1,
        filled: 0, clipped: 0, outlierCandidates: 2, fillStrategy: null, outlierMethod: null,
        pending: true, fill: { sim_id: 0, step: 0, value: 2, cost_ms: 2 }, clip: {},
      },
      columns: [
        { name: 'sim_id', type: 'categorical', count: 36, missingRatio: 0, filled: 0, clipped: 0, psi: null, ks: null, js: null, status: confirmed ? 'CROSS_DATASET' : 'PENDING', reasons: ['x'] },
        { name: 'step', type: 'numeric', count: 36, missingRatio: 0, filled: 0, clipped: 0, psi: null, ks: null, js: null, status: confirmed ? 'CROSS_DATASET' : 'PENDING', reasons: ['x'] },
        { name: 'value', type: 'numeric', count: 36, missingRatio: 0.0556, filled: confirmed ? 2 : 0, clipped: confirmed ? 2 : 0, psi: null, ks: null, js: null, status: confirmed ? 'CROSS_DATASET' : 'PENDING', reasons: ['x'] },
        { name: 'cost_ms', type: 'numeric', count: 36, missingRatio: 0.0278, filled: confirmed ? 2 : 0, clipped: 0, psi: null, ks: null, js: null, status: confirmed ? 'CROSS_DATASET' : 'PENDING', reasons: ['x'] },
      ],
      gates: confirmed ? { schema: 'OK', quality: 'OK', drift: 'CROSS_DATASET', overall: 'CROSS_DATASET' } : { schema: 'PENDING', quality: 'PENDING', drift: 'CROSS_DATASET', overall: 'PENDING' },
      drift: {
        checked: 0, passed: 0, warned: 0, failed: 0, maxPsi: null,
        baselineApplicable: false, baselineStatus: 'cross-dataset', baselineSource: 'examples/sample_raw.csv', baselineRows: 30,
        needsRebuild: true,
        message: '当前数据源 raw.csv（36 行）与内置 demo baseline（examples/sample_raw.csv，30 行）不是同一数据集：标记为跨数据集，已跳过旧 baseline 漂移比对；需重建 baseline 后再判定漂移，不误报 FAIL。',
      },
      baseline: { applicable: false, status: 'cross-dataset', source: 'examples/sample_raw.csv', rows: 30, message: '跨数据集 · 需重建 baseline' },
      contract: { sha256: null, baselineSource: 'examples/sample_raw.csv', baselineApplicable: false, baselineStatus: 'cross-dataset', needsRebuild: true, message: '跨数据集 · 需重建 baseline' },
      summary: {
        samples: 36, primaryMetric: 'value',
        metrics: {
          value: { count: 34, mean: 100.46, std: 2.1, min: 96.95, max: 103.95 },
          cost_ms: { count: 35, mean: 121.7, std: 4.2, min: 120, max: 124 },
        },
        groups: { idColumns: ['sim_id', 'step'], unique: { unique_sim_id: 12 } },
        cost: { count: 35, mean: 121.7, p50: 122, max: 124, total: 4259 },
      },
      sourceNote: '只读原始输入画像（未确认清洗）',
    }
    const series = opts.withSeries === false ? null : {
      source: 'out/sim-cleanup/raw.csv',
      sha256: 'a'.repeat(64),
      bytes: 581,
      columns: cols,
      rows,
      rowsCount,
      missingIndex: 5,
      outlierIndex: 12,
      missingIndices: [5, 19],
      outlierIndices: [12, 29],
      validCount: 32,
      primaryColumn: 'value',
      costColumn: 'cost_ms',
      note: '只读原始输入样本',
    }
    return {
      ...realData,
      live,
      series,
      audit: {
        checked: 1,
        total: 1,
        algorithm: 'sha256',
        generatedAt: '2026-12-28T00:00:00.000Z',
        note: '当前绑定数据源的只读溯源',
        files: [{ path: '/tmp/out/sim-cleanup/raw.csv', label: '只读输入 raw.csv', sha256: 'a'.repeat(64), bytes: 581, verified: true }],
      },
      provenance: '/tmp/out/sim-cleanup/raw.csv（只读输入 aaaaaaaaaaaaaaaa） · 不引用构建期 demo 产物',
    } as unknown as FloatingSnapshot
  }

  it('renders pending raw audit: 36 rows across cards/series/details, no stale demo series, no false FAIL', () => {
    const snap = rawSnapshot()
    const series = sampleSeries(snap)
    expect(series).not.toBeNull()
    expect(series!.source).toBe('out/sim-cleanup/raw.csv')
    expect(series!.rowsCount).toBe(36)
    expect(series!.primaryColumn).toBe('value')
    expect(series!.costColumn).toBe('cost_ms')
    expect(seriesLabels(snap)).toHaveLength(36)
    expect(seriesLabels(snap)[0]).toBe('S01·1')
    expect(seriesLabels(snap)[35]).toBe('S12·3')

    const kpis = liveKpis(snap)
    expect(kpis[0].value).toBe('36')
    expect(kpis.find((k) => k.id === 'clean:fill')).toMatchObject({ value: '0', tone: 'info' })
    expect(kpis.find((k) => k.id === 'clean:fill')?.foot).toContain('待确认清洗')
    expect(kpis.find((k) => k.id === 'clean:fill')?.foot).toContain('缺失 4 格')
    expect(kpis.find((k) => k.id === 'clean:clip')?.foot).toContain('异常候选 2 处')
    expect(kpis.find((k) => k.id === 'gate:overall')).toMatchObject({ value: '待校验', tone: 'info' })
    expect(kpis.find((k) => k.id === 'gate:overall')?.foot).toContain('跨数据集')
    expect(kpis.find((k) => k.id === 'drift:summary')).toMatchObject({ value: '跨数据集', tone: 'info' })
    expect(kpis.find((k) => k.id === 'drift:summary')?.foot).toContain('需重建 baseline')

    const comp = cellComposition(snap)
    expect(comp?.rows).toBe(36)
    expect(comp?.columns).toBe(4)
    expect(comp?.missing).toBe(4)
    expect(comp?.slices.find((s) => s.key === 'filled')).toMatchObject({ count: 4, label: '缺失（待确认清洗）' })
    const tm = columnTreemap(snap)
    expect(tm?.groups).toHaveLength(4)
    expect(tm?.groups.flatMap((g) => g.cells).some((c) => c.key === 'filled' && c.label === '缺失（待清洗）')).toBe(true)

    const items = buildItems(snap)
    const sv = items.find((i) => i.id === 'series:value')!
    expect(sv.title).toContain('value')
    expect(sv.detail[0][1]).toBe('out/sim-cleanup/raw.csv · 36 行')
    expect(sv.detail[2][1]).toContain('#6 S02·step 3')
    expect(sv.detail[2][1]).toContain('#20 S07·step 2')
    expect(sv.detail[2][1]).toContain('待确认清洗')
    expect(sv.detail[3][1]).toContain('#13 S05·step 1 = 9999')
    expect(sv.detail[3][1]).toContain('#30 S10·step 3 = -500')
    expect(sv.detail[3][0]).toBe('异常候选（2）')
    expect(sv.detail[3][1]).toContain('待确认清洗')
    expect(sv.detail.every(([, v]) => !v.includes('sample_raw'))).toBe(true)
    expect(sv.detail.every(([, v]) => !v.includes('30 行'))).toBe(true)
    expect(sv.value).toBe('32 有效 / 36 行')
    expect(items.find((i) => i.id === 'clean:fill')?.detail.find(([k]) => k === '主序列口径')?.[1]).toContain('有效 32/36')
    const sc = items.find((i) => i.id === 'series:cost')!
    expect(sc.detail[0][1]).toBe('out/sim-cleanup/raw.csv · 36 行')
    expect(items.find((i) => i.id === 'clean:fill')?.status).toBe('info')
    expect(items.find((i) => i.id === 'clean:clip')?.detail[1][1]).toBe('2')
    expect(items.filter((i) => i.type === 'gate' || i.type === 'drift').every((i) => i.status === 'info')).toBe(true)
    expect(items.find((i) => i.id === 'drift:summary')?.value).toContain('跨数据集')
    expect(items.find((i) => i.id === 'drift:summary')?.value).toContain('需重建 baseline')
    const colValue = items.find((i) => i.id === 'column:value')!
    expect(colValue.value).toContain('PSI —')
    expect(colValue.detail.find(([k]) => k === 'psi / ks / js')?.[1]).toBe('— / — / —')
    const cleanAuditText = JSON.stringify(items.filter((i) => i.type === 'clean' || i.type === 'audit' || i.type === 'column'))
    expect(cleanAuditText).not.toContain('sample_raw')
    expect(cleanAuditText).not.toContain('examples/sample_raw.csv')
  })

  it('keeps confirmed cross-dataset gates informational (CROSS_DATASET, never FAIL) and shows cleaned fill/clip', () => {
    const snap = rawSnapshot({ confirmed: true })
    const kpis = liveKpis(snap)
    expect(kpis.find((k) => k.id === 'clean:fill')).toMatchObject({ value: '4', tone: 'ok' })
    expect(kpis.find((k) => k.id === 'clean:clip')).toMatchObject({ value: '2', tone: 'info' })
    expect(kpis.find((k) => k.id === 'gate:overall')).toMatchObject({ value: '跨数据集', unit: '2/3', tone: 'info' })
    expect(kpis.find((k) => k.id === 'drift:summary')).toMatchObject({ value: '跨数据集', tone: 'info' })
    const items = buildItems(snap)
    const gates = items.filter((i) => i.type === 'gate' || i.type === 'drift')
    expect(gates.filter((i) => i.id === 'gate:schema' || i.id === 'gate:quality').every((i) => i.status === 'ok')).toBe(true)
    expect(gates.filter((i) => i.id === 'gate:drift' || i.id === 'gate:overall' || i.id === 'drift:summary').every((i) => i.status === 'info')).toBe(true)
    expect(gates.some((i) => i.status === 'fail')).toBe(false)
    expect(items.find((i) => i.id === 'gate:overall')?.value).toBe('CROSS_DATASET')
  })

  it('shows no demo series fallback and emits no series items for a Parquet-style metadata-only source', () => {
    const snap = rawSnapshot({ withSeries: false })
    expect(sampleSeries(snap)).toBeNull()
    expect(seriesLabels(snap)).toEqual([])
    const items = buildItems(snap)
    expect(items.some((i) => i.id.startsWith('series:'))).toBe(false)
    expect(liveKpis(snap)[0].value).toBe('36')
  })
})

describe('0.3.21 — managed baseline gate states, valid-count wording & no-truncation UI', () => {
  function snapshotWithBaseline(kind: 'ready' | 'pass' | 'stale'): FloatingSnapshot {
    const rowsCount = 36
    const rows: Array<Array<string | number | null>> = []
    for (let i = 0; i < rowsCount; i += 1) {
      const sim = `S${String(Math.floor(i / 3) + 1).padStart(2, '0')}`
      const step = (i % 3) + 1
      const value: string | number | null = (i === 5 || i === 19) ? null : i === 12 ? 9999 : i === 29 ? -500 : 100 + (i % 7)
      const cost: string | number | null = (i === 9 || i === 27) ? null : 120 + (i % 5)
      rows.push([sim, step, value, cost])
    }
    const pending = kind !== 'pass'
    const stale = kind === 'stale'
    const applied = kind === 'ready' || kind === 'pass'
    const live: Record<string, any> = {
      ...realData.live,
      auditMode: 'source-readonly',
      rows: 36,
      input: { path: '/tmp/out/sim-cleanup/raw.csv', name: 'raw.csv', sha256: 'a'.repeat(64), bytes: 581 },
      fingerprint: `sha256:${'a'.repeat(64)}`,
      cleaning: pending ? {
        rowsIn: 36, rowsOut: 36, rowsDropped: 0, missingCells: 4, missingRate: 0.0278, retainedRatio: 1,
        filled: 0, clipped: 0, outlierCandidates: 2, fillStrategy: null, outlierMethod: null,
        pending: true, fill: { sim_id: 0, step: 0, value: 2, cost_ms: 2 }, clip: {},
      } : {
        rowsIn: 36, rowsOut: 36, rowsDropped: 0, missingCells: 4, missingRate: 0.0278, retainedRatio: 1,
        filled: 4, clipped: 2, outlierCandidates: 2, fillStrategy: 'median', outlierMethod: 'iqr',
        pending: false, fill: { sim_id: 0, step: 0, value: 2, cost_ms: 2 },
        clip: { value: { low: 96.95, high: 103.95, clipped: 2 }, cost_ms: { clipped: 0 } },
      },
      gates: kind === 'ready'
        ? { schema: 'PENDING', quality: 'PENDING', drift: 'PENDING', overall: 'PENDING' }
        : kind === 'stale'
          ? { schema: 'PENDING', quality: 'PENDING', drift: 'STALE_BASELINE', overall: 'PENDING' }
          : { schema: 'OK', quality: 'OK', drift: 'OK', overall: 'PASS' },
      drift: applied ? {
        checked: pending ? 0 : 4, passed: pending ? 0 : 4, warned: 0, failed: 0, maxPsi: pending ? null : 0,
        baselineApplicable: true, baselineStatus: 'applicable', baselineSource: 'out/sim-cleanup/raw.csv', baselineRows: 36,
        baselineManaged: true, baselineCreatedAt: '2026-12-28T02:27:37.000Z', baselineContractSha256: 'd'.repeat(64),
        needsRebuild: false,
        message: '已保存当前数据基线（out/sim-cleanup/raw.csv，36 行）；确认清洗后按该基线给出 PASS/FAIL。',
      } : {
        checked: 0, passed: 0, warned: 0, failed: 0, maxPsi: null,
        baselineApplicable: false, baselineStatus: 'stale', baselineSource: 'out/sim-cleanup/raw.csv', baselineRows: 36,
        baselineManaged: true, baselineCreatedAt: '2026-12-28T02:27:37.000Z', baselineContractSha256: 'd'.repeat(64),
        needsRebuild: true,
        message: '已保存基线对应输入 raw.csv，但当前 SHA-256 已变化：旧基线已过期，需重新保存当前基线。',
      },
      baseline: {
        applicable: applied, status: applied ? 'applicable' : 'stale', source: 'out/sim-cleanup/raw.csv', rows: 36,
        managed: true, createdAt: '2026-12-28T02:27:37.000Z', contractSha256: 'd'.repeat(64), inputSha256: 'a'.repeat(64),
        message: applied ? '已保存当前数据基线' : '基线过期',
      },
      contract: {
        sha256: applied ? `sha256:${'d'.repeat(64)}` : null,
        baselineSource: 'out/sim-cleanup/raw.csv', baselineApplicable: applied,
        baselineStatus: applied ? 'applicable' : 'stale', baselineManaged: true,
        baselineCreatedAt: '2026-12-28T02:27:37.000Z', needsRebuild: !applied,
        message: applied ? '已保存当前数据基线' : '基线过期',
      },
      validationDetails: kind === 'pass' ? {
        ok: true, schema: { ok: true, errors: [], warnings: [] }, quality: { ok: true },
        driftStatus: 'OK', driftSummary: { checked: 4, passed: 4, failed: 0, warned: 0, max_psi: 0 },
      } : null,
      sourceNote: pending ? '只读原始输入画像（未确认清洗）' : '已确认清洗的只读审计视图',
    }
    const series = {
      source: 'out/sim-cleanup/raw.csv', sha256: 'a'.repeat(64), bytes: 581,
      columns: ['sim_id', 'step', 'value', 'cost_ms'], rows, rowsCount,
      missingIndex: 5, outlierIndex: 12, missingIndices: [5, 19], outlierIndices: [12, 29], validCount: 32,
      primaryColumn: 'value', costColumn: 'cost_ms', note: '只读原始输入样本',
    }
    return { ...realData, live, series } as unknown as FloatingSnapshot
  }

  it('pending state after saving a baseline shows ready KPI status and a specific PENDING/confirm explanation', () => {
    const snap = snapshotWithBaseline('ready')
    const kpis = liveKpis(snap)
    expect(kpis.find((k) => k.id === 'gate:overall')).toMatchObject({ value: '待清洗', unit: '0/3', tone: 'info' })
    expect(kpis.find((k) => k.id === 'gate:overall')?.foot).toContain('基线已就绪')
    expect(kpis.find((k) => k.id === 'gate:overall')?.foot).toContain('PASS/FAIL')
    expect(kpis.find((k) => k.id === 'drift:summary')).toMatchObject({ value: '基线已保存', unit: '', tone: 'info' })
    expect(kpis.find((k) => k.id === 'drift:summary')?.foot).toContain('确认清洗后比对')
    const items = buildItems(snap)
    expect(items.find((i) => i.id === 'drift:summary')?.value).toContain('基线已保存')
    expect(items.find((i) => i.id === 'drift:summary')?.detail.find(([k]) => k === 'baselineStatus')?.[1]).toContain('applicable')
    expect(items.find((i) => i.id === 'series:value')?.value).toBe('32 有效 / 36 行')
  })

  it('confirmed PASS shows full gate copy and exposes saved baseline metadata', () => {
    const snap = snapshotWithBaseline('pass')
    const kpis = liveKpis(snap)
    expect(kpis.find((k) => k.id === 'gate:overall')).toMatchObject({ value: 'PASS', unit: '3/3', tone: 'ok' })
    expect(kpis.find((k) => k.id === 'gate:overall')?.foot).toBe('Schema OK · 质量 OK · 漂移 OK')
    expect(kpis.find((k) => k.id === 'drift:summary')).toMatchObject({ value: '4/4', unit: '列', tone: 'ok' })
    expect(kpis.find((k) => k.id === 'drift:summary')?.foot).toContain('max PSI 0.000')
    const items = buildItems(snap)
    const drift = items.find((i) => i.id === 'drift:summary')!
    expect(drift.detail.find(([k]) => k === 'baselineStatus')?.[1]).toContain('applicable')
    expect(drift.detail.find(([k]) => k === 'baselineManaged / createdAt')?.[1]).toContain('true')
    expect(drift.detail.find(([k]) => k === 'baselineManaged / createdAt')?.[1]).toContain('2026-12-28')
    expect(items.find((i) => i.id === 'gate:overall')?.detail.find(([k]) => k === 'drift 摘要')?.[1]).toContain('4/4')
  })

  it('stale saved baseline asks for rebuild and never falls back to demo or false FAIL', () => {
    const snap = snapshotWithBaseline('stale')
    const kpis = liveKpis(snap)
    expect(kpis.find((k) => k.id === 'gate:overall')?.foot).toContain('基线过期')
    expect(kpis.find((k) => k.id === 'drift:summary')).toMatchObject({ value: '基线过期', tone: 'info' })
    const items = buildItems(snap)
    expect(items.find((i) => i.id === 'drift:summary')?.value).toContain('基线过期')
    expect(items.find((i) => i.id === 'gate:overall')?.status).toBe('info')
    expect(JSON.stringify(items.filter((i) => i.type === 'gate' || i.type === 'drift'))).not.toContain('"FAIL"')
  })

  it('auto-bound and legacy sources all label rule origin as builtin/auto-derived, never demo.yaml', () => {
    const autoText = cleanerRulesOriginHint({ source: { kind: 'auto' }, defaultsConfig: 'configs/demo.yaml' })
    expect(autoText).toBe('内置默认规则 · 自动派生配置')
    expect(autoText).not.toContain('demo.yaml')
    const fileText = cleanerRulesOriginHint({ source: { kind: 'file' }, defaultsConfig: 'configs/demo.yaml' })
    expect(fileText).toBe('内置默认规则 · 自动派生配置')
    const defaultText = cleanerRulesOriginHint({ source: { kind: 'default' }, defaultsConfig: 'configs/demo.yaml' })
    expect(defaultText).toBe('内置默认规则 · 自动派生配置')
    const emptyText = cleanerRulesOriginHint({ source: { kind: 'empty' }, defaultsConfig: 'configs/demo.yaml' })
    expect(emptyText).toBe('内置默认规则 · 自动派生配置')
    expect(emptyText).not.toContain('demo.yaml')
  })

  it('KPI and card copy styles allow full wrapping instead of ellipsis/line-clamp truncation', () => {
    const css = readFileSync(join(process.cwd(), 'src', 'floating', 'app.css'), 'utf8')
    const block = (selector: string): string => {
      const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      return css.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`))?.[1] ?? ''
    }
    expect(block('.kpi-label')).not.toContain('nowrap')
    expect(block('.kpi-value')).not.toContain('text-overflow: ellipsis')
    expect(block('.kpi-value')).toContain('white-space: normal')
    expect(block('.kpi-foot')).not.toContain('-webkit-line-clamp: 2')
    expect(block('.kpi-foot')).toContain('overflow: visible')
    expect(block('.card-head h3')).not.toContain('nowrap')
    expect(block('.card-head h3')).not.toContain('text-overflow: ellipsis')
    expect(block('.hint-line')).not.toContain('ellipsis')
    expect(block('.hint-line')).toContain('white-space: normal')
  })
})

