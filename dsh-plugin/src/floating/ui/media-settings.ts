/**
 * 0.3.39 pure UI view-model helpers for the "媒体与缓存" settings dialog.
 *
 * No DOM access and no media-layer/server imports: only plain data in/out so
 * the dialog stays decoupled from the wallpaper/video layer and downloader.
 * All user-facing status text uses cached counts/state only — never file
 * sizes, total bytes or memory numbers.
 */
import type { AnyRec } from './types.ts'

export interface MediaSettingsUiSettings {
  readonly schema?: string
  readonly backgroundPaused: boolean
  readonly concurrency: number
  readonly rateLimitKBps: number
  readonly mirrorMode: 'supplement' | 'replace'
  readonly mirrorBases: readonly string[]
  readonly updatedAt?: string
}

export interface MediaSettingsUiStatus {
  readonly phase?: string
  readonly ready?: boolean
  readonly readyCount?: number
  readonly totalCount?: number
  readonly paused?: boolean
  readonly pendingCount?: number
  readonly retrying?: boolean
  readonly error?: string | null
}

export interface MediaSettingsStatusView {
  readonly statusLabel: string
  readonly cachedText: string
  readonly toggleLabel: string
  readonly phaseLabel: string
  readonly showRetry: boolean
  readonly retryLabel: string
  readonly clearDisabled: boolean
  readonly rateLimitText: string
}

export interface MediaSettingsDialogModel extends MediaSettingsStatusView {
  readonly managed: boolean
  readonly settings: MediaSettingsUiSettings
  readonly mirrorModeHint: string
  readonly mirrorText: string
}

export const MEDIA_MIRROR_MODE_OPTIONS = [
  {
    value: 'supplement' as const,
    label: '补充默认源（默认源优先，镜像回退）',
    hint: '默认 GitHub 资源优先，失败时按顺序回退到下方镜像源。',
  },
  {
    value: 'replace' as const,
    label: '替代默认源（镜像优先，失败回退默认源）',
    hint: '下方镜像源优先请求，全部失败后自动回退默认资源，不会卡死或停掉其他视频。',
  },
]

export function parseMirrorLines(text: unknown): string[] {
  if (typeof text !== 'string') return []
  const out: string[] = []
  for (const line of text.split(/\r?\n/)) {
    const value = line.trim()
    if (!value || out.includes(value)) continue
    out.push(value)
  }
  return out
}

export function formatMirrorLines(bases: readonly string[] | null | undefined): string {
  return (bases ?? []).filter((value) => typeof value === 'string' && value.trim() !== '').join('\n')
}

export function mediaMirrorModeHint(mode: string): string {
  return (MEDIA_MIRROR_MODE_OPTIONS.find((item) => item.value === mode) ?? MEDIA_MIRROR_MODE_OPTIONS[0]).hint
}

function countOf(value: unknown): number {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0
}

/** Status labels intentionally mention only cached clip counts/state, never sizes. */
export function mediaSettingsStatusView(
  settings: MediaSettingsUiSettings,
  status: MediaSettingsUiStatus | null | undefined,
  managed = true,
): MediaSettingsStatusView {
  const totalCount = countOf(status?.totalCount)
  const readyCount = status?.readyCount !== undefined
    ? countOf(status.readyCount)
    : (status?.ready === true ? totalCount : 0)
  const effectiveTotal = Math.max(readyCount, totalCount)
  const cachedText = effectiveTotal > 0 ? `已缓存 ${readyCount}/${effectiveTotal}` : `已缓存 ${readyCount}`
  const rateLimitText = settings.rateLimitKBps > 0 ? `${settings.rateLimitKBps} KB/s` : '不限速'
  if (!managed) {
    return {
      statusLabel: '本地目录媒体模式（只读，不支持缓存设置）',
      cachedText,
      toggleLabel: '暂停后台缓存',
      phaseLabel: '本地目录',
      showRetry: false,
      retryLabel: '重新缓存',
      clearDisabled: true,
      rateLimitText,
    }
  }
  const phase = String(status?.phase ?? 'idle')
  const ready = status?.ready === true || (effectiveTotal > 0 && readyCount >= effectiveTotal)
  const paused = settings.backgroundPaused || status?.paused === true || phase === 'paused'
  let phaseLabel = '空闲'
  if (paused) phaseLabel = '已暂停'
  else if (ready) phaseLabel = '已全部缓存'
  else if (phase === 'downloading') phaseLabel = '后台缓存中'
  else if (phase === 'checking') phaseLabel = '检查中'
  else if (phase === 'verifying') phaseLabel = '校验中'
  else if (phase === 'offline') phaseLabel = '网络待恢复'
  else if (phase === 'error') phaseLabel = '等待重试'
  let statusLabel: string
  if (paused) statusLabel = `已暂停后台缓存 · ${cachedText}`
  else if (ready) statusLabel = `${cachedText} · 后台缓存完成`
  else if (phase === 'downloading' || phase === 'checking' || phase === 'verifying') {
    statusLabel = `后台缓存中 · ${cachedText}${status?.retrying === true ? ' · 自动重试中' : ''}`
  } else if (phase === 'offline' || phase === 'error') {
    statusLabel = `后台缓存待重试 · ${cachedText}`
  } else {
    statusLabel = `后台缓存空闲 · ${cachedText}`
  }
  const activePhase = phase === 'downloading' || phase === 'checking' || phase === 'verifying'
  const showRetry = !ready && !paused && !activePhase
  const retryLabel = readyCount === 0 && phase === 'idle' ? '开始后台缓存' : '立即重试缓存'
  const clearDisabled = readyCount === 0 && phase === 'idle'
  return {
    statusLabel,
    cachedText,
    toggleLabel: settings.backgroundPaused ? '继续后台缓存' : '暂停后台缓存',
    phaseLabel,
    showRetry,
    retryLabel,
    clearDisabled,
    rateLimitText,
  }
}

function rec(value: unknown): AnyRec {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as AnyRec : {}
}

/** Normalize the `/api/media/settings` response into safe dialog defaults. */
export function normalizeMediaSettingsDialog(
  payload: unknown,
): { managed: boolean; settings: MediaSettingsUiSettings; status: MediaSettingsUiStatus } {
  const root = rec(payload)
  const raw = rec(root.settings)
  const rawStatus = rec(root.status)
  const mirrorMode = raw.mirrorMode === 'replace' ? 'replace' : 'supplement'
  const concurrencyRaw = Number(raw.concurrency)
  const rateRaw = Number(raw.rateLimitKBps)
  const mirrorBases = Array.isArray(raw.mirrorBases)
    ? raw.mirrorBases.filter((item): item is string => typeof item === 'string')
    : []
  const settings: MediaSettingsUiSettings = {
    ...(typeof raw.schema === 'string' ? { schema: raw.schema } : {}),
    backgroundPaused: raw.backgroundPaused === true,
    concurrency: Number.isFinite(concurrencyRaw) ? Math.max(1, Math.min(16, Math.trunc(concurrencyRaw))) : 4,
    rateLimitKBps: Number.isFinite(rateRaw) ? Math.max(0, Math.round(rateRaw)) : 0,
    mirrorMode,
    mirrorBases,
    ...(typeof raw.updatedAt === 'string' ? { updatedAt: raw.updatedAt } : {}),
  }
  const readyCountNum = Number(rawStatus.readyCount)
  const totalCountNum = Number(rawStatus.totalCount)
  const status: MediaSettingsUiStatus = {
    phase: typeof rawStatus.phase === 'string' ? rawStatus.phase : 'idle',
    ready: rawStatus.ready === true,
    ...(Number.isFinite(readyCountNum) ? { readyCount: readyCountNum } : {}),
    ...(Number.isFinite(totalCountNum) ? { totalCount: totalCountNum } : {}),
    paused: rawStatus.paused === true,
    ...(Number.isFinite(Number(rawStatus.pendingCount)) ? { pendingCount: Number(rawStatus.pendingCount) } : {}),
    retrying: rawStatus.retrying === true,
    error: typeof rawStatus.error === 'string' ? rawStatus.error : null,
  }
  return { managed: root.managed !== false, settings, status }
}

export function buildMediaSettingsDialogModel(
  payload: unknown,
): MediaSettingsDialogModel {
  const { managed, settings, status } = normalizeMediaSettingsDialog(payload)
  const view = mediaSettingsStatusView(settings, status, managed)
  return {
    ...view,
    managed,
    settings,
    mirrorModeHint: mediaMirrorModeHint(settings.mirrorMode),
    mirrorText: formatMirrorLines(settings.mirrorBases),
  }
}
