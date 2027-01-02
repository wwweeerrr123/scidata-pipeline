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