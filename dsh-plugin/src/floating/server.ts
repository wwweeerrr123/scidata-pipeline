/**
 * Detached loopback server behind the system-level floating data panel.
 *
 * It is started by the DSH host half (or by the compiled WebView2 window host)
 * as its own process, so the floating window keeps rendering and refreshing
 * after the DSH window is closed or minimised. Everything it serves is
 * read-only: the build-time real-run snapshot, a validated `scidata-audit/v1`
 * live snapshot refreshed by reading run artifacts from disk, and real
 * benchmark numbers. It never writes data files and never calls an LLM.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { ReadStream } from 'node:fs'
import { mkdir, readFile, readdir, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { CleaningError, CleaningManager, type PythonRunnerImpl } from './cleaning.ts'
import { MEDIA_NAME_RE, createMediaLayer, loadMediaManifestFile, mirrorBaseUrlsFromEnv, type MediaLayer } from './media/index.ts'
import { renderFloatingHtml } from './template.ts'
import { readBody, readJsonFile, sendJson, sendText, writeFileAtomic } from './server/http.ts'
import { listPlayableForApi, resolveMediaRequest, serveMediaFile } from './server/media-routes.ts'
import { createSseHub } from './server/sse.ts'
import {
  FLOATING_WINDOW_TITLE,
  isValidFloatingSnapshot,
  mergeFloatingSnapshot,
  type FloatingServerInfo,
  type FloatingSnapshot,
  type JsonRecord,
} from './types.ts'

declare const __SCIDATA_DATA__: unknown
declare const __SCIDATA_VERSION__: unknown

const SERVER_JSON = 'server.json'

export interface FloatingAssets {
  readonly js: string
  readonly css: string
}

export interface FloatingServerOptions {
  readonly stateDir: string
  readonly auditDir?: string | null
  readonly projectRoot?: string | null
  /** DSH conversation workspace directory (`agent.session.header.cwd`). */
  readonly workspaceDir?: string | null
  /** 0.3.22: current DSH conversation session id + creation time (isolates data panel per conversation). */
  readonly sessionId?: string | null
  readonly sessionCreatedAt?: number | string | null
  readonly embedded?: JsonRecord
  readonly seedFile?: string | null
  readonly assets?: FloatingAssets
  readonly assetsDir?: string
  /** Local video cache directory (`<stateDir>/media`), outside the plugin package. */
  readonly mediaDir?: string | null
  /** 0.3.28: staged wallpaper media manifest (out-of-package resource pack); enables download/verify cache mode. */
  readonly mediaManifest?: string | null
  /** Legacy single-file option (kept for back-compat/tests); prefer `mediaDir` + `mediaManifest`. */
  readonly mediaFile?: string | null
  readonly version?: string
  readonly host?: string
  readonly port?: number
  readonly env?: NodeJS.ProcessEnv
  readonly now?: () => Date
  /** Python interpreter used only when a human clicks 「确认并清洗」 in a panel. */
  readonly pythonPath?: string | null
  /** Test seam for the confirm-gated Python run; defaults to spawning `python -m scidata_pipeline`. */
  readonly runPython?: PythonRunnerImpl
  /** 0.3.25: when true (standalone CLI), `/api/shutdown` exits the process after closing the server. */
  readonly exitOnClose?: boolean
  /** 0.3.34: start background Range chunk cache immediately after listen (DSH auto-prewarm). */
  readonly mediaPrewarm?: boolean
  /** 0.3.34: parent DSH host pid; the detached prewarm server exits gracefully if it disappears. */
  readonly parentPid?: number | null
  /** 0.3.34: lower the detached prewarm process priority so downloads stay silent background work. */
  readonly lowPriority?: boolean
}

export interface FloatingServerHandle {
  readonly server: Server
  readonly port: number
  readonly url: string
  readonly info: FloatingServerInfo
  snapshot: () => FloatingSnapshot
  refresh: () => Promise<{ ok: boolean; revision: number; liveCheckedAt: string | null; error?: string }>
  reload: (snapshot: unknown) => Promise<{ ok: boolean; revision: number; error?: string }>
  cleaning: () => CleaningManager
  close: () => Promise<void>
}

function builtinEmbedded(): JsonRecord {
  return typeof __SCIDATA_DATA__ === 'object' && __SCIDATA_DATA__ !== null && !Array.isArray(__SCIDATA_DATA__)
    ? (__SCIDATA_DATA__ as JsonRecord)
    : {}
}

function builtinVersion(): string {
  return typeof __SCIDATA_VERSION__ === 'string' ? __SCIDATA_VERSION__ : '0.0.0'
}


/**
 * Create the floating panel HTTP server. It binds on loopback; `port: 0` asks
 * the OS for a free port (the host half reads it back from `server.json`).
 */
export async function createFloatingServer(options: FloatingServerOptions): Promise<FloatingServerHandle> {
  const now = options.now ?? (() => new Date())
  const env = options.env ?? process.env
  const version = options.version ?? builtinVersion()
  const stateDir = options.stateDir
  await mkdir(stateDir, { recursive: true })
  const auditDir = options.auditDir ?? env.SCIDATA_AUDIT_DIR ?? null
  const cleaning = new CleaningManager({
    stateDir,
    projectRoot: options.projectRoot ?? null,
    workspaceDir: options.workspaceDir ?? null,
    sessionId: options.sessionId ?? null,
    sessionCreatedAt: options.sessionCreatedAt ?? null,
    auditDir,
    env,
    pythonPath: options.pythonPath ?? null,
    pluginVersion: version,
    runPython: options.runPython,
    now,
  })
  // Read-only load: defaults/presets/columns + prior confirmed artifacts, never runs Python.
  await cleaning.init()

  const embedded = options.embedded && Object.keys(options.embedded).length > 0 ? options.embedded : builtinEmbedded()
  const assets: FloatingAssets = options.assets ?? {
    js: await readFile(join(options.assetsDir ?? dirname(fileURLToPath(import.meta.url)), 'floating-app.js'), 'utf8'),
    css: await readFile(join(options.assetsDir ?? dirname(fileURLToPath(import.meta.url)), 'floating-app.css'), 'utf8'),
  }
  const html = renderFloatingHtml({ css: assets.css, js: assets.js, title: FLOATING_WINDOW_TITLE, version })

  let revision = 0
  let cleaningRevision = 0
  let source: 'embedded' | 'seed' | 'host' | 'refresh' = 'embedded'
  let liveRefreshError: string | null = null
  const startedAt = now().toISOString()

  let baseData: JsonRecord = embedded
  let currentLive: JsonRecord | null = null
  // 0.3.20: active non-default source override for the whole dashboard
  // (live audit + raw row series + provenance), keeping every chart/detail
  // consistent with the bound dataset instead of the build-time 30-row demo.
  let activeDataset: { key: string; series: JsonRecord | null; audit: JsonRecord } | null = null
  let activeDatasetKey = ''
  let activeLive: JsonRecord | null = null

  if (options.seedFile) {
    const seed = await readJsonFile(options.seedFile)
    if (seed && isValidFloatingSnapshot(seed)) {
      const { floating: _floating, ...rest } = seed
      baseData = rest
      currentLive = seed.live as JsonRecord
      source = 'seed'
    }
  }
  // A previously confirmed panel cleaning run is restored read-only (no new
  // cleaning happens until the user clicks 「确认并清洗」 again).
  const restoredLive = cleaning.getLastRunLive()
  if (restoredLive) {
    currentLive = restoredLive
    source = 'refresh'
    liveRefreshError = null
  }

  function runIdOf(live: JsonRecord | null): string {
    if (!live || typeof live.cleaningRun !== 'object' || live.cleaningRun === null) return ''
    return String((live.cleaningRun as JsonRecord).id ?? '')
  }

  /**
   * 0.3.20: keep `currentLive`, `activeDataset.series` and `activeDataset.audit`
   * in lockstep with the active data source. Called on init, source binding,
   * workspace change, auto-rescan and after an explicit confirm. Returns true
   * when the active dataset key changed (so the caller can bump + broadcast).
   */
  async function syncActiveDatasetSnapshot(force = false): Promise<boolean> {
    const st = cleaning.getState()
    // 0.3.23: there is NO default/demo source anymore. `empty` yields the
    // explicit empty read-only view (series null, no rows, no demo artifacts);
    // every real current-conversation source yields its full read-only audit.
    const view = await cleaning.getSourceReadonlyView()
    const run = st.source.kind === 'empty' ? null : cleaning.getLastRunLive()
    const nextKey = `source|${view.key}|${runIdOf(run)}`
    if (!force && nextKey === activeDatasetKey) return false
    activeDataset = { key: nextKey, series: view.series, audit: view.audit }
    activeDatasetKey = nextKey
    activeLive = run ?? view.live
    currentLive = activeLive
    source = 'refresh'
    liveRefreshError = null
    return true
  }

  function buildSnapshot(): FloatingSnapshot {
    const st = cleaning.getState()
    if (st.source.kind === 'empty' || (currentLive && (currentLive as JsonRecord).empty === true)) {
      // 0.3.23: explicit empty conversation — build from the empty read-only
      // live view ONLY (never merge the build-time 30-row demo series/audit/
      // benchmark/performance, which would leak demo rows/charts into the UI).
      const live = (activeLive && (activeLive as JsonRecord).empty === true ? activeLive : null)
        ?? (currentLive && (currentLive as JsonRecord).empty === true ? currentLive : null)
        ?? {
          schema: 'scidata-audit/v1', readonly: true, available: true, empty: true, auditMode: 'empty-conversation',
          generatedAt: now().toISOString(), tool: 'scidata-pipeline', version: String(baseData.pythonVersion ?? '1.0.4'),
          rows: 0, columns: [], columnTypes: {}, gates: { schema: 'EMPTY', quality: 'EMPTY', drift: 'EMPTY', overall: 'EMPTY' },
          summary: { samples: 0, primaryMetric: null, mean: null, std: null, metrics: {}, groups: { idColumns: [], unique: {} }, cost: { count: null, mean: null, p50: null, max: null, total: null } },
          fingerprint: null, input: { path: '', name: '', sha256: null, bytes: 0 },
        }
      const emptyAudit = activeDataset?.audit ?? { checked: 0, total: 0, algorithm: 'sha256', generatedAt: now().toISOString(), note: '当前对话暂无数据，未校验任何文件，也未使用构建期 demo 产物。', files: [] }
      const meta = {
        version,
        revision,
        source: 'refresh',
        serverStartedAt: startedAt,
        liveCheckedAt: (live as JsonRecord).generatedAt as string | undefined ?? null,
        liveRefreshError,
      }
      const snapshot: FloatingSnapshot = {
        pluginVersion: version,
        pythonVersion: typeof baseData.pythonVersion === 'string' ? baseData.pythonVersion : '1.0.4',
        generatedAt: (live as JsonRecord).generatedAt as string | undefined ?? startedAt,
        mode: 'empty',
        live: { ...live },
        series: null,
        audit: emptyAudit,
        benchmark: {},
        performance: {},
        provenance: '当前对话暂无产出数据（未使用内置示例/默认 demo） · 只读审计为空 · 不引用构建期 demo 产物',
        floating: {
          ...meta,
          schema: 'scidata-floating/v1',
          servedAt: now().toISOString(),
        } as FloatingSnapshot['floating'],
      }
      return snapshot
    }
    const live = currentLive ?? ((baseData.live && typeof baseData.live === 'object' ? baseData.live : {}) as JsonRecord)
    const meta = {
      version,
      revision,
      source,
      serverStartedAt: startedAt,
      liveCheckedAt: (live as JsonRecord).checkedAt as string | undefined ?? (live as JsonRecord).generatedAt as string | undefined ?? null,
      liveRefreshError,
    }
    let snapshot = mergeFloatingSnapshot(baseData, live, meta)
    if (activeDataset) {
      const files = Array.isArray(activeDataset.audit.files) ? activeDataset.audit.files as JsonRecord[] : []
      const provenance = files.length > 0
        ? files.map((file) => `${String(file.path ?? '')}（只读输入 ${String(file.sha256 ?? '').slice(0, 16)}）`).join(' · ')
        : `${String((live.input as JsonRecord | undefined)?.name ?? '当前数据源')} · 当前绑定数据源只读溯源`
      snapshot = {
        ...snapshot,
        series: activeDataset.series as unknown as JsonRecord,
        audit: activeDataset.audit,
        provenance: `${provenance} · 不引用构建期 demo 产物`,
      }
    }
    return { ...snapshot, floating: { ...snapshot.floating, servedAt: now().toISOString() } }
  }

  // 0.3.23: always sync the active dataset at startup — including the explicit
  // empty-conversation state — so the first /api/snapshot never serves the
  // embedded 30-row demo when the current conversation has no data.
  await syncActiveDatasetSnapshot(true)

  let cached: FloatingSnapshot = buildSnapshot()
  const bump = (): void => {
    revision += 1
    cached = buildSnapshot()
  }

  const sse = createSseHub()
  const sseClients = sse.clients
  const broadcast = sse.broadcast
  const activeMediaStreams = new Set<ReadStream>()
  const mediaLayer: MediaLayer = createMediaLayer({
    cacheDir: options.mediaDir ?? (options.mediaFile ? dirname(options.mediaFile) : null),
    manifest: options.mediaManifest ? await loadMediaManifestFile(options.mediaManifest) : null,
    mediaFile: options.mediaFile ?? null,
    // 0.3.35: optional configurable mirrors / fallback bases, comma separated.
    // A base URL gets `/<clip>.mp4` appended; a template can use `{name}`.
    // Per-item manifest URLs and fallbackUrls remain first in the rotation.
    mirrorBaseUrls: mirrorBaseUrlsFromEnv(env),
  })
  const mediaDir = mediaLayer.cacheDir
  const mediaContext = { mediaLayer, activeMediaStreams }

  async function refresh(): Promise<{ ok: boolean; revision: number; liveCheckedAt: string | null; error?: string }> {
    // 0.3.23: always rebuild the read-only current-conversation source view
    // (real dataset or explicit empty state); never touch the built-in demo
    // audit artifacts on disk.
    const confirmed = await cleaning.refreshConfirmedLive()
    if (confirmed) {
      currentLive = { ...confirmed, checkedAt: now().toISOString() }
      activeLive = currentLive
      source = 'refresh'
      liveRefreshError = null
      await syncActiveDatasetSnapshot(true)
    } else {
      await syncActiveDatasetSnapshot(true)
    }
    bump()
    broadcast('update', { revision, liveCheckedAt: cached.floating.liveCheckedAt, source, liveRefreshError })
    return { ok: true, revision, liveCheckedAt: cached.floating.liveCheckedAt }
  }

  async function reload(snapshot: unknown): Promise<{ ok: boolean; revision: number; error?: string }> {
    if (!isValidFloatingSnapshot(snapshot)) return { ok: false, revision, error: 'invalid floating snapshot' }
    const { floating: _floating, ...rest } = snapshot
    baseData = rest
    currentLive = snapshot.live as JsonRecord
    activeDataset = null
    activeDatasetKey = ''
    activeLive = null
    source = 'host'
    liveRefreshError = null
    // 0.3.23: a host seed/reload must never replace the active current-conversation
    // dataset with the embedded demo or stale host rows — immediately re-sync
    // the read-only source view (including the explicit empty state).
    await syncActiveDatasetSnapshot(true)
    bump()
    broadcast('update', { revision, liveCheckedAt: cached.floating.liveCheckedAt, source, liveRefreshError })
    return { ok: true, revision }
  }

  async function readJsonObject(req: IncomingMessage): Promise<Record<string, unknown>> {
    const raw = await readBody(req)
    let parsed: unknown
    try {
      parsed = raw.trim() ? JSON.parse(raw) : {}
    } catch {
      throw new CleaningError(400, 'INVALID_JSON', '请求体不是有效 JSON')
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      throw new CleaningError(400, 'INVALID_JSON', '请求体必须是 JSON 对象')
    }
    return parsed as Record<string, unknown>
  }

  function announceCleaning(action: string, extra: Record<string, unknown> = {}): void {
    cleaningRevision += 1
    broadcast('cleaning', {
      revision: cleaningRevision,
      action,
      running: cleaning.getState().running,
      updatedAt: now().toISOString(),
      ...extra,
    })
  }

  const server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      const method = (req.method ?? 'GET').toUpperCase()
      const path = url.pathname
      const common = {
        'x-content-type-options': 'nosniff',
        'referrer-policy': 'no-referrer',
      }
      if (method === 'OPTIONS') {
        res.writeHead(204, {
          'access-control-allow-origin': '*',
          'access-control-allow-methods': 'GET, HEAD, POST, OPTIONS',
          'access-control-allow-headers': 'Range, Content-Type',
          'access-control-max-age': '600',
        })
        res.end()
        return
      }
      if ((method === 'GET' || method === 'HEAD') && path.startsWith('/media/')) {
        let requested = ''
        try { requested = decodeURIComponent(path.slice('/media/'.length)) } catch { requested = '' }
        if (!MEDIA_NAME_RE.test(requested)) {
          sendJson(res, 404, { ok: false, error: 'media unavailable' })
          return
        }
        const media = await resolveMediaRequest(mediaLayer, requested)
        if (!media) {
          sendJson(res, 404, { ok: false, error: 'media unavailable' })
          return
        }
        await serveMediaFile(mediaContext, media, req, res, method === 'HEAD')
        return
      }
      if (method === 'GET' && path === '/api/media') {
        // 0.3.32: first open triggers the primary-first download; verified
        // clips and the streaming primary clip are returned immediately. An
        // offline/error state is retried only via the explicit /retry endpoint
        // so background status refreshes cannot restart downloads on their own.
        let status = await mediaLayer.status()
        if (!status.ready && status.phase === 'idle') {
          mediaLayer.start()
          status = await mediaLayer.status()
        }
        const list = await listPlayableForApi(mediaLayer)
        status = await mediaLayer.status()
        sendJson(res, 200, {
          ok: true,
          version,
          count: list.length,
          media: list.map((item) => ({
            name: item.name,
            url: `/media/${encodeURIComponent(item.name)}`,
            bytes: item.bytes,
            streaming: item.streaming === true,
          })),
          status: { ok: true, ...status },
        }, {
          'access-control-allow-origin': '*',
          'cross-origin-resource-policy': 'cross-origin',
        })
        return
      }
      if (method === 'GET' && path === '/api/media/status') {
        let status = await mediaLayer.status()
        if (!status.ready && status.phase === 'idle') {
          mediaLayer.start()
          status = await mediaLayer.status()
        }
        sendJson(res, 200, { ok: true, ...status }, {
          'access-control-allow-origin': '*',
          'cross-origin-resource-policy': 'cross-origin',
        })
        return
      }
      if (method === 'POST' && path === '/api/media/retry') {
        const status = await mediaLayer.retry()
        sendJson(res, 200, { ok: true, ...status }, {
          'access-control-allow-origin': '*',
          'cross-origin-resource-policy': 'cross-origin',
        })
        return
      }
      if (method === 'GET' && (path === '/' || path === '/index.html')) {
        res.writeHead(200, {
          ...common,
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'no-store',
          'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; connect-src 'self'; base-uri 'none'; form-action 'none'",
        })
        res.end(html)
        return
      }
      if (method === 'GET' && path === '/app.js') { sendText(res, 200, 'text/javascript; charset=utf-8', assets.js); return }
      if (method === 'GET' && path === '/app.css') { sendText(res, 200, 'text/css; charset=utf-8', assets.css); return }
      if (method === 'GET' && path === '/api/health') {
        const mediaList = await mediaLayer.list()
        const mediaStatus = await mediaLayer.status()
        sendJson(res, 200, {
          ok: true,
          pid: process.pid,
          version,
          startedAt,
          revision,
          source,
          liveCheckedAt: cached.floating.liveCheckedAt,
          liveRefreshError,
          auditDir: options.auditDir ?? env.SCIDATA_AUDIT_DIR ?? null,
          runtimeCwd: process.cwd(),
          mediaDir: mediaDir ?? null,
          mediaAvailable: mediaList.length > 0,
          mediaCount: mediaList.length,
          mediaReady: mediaStatus.ready,
          mediaPhase: mediaStatus.phase,
          mediaStatus,
          cleaningRevision,
          cleaningAvailable: true,
          cleaningDefaultsConfig: cleaning.getState().defaultsConfig,
          cleaningProjectRoot: cleaning.getState().projectRoot,
          cleaningWorkspaceDir: cleaning.getState().workspaceDir,
        })
        return
      }
      if (method === 'GET' && path === '/api/cleaning/state') {
        // 0.3.19: metadata-only rescan so opening/polling the panel switches to
        // a newer workspace/session output without ever running cleaning.
        if (await cleaning.rescanAutoSource()) {
          const state = cleaning.getState()
          await syncActiveDatasetSnapshot(true)
          bump()
          broadcast('update', { revision, liveCheckedAt: cached.floating.liveCheckedAt, source, liveRefreshError })
          announceCleaning('source-auto', { sourceKind: state.source.kind, path: state.input.path })
        }
        sendJson(res, 200, cleaning.getState())
        return
      }
      if (method === 'POST' && path === '/api/cleaning/draft') {
        const body = await readJsonObject(req)
        const state = await cleaning.setDraft(body.rules ?? body, typeof body.clientId === 'string' ? body.clientId : null)
        announceCleaning('draft', { clientId: state.draftClientId })
        sendJson(res, 200, state)
        return
      }
      if (method === 'POST' && path === '/api/cleaning/presets') {
        const body = await readJsonObject(req)
        const state = await cleaning.savePreset(
          { name: body.name, rules: body.rules },
          typeof body.clientId === 'string' ? body.clientId : null,
        )
        announceCleaning('preset-saved', { presetId: state.draftPresetId })
        sendJson(res, 200, state)
        return
      }
      if (method === 'POST' && path === '/api/cleaning/presets/select') {
        const body = await readJsonObject(req)
        const state = await cleaning.selectPreset(body.presetId, typeof body.clientId === 'string' ? body.clientId : null)
        announceCleaning('preset-selected', { presetId: state.draftPresetId })
        sendJson(res, 200, state)
        return
      }
      if (method === 'POST' && path === '/api/cleaning/presets/delete') {
        const body = await readJsonObject(req)
        const state = await cleaning.deletePreset(body.presetId)
        announceCleaning('preset-deleted')
        sendJson(res, 200, state)
        return
      }
      if (method === 'POST' && path === '/api/cleaning/presets/rename') {
        const body = await readJsonObject(req)
        const state = await cleaning.renamePreset(body.presetId, body.name)
        announceCleaning('preset-renamed', { presetId: state.draftPresetId })
        sendJson(res, 200, state)
        return
      }
      if (method === 'GET' && path === '/api/cleaning/presets/export') {
        sendJson(res, 200, { ok: true, ...cleaning.exportPresets() })
        return
      }
      if (method === 'POST' && path === '/api/cleaning/presets/import') {
        const body = await readJsonObject(req)
        const result = await cleaning.importPresets(body.payload ?? body)
        announceCleaning('preset-imported', { imported: result.imported, updated: result.updated })
        sendJson(res, 200, { ok: true, ...result })
        return
      }
      if (method === 'POST' && path === '/api/cleaning/cancel') {
        const state = await cleaning.cancelRun()
        announceCleaning('cancelling')
        sendJson(res, 200, { ok: true, state })
        return
      }
      if (method === 'POST' && path === '/api/cleaning/source') {
        const body = await readJsonObject(req)
        const state = await cleaning.bindSource(
          { kind: body.kind, path: body.path, name: body.name },
          typeof body.clientId === 'string' ? body.clientId : null,
        )
        const changed = await syncActiveDatasetSnapshot(true)
        if (changed) {
          bump()
          broadcast('update', { revision, liveCheckedAt: cached.floating.liveCheckedAt, source, liveRefreshError })
        }
        announceCleaning('source-bound', { sourceKind: state.source.kind })
        sendJson(res, 200, state)
        return
      }
      if (method === 'POST' && path === '/api/cleaning/workspace') {
        const body = await readJsonObject(req)
        const before = cleaning.getState()
        const state = await cleaning.setWorkspace(
          typeof body.workspaceDir === 'string' ? body.workspaceDir : null,
          typeof body.projectRoot === 'string' ? body.projectRoot : null,
          {
            sessionId: typeof body.sessionId === 'string' ? body.sessionId : null,
            sessionCreatedAt: body.sessionCreatedAt,
          },
        )
        const changed = await syncActiveDatasetSnapshot(true)
        if (changed) {
          bump()
          broadcast('update', { revision, liveCheckedAt: cached.floating.liveCheckedAt, source, liveRefreshError })
        }
        if (state.projectRoot !== before.projectRoot || state.workspaceDir !== before.workspaceDir) {
          announceCleaning('workspace-updated', { sourceKind: state.source.kind, path: state.input.path })
        } else if (state.input.path !== before.input.path || state.source.kind !== before.source.kind || state.sourceMode !== before.sourceMode) {
          announceCleaning('source-auto', { sourceKind: state.source.kind, path: state.input.path })
        }
        sendJson(res, 200, { ok: true, state })
        return
      }
      if (method === 'POST' && path === '/api/cleaning/derived/delete') {
        // 0.3.23: delete derived results (cleaned outputs) after explicit user
        // confirmation. Raw inputs are rejected with 403 RAW_INPUT_PROTECTED.
        const body = await readJsonObject(req)
        const paths = Array.isArray(body.paths) ? body.paths : (typeof body.path === 'string' ? [body.path] : [])
        const result = await cleaning.deleteDerivedResults(paths, typeof body.clientId === 'string' ? body.clientId : null)
        activeDatasetKey = ''
        await syncActiveDatasetSnapshot(true)
        bump()
        broadcast('update', { revision, liveCheckedAt: cached.floating.liveCheckedAt, source, liveRefreshError })
        announceCleaning('derived-deleted', {
          count: result.deleted.length,
          names: result.deleted.map((item) => item.name),
          sourceKind: result.state.source.kind,
          path: result.state.input.path,
        })
        sendJson(res, 200, {
          ok: true,
          revision,
          cleaningRevision,
          state: result.state,
          deleted: result.deleted,
        })
        return
      }
      if (method === 'POST' && path === '/api/cleaning/derived/clear') {
        // 0.3.38: clear ALL derived results/records of the current conversation
        // after explicit confirmation. Raw inputs stay protected server-side.
        const body = await readJsonObject(req)
        const result = await cleaning.clearAllDerived(typeof body.clientId === 'string' ? body.clientId : null)
        activeDatasetKey = ''
        await syncActiveDatasetSnapshot(true)
        bump()
        broadcast('update', { revision, liveCheckedAt: cached.floating.liveCheckedAt, source, liveRefreshError })
        announceCleaning('derived-cleared', {
          count: result.deleted.length,
          runs: result.clearedRuns,
          names: result.deleted.map((item) => item.name),
          sourceKind: result.state.source.kind,
          path: result.state.input.path,
        })
        sendJson(res, 200, {
          ok: true,
          revision,
          cleaningRevision,
          state: result.state,
          deleted: result.deleted,
          clearedRuns: result.clearedRuns,
        })
        return
      }
      if (method === 'POST' && path === '/api/cleaning/confirm') {
        const body = await readJsonObject(req)
        const result = await cleaning.confirm({
          rules: body.rules,
          clientId: typeof body.clientId === 'string' ? body.clientId : null,
          presetId: typeof body.presetId === 'string' ? body.presetId : null,
        })
        currentLive = result.live as unknown as JsonRecord
        activeDatasetKey = ''
        await syncActiveDatasetSnapshot(false)
        source = 'refresh'
        liveRefreshError = null
        bump()
        broadcast('update', { revision, liveCheckedAt: cached.floating.liveCheckedAt, source, liveRefreshError })
        announceCleaning('confirmed', { runId: result.run.id, liveRevision: revision })
        sendJson(res, 200, {
          ok: true,
          revision,
          cleaningRevision,
          liveCheckedAt: cached.floating.liveCheckedAt,
          state: result.state,
          run: result.run,
        })
        return
      }
      if (method === 'POST' && path === '/api/cleaning/baseline') {
        // 0.3.38: one-step baseline — save this input's own read-only baseline
        // via Python profile, then immediately re-validate the last confirmed
        // run read-only (Python validate --baseline) for PASS/FAIL. Never runs
        // clean, never modifies the original input/config.
        const body = await readJsonObject(req)
        const result = await cleaning.rebuildBaseline({ recheck: body.recheck !== false })
        activeDatasetKey = ''
        await syncActiveDatasetSnapshot(true)
        bump()
        broadcast('update', { revision, liveCheckedAt: cached.floating.liveCheckedAt, source, liveRefreshError })
        announceCleaning('baseline-saved', {
          path: result.baseline.path,
          managed: result.baseline.managed === true,
          rows: result.baseline.rows,
          recheck: result.recheck.status,
          overall: result.recheck.overall,
        })
        sendJson(res, 200, {
          ok: true,
          revision,
          cleaningRevision,
          state: result.state,
          baseline: result.baseline,
          record: result.record,
          recheck: result.recheck,
        })
        return
      }
      if (method === 'GET' && path === '/api/snapshot') { sendJson(res, 200, cached); return }
      if (method === 'POST' && path === '/api/refresh') {
        if (await cleaning.rescanAutoSource()) {
          const state = cleaning.getState()
          announceCleaning('source-auto', { sourceKind: state.source.kind, path: state.input.path })
        }
        const result = await refresh()
        sendJson(res, result.ok ? 200 : 503, result)
        return
      }
      if (method === 'POST' && path === '/api/reload') {
        let body: unknown
        try { body = JSON.parse(await readBody(req)) } catch { sendJson(res, 400, { ok: false, error: 'invalid JSON' }); return }
        const result = await reload(body)
        sendJson(res, result.ok ? 200 : 400, result)
        return
      }
      if (method === 'POST' && path === '/api/shutdown') {
        sendJson(res, 200, { ok: true })
        setTimeout(() => {
          void handle.close().finally(() => {
            if (options.exitOnClose === true) process.exit(0)
          })
        }, 30).unref?.()
        return
      }
      if (method === 'GET' && path === '/api/events') {
        res.writeHead(200, {
          ...common,
          'content-type': 'text/event-stream; charset=utf-8',
          'cache-control': 'no-store',
          connection: 'keep-alive',
          'access-control-allow-origin': '*',
        })
        res.write(`event: hello\ndata: ${JSON.stringify({ revision, cleaningRevision, liveCheckedAt: cached.floating.liveCheckedAt, source })}\n\n`)
        sseClients.add(res)
        req.on('close', () => { sseClients.delete(res) })
        return
      }
      sendJson(res, 404, { ok: false, error: 'not found' })
    })().catch((error: unknown) => {
      try {
        if (!res.headersSent) {
          if (error instanceof CleaningError) {
            sendJson(res, error.status, { ok: false, code: error.code, error: error.message, state: cleaning.getState() })
          } else {
            sendJson(res, 500, { ok: false, error: String(error instanceof Error ? error.message : error) })
          }
        } else res.end()
      } catch { /* socket already gone */ }
    })
  })

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(options.port ?? 0, options.host ?? '127.0.0.1', () => {
      server.off('error', reject)
      resolve()
    })
  })
  const address = server.address()
  const port = typeof address === 'object' && address ? address.port : options.port ?? 0
  const url = `http://127.0.0.1:${port}/`
  const info: FloatingServerInfo = {
    pid: process.pid,
    port,
    url,
    startedAt,
    version,
    auditDir: options.auditDir ?? env.SCIDATA_AUDIT_DIR ?? null,
    projectRoot: options.projectRoot ?? null,
    parentPid: options.parentPid ?? null,
  }
  await writeFileAtomic(join(stateDir, SERVER_JSON), JSON.stringify(info, null, 2))

  let closed = false
  let parentWatch: ReturnType<typeof setInterval> | null = null
  const handle: FloatingServerHandle = {
    server,
    port,
    url,
    info,
    snapshot: () => cached,
    refresh,
    reload,
    cleaning: () => cleaning,
    close: async () => {
      if (closed) return
      closed = true
      if (parentWatch) { clearInterval(parentWatch); parentWatch = null }
      sse.close()
      // 0.3.25: break paused/leaked video streams immediately; otherwise a
      // hidden window (or a dead WebView2 network process) can keep MP4 file
      // handles open forever and block plugin updates on Windows.
      for (const stream of [...activeMediaStreams]) {
        try { stream.destroy() } catch { /* already closed */ }
      }
      activeMediaStreams.clear()
      // 0.3.28: cancel any in-flight media download and close its partial file
      // handle before exiting, so shutdown never leaves temp locks behind.
      await mediaLayer.close().catch(() => {})
      await new Promise<void>((resolve) => {
        let finished = false
        const finish = (): void => {
          if (finished) return
          finished = true
          resolve()
        }
        const timer = setTimeout(() => {
          try { server.closeAllConnections?.() } catch { /* not available */ }
          finish()
        }, 800)
        timer.unref?.()
        server.close(() => { clearTimeout(timer); finish() })
        try { server.closeIdleConnections?.() } catch { /* not available */ }
        try { server.closeAllConnections?.() } catch { /* not available */ }
      })
      const current = await readJsonFile(join(stateDir, SERVER_JSON))
      if (current && current.pid === process.pid) {
        try { await unlink(join(stateDir, SERVER_JSON)) } catch { /* already removed */ }
      }
    },
  }
  // 0.3.34: silent DSH-startup prewarm — start background range downloads as
  // soon as the detached loopback server is listening; never opens a window,
  // never blocks the HTTP server, and reports progress only via /api/media*.
  if (options.mediaPrewarm === true && mediaLayer.managed) {
    const timer = setTimeout(() => { if (!closed) mediaLayer.start() }, 25)
    timer.unref?.()
  }
  if (options.lowPriority === true) {
    try {
      const os = await import('node:os')
      const priority = (os.constants as { priority?: Record<string, number> }).priority
      if (priority && typeof os.setPriority === 'function') {
        os.setPriority(0, priority.PRIORITY_BELOW_NORMAL ?? 10)
      }
    } catch { /* best effort: priority hint must never fail the server */ }
  }
  // If the DSH host that spawned this detached prewarm server exits (including
  // an abrupt kill where plugin unload never ran), pause promptly: close the
  // media layer so completed chunks/partial progress are flushed to disk, then
  // exit. The next DSH start resumes from those Range breakpoints.
  if (typeof options.parentPid === 'number' && options.parentPid > 0) {
    const parentPid = options.parentPid
    parentWatch = setInterval(() => {
      let alive = false
      try { process.kill(parentPid, 0); alive = true } catch { alive = false }
      if (alive || closed) return
      if (parentWatch) { clearInterval(parentWatch); parentWatch = null }
      void handle.close().finally(() => {
        if (options.exitOnClose === true) process.exit(0)
      })
    }, 1500)
    parentWatch.unref?.()
  }
  return handle
}

interface CliArgs {
  stateDir: string | null
  auditDir: string | null
  projectRoot: string | null
  workspaceDir?: string | null
  sessionId?: string | null
  sessionCreatedAt?: string | null
  port: number
  seedFile: string | null
  assetsDir: string | null
  mediaDir: string | null
  mediaManifest: string | null
  mediaFile: string | null
  pythonPath: string | null
  mediaPrewarm?: boolean
  parentPid?: number | null
  lowPriority?: boolean
}

export function parseFloatingServerArgs(argv: readonly string[]): CliArgs {
  const out: CliArgs = {
    stateDir: null,
    auditDir: null,
    projectRoot: null,
    port: 0,
    seedFile: null,
    assetsDir: null,
    mediaDir: null,
    mediaManifest: null,
    mediaFile: null,
    pythonPath: null,
  }
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i]
    const next = (): string | null => (i + 1 < argv.length ? argv[i + 1] ?? null : null)
    if (flag === '--state-dir') { out.stateDir = next(); i += 1 }
    else if (flag === '--audit-dir') { out.auditDir = next(); i += 1 }
    else if (flag === '--project-root') { out.projectRoot = next(); i += 1 }
    else if (flag === '--workspace-dir') { out.workspaceDir = next(); i += 1 }
    else if (flag === '--session-id') { out.sessionId = next(); i += 1 }
    else if (flag === '--session-created-at') { out.sessionCreatedAt = next(); i += 1 }
    else if (flag === '--port') { const parsed = Number(next()); out.port = Number.isFinite(parsed) && parsed >= 0 ? Math.trunc(parsed) : 0; i += 1 }
    else if (flag === '--seed') { out.seedFile = next(); i += 1 }
    else if (flag === '--assets-dir') { out.assetsDir = next(); i += 1 }
    else if (flag === '--media-dir') { out.mediaDir = next(); i += 1 }
    else if (flag === '--media-manifest') { out.mediaManifest = next(); i += 1 }
    else if (flag === '--media') { out.mediaFile = next(); i += 1 }
    else if (flag === '--python') { out.pythonPath = next(); i += 1 }
    else if (flag === '--media-prewarm') out.mediaPrewarm = true
    else if (flag === '--low-priority') out.lowPriority = true
    else if (flag === '--parent-pid') {
      const parsed = Number(next())
      out.parentPid = Number.isFinite(parsed) && parsed > 0 ? Math.trunc(parsed) : null
      i += 1
    }
  }
  return out
}

/** Standalone entry: `node lib/floating-server.js --state-dir <dir> [--audit-dir <dir>] ...` */
export async function runFloatingServerMain(argv: readonly string[]): Promise<FloatingServerHandle | null> {
  const parsed = parseFloatingServerArgs(argv)
  if (!parsed.stateDir) {
    process.stderr.write('floating-server: --state-dir is required\n')
    return null
  }
  const handle = await createFloatingServer({
    stateDir: parsed.stateDir,
    auditDir: parsed.auditDir,
    projectRoot: parsed.projectRoot,
    workspaceDir: parsed.workspaceDir,
    sessionId: parsed.sessionId ?? null,
    sessionCreatedAt: parsed.sessionCreatedAt ?? null,
    seedFile: parsed.seedFile,
    assetsDir: parsed.assetsDir ?? undefined,
    mediaDir: parsed.mediaDir,
    mediaManifest: parsed.mediaManifest,
    mediaFile: parsed.mediaFile,
    port: parsed.port,
    pythonPath: parsed.pythonPath,
    exitOnClose: true,
    mediaPrewarm: parsed.mediaPrewarm === true,
    parentPid: parsed.parentPid ?? null,
    lowPriority: parsed.lowPriority === true,
  })
  process.stdout.write(`floating-server listening on ${handle.url}\n`)
  let shuttingDown = false
  const shutdown = (): void => {
    if (shuttingDown) return
    shuttingDown = true
    void handle.close().finally(() => process.exit(0))
  }
  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
  return handle
}

const isMain = (() => {
  try {
    return process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]
  } catch {
    return false
  }
})()

if (isMain) {
  runFloatingServerMain(process.argv.slice(2)).catch((error: unknown) => {
    process.stderr.write(`floating-server failed: ${String(error instanceof Error ? error.stack ?? error.message : error)}\n`)
    process.exit(1)
  })
}
