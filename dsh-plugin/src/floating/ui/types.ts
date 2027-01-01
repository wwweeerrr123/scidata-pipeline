/** Shared UI state/domain types for the floating panel (pure types, no DOM). */
import type { FloatingSnapshot } from '../types.ts'

export type AnyRec = Record<string, any>

export type ItemType = 'clean' | 'gate' | 'column' | 'drift' | 'perf' | 'fingerprint' | 'audit' | 'bench'
export type ItemStatus = 'ok' | 'warn' | 'fail' | 'info'

export interface BrowserItem {
  readonly id: string
  readonly type: ItemType
  readonly title: string
  readonly subtitle: string
  readonly value: string
  readonly status: ItemStatus
  readonly detail: ReadonlyArray<readonly [string, string]>
  readonly raw: unknown
}

export interface FloatingUiState {
  snapshot: FloatingSnapshot | null
  theme: 'dark' | 'light'
  filter: ItemType | 'all'
  query: string
  sort: 'type' | 'name' | 'status'
  pinnedId: string | null
  hoverId: string | null
  activeIndex: number
  benchOpen: boolean
  sse: 'connecting' | 'live' | 'offline' | 'paused'
  refreshing: boolean
  native: boolean
  collapsed: boolean
  topmost: boolean
  maximized: boolean
  dockOpen: boolean
  inspectorOpen: boolean
  flash: string | null
  flashUntil: number
}

export const ITEM_TYPES: readonly ItemType[] = ['clean', 'gate', 'column', 'drift', 'perf', 'fingerprint', 'audit', 'bench']
export const TYPE_LABEL: Record<ItemType | 'all', { zh: string; en: string }> = {
  all: { zh: '全部', en: 'All' },
  clean: { zh: '清洗', en: 'Cleaning' },
  gate: { zh: '门禁', en: 'Gates' },
  column: { zh: '列画像', en: 'Columns' },
  drift: { zh: '漂移', en: 'Drift' },
  perf: { zh: '性能', en: 'Perf' },
  fingerprint: { zh: '指纹', en: 'Fingerprint' },
  audit: { zh: '审计文件', en: 'Audit files' },
  bench: { zh: '离线基准', en: 'Offline bench' },
}
export const TYPE_ORDER: Record<ItemType, number> = { clean: 0, gate: 1, column: 2, drift: 3, perf: 4, fingerprint: 5, audit: 6, bench: 7 }
export const STATUS_ORDER: Record<ItemStatus, number> = { fail: 0, warn: 1, info: 2, ok: 3 }
export const PREFS_KEY = 'scidata.floating.ui.v1'
