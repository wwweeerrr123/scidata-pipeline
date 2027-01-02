/**
 * 0.3.39 media/cache application service.
 *
 * Single integration seam between the loopback server and the standalone
 * media resource layer: loads persisted settings, constructs the layer with
 * effective config, applies live updates, clears only managed cache artifacts,
 * and owns the layer lifecycle. It imports nothing from cleaning/audit/UI.
 */
import { join } from 'node:path'
import { AsyncLifecycleScope } from '../../core/lifecycle.ts'
import { MEDIA_ERROR_CODES } from '../../core/errors.ts'
import type {
  MediaEntry,
  MediaLayer,
  MediaLayerOptions,
  MediaManifest,
  MediaRuntimeSettings,
  MediaStatus,
} from './contract.ts'
import { createMediaLayer, loadMediaManifestFile } from './cache.ts'
import {
  MEDIA_SETTINGS_SCHEMA,
  MediaSettingsError,
  MediaSettingsStore,
  mediaRuntimeSettings,
  type MediaSettings,
} from './settings.ts'

export interface MediaServiceOptions {
  readonly stateDir: string
  readonly cacheDir?: string | null
  readonly manifestPath?: string | null
  /** Optional preloaded manifest (tests/back-compat); wins over manifestPath. */
  readonly manifest?: MediaManifest | null
  readonly mediaFile?: string | null
  readonly settingsFile?: string | null
  readonly env?: NodeJS.ProcessEnv
  readonly now?: () => Date
  readonly layerOptions?: Omit<MediaLayerOptions, 'cacheDir' | 'manifest' | 'mediaFile' | 'downloadConcurrency' | 'mirrorBaseUrls' | 'mirrorMode' | 'rateLimitKBps' | 'backgroundPaused'>
}

export interface MediaSettingsView {
  readonly schema: typeof MEDIA_SETTINGS_SCHEMA
  readonly managed: boolean
  readonly settings: MediaSettings
  readonly status: MediaStatus
}

export interface MediaSettingsUpdateResult {
  readonly settings: MediaSettings
  readonly status: MediaStatus
}

export class MediaService {
  private readonly mediaLayer: MediaLayer
  private readonly settingsStore: MediaSettingsStore
  private readonly scope = new AsyncLifecycleScope()
  private closed = false

  private constructor(layer: MediaLayer, store: MediaSettingsStore) {
    this.mediaLayer = layer
    this.settingsStore = store
    this.scope.add('media-layer', async () => { await this.mediaLayer.close() })
  }

  static async create(options: MediaServiceOptions): Promise<MediaService> {
    const settingsFile = options.settingsFile ?? join(options.stateDir, 'media-settings.json')
    const store = new MediaSettingsStore(settingsFile, {
      env: options.env,
      now: options.now,
    })
    const settings = await store.load()
    const manifest = options.manifest !== undefined
      ? options.manifest
      : options.manifestPath
        ? await loadMediaManifestFile(options.manifestPath)
        : null
    const layer = createMediaLayer({
      ...(options.layerOptions ?? {}),
      cacheDir: options.cacheDir ?? null,
      manifest,
      mediaFile: options.mediaFile ?? null,
      downloadConcurrency: settings.concurrency,
      mirrorBaseUrls: settings.mirrorBases,
      mirrorMode: settings.mirrorMode,
      rateLimitKBps: settings.rateLimitKBps,
      backgroundPaused: settings.backgroundPaused,
    })
    return new MediaService(layer, store)
  }

  get layer(): MediaLayer {
    return this.mediaLayer
  }

  get managed(): boolean {
    return this.mediaLayer.managed
  }

  get cacheDir(): string | null {
    return this.mediaLayer.cacheDir
  }

  get settings(): MediaSettings {
    return this.settingsStore.settings
  }

  get runtimeSettings(): MediaRuntimeSettings {
    return mediaRuntimeSettings(this.settings)
  }

  async status(): Promise<MediaStatus> {
    return await this.mediaLayer.status()
  }

  async list(): Promise<MediaEntry[]> {
    return await this.mediaLayer.list()
  }

  async playable(): Promise<MediaEntry[]> {
    return await this.mediaLayer.playable()
  }

  async resolve(name: string): Promise<MediaEntry | null> {
    return await this.mediaLayer.resolve(name)
  }

  async resolvePlayable(name: string): Promise<MediaEntry | null> {
    return await this.mediaLayer.resolvePlayable(name)
  }

  streamRange(name: string, start: number, end: number, signal?: AbortSignal): AsyncGenerator<Buffer, void, void> {
    return this.mediaLayer.streamRange(name, start, end, signal)
  }

  start(): void {
    this.mediaLayer.start()
  }

  async ensure(): Promise<MediaStatus> {
    return await this.mediaLayer.ensure()
  }

  async retry(): Promise<MediaStatus> {
    return await this.mediaLayer.retry()
  }

  async settingsView(): Promise<MediaSettingsView> {
    return {
      schema: MEDIA_SETTINGS_SCHEMA,
      managed: this.mediaLayer.managed,
      settings: this.settings,
      status: await this.mediaLayer.status(),
    }
  }

  /** Validate + persist settings, then apply them live to the running layer. */
  async updateSettings(rawPatch: unknown): Promise<MediaSettingsUpdateResult> {
    this.requireManaged()
    const settings = await this.settingsStore.update(rawPatch)
    const runtime = mediaRuntimeSettings(settings)
    this.mediaLayer.applySettings(runtime)
    return { settings, status: await this.mediaLayer.status() }
  }

  /** Pause or resume background downloading (persisted through the settings store). */
  async setBackgroundPaused(paused: boolean): Promise<MediaSettingsUpdateResult> {
    return await this.updateSettings({ backgroundPaused: paused })
  }

  /** Clear managed cache artifacts only; settings and raw inputs are untouched. */
  async clearCache(): Promise<MediaSettingsUpdateResult> {
    this.requireManaged()
    const status = await this.mediaLayer.clearCache()
    return { settings: this.settings, status }
  }

  private requireManaged(): void {
    if (!this.mediaLayer.managed || this.mediaLayer.settingsCapable === false) {
      throw new MediaSettingsError(
        '当前为本地目录媒体模式，不支持缓存设置与清理',
        MEDIA_ERROR_CODES.SETTINGS_UNSUPPORTED,
        409,
      )
    }
  }

  async close(): Promise<void> {
    if (this.closed) return
    this.closed = true
    await this.scope.dispose()
  }
}
