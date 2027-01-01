/**
 * Media cache partial-progress primitives + filesystem helpers.
 *
 * These types/functions are shared by the managed Range downloader and keep
 * resumable transfer bookkeeping (`PartialProgress`) isolated from the HTTP
 * fetch orchestration in cache.ts.
 */
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, open, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { MediaAsset } from './contract.ts'
import { DEFAULT_CHUNK_SIZE_BYTES } from './config.ts'

export interface PartialStateRecord {
  index?: unknown
  bytes?: unknown
  sha256?: unknown
}

export interface PartialStateFile {
  schema?: unknown
  name?: unknown
  bytes?: unknown
  sha256?: unknown
  chunkSize?: unknown
  updatedAt?: unknown
  completed?: unknown
}

export class PartialProgress {
  readonly asset: MediaAsset
  readonly chunkSize: number
  readonly chunkCount: number
  readonly completed = new Map<number, string>()
  readonly active = new Map<number, number>()

  constructor(asset: MediaAsset, chunkSize: number) {
    this.asset = asset
    const normalized = Number.isFinite(chunkSize) && chunkSize > 0 ? Math.max(1, Math.trunc(chunkSize)) : DEFAULT_CHUNK_SIZE_BYTES
    this.chunkSize = normalized
    this.chunkCount = Math.max(1, Math.ceil(asset.bytes / normalized))
  }

  chunkStart(index: number): number {
    return index * this.chunkSize
  }

  chunkLength(index: number): number {
    return Math.max(0, Math.min(this.asset.bytes, (index + 1) * this.chunkSize) - index * this.chunkSize)
  }

  chunkEnd(index: number): number {
    return this.chunkStart(index) + this.chunkLength(index) - 1
  }

  /** Contiguous downloaded prefix, including progressive writes to the frontier chunk. */
  contiguous(): number {
    let prefix = 0
    for (let index = 0; index < this.chunkCount; index += 1) {
      const length = this.chunkLength(index)
      if (this.completed.has(index)) {
        prefix += length
        continue
      }
      const activeBytes = this.active.get(index) ?? 0
      prefix += Math.max(0, Math.min(length, activeBytes))
      break
    }
    return Math.min(this.asset.bytes, prefix)
  }

  missingChunks(): number[] {
    const out: number[] = []
    for (let index = 0; index < this.chunkCount; index += 1) {
      if (!this.completed.has(index)) out.push(index)
    }
    return out
  }

  setActive(index: number, bytes: number): void {
    const length = this.chunkLength(index)
    this.active.set(index, Math.max(0, Math.min(length, Math.trunc(bytes))))
  }

  markCompleted(index: number, sha256: string): void {
    this.completed.set(index, sha256)
    this.active.delete(index)
  }

  resetAll(): void {
    this.completed.clear()
    this.active.clear()
  }
}

export async function sha256FileRange(path: string, start: number, length: number): Promise<string> {
  if (length <= 0) return createHash('sha256').digest('hex')
  const handle = await open(path, 'r')
  try {
    return await sha256HandleRange(handle, start, length, 'unexpected EOF while hashing partial chunk')
  } finally {
    await handle.close().catch(() => {})
  }
}

export async function sha256HandleRange(
  handle: Awaited<ReturnType<typeof open>>,
  start: number,
  length: number,
  eofMessage = 'unexpected EOF while verifying chunk',
): Promise<string> {
  const hash = createHash('sha256')
  let position = start
  let remaining = length
  const buffer = Buffer.allocUnsafe(Math.min(256 * 1024, Math.max(1, length)))
  while (remaining > 0) {
    const want = Math.min(buffer.length, remaining)
    const { bytesRead } = await handle.read(buffer, 0, want, position)
    if (bytesRead <= 0) throw new Error(eofMessage)
    hash.update(buffer.subarray(0, bytesRead))
    position += bytesRead
    remaining -= bytesRead
  }
  return hash.digest('hex')
}

export function parseContentRange(value: string | null | undefined): { start: number; end: number; total: number } | null {
  if (typeof value !== 'string') return null
  const match = /^bytes\s+(\d+)-(\d+)\/(\d+)$/.exec(value.trim())
  if (!match) return null
  const start = Number(match[1])
  const end = Number(match[2])
  const total = Number(match[3])
  if (!Number.isFinite(start) || !Number.isFinite(end) || !Number.isFinite(total) || start < 0 || end < start || total <= end) return null
  return { start, end, total }
}

export function cancelResponse(response: Response | null | undefined): void {
  try {
    const body = response?.body
    if (body && typeof body.cancel === 'function') void body.cancel().catch(() => {})
  } catch { /* body already consumed or locked */ }
}

export interface CacheMetadata {
  schema?: string
  version?: string
  updatedAt?: string
  items?: Record<string, { bytes?: number; sha256?: string }> | Array<{ name?: string; bytes?: number; sha256?: string }>
}

export function sessionTimestamp(now: () => number): string {
  return new Date(now()).toISOString()
}

export async function sha256File(path: string): Promise<string> {
  return await new Promise<string>((resolveHash, rejectHash) => {
    const hash = createHash('sha256')
    const stream = createReadStream(path)
    stream.on('data', (chunk) => hash.update(chunk))
    stream.on('error', rejectHash)
    stream.on('end', () => resolveHash(hash.digest('hex')))
  })
}

export async function safeStatSize(path: string): Promise<number> {
  try {
    const info = await stat(path)
    return info.isFile() && info.size > 0 ? Number(info.size) : 0
  } catch {
    return 0
  }
}

export function metadataMap(meta: CacheMetadata | null): Map<string, { bytes?: number; sha256?: string }> {
  const out = new Map<string, { bytes?: number; sha256?: string }>()
  if (!meta || !meta.items) return out
  if (Array.isArray(meta.items)) {
    for (const item of meta.items) {
      if (item && typeof item.name === 'string') out.set(item.name, { bytes: item.bytes, sha256: item.sha256 })
    }
  } else if (typeof meta.items === 'object') {
    for (const [name, item] of Object.entries(meta.items)) {
      if (item && typeof item === 'object') out.set(name, item)
    }
  }
  return out
}

export async function writeJsonAtomic(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  const temp = `${path}.${process.pid}.${Date.now()}.tmp`
  try {
    await writeFile(temp, JSON.stringify(value, null, 2), 'utf8')
    await rename(temp, path)
  } catch (error) {
    await unlink(temp).catch(() => {})
    throw error
  }
}
