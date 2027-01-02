/**
 * 0.3.39 media/cache settings vocabulary, validation, persistence and
 * effective-config resolution. Pure media layer (no cleaning/audit/UI imports).
 *
 * The settings file lives under the DSH plugin state dir, outside the npm
 * package, and only stores lightweight configuration — never cache sizes.
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { CodedError, MEDIA_ERROR_CODES, type MediaErrorCode } from '../../core/errors.ts'
import type { MediaMirrorMode, MediaRuntimeSettings } from './contract.ts'
import {
  DEFAULT_DOWNLOAD_CONCURRENCY,
  normalizeMirrorBaseUrls,
  mirrorBaseUrlsFromEnv,
} from './config.ts'

export const MEDIA_SETTINGS_SCHEMA = 'scidata-media-settings/v1'
export const MEDIA_CONCURRENCY_MIN = 1
export const MEDIA_CONCURRENCY_MAX = 16
export const MEDIA_RATE_LIMIT_MAX_KBPS = 102_400
export const MEDIA_MIRROR_MAX_BASES = 16

export interface MediaSettings extends MediaRuntimeSettings {
  readonly schema: typeof MEDIA_SETTINGS_SCHEMA
  readonly updatedAt: string
}

export interface MediaSettingsPatch {
  readonly backgroundPaused?: boolean
  readonly concurrency?: number
  readonly rateLimitKBps?: number
  readonly mirrorMode?: MediaMirrorMode
  readonly mirrorBases?: readonly string[]
}

export class MediaSettingsError extends CodedError<MediaErrorCode> {
  readonly status: number

  constructor(message: string, code: MediaErrorCode = MEDIA_ERROR_CODES.INVALID_SETTINGS, status = 400) {
    super(code, message, { statusCode: status })
    this.name = 'MediaSettingsError'
    this.status = status
  }
}

function invalid(message: string): never {
  throw new MediaSettingsError(message, MEDIA_ERROR_CODES.INVALID_SETTINGS, 400)
}

export function createDefaultMediaSettings(updatedAt = ''): MediaSettings {
  return {
    schema: MEDIA_SETTINGS_SCHEMA,
    backgroundPaused: false,
    concurrency: DEFAULT_DOWNLOAD_CONCURRENCY,
    rateLimitKBps: 0,
    mirrorMode: 'supplement',
    mirrorBases: [],
    updatedAt,
  }
}

function validateMirrorBase(raw: unknown, index: number): string {
  if (typeof raw !== 'string') invalid(`镜像源第 ${index + 1} 项必须是字符串`)
  const value = raw.trim()
  if (!value) return ''
  if (value.length > 2048) invalid(`镜像源第 ${index + 1} 项过长`)
  if (/\s/.test(value)) invalid(`镜像源第 ${index + 1} 项不能包含空白字符`)
  if (!/^https?:\/\//i.test(value)) invalid(`镜像源第 ${index + 1} 项必须以 http:// 或 https:// 开头`)
  try {
    const probe = value.replace(/\{name\}/g, 'clip.mp4')
    const parsed = new URL(probe)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') invalid(`镜像源第 ${index + 1} 项协议不受支持`)
    if (parsed.username || parsed.password) invalid(`镜像源第 ${index + 1} 项不能包含账号或密码`)
    if (parsed.hash) invalid(`镜像源第 ${index + 1} 项不能包含 # 片段`)
  } catch (error) {
    if (error instanceof MediaSettingsError) throw error
    invalid(`镜像源第 ${index + 1} 项不是有效 URL`)
  }
  return value
}

/** Strictly validate a partial settings payload (HTTP POST body / tests). */
export function parseMediaSettingsPatch(value: unknown): MediaSettingsPatch {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid('设置请求体必须是 JSON 对象')
  const rec = value as Record<string, unknown>
  const allowed = new Set(['backgroundPaused', 'concurrency', 'rateLimitKBps', 'mirrorMode', 'mirrorBases'])
  for (const key of Object.keys(rec)) {
    if (!allowed.has(key)) invalid(`未知设置项：${key}`)
  }
  const patch: {
    backgroundPaused?: boolean
    concurrency?: number
    rateLimitKBps?: number
    mirrorMode?: MediaMirrorMode
    mirrorBases?: string[]
  } = {}
  if (rec.backgroundPaused !== undefined) {
    if (typeof rec.backgroundPaused !== 'boolean') invalid('backgroundPaused 必须是布尔值')
    patch.backgroundPaused = rec.backgroundPaused
  }
  if (rec.concurrency !== undefined) {
    const n = rec.concurrency
    if (typeof n !== 'number' || !Number.isFinite(n) || !Number.isInteger(n)) invalid('并发数必须是整数')
    if (n < MEDIA_CONCURRENCY_MIN || n > MEDIA_CONCURRENCY_MAX) {
      invalid(`并发数必须在 ${MEDIA_CONCURRENCY_MIN}–${MEDIA_CONCURRENCY_MAX} 之间`)
    }
    patch.concurrency = n
  }
  if (rec.rateLimitKBps !== undefined) {
    const n = rec.rateLimitKBps
    if (typeof n !== 'number' || !Number.isFinite(n)) invalid('限速必须是数字')
    const rounded = Math.round(n)
    if (rounded < 0 || rounded > MEDIA_RATE_LIMIT_MAX_KBPS) {
      invalid(`限速必须在 0–${MEDIA_RATE_LIMIT_MAX_KBPS} KiB/s 之间（0 表示不限速）`)
    }
    patch.rateLimitKBps = rounded
  }
  if (rec.mirrorMode !== undefined) {
    if (rec.mirrorMode !== 'supplement' && rec.mirrorMode !== 'replace') invalid('mirrorMode 只能是 supplement 或 replace')
    patch.mirrorMode = rec.mirrorMode
  }
  if (rec.mirrorBases !== undefined) {
    if (!Array.isArray(rec.mirrorBases)) invalid('mirrorBases 必须是字符串数组')
    if (rec.mirrorBases.length > MEDIA_MIRROR_MAX_BASES) invalid(`镜像源最多 ${MEDIA_MIRROR_MAX_BASES} 个`)
    const checked: string[] = []
    for (let i = 0; i < rec.mirrorBases.length; i += 1) {
      const normalized = validateMirrorBase(rec.mirrorBases[i], i)
      if (normalized) checked.push(normalized)
    }
    patch.mirrorBases = normalizeMirrorBaseUrls(checked)
  }
  return patch
}

export function applyMediaSettingsPatch(
  base: MediaSettings,
  patch: MediaSettingsPatch,
  updatedAt: string,
): MediaSettings {
  return {
    schema: MEDIA_SETTINGS_SCHEMA,
    backgroundPaused: patch.backgroundPaused ?? base.backgroundPaused,
    concurrency: patch.concurrency ?? base.concurrency,
    rateLimitKBps: patch.rateLimitKBps ?? base.rateLimitKBps,
    mirrorMode: patch.mirrorMode ?? base.mirrorMode,
    mirrorBases: patch.mirrorBases ? [...patch.mirrorBases] : [...base.mirrorBases],
    updatedAt,
  }
}

/** Tolerant loader for persisted settings: invalid/missing fields fall back to defaults. */
export function normalizeStoredMediaSettings(value: unknown, fallbackUpdatedAt = ''): MediaSettings {
  const base = createDefaultMediaSettings(fallbackUpdatedAt)
  if (!value || typeof value !== 'object' || Array.isArray(value)) return base
  const rec = value as Record<string, unknown>
  let out = base
  for (const key of ['backgroundPaused', 'concurrency', 'rateLimitKBps', 'mirrorMode', 'mirrorBases'] as const) {
    if (rec[key] === undefined) continue
    try {
      out = applyMediaSettingsPatch(out, parseMediaSettingsPatch({ [key]: rec[key] }), fallbackUpdatedAt)
    } catch { /* keep default for this field */ }
  }
  if (typeof rec.updatedAt === 'string' && rec.updatedAt.trim()) out = { ...out, updatedAt: rec.updatedAt }
  return out
}

export function mediaRuntimeSettings(settings: MediaSettings): MediaRuntimeSettings {
  return {
    backgroundPaused: settings.backgroundPaused,
    concurrency: settings.concurrency,
    rateLimitKBps: settings.rateLimitKBps,
    mirrorMode: settings.mirrorMode,
    mirrorBases: [...settings.mirrorBases],
  }
}

export interface MediaSettingsStoreOptions {
  readonly env?: NodeJS.ProcessEnv
  readonly now?: () => Date
}

/**
 * File-backed settings store with atomic writes and serialized updates.
 * Passing `filePath: null` keeps settings in memory (useful for tests).
 */
export class MediaSettingsStore {
  readonly filePath: string | null
  private readonly env: NodeJS.ProcessEnv
  private readonly now: () => Date
  private current: MediaSettings | null = null
  private loadPromise: Promise<MediaSettings> | null = null
  private writeChain: Promise<void> = Promise.resolve()

  constructor(filePath: string | null, options: MediaSettingsStoreOptions = {}) {
    this.filePath = filePath
    this.env = options.env ?? process.env
    this.now = options.now ?? (() => new Date())
  }

  /** Effective settings = persisted settings + env mirror bases (env bases appended). */
  get settings(): MediaSettings {
    return this.effective(this.current ?? createDefaultMediaSettings())
  }

  private effective(stored: MediaSettings): MediaSettings {
    const envBases = mirrorBaseUrlsFromEnv(this.env)
    if (envBases.length === 0) return stored
    return { ...stored, mirrorBases: normalizeMirrorBaseUrls([...stored.mirrorBases, ...envBases]) }
  }

  async load(): Promise<MediaSettings> {
    if (this.current) return this.settings
    if (!this.loadPromise) {
      this.loadPromise = (async () => {
        let stored = createDefaultMediaSettings(this.now().toISOString())
        if (this.filePath) {
          try {
            const raw = await readFile(this.filePath, 'utf8')
            const parsed: unknown = JSON.parse(raw.replace(/^\uFEFF/, ''))
            stored = normalizeStoredMediaSettings(parsed, stored.updatedAt)
          } catch { /* missing/corrupt file: defaults */ }
        }
        this.current = stored
        return this.settings
      })()
    }
    return await this.loadPromise
  }

  async update(rawPatch: unknown): Promise<MediaSettings> {
    const patch = parseMediaSettingsPatch(rawPatch)
    await this.load()
    let result: MediaSettings | null = null
    const task = this.writeChain.then(async () => {
      const base = this.current ?? createDefaultMediaSettings()
      const stored = applyMediaSettingsPatch(base, patch, this.now().toISOString())
      await this.persist(stored)
      this.current = stored
      result = this.effective(stored)
    })
    this.writeChain = task.catch(() => {})
    await task
    return result ?? this.settings
  }

  private async persist(settings: MediaSettings): Promise<void> {
    if (!this.filePath) return
    await mkdir(dirname(this.filePath), { recursive: true })
    const temp = `${this.filePath}.${process.pid}.${Date.now()}.tmp`
    await writeFile(temp, `${JSON.stringify(settings, null, 2)}\n`, 'utf8')
    await rename(temp, this.filePath)
  }
}
