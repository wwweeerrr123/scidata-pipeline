/**
 * Shared, read-only snapshot shapes for the 0.3.5 system-level floating window.
 *
 * The floating window runs in its own process (WebView2 host + detached Node
 * server), outside the DSH window lifetime. It never mutates data: every
 * payload below is either the build-time real-run snapshot, a validated
 * `scidata-audit/v1` live snapshot read from disk, or real benchmark numbers.
 */
export const FLOATING_SCHEMA = 'scidata-floating/v1'
export const FLOATING_WINDOW_TITLE = 'SciData 数据面板 · 只读实时审计'
export const AUDIT_SNAPSHOT_SCHEMA = 'scidata-audit/v1'

import type { JsonRecord } from '../core/contracts.ts'

export type { JsonRecord } from '../core/contracts.ts'

export interface FloatingServerInfo {
  readonly pid: number
  readonly port: number
  readonly url: string
  readonly startedAt: string
  readonly version: string
  readonly auditDir: string | null
  readonly projectRoot: string | null
  /** 0.3.34: DSH host pid that owns this detached prewarm/panel runtime. */
  readonly parentPid?: number | null
}

export interface FloatingWindowState {
  readonly pid?: number
  readonly hwnd?: number
  readonly x?: number
  readonly y?: number
  readonly width?: number
  readonly height?: number
  readonly topmost?: boolean
  readonly collapsed?: boolean
  readonly maximized?: boolean
  /** True while the native window is hidden in the system tray (0.3.5). */
  readonly hidden?: boolean
  readonly dpr?: number
  readonly screenWidth?: number
  readonly screenHeight?: number
  readonly firstPaintMs?: number
  readonly updatedAt?: string
}

export interface FloatingMeta {
  readonly schema: typeof FLOATING_SCHEMA
  readonly version: string
  readonly revision: number
  readonly source: 'embedded' | 'seed' | 'host' | 'refresh'
  readonly serverStartedAt: string
  readonly servedAt: string
  readonly liveCheckedAt: string | null
  readonly liveRefreshError: string | null
}

export interface FloatingSnapshot extends JsonRecord {
  readonly pluginVersion?: string
  readonly pythonVersion?: string
  readonly generatedAt?: string
  readonly mode?: string
  readonly live?: JsonRecord
  readonly benchmark?: JsonRecord
  readonly performance?: JsonRecord
  readonly audit?: JsonRecord
  readonly provenance?: string
  readonly floating: FloatingMeta
}

/** A validated `scidata-audit/v1` snapshot (read-only live audit). */
export function isValidLiveAudit(value: unknown): value is JsonRecord {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const record = value as JsonRecord
  return (
    record.schema === AUDIT_SNAPSHOT_SCHEMA
    && record.readonly === true
    && record.available === true
    && typeof record.cleaning === 'object'
    && record.cleaning !== null
    && Array.isArray(record.columns)
  )
}

/** A reloadable floating snapshot posted by the DSH host half. */
export function isValidFloatingSnapshot(value: unknown): value is JsonRecord {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const record = value as JsonRecord
  return isValidLiveAudit(record.live) && typeof record.pluginVersion === 'string'
}

/** Merge a fresh live audit into the base dashboard data without mutating either. */
export function mergeFloatingSnapshot(
  base: JsonRecord,
  live: JsonRecord,
  meta: Omit<FloatingMeta, 'schema' | 'servedAt'>,
): FloatingSnapshot {
  const baseLive = base.live && typeof base.live === 'object' && !Array.isArray(base.live)
    ? (base.live as JsonRecord)
    : {}
  return {
    ...base,
    live: { ...baseLive, ...live },
    floating: {
      ...meta,
      schema: FLOATING_SCHEMA,
      servedAt: new Date().toISOString(),
    },
  }
}

export interface FloatingStatusPayload {
  readonly ok: boolean
  readonly supported: boolean
  readonly version: string
  readonly running: boolean
  readonly windowRunning: boolean
  readonly hidden?: boolean
  readonly alreadyRunning?: boolean
  readonly url: string | null
  readonly port: number | null
  readonly serverPid: number | null
  readonly windowPid: number | null
  readonly bounds: { x: number; y: number; width: number; height: number } | null
  readonly topmost: boolean
  readonly collapsed: boolean
  readonly maximized: boolean
  readonly liveCheckedAt: string | null
  readonly revision: number | null
  readonly startedAt: string | null
  readonly stateDir: string
  readonly message: string
  readonly reason?: string
}