/**
 * Dependency-free synchronous path helpers used by the DSH host adapter.
 *
 * Kept separate so path resolution can be unit-tested without loading plugin
 * state, and so the host adapter can remain focused on lifecycle orchestration.
 * Every Node builtin here is avoided on purpose: `host.ts` is bundled into the
 * DSH plugin host and must not add startup cost.
 */
const SEP = process.platform === 'win32' ? '\\' : '/'

export function joinPath(...parts: readonly string[]): string {
  const [first, ...rest] = parts
  let out = first ?? ''
  for (const part of rest) {
    if (!part) continue
    if (isAbsolutePath(part)) { out = part; continue }
    const trimmed = out.replace(/[\\/]+$/, '')
    const cleaned = part.replace(/^[\\/]+/, '')
    out = trimmed === '' ? cleaned : `${trimmed}${SEP}${cleaned}`
  }
  return out
}

export function dirName(path: string): string {
  const trimmed = path.replace(/[\\/]+$/, '')
  const index = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'))
  if (index < 0) return '.'
  if (index === 0) return trimmed.slice(0, 1)
  if (index === 2 && /^[A-Za-z]:/.test(trimmed)) return trimmed.slice(0, 3)
  return trimmed.slice(0, index)
}

export function isAbsolutePath(path: string): boolean {
  return path.startsWith('/') || /^[A-Za-z]:[\\/]/.test(path) || path.startsWith('\\\\')
}

export function resolvePath(path: string, cwd: string = process.cwd()): string {
  return isAbsolutePath(path) ? path : joinPath(cwd, path)
}

export function resolveFloatingStateDir(env: NodeJS.ProcessEnv = process.env): string {
  if (env.SCIDATA_FLOATING_DIR && env.SCIDATA_FLOATING_DIR.trim() !== '') return resolvePath(env.SCIDATA_FLOATING_DIR)
  const home = env.DSH_HOME && env.DSH_HOME.trim() !== '' ? resolvePath(env.DSH_HOME) : joinPath(env.USERPROFILE ?? env.HOME ?? process.cwd(), '.dsh')
  return joinPath(home, 'scidata-floating')
}

export function sanitizeVersionSegment(version: string): string {
  const cleaned = version.trim().replace(/[^0-9A-Za-z._-]+/g, '_').replace(/^\.+/, '')
  return cleaned === '' ? 'unknown' : cleaned
}
