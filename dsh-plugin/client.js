window.__ModuleLoader__.load({
  id: 'dsh-scidata-plugin',
  factory(require) {
    'use strict';

    const React = require('react');
    const h = React.createElement;
    const { useCallback, useEffect, useMemo, useRef, useState } = React;
    // ===== BEGIN GENERATED: isolated wallpaper / video layer (edit src/wallpaper/*.js) =====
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

// ---------------------------------------------------------------------------
// SciData wallpaper / video background layer (0.3.39)
//
// Independent presentation + playback controller for the DSH 「数据面板」
// video-only tab. All media protocol/caching lives in media-client.js and the
// server-side floating/media layer; this file owns only:
//   - the wallpaper/video CSS (full-stage 16:9, feathered edges, animated
//     first-frame placeholder, unobtrusive compact cache prompt);
//   - first-video-first playback (streaming primary clip while the remaining
//     clips download silently), random instant switching once all are ready,
//     and smooth replay of ready clips while the rest are still caching;
//   - visibility/IntersectionObserver pause; offline/error retry UI;
//   - 0.3.33: self-healing the local media connection. If the detached
//     loopback server stops or moves (window closed, plugin reload, restart),
//     a single transient /api/media failure no longer sticks the panel in a
//     false "local media service unavailable / videos not cached" state: the
//     layer asks the host bridge to ensure/restart the server, adopts the new
//     loopback URL and resumes playback/background caching automatically.
// It has no dependency on cleaning rules, audit snapshots, charts or derived
// result management. Regenerated into client.js by scripts/build-client.mjs.
// ---------------------------------------------------------------------------
function createSciDataWallpaperLayer(React) {
  const h = React.createElement
  const { useCallback, useEffect, useRef, useState } = React

  const WALLPAPER_STYLES = `
    .dsh-sd-video-page { position: relative; display: flex; align-items: stretch; justify-content: center; width: 100%; height: 100%; min-height: 100%; flex: 1 1 auto; align-self: stretch; overflow: hidden; isolation: isolate; padding: 0; background: var(--dsw-alias-bg-base, Canvas); color: var(--dsw-alias-label-primary); contain: layout paint style; }
    .dsh-sd-video-page *, .dsh-sd-video-page *::before, .dsh-sd-video-page *::after { box-sizing: border-box; }
    .dsh-sd-video-fallback { position: absolute; inset: 0; overflow: hidden; background: radial-gradient(120% 92% at 16% 10%, color-mix(in srgb, var(--dsw-alias-brand-primary) 30%, transparent), transparent 60%), radial-gradient(96% 82% at 84% 22%, color-mix(in srgb, var(--dsw-alias-state-success-primary) 22%, transparent), transparent 62%), radial-gradient(110% 90% at 52% 108%, color-mix(in srgb, var(--dsw-alias-state-warn-primary) 24%, transparent), transparent 66%), linear-gradient(150deg, var(--dsw-alias-bg-base, Canvas), var(--dsw-alias-bg-layer-1, Canvas)); }
    .dsh-sd-video-orb { position: absolute; display: block; border-radius: 50%; filter: blur(52px); opacity: .58; animation: dsh-sd-orb 18s ease-in-out infinite alternate; }
    .dsh-sd-video-orb.is-a { width: 46vmin; height: 46vmin; left: 6%; top: 8%; background: color-mix(in srgb, var(--dsw-alias-brand-primary) 58%, transparent); }
    .dsh-sd-video-orb.is-b { width: 38vmin; height: 38vmin; right: 4%; top: 16%; background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 48%, transparent); animation-delay: -6s; }
    .dsh-sd-video-orb.is-c { width: 44vmin; height: 44vmin; left: 34%; bottom: -12%; background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 46%, transparent); animation-delay: -11s; }
    .dsh-sd-video-grid { position: absolute; inset: 0; opacity: .5; background-image: linear-gradient(color-mix(in srgb, var(--dsw-alias-label-primary) 7%, transparent) 1px, transparent 1px), linear-gradient(90deg, color-mix(in srgb, var(--dsw-alias-label-primary) 7%, transparent) 1px, transparent 1px); background-size: 46px 46px; -webkit-mask-image: radial-gradient(72% 72% at 50% 48%, Canvas, transparent); mask-image: radial-gradient(72% 72% at 50% 48%, Canvas, transparent); }
    .dsh-sd-video-stage { position: relative; flex: 1 1 auto; display: flex; align-items: center; justify-content: center; width: 100%; height: 100%; min-width: 0; min-height: 0; overflow: hidden; isolation: isolate; container-type: size; border-radius: 0; background: transparent; box-shadow: none; }
    .dsh-sd-video-fit { position: absolute; left: 50%; top: 50%; z-index: 1; transform: translate(-50%, -50%); width: min(100cqw, 177.778cqh); height: min(100cqh, 56.25cqw); max-width: 100%; max-height: 100%; aspect-ratio: 16 / 9; border-radius: 0; overflow: visible; background: transparent; box-shadow: none; --dsh-sd-video-feather: 18px; }
    .dsh-sd-video { position: absolute; inset: 0; z-index: 1; display: block; width: 100%; height: 100%; object-fit: contain; object-position: 50% 50%; pointer-events: none; user-select: none; background: transparent; -webkit-mask-image: linear-gradient(to right, transparent 0, black var(--dsh-sd-video-feather), black calc(100% - var(--dsh-sd-video-feather)), transparent 100%), linear-gradient(to bottom, transparent 0, black var(--dsh-sd-video-feather), black calc(100% - var(--dsh-sd-video-feather)), transparent 100%); -webkit-mask-composite: source-in; -webkit-mask-repeat: no-repeat; mask-image: linear-gradient(to right, transparent 0, black var(--dsh-sd-video-feather), black calc(100% - var(--dsh-sd-video-feather)), transparent 100%), linear-gradient(to bottom, transparent 0, black var(--dsh-sd-video-feather), black calc(100% - var(--dsh-sd-video-feather)), transparent 100%); mask-composite: intersect; mask-repeat: no-repeat; }
    .dsh-sd-video-page[data-first-frame="pending"] .dsh-sd-video { opacity: 0; }
    @supports (width: 1cqw) { .dsh-sd-video-fit { --dsh-sd-video-feather: clamp(10px, 2.6cqmin, 24px); } }
    @supports not (width: 1cqw) { .dsh-sd-video-fit { inset: 0; margin: auto; transform: none; width: 100%; height: 100%; } }
    @keyframes dsh-sd-orb { from { transform: translate3d(0, 0, 0) scale(1); } to { transform: translate3d(5%, -4%, 0) scale(1.1); } }
    @media (prefers-reduced-motion: reduce) { .dsh-sd-video-orb { animation: none; } }
    .dsh-sd-dashboard-shell { position: relative; display: flex; align-items: stretch; width: 100%; height: 100%; min-height: 100%; flex: 1 1 auto; align-self: stretch; overflow: hidden; background: var(--dsw-alias-bg-base, Canvas); color: var(--dsw-alias-label-primary); }
    .dsh-sd-dashboard-main { position: relative; flex: 1 1 auto; display: flex; align-items: stretch; min-width: 0; min-height: 0; height: 100%; align-self: stretch; overflow: hidden; }
    .dsh-sd-video-provision { position: absolute; left: 0; right: 0; bottom: clamp(48px, 7vh, 72px); z-index: 3; display: flex; align-items: flex-end; justify-content: center; padding: 0 16px; pointer-events: none; }
    .dsh-sd-video-provision-card { display: flex; flex-direction: column; align-items: stretch; gap: 6px; width: min(330px, 100%); padding: 10px 13px 11px; border-radius: 12px; border: 1px solid color-mix(in srgb, var(--dsw-alias-border-l2, CanvasText) 22%, transparent); background: color-mix(in srgb, var(--dsw-alias-bg-layer-1, Canvas) 76%, transparent); color: var(--dsw-alias-label-primary, CanvasText); box-shadow: 0 6px 18px color-mix(in srgb, var(--dsw-alias-label-primary, CanvasText) 10%, transparent); pointer-events: auto; text-align: left; }
    .dsh-sd-video-provision-title { font-size: 12.5px; font-weight: 600; line-height: 1.4; overflow-wrap: anywhere; }
    .dsh-sd-video-provision-detail { font-size: 11.5px; line-height: 1.45; color: var(--dsw-alias-label-secondary, CanvasText); overflow-wrap: anywhere; }
    .dsh-sd-video-provision-track { width: 100%; height: 4px; border-radius: 999px; overflow: hidden; background: color-mix(in srgb, var(--dsw-alias-label-primary, CanvasText) 12%, transparent); }
    .dsh-sd-video-provision-bar { display: block; height: 100%; border-radius: inherit; background: linear-gradient(90deg, var(--dsw-alias-brand-primary, CanvasText), var(--dsw-alias-state-success-primary, CanvasText)); transition: width .28s ease; }
    .dsh-sd-video-provision-meta { align-self: flex-end; font-size: 10.5px; line-height: 1.3; color: var(--dsw-alias-label-secondary, CanvasText); font-variant-numeric: tabular-nums; }
    .dsh-sd-video-retry { align-self: flex-start; margin-top: 2px; min-height: 28px; padding: 4px 11px; border-radius: 8px; border: 1px solid color-mix(in srgb, var(--dsw-alias-brand-primary, CanvasText) 55%, transparent); background: var(--dsw-alias-brand-primary, CanvasText); color: var(--dsw-alias-bg-base, Canvas); font: inherit; font-size: 11.5px; font-weight: 700; cursor: pointer; }
    .dsh-sd-video-retry:hover:not(:disabled) { filter: brightness(1.06); }
    .dsh-sd-video-retry:disabled { opacity: .6; cursor: progress; }
    @media (prefers-reduced-motion: reduce) { .dsh-sd-video-provision-bar { transition: none; } }
  `

  // Self-contained stylesheet injection: the wallpaper layer owns and injects
  // its own CSS, so removing or upgrading cleaning/audit UI code can never
  // leave the video background unstyled (and this module works standalone).
  const WALLPAPER_STYLES_ID = 'dsh-sd-wallpaper-styles'
  const WALLPAPER_STYLES_VERSION = '0.3.39'
  function ensureWallpaperStyles() {
    if (typeof document === 'undefined' || !document.head) return undefined
    try {
      const existing = document.getElementById(WALLPAPER_STYLES_ID)
      if (existing) {
        if (existing.getAttribute('data-version') !== WALLPAPER_STYLES_VERSION || existing.textContent !== WALLPAPER_STYLES) {
          existing.textContent = WALLPAPER_STYLES
          existing.setAttribute('data-version', WALLPAPER_STYLES_VERSION)
        }
        return undefined
      }
      // Hot-reload compatibility: a host document from an older version may
      // still carry the legacy combined #dsh-sd-styles tag (including stale
      // cleaner/audit CSS that could override the video rules). Refresh it to
      // the current wallpaper stylesheet; if it already holds the current
      // combined template stylesheet (contains these markers), leave it alone.
      const legacy = document.getElementById('dsh-sd-styles')
      if (legacy) {
        const legacyText = String(legacy.textContent || '')
        const legacyCurrent = legacy.getAttribute('data-version') === WALLPAPER_STYLES_VERSION &&
          legacyText.includes('.dsh-sd-dashboard-shell') && legacyText.includes('.dsh-sd-video-page')
        if (!legacyCurrent) {
          legacy.textContent = WALLPAPER_STYLES
          legacy.setAttribute('data-version', WALLPAPER_STYLES_VERSION)
        }
        return undefined
      }
      const el = document.createElement('style')
      el.id = WALLPAPER_STYLES_ID
      el.setAttribute('data-version', WALLPAPER_STYLES_VERSION)
      el.textContent = WALLPAPER_STYLES
      document.head.appendChild(el)
    } catch (error) { /* non-DOM hosts */ }
    return undefined
  }

  function parseFloatingStatusText(text) {
    const raw = typeof text === 'string' ? text : String(text == null ? '' : text)
    let status = null
    const idx = raw.indexOf(FLOATING_RESULT_PREFIX)
    if (idx >= 0) {
      const line = raw.slice(idx + FLOATING_RESULT_PREFIX.length).split('\n')[0].trim()
      try {
        const parsed = JSON.parse(line)
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) status = parsed
      } catch (error) { /* fall through to the plain-text URL */ }
    }
    let url = status && typeof status.url === 'string' && /^http:\/\/127\.0\.0\.1:\d+\//.test(status.url) ? status.url : ''
    if (!url) {
      const match = raw.match(/http:\/\/127\.0\.0\.1:\d+\//)
      if (match) url = match[0]
    }
    return {
      ok: Boolean(status ? status.ok !== false : Boolean(url)),
      url: url,
      windowRunning: Boolean(status && status.windowRunning),
      hidden: Boolean(status && status.hidden),
      alreadyRunning: Boolean(status && status.alreadyRunning),
      message: status && typeof status.message === 'string' ? status.message : '',
    }
  }

  const MEDIA_STATUS_TEXT_KEYS = {
    checking: 'dashboardVideoStatusChecking',
    idle: 'dashboardVideoStatusChecking',
    downloading: 'dashboardVideoStatusDownloading',
    verifying: 'dashboardVideoStatusVerifying',
    offline: 'dashboardVideoStatusOffline',
    error: 'dashboardVideoStatusError',
    paused: 'dashboardVideoStatusPaused',
  }

  function DashboardVideoView(props) {
    const t = typeof props.t === 'function' ? props.t : (key) => (typeof zh !== 'undefined' && zh[key]) || key
    const sessionId = typeof props.sessionId === 'string' && props.sessionId ? props.sessionId : null
    const openFloating = typeof props.openFloating === 'function' ? props.openFloating : null
    const [videoSrc, setVideoSrc] = useState('')
    const [videoState, setVideoState] = useState('loading')
    const [playlistCount, setPlaylistCount] = useState(0)
    const [baseUrl, setBaseUrl] = useState('')
    const [mediaStatus, setMediaStatus] = useState(null)
    const [provisioning, setProvisioning] = useState(false)
    const [retrying, setRetrying] = useState(false)
    const [serviceDown, setServiceDown] = useState(false)
    const [managedMedia, setManagedMedia] = useState(false)
    const [firstFrameReady, setFirstFrameReady] = useState(false)
    const [pollEpoch, setPollEpoch] = useState(0)
    const pageRef = useRef(null)
    const videoRef = useRef(null)
    const mountedRef = useRef(false)
    const inFlightRef = useRef(false)
    const seqRef = useRef(0)
    const lastOpenAtRef = useRef(0)
    const sessionRef = useRef(sessionId)
    const openRef = useRef(openFloating)
    const playlistRef = useRef([])
    const baseUrlRef = useRef('')
    const mediaSeqRef = useRef(0)
    const lastMediaFetchRef = useRef(0)
    const failedRef = useRef(new Set())
    const currentSrcRef = useRef('')
    const loadedSrcRef = useRef('')
    const provisioningRef = useRef(false)
    const retryingRef = useRef(false)
    // 0.3.35: true only when the managed/local playlist has at least one
    // actually playable clip; failure cards are suppressed while this is true.
    const playableRef = useRef(false)
    const probePendingRef = useRef(false)
    const mediaStatusRef = useRef(null)
    const mediaClientRef = useRef(null)
    const managedServerRef = useRef(false)
    const managedMediaRef = useRef(false)
    const firstFrameReadyRef = useRef(false)
    const retryTimerRef = useRef(null)
    const localServiceDownRef = useRef(false)
    const recoveryTimerRef = useRef(null)
    const recoveryAttemptRef = useRef(0)
    const recoveryInFlightRef = useRef(null)

    useEffect(() => {
      sessionRef.current = sessionId
      openRef.current = openFloating
    }, [sessionId, openFloating])
    useEffect(() => { currentSrcRef.current = videoSrc }, [videoSrc])
    useEffect(() => { mediaStatusRef.current = mediaStatus }, [mediaStatus])
    useEffect(() => { provisioningRef.current = provisioning }, [provisioning])

    const setProvisioningFlag = useCallback((value) => {
      provisioningRef.current = value
      setProvisioning(value)
    }, [])
    const setRetryingFlag = useCallback((value) => {
      retryingRef.current = value
      setRetrying(value)
    }, [])
    const setManagedMediaFlag = useCallback((value) => {
      managedMediaRef.current = value
      setManagedMedia(value)
    }, [])
    const setFirstFrameReadyFlag = useCallback((value) => {
      firstFrameReadyRef.current = value
      setFirstFrameReady(value)
    }, [])
    const clearRetryTimer = useCallback(() => {
      if (retryTimerRef.current) {
        clearTimeout(retryTimerRef.current)
        retryTimerRef.current = null
      }
    }, [])
    const clearRecoveryTimer = useCallback(() => {
      if (recoveryTimerRef.current) {
        clearTimeout(recoveryTimerRef.current)
        recoveryTimerRef.current = null
      }
    }, [])
    const markLocalServiceHealthy = useCallback(() => {
      localServiceDownRef.current = false
      recoveryAttemptRef.current = 0
      clearRecoveryTimer()
      setServiceDown(false)
    }, [clearRecoveryTimer])

    const enterFallback = useCallback(() => {
      clearRetryTimer()
      clearRecoveryTimer()
      localServiceDownRef.current = false
      recoveryAttemptRef.current = 0
      mediaSeqRef.current += 1
      baseUrlRef.current = ''
      playlistRef.current = []
      failedRef.current = new Set()
      probePendingRef.current = false
      mediaClientRef.current = null
      playableRef.current = false
      setPlaylistCount(0)
      setVideoSrc('')
      setVideoState('fallback')
      setBaseUrl('')
      setMediaStatus(null)
      setServiceDown(false)
      setManagedMediaFlag(false)
      setFirstFrameReadyFlag(false)
      setProvisioningFlag(false)
      setRetryingFlag(false)
    }, [clearRecoveryTimer, clearRetryTimer, setFirstFrameReadyFlag, setManagedMediaFlag, setProvisioningFlag, setRetryingFlag])

    const applyPlaylistPayload = useCallback((result, base) => {
      if (!result) return
      const status = result.status || null
      const urls = Array.isArray(result.urls) ? result.urls : []
      const managed = Boolean(result.managed)
      setManagedMediaFlag(managed)
      setMediaStatus(status)
      if (managed) {
        if (urls.length > 0) {
          playlistRef.current = urls
          playableRef.current = true
          setPlaylistCount(urls.length)
          failedRef.current = new Set()
          probePendingRef.current = false
          // 0.3.35: as long as at least one clip is playable, background
          // cache failures for other clips stay silent — never show the
          // central “部分视频待缓存 / 断网” retry card or interrupt playback.
          setProvisioningFlag(false)
          setRetryingFlag(false)
          setVideoSrc((previous) => {
            if (previous && urls.indexOf(previous) >= 0) return previous
            return urls[0] || ''
          })
          setVideoState((previous) => (currentSrcRef.current ? previous : 'loading'))
          return
        }
        // No playable clip yet: cold-start first-frame placeholder + compact
        // progress/offline card (no byte sizes).
        playlistRef.current = []
        playableRef.current = false
        setPlaylistCount(status && status.totalCount ? status.totalCount : DASHBOARD_VIDEO_FILES.length)
        setProvisioningFlag(true)
        setRetryingFlag(false)
        setVideoSrc('')
        setVideoState('loading')
        setFirstFrameReadyFlag(false)
        failedRef.current = new Set()
        probePendingRef.current = false
        return
      }
      // Legacy server with an empty playlist: keep the static fallback path so
      // existing behavior (try static clips → animated backdrop) is preserved.
      setProvisioningFlag(false)
      setRetryingFlag(false)
      probePendingRef.current = false
      if (urls.length > 0) {
        playlistRef.current = urls
        playableRef.current = true
        setPlaylistCount(urls.length)
        setVideoSrc((previous) => previous || urls[0] || '')
        setVideoState((previous) => (currentSrcRef.current ? previous : 'loading'))
      } else {
        playableRef.current = false
      }
    }, [setFirstFrameReadyFlag, setManagedMediaFlag, setProvisioningFlag, setRetryingFlag])

    const adoptOpenedBase = useCallback((base) => {
      const previousBase = baseUrlRef.current
      const baseChanged = previousBase !== base
      const staticPlaylist = dashboardVideoPlaylist(base)
      const first = staticPlaylist[0] || dashboardVideoSource(base)
      baseUrlRef.current = base
      setBaseUrl(base)
      const alreadyProvisioning = provisioningRef.current && !baseChanged
      if (!alreadyProvisioning && (baseChanged || !currentSrcRef.current)) {
        failedRef.current = new Set()
        playlistRef.current = staticPlaylist.length ? staticPlaylist : [first]
        setPlaylistCount(staticPlaylist.length || 1)
        setVideoSrc(first)
        setVideoState('loading')
        if (baseChanged) {
          playableRef.current = false
          setMediaStatus(null)
          setServiceDown(false)
          setProvisioningFlag(false)
          setRetryingFlag(false)
          setManagedMediaFlag(false)
          setFirstFrameReadyFlag(false)
          probePendingRef.current = true
        }
      }
      return baseChanged
    }, [setFirstFrameReadyFlag, setManagedMediaFlag, setProvisioningFlag, setRetryingFlag])

    // 0.3.33: ask the host bridge to ensure/restart the detached local media
    // server and adopt whatever loopback URL it reports. Used both by the retry
    // button and by the background watchdog when the old port stops answering.
    const recoverLocalService = useCallback((reason) => {
      if (!mountedRef.current) return Promise.resolve(false)
      if (recoveryInFlightRef.current) return recoveryInFlightRef.current
      const open = openRef.current
      const sid = sessionRef.current
      if (!open || !sid) return Promise.resolve(false)
      const task = (async () => {
        try {
          let opened = null
          try { opened = await open(sid) } catch (error) { opened = null }
          if (!mountedRef.current) return false
          const status = parseFloatingStatusText(opened && opened.text)
          if (!status.url) return false
          const base = status.url
          adoptOpenedBase(base)
          const client = createSciDataWallpaperMediaClient(base)
          mediaClientRef.current = client
          let result = null
          try { result = await client.fetchMedia() } catch (error) { result = null }
          if (!mountedRef.current || baseUrlRef.current !== base) return false
          if (!result) return false
          markLocalServiceHealthy()
          lastMediaFetchRef.current = (typeof Date !== 'undefined' && Date.now) ? Date.now() : 0
          applyPlaylistPayload(result, base)
          setPollEpoch((value) => value + 1)
          if (typeof setTimeout === 'function') {
            setTimeout(() => {
              const video = videoRef.current
              if (!video || !video.error || !mountedRef.current) return
              try {
                if (typeof video.load === 'function') video.load()
                if (typeof video.play === 'function') {
                  const played = video.play()
                  if (played && typeof played.catch === 'function') played.catch(() => {})
                }
              } catch (error) { /* media API unavailable */ }
            }, 60)
          }
          return true
        } finally {
          recoveryInFlightRef.current = null
        }
      })()
      recoveryInFlightRef.current = task
      return task
    }, [adoptOpenedBase, applyPlaylistPayload, markLocalServiceHealthy])

    const scheduleRecovery = useCallback((delayMs) => {
      if (!mountedRef.current) return
      if (recoveryTimerRef.current || recoveryInFlightRef.current) return
      const run = async () => {
        recoveryTimerRef.current = null
        if (!mountedRef.current) return
        const ok = await recoverLocalService('recovery')
        if (!mountedRef.current || ok) return
        recoveryAttemptRef.current += 1
        localServiceDownRef.current = true
        setServiceDown(true)
        setMediaStatus((prev) => Object.assign({}, prev || {}, {
          phase: 'offline',
          offline: true,
          retryable: true,
          error: '无法连接本地媒体服务，请重试',
        }))
        if (!playableRef.current) setProvisioningFlag(true)
        setRetryingFlag(false)
        const next = Math.min(10000, 1800 * Math.pow(2, Math.min(recoveryAttemptRef.current - 1, 3)))
        recoveryTimerRef.current = setTimeout(() => {
          recoveryTimerRef.current = null
          void run()
        }, next)
      }
      if (!delayMs) { void run(); return }
      recoveryTimerRef.current = setTimeout(() => {
        recoveryTimerRef.current = null
        void run()
      }, delayMs)
    }, [recoverLocalService, setProvisioningFlag, setRetryingFlag])

    const refreshPlaylistForBase = useCallback(async (base, client) => {
      if (!base || !client) return null
      const seq = ++mediaSeqRef.current
      let result = null
      for (let attempt = 0; attempt < 2; attempt += 1) {
        if (!mountedRef.current || seq !== mediaSeqRef.current || baseUrlRef.current !== base) return null
        try { result = await client.fetchMedia() } catch (error) { result = null }
        if (result) break
        // The first probe has produced an answer (even a failure): stop
        // holding optimistic static-URL error events hostage while the short
        // retry below runs.
        probePendingRef.current = false
        if (attempt === 0) await new Promise((resolve) => setTimeout(resolve, 420))
      }
      if (!mountedRef.current || seq !== mediaSeqRef.current || baseUrlRef.current !== base) return null
      if (!result) {
        probePendingRef.current = false
        // 0.3.33: for a managed session never stick the panel on a false
        // offline error after one failed probe. Mark the local service as
        // reconnecting and let the host-backed recovery watchdog restart /
        // re-discover the loopback server. Hosts without a managed /api/media
        // keep the legacy static-playlist fallback behavior untouched.
        if (provisioningRef.current || managedMediaRef.current) {
          localServiceDownRef.current = true
          setServiceDown(true)
          if (!playableRef.current) setProvisioningFlag(true)
          setMediaStatus((prev) => Object.assign({}, prev || {}, {
            phase: 'checking',
            offline: false,
            retryable: false,
            error: '',
          }))
          scheduleRecovery(0)
        }
        return null
      }
      markLocalServiceHealthy()
      lastMediaFetchRef.current = (typeof Date !== 'undefined' && Date.now) ? Date.now() : 0
      applyPlaylistPayload(result, base)
      return result
    }, [applyPlaylistPayload, markLocalServiceHealthy, scheduleRecovery, setProvisioningFlag])

    const requestOpen = useCallback((reason) => {
      const open = openRef.current
      const sid = sessionRef.current
      if (!open || !sid) return
      if (inFlightRef.current) return
      const now = (typeof Date !== 'undefined' && Date.now) ? Date.now() : 0
      const forced = reason === 'mount' || reason === 'session'
      if (!forced && now - lastOpenAtRef.current < 650) return
      inFlightRef.current = true
      lastOpenAtRef.current = now
      const seq = ++seqRef.current
      let pending
      try { pending = Promise.resolve(open(sid)) } catch (error) { pending = Promise.reject(error) }
      pending.then((result) => {
        if (!mountedRef.current || seq !== seqRef.current) return
        const status = parseFloatingStatusText(result && result.text)
        if (status.url) {
          const base = status.url
          const baseChanged = adoptOpenedBase(base)
          const nowMedia = (typeof Date !== 'undefined' && Date.now) ? Date.now() : 0
          const shouldFetchMedia = baseChanged || lastMediaFetchRef.current === 0 || (nowMedia - lastMediaFetchRef.current > 30000) || provisioningRef.current || Boolean(mediaStatusRef.current && (mediaStatusRef.current.phase === 'offline' || mediaStatusRef.current.phase === 'error'))
          if (shouldFetchMedia && typeof fetch === 'function') {
            lastMediaFetchRef.current = nowMedia
            const client = createSciDataWallpaperMediaClient(base)
            mediaClientRef.current = client
            void refreshPlaylistForBase(base, client)
          }
        } else {
          enterFallback()
        }
        lastOpenAtRef.current = (typeof Date !== 'undefined' && Date.now) ? Date.now() : 0
      }).catch(() => {
        if (!mountedRef.current || seq !== seqRef.current) return
        enterFallback()
      }).then(() => {
        inFlightRef.current = false
      })
    }, [adoptOpenedBase, enterFallback, refreshPlaylistForBase])

    // Opening the tab mounts this view: start/restore the system floating window.
    useEffect(() => {
      mountedRef.current = true
      inFlightRef.current = false
      requestOpen('mount')
      return () => {
        mountedRef.current = false
        seqRef.current += 1
        mediaSeqRef.current += 1
        inFlightRef.current = false
        clearRetryTimer()
        clearRecoveryTimer()
      }
    }, [requestOpen, sessionId, clearRetryTimer, clearRecoveryTimer])

    // Clicking the already-active 「数据面板」 tab asks the host to open/restore.
    useEffect(() => {
      if (typeof document === 'undefined' || typeof document.addEventListener !== 'function') return undefined
      const labels = [t('dashboardEntry'), '数据面板', 'Dashboard']
      const onTabActivate = (event) => {
        const target = event && event.target
        if (!target || typeof target.closest !== 'function') return
        const tab = target.closest('[data-conversation-tabs] [role="tab"]') || target.closest('[role="tab"]')
        if (!tab) return
        const nested = target.closest('button, a')
        if (nested && nested !== tab) return
        const label = String(tab.textContent || '').trim()
        if (labels.indexOf(label) < 0) return
        requestOpen('tab-click')
      }
      document.addEventListener('pointerdown', onTabActivate, true)
      document.addEventListener('click', onTabActivate, true)
      return () => {
        document.removeEventListener('pointerdown', onTabActivate, true)
        document.removeEventListener('click', onTabActivate, true)
      }
    }, [requestOpen, t])

    // 0.3.32: keep polling while any managed clip is still caching — even after
    // the first video is already playing — so newly verified clips join the
    // playlist silently in the background. 0.3.35: keep polling through
    // offline/error too so the backend's silent background self-heal is picked
    // up automatically; failure cards are still only shown when no clip is
    // playable.
    const managedPending = Boolean(managedMedia && mediaStatus && !mediaStatus.ready && mediaStatus.phase !== 'ready')
    const shouldPoll = Boolean(
      baseUrl && managedMedia && mediaStatus && !mediaStatus.ready &&
      mediaStatus.phase !== 'ready'
    )
    useEffect(() => {
      if (!shouldPoll || !baseUrl) return undefined
      const client = mediaClientRef.current || createSciDataWallpaperMediaClient(baseUrl)
      mediaClientRef.current = client
      let cancelled = false
      let timer = null
      let failures = 0
      let busy = false
      const schedule = (delay) => {
        if (cancelled || !mountedRef.current) return
        timer = setTimeout(tick, delay)
      }
      const tick = async () => {
        if (cancelled || busy || !mountedRef.current) return
        busy = true
        try {
          const status = await client.fetchStatus()
          if (cancelled || !mountedRef.current) return
          if (!status || (status.version === 'legacy' && !status.totalCount)) {
            failures += 1
            if (failures >= 3) {
              // 0.3.33: the loopback server stopped answering or moved to a
              // new port (window exited, plugin reloaded). Ask the host to
              // revive/re-discover it instead of declaring the service dead.
              localServiceDownRef.current = true
              setServiceDown(true)
              if (!playableRef.current) setProvisioningFlag(true)
              setMediaStatus((prev) => Object.assign({}, prev || {}, {
                phase: 'checking',
                offline: false,
                retryable: false,
                error: '',
              }))
              busy = false
              scheduleRecovery(0)
              return
            }
            busy = false
            schedule(500 + failures * 300)
            return
          }
          failures = 0
          markLocalServiceHealthy()
          const previous = mediaStatusRef.current
          const previousReady = previous ? Number(previous.readyCount) || 0 : -1
          const previousPhase = previous ? String(previous.phase || '') : ''
          setMediaStatus(status)
          if (status.ready || (status.totalCount > 0 && status.readyCount >= status.totalCount)) {
            busy = false
            await refreshPlaylistForBase(baseUrl, client)
            return
          }
          if (status.phase === 'offline' || status.phase === 'error') {
            // Only surface the prompt when nothing is playable; when a cached
            // or streaming clip is already playing, keep it running and keep
            // polling/retrying silently.
            if (!playableRef.current) setProvisioningFlag(true)
            busy = false
            await refreshPlaylistForBase(baseUrl, client)
            if (!cancelled) schedule(1100)
            return
          }
          if (status.phase === 'paused' || status.paused === true) {
            // 0.3.39: background caching paused from panel settings. Cached /
            // streaming clips keep playing; poll slowly so resuming settings
            // is picked up automatically without a reload.
            if (!playableRef.current) setProvisioningFlag(true)
            busy = false
            await refreshPlaylistForBase(baseUrl, client)
            if (!cancelled) schedule(1500)
            return
          }
          const needsRefresh = status.readyCount !== previousReady || status.phase !== previousPhase || currentSrcRef.current === ''
          busy = false
          if (needsRefresh) await refreshPlaylistForBase(baseUrl, client)
          if (!cancelled) schedule(420)
        } catch (error) {
          busy = false
          schedule(900)
        }
      }
      schedule(260)
      return () => {
        cancelled = true
        if (timer) clearTimeout(timer)
      }
    }, [shouldPoll, baseUrl, pollEpoch, refreshPlaylistForBase, scheduleRecovery, markLocalServiceHealthy, setProvisioningFlag])

    const handleRetry = useCallback(async () => {
      if (retryingRef.current) return
      clearRecoveryTimer()
      recoveryAttemptRef.current = 0
      setRetryingFlag(true)
      setProvisioningFlag(true)
      setMediaStatus((prev) => Object.assign({}, prev || {}, {
        phase: 'checking',
        offline: false,
        retryable: false,
        error: '',
      }))
      const base = baseUrlRef.current
      let client = base ? (mediaClientRef.current || createSciDataWallpaperMediaClient(base)) : null
      if (client) mediaClientRef.current = client
      let status = null
      if (client && base) {
        try { status = await client.retry() } catch (error) { status = null }
      }
      if (!mountedRef.current) return
      if (status) {
        markLocalServiceHealthy()
        setMediaStatus(status)
        if (!status.ready) setProvisioningFlag(true)
        lastMediaFetchRef.current = 0
        let result = null
        try { result = await client.fetchMedia() } catch (error) { result = null }
        if (!mountedRef.current) return
        if (result) {
          markLocalServiceHealthy()
          lastMediaFetchRef.current = (typeof Date !== 'undefined' && Date.now) ? Date.now() : 0
          applyPlaylistPayload(result, base)
          setRetryingFlag(false)
          setPollEpoch((value) => value + 1)
          return
        }
      }
      // 0.3.33: the stale loopback URL no longer answers (for example the
      // detached server was stopped or replaced). Ask the host bridge to
      // ensure/restart the local server and adopt the fresh URL before
      // deciding anything failed; retrying the dead port forever was the
      // cause of the false "无法连接本地媒体服务，请重试" card.
      const recovered = await recoverLocalService('retry')
      if (!mountedRef.current) return
      if (recovered) {
        setRetryingFlag(false)
        setPollEpoch((value) => value + 1)
        return
      }
      localServiceDownRef.current = true
      setServiceDown(true)
      setMediaStatus((prev) => Object.assign({}, prev || {}, {
        phase: 'offline',
        offline: true,
        retryable: true,
        error: '无法连接本地媒体服务，请重试',
      }))
      setProvisioningFlag(true)
      setRetryingFlag(false)
      scheduleRecovery(2500)
    }, [applyPlaylistPayload, clearRecoveryTimer, markLocalServiceHealthy, recoverLocalService, scheduleRecovery, setProvisioningFlag, setRetryingFlag])

    // Keep the video page at its normal size/position when the task panel overlays it.
    useEffect(() => {
      const page = pageRef.current
      if (!page || typeof window === 'undefined' || typeof document === 'undefined') return undefined
      let anchor = page.parentElement
      while (anchor && (getComputedStyle(anchor).display === 'contents' || anchor.getBoundingClientRect().width === 0)) {
        anchor = anchor.parentElement
      }
      if (!anchor) return undefined
      let locked = null
      const read = () => anchor.getBoundingClientRect()
      const apply = (force) => {
        const rect = read()
        if (rect.width <= 0 || rect.height <= 0) return
        const next = { left: Math.round(rect.left), top: Math.round(rect.top), width: Math.round(rect.width), height: Math.round(rect.height) }
        if (!force && locked && next.left === locked.left && next.top === locked.top && next.width === locked.width) {
          return
        }
        locked = next
        page.style.position = 'fixed'
        page.style.left = next.left + 'px'
        page.style.top = next.top + 'px'
        page.style.width = next.width + 'px'
        page.style.height = next.height + 'px'
        page.style.minHeight = '0px'
        page.style.boxSizing = 'border-box'
        page.style.zIndex = '0'
        page.setAttribute('data-layout-lock', next.width + 'x' + next.height)
      }
      apply(true)
      const onWindowResize = () => { apply(true) }
      window.addEventListener('resize', onWindowResize)
      let observer = null
      if (typeof ResizeObserver === 'function') {
        observer = new ResizeObserver(() => { apply(false) })
        observer.observe(anchor)
      }
      return () => {
        window.removeEventListener('resize', onWindowResize)
        if (observer) observer.disconnect()
      }
    }, [])

    // 0.3.13: when videoSrc changes after the initial mount (ended → random next
    // clip, or an error → next playable clip), reload and start immediately.
    useEffect(() => {
      clearRetryTimer()
      const video = videoRef.current
      if (!video || !videoSrc) {
        loadedSrcRef.current = ''
        return
      }
      const previous = loadedSrcRef.current
      loadedSrcRef.current = videoSrc
      if (previous === '' || previous === videoSrc) return
      try {
        if (typeof video.load === 'function') video.load()
        if (typeof video.play === 'function') {
          const played = video.play()
          if (played && typeof played.catch === 'function') played.catch(() => {})
        }
      } catch (error) { /* media API unavailable */ }
    }, [videoSrc, clearRetryTimer])

    // Pause decoding while hidden / scrolled offscreen / frozen; resume when visible.
    useEffect(() => {
      if (typeof document === 'undefined' || typeof document.addEventListener !== 'function') return undefined
      let inView = true
      const syncPlayback = () => {
        const video = videoRef.current
        if (!video) return
        try {
          if (document.hidden || !inView) {
            if (typeof video.pause === 'function') video.pause()
          } else if (videoSrc && typeof video.play === 'function') {
            const played = video.play()
            if (played && typeof played.catch === 'function') played.catch(() => {})
          }
        } catch (error) { /* media API unavailable */ }
      }
      let observer = null
      if (typeof IntersectionObserver === 'function' && pageRef.current) {
        try {
          observer = new IntersectionObserver((entries) => {
            const entry = entries && entries[0]
            inView = !entry || entry.isIntersecting !== false
            syncPlayback()
          }, { threshold: 0.02 })
          observer.observe(pageRef.current)
        } catch (error) { observer = null }
      }
      const onPageHide = () => {
        const video = videoRef.current
        if (video && typeof video.pause === 'function') { try { video.pause() } catch (error) {} }
      }
      const onPageShow = () => { syncPlayback() }
      document.addEventListener('visibilitychange', syncPlayback)
      window.addEventListener('pagehide', onPageHide)
      window.addEventListener('pageshow', onPageShow)
      window.addEventListener('freeze', onPageHide)
      window.addEventListener('resume', onPageShow)
      return () => {
        if (observer) observer.disconnect()
        document.removeEventListener('visibilitychange', syncPlayback)
        window.removeEventListener('pagehide', onPageHide)
        window.removeEventListener('pageshow', onPageShow)
        window.removeEventListener('freeze', onPageHide)
        window.removeEventListener('resume', onPageShow)
      }
    }, [videoSrc])

    const handlePlaying = useCallback(() => {
      setVideoState('playing')
      if (!firstFrameReadyRef.current) setFirstFrameReadyFlag(true)
    }, [setFirstFrameReadyFlag])
    const handleEnded = useCallback(() => {
      const video = videoRef.current
      const current = currentSrcRef.current
      const failed = failedRef.current
      const alive = (playlistRef.current || []).filter((url) => !failed.has(url))
      if (alive.length === 0) {
        enterFallback()
        return
      }
      const next = pickDashboardNextVideo(alive, current, null)
      if (!next) {
        // 0.3.32: only the clip that just ended is ready so far — replay it
        // seamlessly while the remaining clips keep caching in the background.
        try {
          if (video) {
            video.currentTime = 0
            if (typeof video.play === 'function') {
              const played = video.play()
              if (played && typeof played.catch === 'function') played.catch(() => {})
            }
          }
        } catch (error) { /* media API unavailable */ }
        return
      }
      setVideoSrc(next)
      setVideoState('loading')
    }, [enterFallback])
    const handleError = useCallback(() => {
      // 0.3.28: while the first /api/media probe is in flight, an optimistic
      // static URL may 404 on a cold cache. Ignore it until the probe reports;
      // managed servers then clear the src and show download progress instead
      // of cycling through all 15 clips and dropping to fallback.
      if (probePendingRef.current) return
      if (provisioningRef.current) return
      const current = currentSrcRef.current
      const status = mediaStatusRef.current
      const activeManaged = Boolean(
        managedMediaRef.current && status && !status.ready &&
        status.phase !== 'offline' && status.phase !== 'error' && status.phase !== 'ready'
      )
      if (activeManaged) {
        // 0.3.32: the primary clip may still be buffering over the growing
        // stream; retry the same URL shortly instead of marking it failed or
        // dropping to the animated fallback while the download continues.
        clearRetryTimer()
        retryTimerRef.current = setTimeout(() => {
          retryTimerRef.current = null
          if (!mountedRef.current) return
          const video = videoRef.current
          if (!video || currentSrcRef.current !== current) return
          try {
            if (typeof video.load === 'function') video.load()
            if (typeof video.play === 'function') {
              const played = video.play()
              if (played && typeof played.catch === 'function') played.catch(() => {})
            }
          } catch (error) { /* media API unavailable */ }
        }, 650)
        return
      }
      const failed = failedRef.current
      if (current) failed.add(current)
      const next = pickDashboardNextVideo(playlistRef.current || [], current, failed)
      if (next) {
        setVideoSrc(next)
        setVideoState('loading')
        return
      }
      enterFallback()
    }, [clearRetryTimer, enterFallback])
    const handleContextMenu = useCallback((event) => {
      if (event && typeof event.preventDefault === 'function') event.preventDefault()
    }, [])

    const activeStatus = ((managedMedia || provisioning) && mediaStatus)
      ? mediaStatus
      : (mediaStatus && mediaStatus.phase === 'ready' ? mediaStatus : null)
    const phase = managedMedia && mediaStatus
      ? String(mediaStatus.phase || 'checking')
      : (provisioning
        ? String((mediaStatus && mediaStatus.phase) || 'checking')
        : (mediaStatus && mediaStatus.phase === 'ready' ? 'ready' : (baseUrl ? 'legacy' : 'idle')))
    const hasPlayable = Boolean(videoSrc && playlistCount > 0)
    const baseShowProvisionCard = Boolean(provisioning || (!firstFrameReady && managedPending))
    const phaseFailed = baseShowProvisionCard && (phase === 'offline' || phase === 'error')
    const phasePaused = baseShowProvisionCard && phase === 'paused'
    // 0.3.35: never show a failure/provisioning card while at least one clip
    // is playable — background clip failures stay silent.
    const showProvisionCard = Boolean(baseShowProvisionCard && !(hasPlayable && phaseFailed))
    const reconnecting = Boolean(serviceDown && !phaseFailed && phase === 'checking')
    const percent = activeStatus ? Math.max(0, Math.min(100, Number(activeStatus.percent) || 0)) : 0
    let stateText = t(videoState === 'playing' ? 'dashboardVideoStatusReady' : 'dashboardVideoStatusFallback')
    if ((managedMedia || provisioning) && mediaStatus && !mediaStatus.ready) {
      const key = MEDIA_STATUS_TEXT_KEYS[phase] || 'dashboardVideoStatusChecking'
      stateText = t(key)
      if (phase === 'downloading') stateText = stateText.replace('{percent}', String(Math.round(percent)))
    } else if (provisioning) {
      const key = MEDIA_STATUS_TEXT_KEYS[phase] || 'dashboardVideoStatusChecking'
      stateText = t(key)
      if (phase === 'downloading') stateText = stateText.replace('{percent}', String(Math.round(percent)))
    }
    if (reconnecting) stateText = t('dashboardVideoProvisionReconnecting')
    const phaseTitle = reconnecting
      ? t('dashboardVideoProvisionReconnecting')
      : phase === 'downloading'
        ? t('dashboardVideoProvisionDownloading').replace('{percent}', String(Math.round(percent)))
        : phase === 'verifying'
          ? t('dashboardVideoProvisionVerifying')
          : phase === 'offline'
            ? (hasPlayable
                ? (serviceDown ? t('dashboardVideoProvisionServiceOffline') : t('dashboardVideoProvisionPartialOffline'))
                : t('dashboardVideoProvisionOffline'))
            : phase === 'error'
              ? (hasPlayable ? t('dashboardVideoProvisionPartialOffline') : t('dashboardVideoProvisionError'))
              : phase === 'paused'
                ? t('dashboardVideoProvisionPaused')
                : t('dashboardVideoProvisionChecking')
    const phaseDetail = reconnecting
      ? t('dashboardVideoProvisionReconnectingHint')
      : phase === 'downloading'
        ? ''
        : phase === 'verifying'
          ? '校验 SHA-256 完整性'
          : phase === 'paused'
            ? t('dashboardVideoProvisionPausedHint')
            : phaseFailed
            ? (serviceDown
                ? (hasPlayable ? t('dashboardVideoProvisionPartialOfflineHint') : t('dashboardVideoProvisionServiceOfflineHint'))
                : ((mediaStatus && mediaStatus.error) || (hasPlayable ? t('dashboardVideoProvisionPartialOfflineHint') : t('dashboardVideoProvisionOfflineHint'))))
            : t('dashboardVideoProvisionCheckingHint')
    const progressMeta = activeStatus && activeStatus.totalCount
      ? String(activeStatus.readyCount || 0) + '/' + String(activeStatus.totalCount) + ' 个视频'
      : Math.round(percent) + '%'
    const showProgress = !phaseFailed && !reconnecting && !phasePaused
    const provisioningNode = showProvisionCard ? h('div', {
      className: 'dsh-sd-video-provision',
      'data-role': 'video-provision',
      'data-phase': phase,
      role: 'status',
      'aria-live': 'polite',
    },
      h('div', { className: 'dsh-sd-video-provision-card' },
        h('b', { className: 'dsh-sd-video-provision-title' }, phaseTitle),
        phaseDetail ? h('span', { className: 'dsh-sd-video-provision-detail' }, phaseDetail) : null,
        showProgress ? h('div', {
          className: 'dsh-sd-video-provision-track',
          role: 'progressbar',
          'aria-valuemin': 0,
          'aria-valuemax': 100,
          'aria-valuenow': Math.round(percent),
        }, h('span', { className: 'dsh-sd-video-provision-bar', style: { width: percent + '%' } })) : null,
        showProgress ? h('span', { className: 'dsh-sd-video-provision-meta' }, progressMeta) : null,
        phaseFailed ? h('button', {
          type: 'button',
          className: 'dsh-sd-video-retry',
          'data-act': 'video-media-retry',
          disabled: retrying,
          onClick: handleRetry,
        }, retrying ? t('dashboardVideoRetrying') : t('dashboardVideoRetry')) : null
      )
    ) : null

    return h('div', {
      className: 'dsh-sd-dashboard-shell',
      'data-panel-mode': 'video-only',
    },
      ensureWallpaperStyles(),
      h('div', { className: 'dsh-sd-dashboard-main' },
        h('div', {
          ref: pageRef,
          className: 'dsh-sd-video-page',
          role: 'region',
          'aria-label': t('dashboardVideoLabel') || t('dashboardEntry'),
          'data-video-state': videoState,
          'data-video-src': videoSrc ? 'ready' : 'none',
          'data-first-frame': firstFrameReady ? 'ready' : 'pending',
          'data-media-streaming': mediaStatus && mediaStatus.streaming ? 'true' : 'false',
          'data-video-count': String(videoSrc ? (playlistCount || 1) : 0),
          'data-video-status': stateText,
          'data-media-phase': phase,
          'data-media-progress': String(Math.round(percent)),
        },
          (!firstFrameReady || !videoSrc) ? h('div', { className: 'dsh-sd-video-fallback', 'aria-hidden': 'true' },
            h('span', { className: 'dsh-sd-video-orb is-a' }),
            h('span', { className: 'dsh-sd-video-orb is-b' }),
            h('span', { className: 'dsh-sd-video-orb is-c' }),
            h('span', { className: 'dsh-sd-video-grid' })
          ) : null,
          videoSrc ? h('div', { className: 'dsh-sd-video-stage' },
            h('div', { className: 'dsh-sd-video-fit' },
              h('video', {
                ref: videoRef,
                className: 'dsh-sd-video',
                src: videoSrc,
                autoPlay: true,
                muted: true,
                playsInline: true,
                preload: 'auto',
                disablePictureInPicture: true,
                controls: false,
                tabIndex: -1,
                'aria-hidden': 'true',
                onPlaying: handlePlaying,
                onEnded: handleEnded,
                onError: handleError,
                onContextMenu: handleContextMenu,
              })
            )
          ) : null,
          provisioningNode
        )
      )
    )
  }

  return { STYLES: WALLPAPER_STYLES, DashboardVideoView }
}

const SciDataWallpaper = createSciDataWallpaperLayer(React)
// ===== END GENERATED: isolated wallpaper / video layer =====

const NS = 'scidataFeedback';
    const PANEL_ID = 'dsh-scidata-feedback-panel';
    const TITLE_ID = 'dsh-sf-dialog-title';
    const SUBTITLE_ID = 'dsh-sf-dialog-subtitle';
    const VALIDATION_ID = 'dsh-sf-validation-error';
    const CATEGORIES = ['bug', 'idea', 'question', 'other'];
    const CHANNELS = ['local', 'webhook', 'github'];
    const UI_SCHEMA = 'scidata-feedback/v1';
    const GITHUB_URL_MAX = 8000;
    const GITHUB_OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;
    const GITHUB_REPO = /^[A-Za-z0-9._-]{1,100}$/;
    const STAR_URL = 'https://github.com/wwweeerrr123/scidata-pipeline';

    // END GENERATED DASHBOARD DATA

    const zh = {
      button: '反馈意见 / Feedback',
      buttonAria: '打开 SciData 反馈表单（提交后跳转 GitHub 提交 Issue）',
      starButton: '点个 Star / Star on GitHub',
      starButtonAria: '在 GitHub 打开 SciData-Pipeline 仓库（新标签页）',
      dialogTitle: '发送反馈',
      subtitle: '帮助我们改进 SciData DSH 插件；提交后会打开预填好的 GitHub Issue 页面',
      close: '关闭反馈表单',
      closeWhileSubmitting: '收起表单（提交将在后台继续）',
      categoryLabel: '类别',
      'category.bug': '问题 / Bug',
      'category.idea': '建议 / Idea',
      'category.question': '疑问 / Question',
      'category.other': '其他 / Other',
      fieldTitle: '标题',
      titlePlaceholder: '用一句话概括你的反馈',
      fieldDetails: '详细描述',
      detailsPlaceholder: '请描述发生了什么、如何复现，或你希望改进什么。',
      fieldContact: '联系方式',
      optional: '选填',
      contactPlaceholder: '邮箱、GitHub 用户名或其他联系方式',
      channelLabel: '提交去向',
      'channel.local': '仅本机收件箱',
      'channel.webhook': 'Webhook 服务',
      'channel.github': 'GitHub 预填 Issue（提交后跳转 github.com）',
      'channel.unknown': 'GitHub 预填 Issue（默认；提交后跳转 github.com）',
      'privacy.local': '反馈只会保存到这台电脑的反馈收件箱，不会自动发送给维护者；请勿填写密钥、令牌或敏感数据。',
      'privacy.webhook': '反馈将发送到部署者配置的 Webhook 服务；请勿填写密钥、令牌或敏感数据。',
      'privacy.github': '点击“提交并跳转 GitHub”后会生成预填好的 GitHub Issue（含类别、标题、详情与插件版本），并在新标签页打开 github.com；反馈不会自动发布，仍需你在 GitHub 页面检查并点击 “Submit new issue” 完成提交，无需任何登录令牌。请勿填写密钥、令牌或敏感数据。',
      'privacy.unknown': '默认走 GitHub：提交后会生成预填好的 GitHub Issue（含类别、标题、详情与插件版本）并在新标签页打开 github.com，由你检查并点击 “Submit new issue” 完成提交；部署者也可能改为本机收件箱或 Webhook。请勿填写密钥、令牌或敏感数据。',
      submit: '提交并跳转 GitHub',
      submitting: '正在生成 GitHub Issue…',
      cancel: '取消',
      sendAnother: '再写一条',
      localSavedTitle: '已保存到本机，尚未发送给维护者',
      localSavedBody: '反馈已写入本机反馈收件箱。维护者不会自动收到；如需送达，请联系部署者配置 Webhook 或 GitHub 渠道。',
      webhookTitle: '已发送到 Webhook',
      webhookBody: '反馈已交给配置的 Webhook 服务处理（HTTP {status}）。',
      githubReadyTitle: '已生成 GitHub Issue，请在 GitHub 页面提交',
      githubReadyHint: '反馈尚未发送到 GitHub。请打开下方预填的 Issue 链接，检查内容并点击 “Submit new issue” 完成提交。',
      githubOpenedHint: '已在新标签页打开预填好的 GitHub Issue。反馈还没发出去：请在 GitHub 页面检查内容并点击 “Submit new issue” 完成提交；如果没看到新标签页，请点下方“在 GitHub 打开 Issue”按钮。',
      githubBlockedHint: '浏览器阻止了自动打开新标签页。请点击下方“在 GitHub 打开 Issue”按钮，检查预填内容并点击 “Submit new issue” 完成提交。',
      githubOpen: '在 GitHub 打开 Issue',
      successTitle: '反馈已受理',
      successFallback: '反馈已提交。',
      feedbackId: '反馈编号',
      'validation.title': '标题去除首尾空格后需为 3–120 个字符。',
      'validation.details': '详细描述去除首尾空格后需为 5–8000 个字符。',
      'validation.contact': '联系方式不能超过 200 个字符。',
      'error.generic': '反馈提交失败，请稍后重试。',
      'error.transport': '无法连接 DSH 命令服务：',
      'error.unknownCommand': '反馈命令当前不可用，请确认 dsh-scidata-plugin 已加载并重启 DSH。',
      'error.noResult': 'DSH 命令服务没有返回结果，请稍后重试。',
      'error.noSession': '当前没有可用的会话，无法提交反馈。请先新建或打开一个会话后重试。',
      'error.githubLink': '无法生成有效的 GitHub 预填链接，请检查仓库配置或缩短反馈内容。',
      'error.code.INVALID_FEEDBACK': '反馈内容未通过校验，请检查标题、详细描述和联系方式后重试。',
      'error.code.INVALID_FEEDBACK_PAYLOAD': '反馈数据无效或过大，请刷新页面后重试。',
      'error.code.INVALID_FEEDBACK_CONFIG': '反馈渠道配置无效，请联系部署者检查 feedback 配置。',
      'error.code.INVALID_CONFIG': '插件配置无效，请联系部署者检查 plugin config。',
      'error.code.FEEDBACK_STORAGE_FAILED': '无法写入本机反馈收件箱，请检查目录权限或 feedback.directory 配置。',
      'error.code.FEEDBACK_WEBHOOK_FAILED': 'Webhook 发送失败，请稍后重试或联系部署者检查 Webhook。',
      'error.code.FEEDBACK_TIMEOUT': 'Webhook 请求超时，请稍后重试。',
      'error.code.FEEDBACK_AUTH_MISSING': 'Webhook 认证令牌未配置，请联系部署者检查 feedback.tokenEnv 对应环境变量。',
      'error.code.FEEDBACK_AUTH_INVALID': 'Webhook 认证令牌格式无效，请联系部署者仅使用可见 ASCII 字符并重新设置令牌。',
      'error.code.FEEDBACK_URL_TOO_LONG': '反馈内容过长，无法生成 GitHub 预填 Issue。请缩短内容，或改用 local / webhook 渠道。',
      'error.code.FEEDBACK_FAILED': '反馈提交失败，请稍后重试。',
      dashboardEntry: '数据面板',
      dashboardEntryAria: '打开 SciData 数据面板（视频页 + 系统级独立悬浮窗，只读实时审计）',
      dashboardVideoLabel: 'SciData 数据面板 · 沉浸式视频页（只读实时审计）',
      dashboardVideoFallbackLabel: 'SciData 数据面板 · 只读实时审计',
      dashboardVideoStatusReady: '视频已就绪',
      dashboardVideoStatusFallback: '视频不可用 · 优雅降级背景',
      dashboardVideoStatusChecking: '正在检查视频缓存…',
      dashboardVideoStatusDownloading: '正在缓存视频 {percent}%',
      dashboardVideoStatusVerifying: '正在校验视频完整性…',
      dashboardVideoStatusOffline: '网络不可用 · 可重试',
      dashboardVideoStatusError: '视频资源加载失败 · 可重试',
      dashboardVideoStatusPaused: '后台缓存已暂停',
      dashboardVideoProvisionChecking: '正在准备壁纸视频…',
      dashboardVideoProvisionCheckingHint: '首次打开会自动下载并缓存到本机，之后可直接离线播放。',
      dashboardVideoProvisionDownloading: '正在缓存壁纸视频 {percent}%',
      dashboardVideoProvisionVerifying: '正在校验视频完整性…',
      dashboardVideoProvisionOffline: '网络不可用 · 视频尚未缓存',
      dashboardVideoProvisionOfflineHint: '无法连接资源服务器。请联网后点击重试；下载完成后会校验完整性并缓存在本机。',
      dashboardVideoProvisionPartialOffline: '部分视频待缓存 · 点击重试',
      dashboardVideoProvisionPartialOfflineHint: '已缓存的视频可继续播放；剩余视频将在网络恢复后继续缓存。',
      dashboardVideoProvisionReconnecting: '正在恢复本地媒体服务…',
      dashboardVideoProvisionReconnectingHint: '已缓存的视频会继续播放。',
      dashboardVideoProvisionServiceOffline: '本地媒体服务暂时不可用 · 点击重试',
      dashboardVideoProvisionServiceOfflineHint: '请稍候重试，本地服务恢复后会自动继续播放。',
      dashboardVideoProvisionError: '视频资源加载失败',
      dashboardVideoProvisionPaused: '后台缓存已暂停',
      dashboardVideoProvisionPausedHint: '已缓存的视频仍可正常播放；可在「媒体与缓存」设置中继续后台缓存。',
      dashboardVideoRetry: '重试下载',
      dashboardVideoRetrying: '正在重试…',
    };

    const en = {
      button: 'Feedback / 反馈意见',
      buttonAria: 'Open the SciData feedback form (submits via a prefilled GitHub issue)',
      starButton: 'Star on GitHub / 点个 Star',
      starButtonAria: 'Open the SciData-Pipeline repository on GitHub (new tab)',
      dialogTitle: 'Send feedback',
      subtitle: 'Help us improve the SciData DSH plugin — submitting opens a prefilled GitHub issue',
      close: 'Close feedback form',
      closeWhileSubmitting: 'Hide form (submission continues in the background)',
      categoryLabel: 'Category',
      'category.bug': 'Bug',
      'category.idea': 'Idea',
      'category.question': 'Question',
      'category.other': 'Other',
      fieldTitle: 'Title',
      titlePlaceholder: 'Summarize your feedback in one line',
      fieldDetails: 'Details',
      detailsPlaceholder: 'Describe what happened, how to reproduce it, or what could improve.',
      fieldContact: 'Contact',
      optional: 'optional',
      contactPlaceholder: 'Email, GitHub handle, or another reply contact',
      channelLabel: 'Delivery',
      'channel.local': 'Local inbox only',
      'channel.webhook': 'Webhook service',
      'channel.github': 'Prefilled GitHub issue (opens github.com after submit)',
      'channel.unknown': 'Prefilled GitHub issue (default; opens github.com after submit)',
      'privacy.local': 'Your feedback is saved only to this computer’s inbox and is not sent to the maintainers automatically. Never include secrets, tokens, or sensitive data.',
      'privacy.webhook': 'Your feedback will be sent to the Webhook service configured by the deployer. Never include secrets, tokens, or sensitive data.',
      'privacy.github': 'Submitting builds a prefilled GitHub issue (category, title, details, and plugin version) and opens github.com in a new tab. Nothing is posted automatically: review it on GitHub and click “Submit new issue” to finish. No token is needed. Never include secrets, tokens, or sensitive data.',
      'privacy.unknown': 'GitHub is the default: submitting builds a prefilled GitHub issue (category, title, details, and plugin version) and opens github.com in a new tab for you to review and submit (the deployer may have configured a local inbox or a Webhook instead). Never include secrets, tokens, or sensitive data.',
      submit: 'Submit & open GitHub',
      submitting: 'Preparing GitHub issue…',
      cancel: 'Cancel',
      sendAnother: 'Send another',
      localSavedTitle: 'Saved locally — not sent to the maintainers yet',
      localSavedBody: 'The feedback was written to the local feedback inbox. Maintainers will not automatically receive it; ask the deployer to configure the Webhook or GitHub channel to deliver it.',
      webhookTitle: 'Sent to the Webhook',
      webhookBody: 'The configured Webhook service processed your feedback (HTTP {status}).',
      githubReadyTitle: 'GitHub issue ready — submit it on GitHub',
      githubReadyHint: 'Your feedback has not been sent to GitHub yet. Open the prefilled issue link below, review it, and click “Submit new issue” to finish.',
      githubOpenedHint: 'The prefilled GitHub issue was opened in a new tab. It is not submitted yet: review it on GitHub and click “Submit new issue” to finish. If no tab appeared, use the “Open issue on GitHub” button below.',
      githubBlockedHint: 'The browser blocked the new tab. Use the “Open issue on GitHub” button below, review the prefilled content, and click “Submit new issue” to finish.',
      githubOpen: 'Open issue on GitHub',
      successTitle: 'Feedback received',
      successFallback: 'Feedback submitted.',
      feedbackId: 'Feedback ID',
      'validation.title': 'Title must be 3–120 characters after trimming.',
      'validation.details': 'Details must be 5–8000 characters after trimming.',
      'validation.contact': 'Contact must be at most 200 characters.',
      'error.generic': 'Feedback submission failed. Please try again.',
      'error.transport': 'Could not reach the DSH command service: ',
      'error.unknownCommand': 'The feedback command is unavailable. Check that dsh-scidata-plugin is loaded and restart DSH.',
      'error.noResult': 'The DSH command service returned no result. Please try again.',
      'error.noSession': 'No conversation is available to submit feedback. Open or start a conversation and try again.',
      'error.githubLink': 'Could not build a valid prefilled GitHub link. Check the repository setting or shorten the feedback.',
      'error.code.INVALID_FEEDBACK': 'The feedback did not pass validation. Check the title, details, and contact, then try again.',
      'error.code.INVALID_FEEDBACK_PAYLOAD': 'The feedback payload is invalid or too large. Refresh the page and try again.',
      'error.code.INVALID_FEEDBACK_CONFIG': 'The feedback channel is misconfigured. Ask the deployer to check the feedback configuration.',
      'error.code.INVALID_CONFIG': 'The plugin configuration is invalid. Ask the deployer to check the plugin config.',
      'error.code.FEEDBACK_STORAGE_FAILED': 'Could not write to the local feedback inbox. Check directory permissions or feedback.directory.',
      'error.code.FEEDBACK_WEBHOOK_FAILED': 'The Webhook delivery failed. Try again later or ask the deployer to check the Webhook.',
      'error.code.FEEDBACK_TIMEOUT': 'The Webhook request timed out. Please try again later.',
      'error.code.FEEDBACK_AUTH_MISSING': 'The Webhook token is not configured. Ask the deployer to check the environment variable named by feedback.tokenEnv.',
      'error.code.FEEDBACK_AUTH_INVALID': 'The Webhook token format is invalid. Ask the deployer to set a token containing only visible ASCII characters.',
      'error.code.FEEDBACK_URL_TOO_LONG': 'The feedback is too long for a prefilled GitHub issue. Shorten it or use the local / webhook channel.',
      'error.code.FEEDBACK_FAILED': 'Feedback submission failed. Please try again.',
      dashboardEntry: 'Dashboard',
      dashboardEntryAria: 'Open the SciData dashboard (video page + system-level floating window, read-only live audit)',
      dashboardVideoLabel: 'SciData Dashboard · immersive video page (read-only live audit)',
      dashboardVideoFallbackLabel: 'SciData Dashboard · read-only live audit',
      dashboardVideoStatusReady: 'Video ready',
      dashboardVideoStatusFallback: 'Video unavailable · graceful fallback',
      dashboardVideoStatusChecking: 'Checking video cache…',
      dashboardVideoStatusDownloading: 'Caching video {percent}%',
      dashboardVideoStatusVerifying: 'Verifying video integrity…',
      dashboardVideoStatusOffline: 'Offline · retry available',
      dashboardVideoStatusError: 'Video resource failed · retry available',
      dashboardVideoStatusPaused: 'Background caching paused',
      dashboardVideoProvisionChecking: 'Preparing wallpaper videos…',
      dashboardVideoProvisionCheckingHint: 'Videos are downloaded and cached on first open, then play locally offline.',
      dashboardVideoProvisionDownloading: 'Caching wallpaper videos {percent}%',
      dashboardVideoProvisionVerifying: 'Verifying video integrity…',
      dashboardVideoProvisionOffline: 'Offline · videos are not cached yet',
      dashboardVideoProvisionOfflineHint: 'Cannot reach the resource server. Reconnect and retry; clips are integrity-checked and cached locally after download.',
      dashboardVideoProvisionPartialOffline: 'Some videos still caching · Retry',
      dashboardVideoProvisionPartialOfflineHint: 'Cached videos keep playing; remaining clips resume when the network returns.',
      dashboardVideoProvisionReconnecting: 'Restoring local media service…',
      dashboardVideoProvisionReconnectingHint: 'Cached videos keep playing while reconnecting.',
      dashboardVideoProvisionServiceOffline: 'Local media service temporarily unavailable · Retry',
      dashboardVideoProvisionServiceOfflineHint: 'Please retry in a moment; playback resumes automatically once the local service is back.',
      dashboardVideoProvisionError: 'Video resource failed to load',
      dashboardVideoProvisionPaused: 'Background caching paused',
      dashboardVideoProvisionPausedHint: 'Cached videos keep playing; resume background caching in Media & cache settings.',
      dashboardVideoRetry: 'Retry download',
      dashboardVideoRetrying: 'Retrying…',
    };

    // Only host theme tokens and non-literal CSS keywords are used here, so
    // the toggle, modal and controls follow DSH's light and dark themes.
    const STYLES = `
    .dsh-sf-root { position: relative; z-index: 1; order: 1; display: inline-flex; align-items: center; column-gap: 8px; max-width: 100%; box-sizing: border-box; font-family: inherit; color: var(--dsw-alias-label-primary); }
    .dsh-sf-root *, .dsh-sf-root *::before, .dsh-sf-root *::after { box-sizing: border-box; }
    .dsh-sf-toggle { display: inline-flex; align-items: center; justify-content: center; gap: 6px; min-height: 28px; padding: 4px 10px; border-radius: 8px; border: 1px solid var(--dsw-alias-border-l2); background: transparent; color: var(--dsw-alias-brand-primary); font: inherit; font-size: 12px; font-weight: 600; line-height: 1.3; white-space: nowrap; cursor: pointer; text-decoration: none; transition: border-color .15s ease, background .15s ease, box-shadow .15s ease; }
.dsh-sf-toggle:hover { border-color: var(--dsw-alias-brand-primary); background: var(--dsw-alias-bg-layer-2); }
.dsh-sf-toggle:focus-visible, .dsh-sf-primary:focus-visible, .dsh-sf-secondary:focus-visible, .dsh-sf-icon-btn:focus-visible, .dsh-sf-link:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
.dsh-sf-toggle svg { flex: none; }
.dsh-sf-star { min-height: 36px; }
.dsh-sf-backdrop { position: fixed; inset: 0; z-index: 9999; display: flex; align-items: center; justify-content: center; padding: 16px; background: color-mix(in srgb, var(--dsw-alias-label-primary) 28%, transparent); }
.dsh-sf-panel { width: min(680px, 100%); max-height: calc(100vh - 32px); max-height: calc(100dvh - 32px); overflow: auto; padding: 18px 20px; border-radius: 14px; border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); box-shadow: 0 18px 48px color-mix(in srgb, var(--dsw-alias-label-primary) 24%, transparent); font-size: 14px; line-height: 1.5; }
.dsh-sf-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; margin-bottom: 14px; }
.dsh-sf-title { font-size: 16px; font-weight: 700; letter-spacing: .01em; }
.dsh-sf-subtitle { margin-top: 2px; font-size: 12px; color: var(--dsw-alias-label-secondary); }
.dsh-sf-icon-btn { flex: none; display: inline-flex; align-items: center; justify-content: center; min-width: 34px; min-height: 34px; border: 0; border-radius: 8px; background: transparent; color: var(--dsw-alias-label-secondary); font: inherit; font-size: 22px; line-height: 1; padding: 2px 8px 4px; cursor: pointer; }
.dsh-sf-icon-btn:hover { background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); }
.dsh-sf-form { display: flex; flex-direction: column; gap: 12px; }
.dsh-sf-grid { display: grid; grid-template-columns: 1fr; gap: 12px; }
.dsh-sf-field { display: flex; flex-direction: column; min-width: 0; }
.dsh-sf-label { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; margin-bottom: 4px; font-size: 12px; font-weight: 600; color: var(--dsw-alias-label-primary); }
.dsh-sf-label label { cursor: pointer; }
.dsh-sf-extra { font-weight: 400; font-size: 11px; color: var(--dsw-alias-label-secondary); }
.dsh-sf-over { color: var(--dsw-alias-state-error-primary); font-weight: 600; }
.dsh-sf-input { width: 100%; margin: 0; padding: 8px 10px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 8px; background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); font: inherit; font-size: 14px; line-height: 1.45; transition: border-color .15s ease, box-shadow .15s ease; }
.dsh-sf-input::placeholder { color: var(--dsw-alias-label-secondary); opacity: .8; }
.dsh-sf-input:focus { outline: none; border-color: var(--dsw-alias-brand-primary); box-shadow: 0 0 0 2px color-mix(in srgb, var(--dsw-alias-brand-primary) 22%, transparent); }
.dsh-sf-input[aria-invalid="true"] { border-color: var(--dsw-alias-state-error-primary); }
.dsh-sf-input:disabled { opacity: .6; cursor: not-allowed; }
textarea.dsh-sf-input { resize: vertical; min-height: 112px; }
.dsh-sf-channel { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; align-self: flex-start; max-width: 100%; padding: 6px 9px; border-radius: 8px; background: var(--dsw-alias-bg-layer-2); font-size: 12px; line-height: 1.4; }
.dsh-sf-channel-label { color: var(--dsw-alias-label-secondary); }
.dsh-sf-channel-value { color: var(--dsw-alias-brand-primary); font-weight: 600; overflow-wrap: anywhere; }
.dsh-sf-note { margin: 0; font-size: 12px; line-height: 1.55; color: var(--dsw-alias-label-secondary); }
.dsh-sf-error { margin: 0; padding: 9px 11px; border-radius: 8px; background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 12%, transparent); color: var(--dsw-alias-state-error-primary); font-size: 12px; line-height: 1.5; overflow-wrap: anywhere; }
.dsh-sf-error-title { font-weight: 600; }
.dsh-sf-error-detail { margin-top: 4px; font-size: 11px; color: var(--dsw-alias-label-secondary); white-space: pre-wrap; user-select: text; }
.dsh-sf-actions { display: flex; justify-content: flex-end; align-items: center; flex-wrap: wrap; gap: 8px; margin-top: 2px; }
.dsh-sf-primary, .dsh-sf-secondary { display: inline-flex; align-items: center; justify-content: center; min-height: 36px; border-radius: 8px; padding: 8px 14px; font: inherit; font-size: 13px; font-weight: 600; line-height: 1.3; text-decoration: none; cursor: pointer; }
.dsh-sf-primary { border: 1px solid var(--dsw-alias-label-primary); background: var(--dsw-alias-label-primary); color: var(--dsw-alias-bg-base); }
.dsh-sf-primary:hover:not(:disabled) { opacity: .9; }
.dsh-sf-secondary { border: 1px solid var(--dsw-alias-border-l2); background: transparent; color: var(--dsw-alias-label-primary); }
.dsh-sf-secondary:hover:not(:disabled) { background: var(--dsw-alias-bg-layer-2); }
.dsh-sf-primary:disabled { opacity: .55; cursor: not-allowed; }
.dsh-sf-success { display: flex; flex-direction: column; gap: 10px; }
.dsh-sf-success:focus { outline: none; }
.dsh-sf-success-title { font-size: 15px; font-weight: 700; color: var(--dsw-alias-state-success-primary); }
.dsh-sf-message { margin: 0; padding: 9px 11px; border-radius: 8px; background: var(--dsw-alias-bg-layer-2); font-size: 12px; line-height: 1.55; white-space: pre-wrap; overflow-wrap: anywhere; user-select: text; }
.dsh-sf-meta { font-size: 11px; line-height: 1.5; color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; }
.dsh-sf-link { color: var(--dsw-alias-brand-primary); text-decoration: underline; overflow-wrap: anywhere; }
@media (min-width: 560px) { .dsh-sf-grid { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); } }
    @media (max-width: 720px) { .dsh-sf-toggle { padding: 4px 6px; } .dsh-sf-label { position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden; clip-path: inset(50%); white-space: nowrap; border: 0; } }
    @media (max-width: 559px) { .dsh-sf-backdrop { padding: 8px; } .dsh-sf-panel { padding: 14px; max-height: calc(100vh - 16px); max-height: calc(100dvh - 16px); } .dsh-sf-actions { justify-content: stretch; } .dsh-sf-actions .dsh-sf-primary, .dsh-sf-actions .dsh-sf-secondary { flex: 1 1 auto; } }
@media (pointer: coarse) { .dsh-sf-toggle, .dsh-sf-primary, .dsh-sf-secondary, .dsh-sf-icon-btn { min-height: 44px; } .dsh-sf-icon-btn { min-width: 44px; } .dsh-sf-input { font-size: 16px; } }
@media (prefers-reduced-motion: reduce) { .dsh-sf-toggle, .dsh-sf-input { transition: none; } }
    ` + SciDataWallpaper.STYLES;

    // One shared <style> element in document.head instead of an inline <style>
    // per render: the feedback + video-page stylesheet is parsed once per
    // document (0.3.5 removed the old ~46 KB in-tab dashboard stylesheet).
    // 0.3.16: hot-reloaded plugins keep the previous <style id="dsh-sd-styles">
    // in the host document; returning early left the new embedded panel DOM
    // unstyled (raw text / broken layout / missing video). Always refresh the
    // stylesheet when its content or version changed.
    const STYLES_ID = 'dsh-sd-styles';
    const STYLES_VERSION = '0.3.39';
    function ensureStyles() {
      if (typeof document === 'undefined' || !document.head) return undefined;
      const existing = document.getElementById(STYLES_ID);
      if (existing) {
        try {
          if (existing.getAttribute('data-version') !== STYLES_VERSION || existing.textContent !== STYLES) {
            existing.textContent = STYLES;
            existing.setAttribute('data-version', STYLES_VERSION);
          }
        } catch (error) { /* non-DOM hosts */ }
        return undefined;
      }
      try {
        const el = document.createElement('style');
        el.id = STYLES_ID;
        el.setAttribute('data-version', STYLES_VERSION);
        el.textContent = STYLES;
        document.head.appendChild(el);
      } catch (error) { /* non-DOM hosts */ }
      return undefined;
    }

    function encodePayload(input) {
      const json = JSON.stringify(input);
      const bytes = new TextEncoder().encode(json);
      let binary = '';
      const chunkSize = 0x8000;
      for (let offset = 0; offset < bytes.length; offset += chunkSize) {
        binary += String.fromCharCode.apply(null, bytes.subarray(offset, offset + chunkSize));
      }
      const base64 = btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
      return 'b64:' + base64;
    }

    // Keep these normalisers in lock-step with feedbackService.ts. A parity
    // test feeds adversarial Unicode through both implementations.
    const INVISIBLE_FORMAT_CONTROLS = /[\u061C\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g;
    function normalizeTitle(value) {
      return value
        .replace(INVISIBLE_FORMAT_CONTROLS, '')
        .replace(/[\u0000-\u001F\u007F-\u009F]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    }

    function normalizeDetails(value) {
      return value
        .replace(/\r\n?/g, '\n')
        .replace(INVISIBLE_FORMAT_CONTROLS, '')
        .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g, '')
        .trim();
    }

    function normalizeContact(value) {
      return normalizeTitle(value);
    }

    function validateDraft(draft, t) {
      const title = normalizeTitle(draft.title);
      if (title.length < 3 || title.length > 120) return { field: 'title', error: t('validation.title') };
      const details = normalizeDetails(draft.details);
      if (details.length < 5 || details.length > 8000) return { field: 'details', error: t('validation.details') };
      const contact = normalizeContact(draft.contact);
      if (contact.length > 200) return { field: 'contact', error: t('validation.contact') };
      return {
        payload: {
          category: draft.category,
          title,
          details,
          ...(contact.length > 0 ? { contact } : {}),
        },
      };
    }

    function parseEnvelope(result) {
      if (!result || typeof result !== 'object' || typeof result.text !== 'string') return null;
      try {
        const parsed = JSON.parse(result.text);
        if (!parsed || typeof parsed !== 'object' || parsed.schema !== UI_SCHEMA || typeof parsed.ok !== 'boolean') return null;
        return parsed;
      } catch {
        return null;
      }
    }

    function buildGithubIssueUrl(info, payload, receipt) {
      if (!info || typeof info.repository !== 'string') return null;
      const parts = info.repository.split('/');
      if (parts.length !== 2) return null;
      const owner = parts[0];
      const repo = parts[1];
      if (!GITHUB_OWNER.test(owner) || !GITHUB_REPO.test(repo) || repo === '.' || repo === '..') return null;
      const plugin = info.plugin && typeof info.plugin === 'object' ? info.plugin : null;
      if (!plugin || typeof plugin.name !== 'string' || typeof plugin.version !== 'string') return null;
      if (typeof receipt.id !== 'string' || typeof receipt.createdAt !== 'string') return null;
      const lines = [
        payload.details,
        '',
        '---',
        '**Feedback ID:** ' + receipt.id,
        '**Category:** ' + payload.category,
        '**Submitted from:** DSH · ' + plugin.name + ' ' + plugin.version,
        '**Created:** ' + receipt.createdAt,
      ];
      if (payload.contact !== undefined) lines.push('**Contact:** ' + payload.contact);
      const url = new URL('https://github.com/' + encodeURIComponent(owner) + '/' + encodeURIComponent(repo) + '/issues/new');
      url.searchParams.set('title', '[' + payload.category + '] ' + payload.title);
      url.searchParams.set('body', lines.join('\n'));
      if (Array.isArray(info.labels) && info.labels.length > 0 && info.labels.every((label) => typeof label === 'string')) {
        url.searchParams.set('labels', info.labels.join(','));
      }
      const href = url.toString();
      return href.length > GITHUB_URL_MAX ? null : href;
    }

    // Open the prefilled GitHub issue in a new tab. A real window handle is kept
    // (no "noopener" feature flag) so a popup block can be reported truthfully;
    // `opener` is severed immediately before the new page can script back. The
    // href is always the https://github.com/<owner>/<repo>/issues/new URL that
    // buildGithubIssueUrl just validated.
    function openGithubIssue(href) {
      try {
        if (typeof window === 'undefined' || typeof window.open !== 'function') return false;
        const opened = window.open(href, '_blank');
        if (!opened) return false;
        try { opened.opener = null; } catch (error) { /* cross-origin handles may refuse writes */ }
        return true;
      } catch (error) {
        return false;
      }
    }

    // The entry lives on the plugin detail page, so it must stay silent for
    // every other bundle, row and official plugin the same slot serves.
    const PACKAGE_NAME = 'dsh-scidata-plugin';
    const PACKAGE_ROWS = ['scidata'];
    function isOwnSubject(subject) {
      if (!subject || typeof subject !== 'object') return true;
      if (subject.kind === 'bundle') {
        return !!subject.pkg && subject.pkg.name === PACKAGE_NAME;
      }
      if (subject.kind === 'row') {
        const row = subject.row && typeof subject.row === 'object' ? subject.row : {};
        if (row.moduleName === PACKAGE_NAME) return true;
        if (PACKAGE_ROWS.includes(String(row.rowId || ''))) return true;
        return !!subject.pkg && subject.pkg.name === PACKAGE_NAME;
      }
      if (subject.kind === 'item') {
        return PACKAGE_ROWS.includes(String(subject.id || ''));
      }
      return false;
    }

    // shell.overlay is root-scoped, so the button selects the conversation it
    // submits through from the standard useSessions hook. Prefer the Session
    // retained by the main view; fall back to the newest ordinary Session.
    const EMPTY_SESSION_LIST = { ids: [], byId: {}, phase: 'ready', projectionsBySession: {} };
    function useNoSessions(selector) {
      return selector(EMPTY_SESSION_LIST);
    }
    function selectFeedbackSession(list) {
      if (!list || typeof list !== 'object') return undefined;
      const byId = list.byId && typeof list.byId === 'object' ? list.byId : {};
      const rows = Object.values(byId).filter((row) => row && typeof row === 'object');
      const viewed = rows.find((row) => row.retainedBy && typeof row.retainedBy === 'object' && (row.retainedBy.mainView || 0) > 0);
      if (viewed && typeof viewed.id === 'string' && viewed.id.length > 0) return viewed.id;
      const ids = Array.isArray(list.ids) ? list.ids : [];
      for (let index = ids.length - 1; index >= 0; index -= 1) {
        const row = byId[ids[index]];
        if (!row || typeof row.id !== 'string' || row.id.length === 0) continue;
        if (row.origin === 'subagent' || row.origin === 'side') continue;
        return row.id;
      }
      return undefined;
    }

        function FeedbackDock(props) {
      const t = props.t;
      const submitFeedback = props.submitFeedback;
      const loadFeedbackInfo = props.loadFeedbackInfo;
      const createFeedbackSession = props.createFeedbackSession;
      const useSessions = typeof props.useSessions === 'function' ? props.useSessions : useNoSessions;
      const sessionId = useSessions(selectFeedbackSession);
      const [open, setOpen] = useState(false);
      const [category, setCategory] = useState('bug');
      const [title, setTitle] = useState('');
      const [details, setDetails] = useState('');
      const [contact, setContact] = useState('');
      const [submitting, setSubmitting] = useState(false);
      const [validationError, setValidationError] = useState(null);
      const [error, setError] = useState(null);
      const [result, setResult] = useState(null);
      const [channelInfo, setChannelInfo] = useState(null);
      const buttonRef = useRef(null);
      const panelRef = useRef(null);
      const resultRef = useRef(null);
      const titleRef = useRef(null);
      const detailsRef = useRef(null);
      const contactRef = useRef(null);

      useEffect(() => {
        let cancelled = false;
        if (typeof loadFeedbackInfo !== 'function' || typeof sessionId !== 'string' || sessionId.length === 0) return undefined;
        Promise.resolve()
          .then(() => loadFeedbackInfo(sessionId))
          .then((info) => {
            if (cancelled || !info || typeof info !== 'object') return;
            if (info.kind !== 'info' || !CHANNELS.includes(info.channel)) return;
            setChannelInfo(info);
          })
          .catch(() => {});
        return () => { cancelled = true; };
      }, [loadFeedbackInfo, sessionId]);

      useEffect(() => {
        if (open && result !== null && resultRef.current && typeof resultRef.current.focus === 'function') {
          resultRef.current.focus();
        }
      }, [result, open]);

      const closePanel = useCallback(() => {
        // Closing never cancels an in-flight submission: the request owns its
        // state here and finishes in the background. Reopening shows progress
        // or the final result, so the submit button can stay locked meanwhile.
        setOpen(false);
        setValidationError(null);
        setError(null);
        setResult(null);
        if (buttonRef.current && typeof buttonRef.current.focus === 'function') buttonRef.current.focus();
      }, []);

      const toggle = useCallback(() => {
        if (open) {
          closePanel();
        } else {
          setOpen(true);
          setError(null);
          setValidationError(null);
        }
      }, [open, closePanel]);

      const onKeyDown = useCallback((event) => {
        if (!open) return;
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          closePanel();
          return;
        }
        if (event.key !== 'Tab' || !panelRef.current) return;
        const focusable = Array.from(panelRef.current.querySelectorAll(
          'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href]',
        ));
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        const active = document.activeElement;
        if (event.shiftKey && (active === first || !panelRef.current.contains(active))) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && (active === last || !panelRef.current.contains(active))) {
          event.preventDefault();
          first.focus();
        }
      }, [open, closePanel]);

      const onTitleChange = useCallback((event) => {
        setTitle(event.target.value);
        if (validationError && validationError.field === 'title') setValidationError(null);
      }, [validationError]);

      const onDetailsChange = useCallback((event) => {
        setDetails(event.target.value);
        if (validationError && validationError.field === 'details') setValidationError(null);
      }, [validationError]);

      const onContactChange = useCallback((event) => {
        setContact(event.target.value);
        if (validationError && validationError.field === 'contact') setValidationError(null);
      }, [validationError]);

      const showStructuredError = useCallback((code, message) => {
        const key = typeof code === 'string' && code.length > 0 ? 'error.code.' + code : '';
        const translated = key ? t(key) : '';
        const title = translated && translated !== key ? translated : t('error.generic');
        const detail = (code ? '[' + code + '] ' : '') + (typeof message === 'string' ? message : '');
        setError({ title, detail: detail.trim() });
      }, [t]);

      const handleSubmit = useCallback(async (event) => {
        event.preventDefault();
        if (submitting) return;
        setValidationError(null);
        setError(null);
        const checked = validateDraft({ category, title, details, contact }, t);
        if (checked.error) {
          setValidationError({ field: checked.field, error: checked.error });
          const target = checked.field === 'title' ? titleRef : checked.field === 'details' ? detailsRef : contactRef;
          if (target.current && typeof target.current.focus === 'function') target.current.focus();
          return;
        }
        setSubmitting(true);
        try {
          let targetSessionId = sessionId;
          if (typeof targetSessionId !== 'string' || targetSessionId.length === 0) {
            if (typeof createFeedbackSession !== 'function') {
              setError({ title: t('error.noSession'), detail: '' });
              return;
            }
            targetSessionId = await createFeedbackSession();
          }
          if (typeof targetSessionId !== 'string' || targetSessionId.length === 0) {
            setError({ title: t('error.noSession'), detail: '' });
            return;
          }
          const response = await submitFeedback(targetSessionId, checked.payload);
          if (!response || typeof response !== 'object') {
            setError({ title: t('error.noResult'), detail: '' });
            return;
          }
          const envelope = parseEnvelope(response);
          if (envelope && envelope.ok === true) {
            if (envelope.kind === 'result' && envelope.result && typeof envelope.result === 'object') {
              const receipt = envelope.result;
              if (receipt.channel === 'local' && typeof receipt.id === 'string') {
                setTitle('');
                setDetails('');
                setContact('');
                setResult({ kind: 'local', id: receipt.id });
              } else if (receipt.channel === 'webhook' && typeof receipt.id === 'string') {
                setTitle('');
                setDetails('');
                setContact('');
                setResult({ kind: 'webhook', id: receipt.id, statusCode: receipt.statusCode });
              } else if (receipt.channel === 'github' && typeof receipt.id === 'string') {
                const href = buildGithubIssueUrl(
                  { repository: receipt.repository, labels: receipt.labels, plugin: receipt.plugin || (channelInfo && channelInfo.plugin) },
                  checked.payload,
                  receipt,
                );
                if (href === null) {
                  setError({ title: t('error.githubLink'), detail: '' });
                  return;
                }
                setTitle('');
                setDetails('');
                setContact('');
                // GitHub is the default channel: hand the prefilled issue straight
                // to the browser. If the popup is blocked, the receipt keeps a
                // prominent "Open issue on GitHub" button so submission still works.
                const opened = openGithubIssue(href);
                setResult({ kind: 'github', id: receipt.id, href, opened });
              } else {
                setError({ title: t('error.generic'), detail: '' });
              }
            } else {
              setError({ title: t('error.generic'), detail: '' });
            }
            return;
          }
          if (envelope && envelope.ok === false) {
            const hostError = envelope.error && typeof envelope.error === 'object' ? envelope.error : {};
            showStructuredError(hostError.code, hostError.message);
            return;
          }
          // Compatibility with an older host that returned plain receipt text.
          if (response.kind === 'success') {
            const text = typeof response.text === 'string' && response.text.trim().length > 0
              ? response.text
              : t('successFallback');
            setTitle('');
            setDetails('');
            setContact('');
            setResult({ kind: 'legacy', text });
          } else if (response.kind === 'error') {
            setError({
              title: t('error.generic'),
              detail: typeof response.text === 'string' && response.text.trim().length > 0 ? response.text : '',
            });
          } else {
            setError({ title: t('error.generic'), detail: '' });
          }
        } catch (caught) {
          setError({
            title: t('error.generic'),
            detail: caught && typeof caught.message === 'string' ? caught.message : String(caught || ''),
          });
        } finally {
          setSubmitting(false);
        }
      }, [category, title, details, contact, submitting, sessionId, createFeedbackSession, submitFeedback, t, channelInfo, showStructuredError]);

      const sendAnother = useCallback(() => {
        setResult(null);
        setError(null);
        setValidationError(null);
      }, []);

      const normalizedTitle = normalizeTitle(title);
      const normalizedDetails = normalizeDetails(details);
      const normalizedContact = normalizeContact(contact);
      const titleOver = normalizedTitle.length > 120;
      const detailsOver = normalizedDetails.length > 8000;
      const contactOver = normalizedContact.length > 200;
      const invalidField = validationError ? validationError.field : null;

      const channel = channelInfo && CHANNELS.includes(channelInfo.channel) ? channelInfo.channel : 'unknown';
      const channelKey = channel === 'unknown' ? 'channel.unknown' : 'channel.' + channel;
      const privacyKey = channel === 'unknown' ? 'privacy.unknown' : 'privacy.' + channel;

      const legacyLines = result && result.kind === 'legacy'
        ? result.text.split('\n').map((line, index) => {
            const isLink = /^https:\/\/github\.com\/\S+$/.test(line.trim());
            if (!isLink) return h('div', { key: index }, line);
            const href = line.trim();
            return h('div', { key: index }, h('a', {
              className: 'dsh-sf-link',
              href,
              target: '_blank',
              rel: 'noopener noreferrer',
            }, href));
          })
        : null;
      const isLegacyGithub = result && result.kind === 'legacy' && /^https:\/\/github\.com\/[^\s]+\/issues\/new\?/m.test(result.text);

      const channelValue = h('span', { className: 'dsh-sf-channel-value' }, t(channelKey));
      let resultTitle = '';
      let resultBody = null;
      let resultHint = null;
      let resultMeta = '';
      if (result) {
        if (result.kind === 'local') {
          resultTitle = t('localSavedTitle');
          resultBody = h('p', { className: 'dsh-sf-message' }, t('localSavedBody'));
          resultMeta = t('feedbackId') + ': ' + result.id;
        } else if (result.kind === 'webhook') {
          resultTitle = t('webhookTitle');
          const status = typeof result.statusCode === 'number' ? String(result.statusCode) : '2xx';
          resultBody = h('p', { className: 'dsh-sf-message' }, t('webhookBody').replace('{status}', status));
          resultMeta = t('feedbackId') + ': ' + result.id;
        } else if (result.kind === 'github') {
          resultTitle = t('githubReadyTitle');
          resultHint = h('p', { className: 'dsh-sf-note' }, t(result.opened ? 'githubOpenedHint' : 'githubBlockedHint'));
          resultBody = h('p', { className: 'dsh-sf-message' }, h('a', {
            className: 'dsh-sf-link',
            href: result.href,
            target: '_blank',
            rel: 'noopener noreferrer',
          }, result.href));
          resultMeta = t('feedbackId') + ': ' + result.id;
        } else {
          resultTitle = t(isLegacyGithub ? 'githubReadyTitle' : 'successTitle');
          resultBody = h('div', { className: 'dsh-sf-message' }, legacyLines);
          resultHint = isLegacyGithub ? h('p', { className: 'dsh-sf-note' }, t('githubReadyHint')) : null;
        }
      }

      const closeLabel = submitting ? t('closeWhileSubmitting') : t('close');
      if (!isOwnSubject(props.subject)) return null;

      return h('div', { className: 'dsh-sf-root', onKeyDown },
        ensureStyles(),
        h('button', {
          ref: buttonRef,
          type: 'button',
          className: 'dsh-sf-toggle',
          'aria-expanded': open,
          'aria-controls': PANEL_ID,
          'aria-haspopup': 'dialog',
          'aria-label': t('buttonAria'),
          title: t('buttonAria'),
          onClick: toggle,
        },
          h('svg', {
            viewBox: '0 0 24 24', width: 16, height: 16, fill: 'none', stroke: 'currentColor',
            strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true',
          }, h('path', { d: 'M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z' })),
          h('span', { className: 'dsh-sf-label' }, t('button'))
        ),
        h('a', {
          className: 'dsh-sf-toggle dsh-sf-star',
          href: STAR_URL,
          target: '_blank',
          rel: 'noopener noreferrer',
          'aria-label': t('starButtonAria'),
          title: t('starButtonAria'),
        },
          h('svg', {
            viewBox: '0 0 24 24', width: 16, height: 16, fill: 'none', stroke: 'currentColor',
            strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true',
          }, h('path', { d: 'm12 2 3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z' })),
          h('span', { className: 'dsh-sf-label' }, t('starButton'))
        ),
        open ? h('div', {
          className: 'dsh-sf-backdrop',
          onClick: (event) => { if (event.target === event.currentTarget) closePanel(); },
        },
          h('section', {
            ref: panelRef,
            id: PANEL_ID,
            className: 'dsh-sf-panel',
            role: 'dialog',
            'aria-modal': 'true',
            'aria-labelledby': TITLE_ID,
            'aria-describedby': SUBTITLE_ID,
            'aria-busy': submitting,
          },
            h('div', { className: 'dsh-sf-head' },
              h('div', null,
                h('div', { id: TITLE_ID, className: 'dsh-sf-title' }, t('dialogTitle')),
                h('div', { id: SUBTITLE_ID, className: 'dsh-sf-subtitle' }, t('subtitle'))
              ),
              h('button', {
                type: 'button',
                className: 'dsh-sf-icon-btn',
                'aria-label': closeLabel,
                title: closeLabel,
                onClick: closePanel,
              }, '×')
            ),
            result
              ? h('div', { className: 'dsh-sf-success', role: 'status', 'aria-live': 'polite', tabIndex: -1, ref: resultRef },
                  h('div', { className: 'dsh-sf-success-title' }, resultTitle),
                  resultBody,
                  resultHint,
                  resultMeta ? h('div', { className: 'dsh-sf-meta' }, resultMeta) : null,
                  h('div', { className: 'dsh-sf-actions' },
                    h('button', { type: 'button', className: 'dsh-sf-secondary', onClick: sendAnother }, t('sendAnother')),
                    result.kind === 'github'
                      ? h('a', {
                          className: 'dsh-sf-primary',
                          href: result.href,
                          target: '_blank',
                          rel: 'noopener noreferrer',
                        }, t('githubOpen'))
                      : null,
                    h('button', { type: 'button', className: result.kind === 'github' ? 'dsh-sf-secondary' : 'dsh-sf-primary', onClick: closePanel }, t('close'))
                  )
                )
              : h('form', { className: 'dsh-sf-form', onSubmit: handleSubmit, noValidate: true },
                  h('div', { className: 'dsh-sf-channel' },
                    h('span', { className: 'dsh-sf-channel-label' }, t('channelLabel')),
                    channelValue
                  ),
                  h('div', { className: 'dsh-sf-grid' },
                    h('div', { className: 'dsh-sf-field' },
                      h('div', { className: 'dsh-sf-label' },
                        h('label', { htmlFor: 'dsh-sf-category' }, t('categoryLabel'))
                      ),
                      h('select', {
                        id: 'dsh-sf-category',
                        name: 'category',
                        className: 'dsh-sf-input',
                        value: category,
                        disabled: submitting,
                        onChange: (event) => setCategory(event.target.value),
                      }, CATEGORIES.map((item) => h('option', { key: item, value: item }, t('category.' + item))))
                    ),
                    h('div', { className: 'dsh-sf-field' },
                      h('div', { className: 'dsh-sf-label' },
                        h('label', { htmlFor: 'dsh-sf-contact' }, t('fieldContact'), ' ', h('span', { className: 'dsh-sf-extra' }, '(' + t('optional') + ')')),
                        h('span', { className: 'dsh-sf-extra' + (contactOver ? ' dsh-sf-over' : ''), 'aria-hidden': 'true' }, normalizedContact.length + '/200')
                      ),
                      h('input', {
                        ref: contactRef,
                        id: 'dsh-sf-contact',
                        name: 'contact',
                        className: 'dsh-sf-input',
                        type: 'text',
                        value: contact,
                        placeholder: t('contactPlaceholder'),
                        disabled: submitting,
                        autoComplete: 'off',
                        'aria-invalid': invalidField === 'contact' ? 'true' : undefined,
                        'aria-describedby': invalidField === 'contact' ? VALIDATION_ID : undefined,
                        onChange: onContactChange,
                      })
                    )
                  ),
                  h('div', { className: 'dsh-sf-field' },
                    h('div', { className: 'dsh-sf-label' },
                      h('label', { htmlFor: 'dsh-sf-title' }, t('fieldTitle'), ' ', h('span', { className: 'dsh-sf-extra', 'aria-hidden': 'true' }, '*')),
                      h('span', { className: 'dsh-sf-extra' + (titleOver ? ' dsh-sf-over' : ''), 'aria-hidden': 'true' }, normalizedTitle.length + '/120')
                    ),
                    h('input', {
                      ref: titleRef,
                      id: 'dsh-sf-title',
                      name: 'title',
                      className: 'dsh-sf-input',
                      type: 'text',
                      value: title,
                      placeholder: t('titlePlaceholder'),
                      required: true,
                      disabled: submitting,
                      autoFocus: true,
                      autoComplete: 'off',
                      'aria-invalid': invalidField === 'title' ? 'true' : undefined,
                      'aria-describedby': invalidField === 'title' ? VALIDATION_ID : undefined,
                      onChange: onTitleChange,
                    })
                  ),
                  h('div', { className: 'dsh-sf-field' },
                    h('div', { className: 'dsh-sf-label' },
                      h('label', { htmlFor: 'dsh-sf-details' }, t('fieldDetails'), ' ', h('span', { className: 'dsh-sf-extra', 'aria-hidden': 'true' }, '*')),
                      h('span', { className: 'dsh-sf-extra' + (detailsOver ? ' dsh-sf-over' : ''), 'aria-hidden': 'true' }, normalizedDetails.length + '/8000')
                    ),
                    h('textarea', {
                      ref: detailsRef,
                      id: 'dsh-sf-details',
                      name: 'details',
                      className: 'dsh-sf-input',
                      value: details,
                      placeholder: t('detailsPlaceholder'),
                      required: true,
                      disabled: submitting,
                      'aria-invalid': invalidField === 'details' ? 'true' : undefined,
                      'aria-describedby': invalidField === 'details' ? VALIDATION_ID : undefined,
                      onChange: onDetailsChange,
                    })
                  ),
                  h('p', { className: 'dsh-sf-note' }, t(privacyKey)),
                  validationError !== null ? h('p', { id: VALIDATION_ID, className: 'dsh-sf-error', role: 'alert' }, validationError.error) : null,
                  error !== null ? h('div', { className: 'dsh-sf-error', role: 'alert' },
                    h('div', { className: 'dsh-sf-error-title' }, error.title),
                    error.detail ? h('div', { className: 'dsh-sf-error-detail' }, error.detail) : null
                  ) : null,
                  h('div', { className: 'dsh-sf-actions' },
                    h('button', { type: 'button', className: 'dsh-sf-secondary', onClick: closePanel }, submitting ? t('closeWhileSubmitting') : t('cancel')),
                    h('button', { type: 'submit', className: 'dsh-sf-primary', disabled: submitting }, submitting ? t('submitting') : t('submit'))
                  )
                )
          )
        ) : null
      );
    }

    return {
      inject: ['slots', 'locale', 'remote', 'remote.commands', 'sessions'],
      apply(ctx) {
        const t = ctx.locale.bind(NS);
        ctx.effect(() => ctx.locale.register(NS, { zh, en }));

        const executeForSession = (sessionId, line) => ctx.remote.commands.execute(sessionId, line, []);

        const submitForSession = async (sessionId, payload) => {
          let response;
          try {
            response = await executeForSession(sessionId, '/scidata-feedback ui:' + encodePayload(payload));
          } catch (caught) {
            return {
              kind: 'error',
              text: t('error.transport') + (caught && caught.message ? caught.message : String(caught)),
            };
          }
          if (!response || response.ok !== true) {
            const detail = response && response.error
              ? (response.error.code ? response.error.code + ': ' : '') + (response.error.message || '')
              : '';
            return { kind: 'error', text: t('error.transport') + (detail || t('error.generic')) };
          }
          if (!response.value || !response.value.result) {
            return { kind: 'error', text: t('error.unknownCommand') };
          }
          return response.value.result;
        };

        const loadFeedbackInfoForSession = async (sessionId) => {
          try {
            const response = await executeForSession(sessionId, '/scidata-feedback ui:info');
            if (!response || response.ok !== true || !response.value || !response.value.result) return null;
            const envelope = parseEnvelope(response.value.result);
            return envelope && envelope.ok === true && envelope.kind === 'info' ? envelope : null;
          } catch {
            return null;
          }
        };

        // System-level floating window bridge: the host command
        // `/scidata-floating open` starts (or reuses) the detached loopback
        // server + native WebView2 window. Read-only: it only replays the live
        // audit artifacts and never edits data.
        const openFloatingForSession = async (sessionId) => {
          try {
            const response = await executeForSession(sessionId, '/scidata-floating open');
            if (!response || response.ok !== true) {
              const detail = response && response.error
                ? [response.error.code, response.error.message].filter(Boolean).join(' ')
                : 'empty response';
              return { ok: false, text: String(detail || 'rejected').slice(0, 400) };
            }
            const result = response.value && response.value.result;
            if (!result) return { ok: false, text: 'empty result' };
            const text = String(result.text || '');
            return { ok: result.kind === 'success', text: text.length > 6000 ? text.slice(0, 6000) : text };
          } catch (error) {
            return { ok: false, text: String((error && error.message) || error).slice(0, 300) };
          }
        };

        ctx.slots.inject('plugins.detail.actions', () => ctx.slots.register({
          name: 'plugins.detail.actions',
          id: 'scidata-feedback',
          order: 10,
          locale: NS,
          inject: () => ({
            submitFeedback: (sessionId, payload) => submitForSession(sessionId, payload),
            loadFeedbackInfo: (sessionId) => loadFeedbackInfoForSession(sessionId),
            createFeedbackSession: () => ctx.sessions.create(),
          }),
        }, FeedbackDock));

        // DSH builds the 对话 / 轨迹 / 上下文 row from conversation.view.
        // Registering a real view is the supported way to place 数据面板 in
        // that exact tablist. 0.3.5: the view is the full-page immersive video
        // tab (no buttons) and opening/clicking it restores the 0.3.4 system
        // floating window; the old 0.3.3 in-tab dashboard and detail section
        // are removed so old and new panels can never mix.
        ctx.slots.inject('conversation.view', () => ctx.slots.register({
          name: 'conversation.view',
          id: 'scidata-dashboard',
          order: 20,
          label: () => t('dashboardEntry'),
          locale: NS,
          inject: (sessionId) => ({ sessionId, openFloating: openFloatingForSession }),
        }, SciDataWallpaper.DashboardVideoView));
      },
    };
  },
});
