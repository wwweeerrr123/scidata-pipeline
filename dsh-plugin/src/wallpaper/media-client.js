// ---------------------------------------------------------------------------
// SciData wallpaper resource layer — client protocol helpers (0.3.39)
//
// Pure resource/playlist logic: URL resolution, /api/media + /api/media/status
// parsing, download progress normalization and random clip selection. It knows
// nothing about cleaning rules, audit data or derived results. 0.3.32 exposes
// the primary clip as soon as it is playable (streaming over HTTP Range while
// the remaining clips keep downloading in the background). 0.3.33 gives the
// first /api/media probe a wider timeout so a large already-cached set can be
// integrity-checked before the server answers. Regenerated into client.js by
// scripts/build-client.mjs; edit this file (not client.js) to change wallpaper
// resource behavior.
// ---------------------------------------------------------------------------
const FLOATING_RESULT_PREFIX = 'SCIDATA_FLOATING_RESULT '

// 0.3.13: bundled multi-clip playlist. The server also exposes the
// authoritative list at /api/media (CORS-enabled); if that fetch is blocked
// or unavailable the static names still let every clip play and switch on end.
// 0.3.28: clips are an out-of-package resource pack cached by the loopback
// server. 0.3.32: /api/media returns the primary clip as soon as it can be
// streamed (status.ready may still be false); the remaining clips join the
// playlist as they finish verifying. Legacy servers/static URLs still work.
// 0.3.30: playlist grows to 15 clips (legacy 7 + 8 release-only clips); the
// authoritative list still comes from /api/media after cache verification.
const DASHBOARD_VIDEO_FILES = [
  'dashboard-01.mp4',
  'dashboard-02.mp4',
  'dashboard-03.mp4',
  'dashboard-04.mp4',
  'dashboard-05.mp4',
  'dashboard-06.mp4',
  'dashboard-07.mp4',
  'dashboard-08.mp4',
  'dashboard-09.mp4',
  'dashboard-10.mp4',
  'dashboard-11.mp4',
  'dashboard-12.mp4',
  'dashboard-13.mp4',
  'dashboard-14.mp4',
  'dashboard-15.mp4',
]

function dashboardVideoSource(baseUrl, fileName) {
  if (!baseUrl) return ''
  const name = fileName || 'dashboard-01.mp4'
  try { return new URL('media/' + name, baseUrl).href } catch (error) {
    return String(baseUrl).replace(/\/*$/, '/') + 'media/' + name
  }
}

function dashboardVideoPlaylist(baseUrl) {
  const out = []
  for (const file of DASHBOARD_VIDEO_FILES) {
    const url = dashboardVideoSource(baseUrl, file)
    if (url && out.indexOf(url) < 0) out.push(url)
  }
  return out
}

function dashboardMediaListUrl(baseUrl, suffix) {
  if (!baseUrl) return ''
  const path = 'api/media' + (suffix || '')
  try { return new URL(path, baseUrl).href } catch (error) {
    return String(baseUrl).replace(/\/*$/, '/') + path
  }
}

function parseDashboardMediaList(payload, baseUrl) {
  if (!payload || typeof payload !== 'object' || !Array.isArray(payload.media)) return []
  let baseOrigin = ''
  try { baseOrigin = new URL(baseUrl).origin } catch (error) { baseOrigin = '' }
  const out = []
  for (const item of payload.media) {
    const raw = typeof item === 'string' ? item : (item && typeof item.url === 'string' ? item.url : '')
    if (!raw) continue
    let resolved = ''
    let parsed = null
    try { resolved = new URL(raw, baseUrl).href; parsed = new URL(resolved) } catch (error) { continue }
    if (baseOrigin && parsed.origin !== baseOrigin) continue
    if (parsed.pathname.indexOf('/media/') !== 0 || !/\.mp4$/i.test(parsed.pathname)) continue
    if (out.indexOf(resolved) < 0) out.push(resolved)
  }
  return out
}

function normalizeWallpaperMediaStatus(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null
  const phase = typeof payload.phase === 'string' ? payload.phase : ''
  if (!phase) return null
  const number = (value) => {
    const n = Number(value)
    return Number.isFinite(n) && n >= 0 ? n : 0
  }
  const totalCount = Math.trunc(number(payload.totalCount))
  const readyCount = Math.trunc(number(payload.readyCount))
  const totalBytes = number(payload.totalBytes)
  const downloadedBytes = Math.min(totalBytes || number(payload.downloadedBytes), number(payload.downloadedBytes))
  let percent = number(payload.percent)
  if (percent > 100) percent = 100
  if (!percent && totalBytes > 0) percent = Math.round((downloadedBytes / totalBytes) * 1000) / 10
  const rawPhase = phase
  const offline = payload.offline === true || rawPhase === 'offline'
  const paused = payload.paused === true || rawPhase === 'paused'
  return {
    schema: typeof payload.schema === 'string' ? payload.schema : '',
    version: typeof payload.version === 'string' ? payload.version : '',
    phase: rawPhase,
    ready: payload.ready === true || rawPhase === 'ready',
    paused,
    count: Math.trunc(number(payload.count)),
    totalCount,
    readyCount,
    downloadedBytes,
    totalBytes,
    percent: rawPhase === 'ready' ? 100 : percent,
    current: typeof payload.current === 'string' ? payload.current : '',
    error: typeof payload.error === 'string' ? payload.error : '',
    errorCode: typeof payload.errorCode === 'string' ? payload.errorCode : '',
    offline,
    retryable: payload.retryable === true || rawPhase === 'offline' || rawPhase === 'error' || rawPhase === 'idle',
    source: typeof payload.source === 'string' ? payload.source : '',
    streaming: payload.streaming === true,
    streamingName: typeof payload.streamingName === 'string' ? payload.streamingName : '',
    updatedAt: typeof payload.updatedAt === 'string' ? payload.updatedAt : '',
  }
}

function parseDashboardMediaPayload(payload, baseUrl) {
  const urls = parseDashboardMediaList(payload, baseUrl)
  const nested = payload && typeof payload === 'object' && payload.status && typeof payload.status === 'object' ? payload.status : payload
  const status = normalizeWallpaperMediaStatus(nested)
  const managed = Boolean(status && status.schema === 'scidata-wallpaper-status/v1' && status.version !== 'legacy')
  return { urls, status, managed }
}

// Pick a random clip that is not the current one and not in the failed set.
// With only one candidate left, returns '' so the caller can replay it.
function pickDashboardNextVideo(playlist, current, blocked) {
  const pool = []
  for (const url of playlist || []) {
    if (url === current) continue
    if (blocked && typeof blocked.has === 'function' && blocked.has(url)) continue
    if (pool.indexOf(url) < 0) pool.push(url)
  }
  if (pool.length === 0) return ''
  const index = Math.floor(Math.random() * pool.length)
  return pool[Math.min(pool.length - 1, Math.max(0, index))]
}

function createSciDataWallpaperMediaClient(baseUrl) {
  const base = typeof baseUrl === 'string' ? baseUrl : ''
  const fetchImpl = typeof fetch === 'function' ? fetch : null
  const requestJson = (url, init, timeoutMs) => {
    if (!url || !fetchImpl) return Promise.resolve(null)
    const options = Object.assign({ cache: 'no-store' }, init || {})
    if (!options.signal && typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
      try { options.signal = AbortSignal.timeout(timeoutMs || 8000) } catch (error) { /* older hosts */ }
    }
    return Promise.resolve()
      .then(() => fetchImpl(url, options))
      .then((resp) => (resp && resp.ok !== false && typeof resp.json === 'function') ? resp.json() : null)
      .catch(() => null)
  }
  return {
    baseUrl: base,
    staticPlaylist: () => dashboardVideoPlaylist(base),
    async fetchMedia() {
      const payload = await requestJson(dashboardMediaListUrl(base), { method: 'GET' }, 15000)
      if (!payload) return null
      return parseDashboardMediaPayload(payload, base)
    },
    async fetchStatus() {
      const payload = await requestJson(dashboardMediaListUrl(base, '/status'), { method: 'GET' }, 5000)
      return payload ? normalizeWallpaperMediaStatus(payload) : null
    },
    async retry() {
      const payload = await requestJson(dashboardMediaListUrl(base, '/retry'), { method: 'POST' }, 8000)
      return payload ? normalizeWallpaperMediaStatus(payload) : null
    },
    pickNext: pickDashboardNextVideo,
  }
}