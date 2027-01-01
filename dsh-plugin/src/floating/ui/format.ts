/** Pure formatting / snapshot guards extracted from app.ts (no DOM dependencies). */
import { FLOATING_SCHEMA, isValidFloatingSnapshot, type FloatingSnapshot } from '../types.ts'
import type { AnyRec } from './types.ts'
export type { AnyRec } from './types.ts'

export function esc(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export function basenameOf(path: unknown): string {
  const text = String(path ?? '').replace(/[\\/]+$/, '')
  const parts = text.split(/[\\/]/)
  return parts[parts.length - 1] || text
}

export function isRec(value: unknown): value is AnyRec {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function rec(value: unknown): AnyRec {
  return isRec(value) ? value : {}
}

export function arr<T = AnyRec>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : []
}

export function num(value: unknown, fallback = 0): number {
  const n = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(n) ? n : fallback
}

export function fmtInt(value: unknown): string {
  return Math.round(num(value)).toLocaleString('en-US')
}

export function fmtPct(ratio: unknown, digits = 1): string {
  return `${(num(ratio) * 100).toFixed(digits)}%`
}

export function fmtMs(value: unknown, digits = 1): string {
  const n = num(value)
  return `${n.toFixed(digits)} ms`
}

export function fmtBytes(value: unknown): string {
  const n = num(value)
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(2)} MB`
  if (n >= 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${Math.round(n)} B`
}

export function fmtMb(value: unknown, digits = 2): string {
  return `${num(value).toFixed(digits)} MB`
}

export function shortHash(value: unknown, head = 12): string {
  const text = String(value ?? '')
  const raw = text.replace(/^sha256:/, '')
  if (raw.length <= head) return raw
  return `${raw.slice(0, head)}…`
}

export function clockTime(iso: unknown): string {
  if (typeof iso !== 'string' || iso === '') return '—'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso.slice(11, 19) || '—'
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

export function parseSnapshot(raw: unknown): FloatingSnapshot | null {
  if (!isRec(raw)) return null
  const candidate = raw as FloatingSnapshot
  if (!isRec(candidate.live) || !isRec(candidate.floating)) return null
  if (candidate.floating.schema !== FLOATING_SCHEMA) return null
  return candidate
}

/** 0.3.23: true for the explicit empty-conversation read-only view (never a demo fallback). */
export function isEmptySnapshot(snapshot: FloatingSnapshot | null | undefined): boolean {
  if (!snapshot) return false
  return snapshot.mode === 'empty' || rec(snapshot.live).empty === true
}

export const EMPTY_CONVERSATION_TITLE = '当前对话暂无产出数据'
export const EMPTY_CONVERSATION_HINT = '未使用内置示例 sample_raw.csv（30 行 demo）或默认 demo 顶替，也未跨对话扫描。请先在当前对话生成或保存 CSV / JSONL / Parquet 数据；原始文件只读，确认后才清洗。'
