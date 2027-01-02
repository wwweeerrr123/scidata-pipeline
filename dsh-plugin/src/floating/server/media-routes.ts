/**
 * Loopback media routing for `/media/<name>.mp4` and the `/api/media*` family.
 *
 * Kept independent from cleaning rules and panel UI. 0.3.39 routes settings
 * and cache management through `MediaService` so the HTTP layer never touches
 * download internals. HTTP Range / streaming `.partial` reads (0.3.32) keep
 * their exact headers and status codes.
 */
import { createReadStream, type ReadStream } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { MEDIA_ERROR_CODES } from '../../core/errors.ts'
import {
  MEDIA_NAME_RE,
  MediaSettingsError,
  type MediaEntry,
  type MediaService,
} from '../media/index.ts'
import { readBody, sendJson } from './http.ts'

export interface MediaRouteContext {
  readonly mediaService: MediaService
  readonly activeMediaStreams: Set<ReadStream>
  readonly pluginVersion?: string
}

/** Playlist for `/api/media`; managed mode returns verified clips plus the primary clip while it is streaming. */
export async function listPlayableForApi(mediaService: MediaService): Promise<MediaEntry[]> {
  return await mediaService.playable()
}

/**
 * 0.3.32: Resolve `/media/<name>.mp4` against the playable whitelist (verified
 * cache entries plus the primary `.partial` clip while downloading). The
 * legacy `/media/dashboard.mp4` alias points at the first playable video.
 */
export async function resolveMediaRequest(mediaService: MediaService, requested: string): Promise<MediaEntry | null> {
  if (!MEDIA_NAME_RE.test(requested)) return null
  if (requested === 'dashboard.mp4') {
    const list = await mediaService.playable()
    return list[0] ?? null
  }
  return await mediaService.resolvePlayable(requested)
}

export function parseMediaRange(rangeHeader: string, size: number): { start: number; end: number; partial: boolean } | null {
  if (!rangeHeader) return { start: 0, end: size - 1, partial: false }
  const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim())
  if (!match || (match[1] === '' && match[2] === '')) return null
  let start = 0
  let end = size - 1
  if (match[1] === '') {
    const suffix = Number(match[2])
    if (!Number.isFinite(suffix) || suffix <= 0) return null
    start = Math.max(0, size - Math.trunc(suffix))
  } else {
    start = Number(match[1])
    end = match[2] === '' ? size - 1 : Number(match[2])
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start > end || start >= size) return null
  return { start: Math.trunc(start), end: Math.min(size - 1, Math.trunc(end)), partial: true }
}

const MEDIA_API_HEADERS = {
  'access-control-allow-origin': '*',
  'cross-origin-resource-policy': 'cross-origin',
} as const

async function readMediaJsonObject(req: IncomingMessage): Promise<Record<string, unknown>> {
  const raw = await readBody(req)
  let parsed: unknown
  try {
    parsed = raw.trim() ? JSON.parse(raw) : {}
  } catch {
    throw new MediaSettingsError('请求体不是有效 JSON', MEDIA_ERROR_CODES.INVALID_SETTINGS, 400)
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new MediaSettingsError('设置请求体必须是 JSON 对象', MEDIA_ERROR_CODES.INVALID_SETTINGS, 400)
  }
  return parsed as Record<string, unknown>
}

function sendMediaJson(res: ServerResponse, statusCode: number, payload: unknown): void {
  sendJson(res, statusCode, payload, MEDIA_API_HEADERS)
}

/**
 * Serve one video for the DSH data-panel tab. Supports byte ranges
 * (Chromium seeks/loops via Range), HEAD and CORS so the DSH page on another
 * loopback origin can use it as a plain <video src>. Read-only: verified
 * clips come from `<stateDir>/media`; while the primary clip is still
 * downloading its growing `.partial` file is streamed in place (0.3.32),
 * waiting for bytes at the requested offset instead of making Chromium wait
 * for all 15 clips. Every byte is still SHA-256 verified before promotion.
 */
export async function serveMediaFile(
  context: MediaRouteContext,
  media: MediaEntry,
  req: IncomingMessage,
  res: ServerResponse,
  headOnly: boolean,
): Promise<void> {
  const { mediaService, activeMediaStreams } = context
  const streaming = media.streaming === true
  const mediaHeaders = {
    'content-type': 'video/mp4',
    'accept-ranges': 'bytes',
    'cache-control': streaming ? 'no-store' : 'public, max-age=3600',
    'access-control-allow-origin': '*',
    'access-control-expose-headers': 'content-range, accept-ranges, content-length',
    'cross-origin-resource-policy': 'cross-origin',
  }
  const size = media.bytes
  if (size <= 0) {
    sendJson(res, 404, { ok: false, error: 'media unavailable' })
    return
  }
  const range = typeof req.headers.range === 'string' ? req.headers.range.trim() : ''
  const parsed = parseMediaRange(range, size)
  if (!parsed) {
    res.writeHead(416, { ...mediaHeaders, 'content-range': `bytes */${size}` })
    res.end()
    return
  }
  const { start, end, partial } = parsed
  const length = end - start + 1
  res.writeHead(partial ? 206 : 200, {
    ...mediaHeaders,
    'content-length': String(length),
    ...(partial ? { 'content-range': `bytes ${start}-${end}/${size}` } : {}),
  })
  if (headOnly) { res.end(); return }
  if (streaming) {
    const controller = new AbortController()
    let closed = false
    const onClose = (): void => { closed = true; controller.abort() }
    res.on('close', onClose)
    res.on('error', onClose)
    req.on('aborted', onClose)
    try {
      for await (const chunk of mediaService.streamRange(media.name, start, end, controller.signal)) {
        if (closed || res.destroyed) break
        if (!res.write(chunk)) {
          await new Promise<void>((resolve) => {
            const done = (): void => { res.off('drain', done); res.off('close', done); resolve() }
            res.once('drain', done)
            res.once('close', done)
          })
        }
      }
      if (!closed && !res.writableEnded) res.end()
    } catch {
      if (!res.writableEnded) {
        try { res.destroy() } catch { /* socket gone */ }
      }
    } finally {
      res.off('close', onClose)
      res.off('error', onClose)
      req.off('aborted', onClose)
    }
    return
  }
  await new Promise<void>((resolve) => {
    let settled = false
    const finish = (): void => {
      if (settled) return
      settled = true
      res.off('close', abort)
      res.off('error', abort)
      req.off('aborted', abort)
      resolve()
    }
    const stream = createReadStream(media.path, { start, end })
    const cleanup = (): void => { activeMediaStreams.delete(stream) }
    const abort = (): void => {
      cleanup()
      try { stream.destroy() } catch { /* already closed */ }
      finish()
    }
    activeMediaStreams.add(stream)
    stream.on('close', cleanup)
    stream.on('error', () => {
      cleanup()
      try { res.destroy() } catch { /* socket gone */ }
      finish()
    })
    stream.on('end', () => {
      cleanup()
      finish()
    })
    res.on('close', abort)
    res.on('error', abort)
    req.on('aborted', abort)
    stream.pipe(res)
  })
}

/**
 * 0.3.39: complete media HTTP router. Returns true when the request was
 * handled; the server calls its generic error handler for thrown CodedError.
 */
export async function handleMediaRoutes(
  context: MediaRouteContext,
  method: string,
  path: string,
  _url: URL,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<boolean> {
  const { mediaService } = context
  if ((method === 'GET' || method === 'HEAD') && path.startsWith('/media/')) {
    let requested = ''
    try { requested = decodeURIComponent(path.slice('/media/'.length)) } catch { requested = '' }
    if (!MEDIA_NAME_RE.test(requested)) {
      sendJson(res, 404, { ok: false, error: 'media unavailable' })
      return true
    }
    const media = await resolveMediaRequest(mediaService, requested)
    if (!media) {
      sendJson(res, 404, { ok: false, error: 'media unavailable' })
      return true
    }
    await serveMediaFile(context, media, req, res, method === 'HEAD')
    return true
  }
  if (method === 'GET' && path === '/api/media') {
    // 0.3.32: first open triggers the primary-first download; verified clips
    // and the streaming primary clip are returned immediately. An offline or
    // paused state is never auto-started by status polling.
    let status = await mediaService.status()
    if (!status.ready && status.phase === 'idle') {
      mediaService.start()
      status = await mediaService.status()
    }
    const list = await listPlayableForApi(mediaService)
    status = await mediaService.status()
    sendMediaJson(res, 200, {
      ok: true,
      version: context.pluginVersion ?? status.version,
      count: list.length,
      media: list.map((item) => ({
        name: item.name,
        url: `/media/${encodeURIComponent(item.name)}`,
        bytes: item.bytes,
        streaming: item.streaming === true,
      })),
      status: { ok: true, ...status },
    })
    return true
  }
  if (method === 'GET' && path === '/api/media/status') {
    let status = await mediaService.status()
    if (!status.ready && status.phase === 'idle') {
      mediaService.start()
      status = await mediaService.status()
    }
    sendMediaJson(res, 200, { ok: true, ...status })
    return true
  }
  if (method === 'POST' && path === '/api/media/retry') {
    const status = await mediaService.retry()
    sendMediaJson(res, 200, { ok: true, ...status })
    return true
  }
  if (method === 'GET' && path === '/api/media/settings') {
    const view = await mediaService.settingsView()
    sendMediaJson(res, 200, { ok: true, ...view })
    return true
  }
  if (method === 'POST' && path === '/api/media/settings') {
    const body = await readMediaJsonObject(req)
    const result = await mediaService.updateSettings(body)
    sendMediaJson(res, 200, {
      ok: true,
      schema: 'scidata-media-settings/v1',
      managed: mediaService.managed,
      settings: result.settings,
      status: result.status,
    })
    return true
  }
  if (method === 'POST' && path === '/api/media/cache/clear') {
    const result = await mediaService.clearCache()
    sendMediaJson(res, 200, {
      ok: true,
      schema: 'scidata-media-settings/v1',
      managed: mediaService.managed,
      settings: result.settings,
      status: result.status,
    })
    return true
  }
  return false
}
