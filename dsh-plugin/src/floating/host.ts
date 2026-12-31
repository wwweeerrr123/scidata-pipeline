/**
 * Host-side orchestration for the 0.3.5 system-level floating data panel.
 *
 * Everything here is read-only: the host never edits data files. It starts a
 * detached loopback server (`lib/floating-server.js`) that serves the panel
 * outside the DSH window lifetime, compiles (once, cached by source hash) and
 * launches the tiny native WebView2 window host on Windows, and answers
 * status / refresh / close requests for the `/scidata-floating` command.
 *
 * Only type imports appear at the top of this module: every Node builtin is
 * imported lazily inside the function that needs it, so bundling this file
 * into `lib/index.js` (behind a dynamic import) adds no startup cost to the
 * DSH plugin host.
 */
import type { ChildProcess } from 'node:child_process'
import { loadAuditSnapshot } from '../scidata/audit.ts'
import { resolveScidataProjectRootSync } from '../scidata/projectRoot.ts'
import {
  FLOATING_WINDOW_TITLE,
  isValidLiveAudit,
  mergeFloatingSnapshot,
  type FloatingServerInfo,
  type FloatingStatusPayload,
  type FloatingWindowState,
  type JsonRecord,
} from './types.ts'

declare const __SCIDATA_DASHBOARD_DATA__: unknown
declare const __SCIDATA_VERSION__: unknown
declare const __SCIDATA_MEDIA_MANIFEST__: unknown

const SEP = process.platform === 'win32' ? '\\' : '/'
const SERVER_SCRIPT = 'floating-server.js'
const SERVER_ASSET_FILES = [SERVER_SCRIPT, 'floating-app.js', 'floating-app.css'] as const
const SERVER_STATE_FILE = 'server.json'
const SEED_FILE = 'snapshot.json'
const WINDOW_STATE_FILE = 'window-state.json'
const SHOW_REQUEST_FILE = 'show.request'
const SOURCE_MEDIA_DIR = joinPath('floating', 'media')
const SOURCE_MEDIA_MANIFEST = joinPath('floating', 'media-manifest.json')
const RUNTIME_DIR_NAME = 'runtime'
const STAGED_MEDIA_DIR_NAME = 'media'
const RUNTIME_MANIFEST_FILE = 'runtime.json'
const RUNTIME_MEDIA_MANIFEST_FILE = 'media-manifest.json'
const WINDOW_EXE = 'SciDataFloatingWindow.exe'
const SOURCE_WINDOW_DIR = joinPath('floating', 'window')
const SOURCE_SDK_DIR = joinPath('floating', 'sdk')
const WINDOW_SOURCE_NAME = 'SciDataFloatingWindow.cs'
const WINDOW_MANIFEST_NAME = 'app.manifest'
const STAGED_WINDOW_DIR = 'window'
const STAGED_SDK_DIR = 'sdk'
const SDK_DLLS = ['Microsoft.Web.WebView2.Core.dll', 'Microsoft.Web.WebView2.WinForms.dll', 'WebView2Loader.dll'] as const

// --- tiny dependency-free path helpers (host resolution must stay sync) ----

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

function moduleDir(): string {
  try {
    const raw = import.meta.url
    if (raw.startsWith('file://')) {
      let p = decodeURIComponent(new URL(raw).pathname)
      if (/^\/[A-Za-z]:/.test(p)) p = p.slice(1)
      return dirName(p)
    }
  } catch { /* fall through */ }
  return process.cwd()
}

export interface FloatingHostOptions {
  readonly env?: NodeJS.ProcessEnv
  readonly projectRoot?: string
  /** DSH session workspace directory (`agent.session.header.cwd`); used to locate the repo/CSV. */
  readonly workspaceDir?: string
  /** 0.3.22: DSH conversation session id (isolates data discovery/audit per conversation). */
  readonly sessionId?: string | null
  /** 0.3.22: DSH conversation creation time (epoch ms or ISO). */
  readonly sessionCreatedAt?: number | string | null
  readonly auditDir?: string
  readonly pluginRoot?: string
  readonly stateDir?: string
  readonly pythonPath?: string
  readonly platform?: NodeJS.Platform
  readonly dashboardData?: JsonRecord
  readonly version?: string
  readonly spawnImpl?: SpawnLike
  readonly execFileImpl?: ExecFileLike
  readonly fetchImpl?: typeof fetch
  readonly now?: () => number
  readonly sleep?: (ms: number) => Promise<void>
  readonly startTimeoutMs?: number
  readonly windowTimeoutMs?: number
}

export type SpawnLike = (command: string, args: readonly string[], options: Record<string, unknown>) => ChildProcess
export interface ExecFileLike {
  (file: string, args: readonly string[], options: { windowsHide?: boolean; timeout?: number; cwd?: string }): Promise<{ stdout?: string; stderr?: string } | unknown>
}

interface ResolvedContext {
  env: NodeJS.ProcessEnv
  platform: NodeJS.Platform
  projectRoot: string
  workspaceDir: string | null
  sessionId: string | null
  sessionCreatedAt: number | string | null
  auditDir: string
  pluginRoot: string
  stateDir: string
  pythonPath: string | null
  version: string
  dashboardData: JsonRecord
  spawnImpl: SpawnLike | null
  execFileImpl: ExecFileLike | null
  fetchImpl: typeof fetch
  now: () => number
  sleep: (ms: number) => Promise<void>
  startTimeoutMs: number
  windowTimeoutMs: number
}

function builtinDashboardData(): JsonRecord {
  return typeof __SCIDATA_DASHBOARD_DATA__ === 'object' && __SCIDATA_DASHBOARD_DATA__ !== null && !Array.isArray(__SCIDATA_DASHBOARD_DATA__)
    ? (__SCIDATA_DASHBOARD_DATA__ as JsonRecord)
    : {}
}

function builtinVersion(): string {
  return typeof __SCIDATA_VERSION__ === 'string' ? __SCIDATA_VERSION__ : '0.0.0'
}

function builtinMediaManifest(): unknown {
  return typeof __SCIDATA_MEDIA_MANIFEST__ === 'object' && __SCIDATA_MEDIA_MANIFEST__ !== null
    ? __SCIDATA_MEDIA_MANIFEST__
    : null
}

async function defaultSpawn(command: string, args: readonly string[], options: Record<string, unknown>): Promise<ChildProcess> {
  const { spawn } = await import('node:child_process')
  return spawn(command, [...args], options)
}

async function defaultExecFile(file: string, args: readonly string[], options: { windowsHide?: boolean; timeout?: number; cwd?: string }): Promise<unknown> {
  const { execFile } = await import('node:child_process')
  const { promisify } = await import('node:util')
  return await promisify(execFile)(file, [...args], options)
}

function readFileSyncText(path: string): string | null {
  try {
    const getBuiltin = (process as unknown as { getBuiltinModule?: (id: string) => unknown }).getBuiltinModule
    if (typeof getBuiltin !== 'function') return null
    const fs = getBuiltin('node:fs') as typeof import('node:fs')
    return fs.readFileSync(path, 'utf8')
  } catch {
    return null
  }
}

/**
 * Find the plugin package root from this module's location: `lib/index.js`
 * when bundled, or `src/floating/host.ts` in source/tests. The directory that
 * holds `package.json` (name dsh-scidata-plugin) wins; if `node:fs` cannot be
 * reached synchronously (very old Node), fall back to the known layouts.
 */
export function resolvePluginRoot(startDir?: string): string {
  let dir = startDir ?? moduleDir()
  for (let depth = 0; depth < 6; depth += 1) {
    const raw = readFileSyncText(joinPath(dir, 'package.json'))
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as JsonRecord
        if (parsed.name === 'dsh-scidata-plugin') return dir
      } catch { /* keep walking */ }
    }
    const parent = dirName(dir)
    if (parent === dir) break
    dir = parent
  }
  const base = startDir ?? moduleDir()
  const leaf = base.replace(/[\\/]+$/, '').split(/[\\/]/).pop()?.toLowerCase()
  if (leaf === 'floating') return joinPath(base, '..', '..')
  return joinPath(base, '..')
}

export function resolveFloatingStateDir(env: NodeJS.ProcessEnv = process.env): string {
  if (env.SCIDATA_FLOATING_DIR && env.SCIDATA_FLOATING_DIR.trim() !== '') return resolvePath(env.SCIDATA_FLOATING_DIR)
  const home = env.DSH_HOME && env.DSH_HOME.trim() !== '' ? resolvePath(env.DSH_HOME) : joinPath(env.USERPROFILE ?? env.HOME ?? process.cwd(), '.dsh')
  return joinPath(home, 'scidata-floating')
}

function sanitizeVersionSegment(version: string): string {
  const cleaned = version.trim().replace(/[^0-9A-Za-z._-]+/g, '_').replace(/^\.+/, '')
  return cleaned === '' ? 'unknown' : cleaned
}

export interface FloatingPaths {
  readonly stateDir: string
  readonly pluginRoot: string
  readonly version: string
  /** Staged runtime directory outside the plugin package (`<stateDir>/runtime/<version>`). */
  readonly runtimeDir: string
  readonly runtimeManifest: string
  /** Staged server entry outside the plugin package; never the installed package copy. */
  readonly serverScript: string
  readonly assetsDir: string
  readonly sourceServerScript: string
  readonly sourceAssetsDir: string
  readonly sourceMediaDir: string
  readonly sourceMediaManifest: string
  readonly mediaDir: string
  readonly runtimeMediaManifest: string
  readonly sourceWindowSource: string
  readonly sourceWindowManifest: string
  readonly sourceWindowSdk: string
  readonly windowSource: string
  readonly windowManifest: string
  readonly windowSdk: string
  readonly serverJson: string
  readonly seedFile: string
  readonly windowState: string
  readonly showRequest: string
  readonly windowExe: string
  readonly windowLog: string
  readonly webviewData: string
}

export function floatingPaths(options: Pick<FloatingHostOptions, 'env' | 'pluginRoot' | 'stateDir' | 'version'> = {}): FloatingPaths {
  const env = { ...process.env, ...(options.env ?? {}) }
  const pluginRoot = options.pluginRoot ?? resolvePluginRoot()
  const stateDir = options.stateDir ? resolvePath(options.stateDir) : resolveFloatingStateDir(env)
  const version = options.version ?? builtinVersion()
  const runtimeDir = joinPath(stateDir, RUNTIME_DIR_NAME, sanitizeVersionSegment(version))
  return {
    stateDir,
    pluginRoot,
    version,
    runtimeDir,
    runtimeManifest: joinPath(runtimeDir, RUNTIME_MANIFEST_FILE),
    serverScript: joinPath(runtimeDir, SERVER_SCRIPT),
    assetsDir: runtimeDir,
    sourceServerScript: joinPath(pluginRoot, 'lib', SERVER_SCRIPT),
    sourceAssetsDir: joinPath(pluginRoot, 'lib'),
    sourceMediaDir: joinPath(pluginRoot, SOURCE_MEDIA_DIR),
    sourceMediaManifest: joinPath(pluginRoot, SOURCE_MEDIA_MANIFEST),
    mediaDir: joinPath(stateDir, STAGED_MEDIA_DIR_NAME),
    runtimeMediaManifest: joinPath(runtimeDir, RUNTIME_MEDIA_MANIFEST_FILE),
    sourceWindowSource: joinPath(pluginRoot, SOURCE_WINDOW_DIR, WINDOW_SOURCE_NAME),
    sourceWindowManifest: joinPath(pluginRoot, SOURCE_WINDOW_DIR, WINDOW_MANIFEST_NAME),
    sourceWindowSdk: joinPath(pluginRoot, SOURCE_SDK_DIR),
    windowSource: joinPath(runtimeDir, STAGED_WINDOW_DIR, WINDOW_SOURCE_NAME),
    windowManifest: joinPath(runtimeDir, STAGED_WINDOW_DIR, WINDOW_MANIFEST_NAME),
    windowSdk: joinPath(runtimeDir, STAGED_SDK_DIR),
    serverJson: joinPath(stateDir, SERVER_STATE_FILE),
    seedFile: joinPath(stateDir, SEED_FILE),
    windowState: joinPath(stateDir, WINDOW_STATE_FILE),
    showRequest: joinPath(stateDir, SHOW_REQUEST_FILE),
    windowExe: joinPath(stateDir, 'bin', WINDOW_EXE),
    windowLog: joinPath(stateDir, 'window.log'),
    webviewData: joinPath(stateDir, 'webview2'),
  }
}

function resolveContext(options: FloatingHostOptions): ResolvedContext {
  const env = { ...process.env, ...(options.env ?? {}) }
  const pluginRoot = options.pluginRoot ?? resolvePluginRoot()
  const workspaceDir = typeof options.workspaceDir === 'string' && options.workspaceDir.trim() !== ''
    ? resolvePath(options.workspaceDir.trim())
    : null
  const sessionId = typeof options.sessionId === 'string' && options.sessionId.trim() !== ''
    ? options.sessionId.trim()
    : null
  const rawCreatedAt = options.sessionCreatedAt
  const sessionCreatedAt = typeof rawCreatedAt === 'number' && Number.isFinite(rawCreatedAt) && rawCreatedAt > 0
    ? rawCreatedAt
    : typeof rawCreatedAt === 'string' && rawCreatedAt.trim() !== ''
      ? rawCreatedAt.trim()
      : null
  // 0.3.16: DSH runs the plugin from the profile directory, which has no
  // configs/demo.yaml. Resolve the real checkout below the session workspace
  // so the cleaning panel sees the same default source as conversation calls.
  const projectRoot = resolveScidataProjectRootSync({
    explicit: options.projectRoot ?? env.SCIDATA_PROJECT_ROOT ?? process.cwd(),
    env,
    cwd: process.cwd(),
    workspaceDir,
    pluginRoot,
  })
  const auditDir = options.auditDir ?? env.SCIDATA_AUDIT_DIR ?? joinPath(projectRoot, 'bench', 'quality')
  return {
    env,
    platform: options.platform ?? process.platform,
    projectRoot,
    workspaceDir,
    sessionId,
    sessionCreatedAt,
    auditDir,
    pluginRoot,
    stateDir: options.stateDir ? resolvePath(options.stateDir) : resolveFloatingStateDir(env),
    pythonPath: (options.pythonPath ?? env.SCIDATA_PYTHON ?? '').trim() || null,
    version: options.version ?? builtinVersion(),
    dashboardData: options.dashboardData ?? builtinDashboardData(),
    spawnImpl: options.spawnImpl ?? null,
    execFileImpl: options.execFileImpl ?? null,
    fetchImpl: options.fetchImpl ?? globalThis.fetch,
    now: options.now ?? (() => Date.now()),
    sleep: options.sleep ?? ((ms: number) => new Promise<void>((resolveSleep) => { setTimeout(resolveSleep, ms) })),
    startTimeoutMs: options.startTimeoutMs ?? 8000,
    windowTimeoutMs: options.windowTimeoutMs ?? 12000,
  }
}

async function doSpawn(ctx: ResolvedContext, command: string, args: readonly string[], options: Record<string, unknown>): Promise<ChildProcess> {
  return ctx.spawnImpl ? ctx.spawnImpl(command, args, options) : await defaultSpawn(command, args, options)
}

async function doExecFile(ctx: ResolvedContext, file: string, args: readonly string[], options: { windowsHide?: boolean; timeout?: number; cwd?: string }): Promise<void> {
  if (ctx.execFileImpl) { await ctx.execFileImpl(file, args, options); return }
  await defaultExecFile(file, args, options)
}

async function readTextFile(path: string): Promise<string | null> {
  try {
    const { readFile } = await import('node:fs/promises')
    return await readFile(path, 'utf8')
  } catch {
    return null
  }
}

async function readJsonFile<T>(path: string): Promise<T | null> {
  const text = await readTextFile(path)
  if (text === null) return null
  try {
    const parsed: unknown = JSON.parse(text.replace(/^\uFEFF/, ''))
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? (parsed as T) : null
  } catch {
    return null
  }
}

async function pathExists(path: string): Promise<boolean> {
  try {
    const { stat } = await import('node:fs/promises')
    await stat(path)
    return true
  } catch {
    return false
  }
}

async function writeJsonAtomic(path: string, value: unknown): Promise<void> {
  const { mkdir, rename, unlink, writeFile } = await import('node:fs/promises')
  await mkdir(dirName(path), { recursive: true })
  const temp = `${path}.${process.pid}.${Date.now()}.tmp`
  try {
    await writeFile(temp, JSON.stringify(value, null, 2), 'utf8')
    await rename(temp, path)
  } catch (error) {
    await unlink(temp).catch(() => {})
    throw error
  }
}

/** Copy a small runtime file byte-for-byte when it differs (idempotent across opens). */
async function syncRuntimeFile(source: string, dest: string): Promise<boolean> {
  const { copyFile, mkdir, readFile, rename, rm, stat } = await import('node:fs/promises')
  const srcInfo = await stat(source)
  if (!srcInfo.isFile()) throw new Error(`floating runtime source is not a file: ${source}`)
  let same = false
  try {
    const dstInfo = await stat(dest)
    if (dstInfo.isFile() && dstInfo.size === srcInfo.size) {
      const [srcBytes, dstBytes] = await Promise.all([readFile(source), readFile(dest)])
      same = srcBytes.equals(dstBytes)
    }
  } catch { /* not staged yet */ }
  if (same) return false
  await mkdir(dirName(dest), { recursive: true })
  const temp = `${dest}.${process.pid}.${Date.now()}.tmp`
  await copyFile(source, temp)
  try {
    await rename(temp, dest)
  } catch (error) {
    await rm(dest, { force: true }).catch(() => {})
    try {
      await rename(temp, dest)
    } catch (retryError) {
      await rm(temp, { force: true }).catch(() => {})
      throw retryError ?? error
    }
  }
  return true
}

interface StagedMediaSummary {
  count: number
  bytes: number
  copied: number
  reused: number
  items: Array<{ name: string; bytes: number; sha256: string }>
}

/**
 * 0.3.28: the 7 wallpaper clips are an out-of-package resource pack. Staging
 * only copies the tiny manifest into the detached runtime directory and
 * imports any legacy/dev clips that happen to exist locally. Existing cache
 * entries in `<stateDir>/media` are never deleted when the npm package no
 * longer ships the videos; the detached media layer downloads + verifies the
 * clips on first use.
 */
async function stageFloatingMedia(paths: FloatingPaths): Promise<StagedMediaSummary> {
  const { mkdir, writeFile } = await import('node:fs/promises')
  const { prepareMediaCache } = await import('./media/cache.ts')
  await mkdir(paths.runtimeDir, { recursive: true })
  const prepared = await prepareMediaCache({
    cacheDir: paths.mediaDir,
    pluginRoot: paths.pluginRoot,
    bundledManifest: builtinMediaManifest() as never,
    sourceManifestPath: paths.sourceMediaManifest,
    legacySourceDir: paths.sourceMediaDir,
  })
  const manifestText = JSON.stringify(prepared.manifest, null, 2)
  const temp = `${paths.runtimeMediaManifest}.${process.pid}.${Date.now()}.tmp`
  await writeFile(temp, manifestText, 'utf8')
  const { rename, rm } = await import('node:fs/promises')
  await rename(temp, paths.runtimeMediaManifest).catch(async () => {
    await rm(paths.runtimeMediaManifest, { force: true }).catch(() => {})
    await rename(temp, paths.runtimeMediaManifest)
  })
  return {
    count: prepared.count,
    bytes: prepared.totalBytes,
    copied: prepared.imported,
    reused: prepared.reused,
    items: prepared.items,
  }
}

interface StagedRuntimeScaffold {
  copied: number
  serverAssets: string[]
  windowStaged: boolean
  sdkFiles: string[]
}

/**
 * Copy the loopback server bundle, frontend assets and native-window sources
 * out of the installed plugin package into `<stateDir>/runtime/<version>`.
 * Only small files are handled here; the video playlist lives in
 * `<stateDir>/media` (see stageFloatingMedia).
 */
async function stageRuntimeScaffold(_ctx: ResolvedContext, paths: FloatingPaths): Promise<StagedRuntimeScaffold> {
  const { mkdir } = await import('node:fs/promises')
  await mkdir(paths.runtimeDir, { recursive: true })
  let copied = 0
  for (const name of SERVER_ASSET_FILES) {
    const source = joinPath(paths.sourceAssetsDir, name)
    if (!(await pathExists(source))) {
      throw new Error(`floating runtime asset missing: ${source} (run node scripts/build-floating.mjs)`)
    }
    if (await syncRuntimeFile(source, joinPath(paths.runtimeDir, name))) copied += 1
  }
  let windowStaged = true
  for (const [source, dest] of [
    [paths.sourceWindowSource, paths.windowSource],
    [paths.sourceWindowManifest, paths.windowManifest],
  ] as const) {
    if (await pathExists(source)) {
      if (await syncRuntimeFile(source, dest)) copied += 1
    } else {
      windowStaged = false
    }
  }
  const sdkFiles: string[] = []
  for (const file of [...SDK_DLLS, 'LICENSE.txt', 'NOTICE.txt']) {
    const source = joinPath(paths.sourceWindowSdk, file)
    if (!(await pathExists(source))) {
      if ((SDK_DLLS as readonly string[]).includes(file)) windowStaged = false
      continue
    }
    if (await syncRuntimeFile(source, joinPath(paths.windowSdk, file))) copied += 1
    sdkFiles.push(file)
  }
  return { copied, serverAssets: [...SERVER_ASSET_FILES], windowStaged, sdkFiles }
}

export interface StagedFloatingRuntime {
  readonly paths: FloatingPaths
  readonly mediaCount: number
  readonly mediaBytes: number
  readonly copiedMedia: number
  readonly reusedMedia: number
}

async function stageFloatingRuntimeForContext(ctx: ResolvedContext): Promise<StagedFloatingRuntime> {
  const paths = floatingPaths(ctx)
  const scaffold = await stageRuntimeScaffold(ctx, paths)
  const media = await stageFloatingMedia(paths)
  await writeJsonAtomic(paths.runtimeManifest, {
    schema: 'scidata-floating-runtime/v1',
    version: ctx.version,
    sourcePluginRoot: ctx.pluginRoot,
    runtimeDir: paths.runtimeDir,
    mediaDir: paths.mediaDir,
    stagedAt: new Date(ctx.now()).toISOString(),
    assets: scaffold.serverAssets,
    window: {
      staged: scaffold.windowStaged,
      source: paths.windowSource,
      manifest: paths.windowManifest,
      sdk: scaffold.sdkFiles,
    },
    media: {
      count: media.count,
      bytes: media.bytes,
      files: media.items,
    },
  })
  return {
    paths,
    mediaCount: media.count,
    mediaBytes: media.bytes,
    copiedMedia: media.copied,
    reusedMedia: media.reused,
  }
}

/**
 * Public staging helper (also used by tests): copy every runtime asset out of
 * the plugin package so no detached process needs a handle or cwd inside it.
 */
export async function stageFloatingRuntime(options: FloatingHostOptions = {}): Promise<StagedFloatingRuntime> {
  return await stageFloatingRuntimeForContext(resolveContext(options))
}

export function pidAlive(pid: number | undefined | null): boolean {
  if (!pid || !Number.isFinite(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

async function httpJson(
  ctx: Pick<ResolvedContext, 'fetchImpl'>,
  url: string,
  init: { method?: string; body?: unknown; timeoutMs?: number } = {},
): Promise<{ ok: boolean; status: number; json: JsonRecord | null }> {
  try {
    const response = await ctx.fetchImpl(url, {
      method: init.method ?? 'GET',
      headers: init.body === undefined ? undefined : { 'content-type': 'application/json' },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: AbortSignal.timeout(init.timeoutMs ?? 1500),
    })
    let json: JsonRecord | null = null
    try {
      const parsed: unknown = await response.json()
      if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) json = parsed as JsonRecord
    } catch { /* non-JSON body */ }
    return { ok: response.ok, status: response.status, json }
  } catch {
    return { ok: false, status: 0, json: null }
  }
}

function serverHealthUrl(info: FloatingServerInfo): string {
  return `http://127.0.0.1:${info.port}/api/health`
}

/** A detached server can only be reused when it serves the current plugin version. */
export function serverVersionMatches(servedVersion: unknown, currentVersion: string): boolean {
  return typeof servedVersion === 'string' && servedVersion.length > 0 && servedVersion === currentVersion
}

/**
 * Detached runtimes started from this plugin instance, keyed by stateDir.
 * Plugin teardown only stops runtimes it actually launched in this process
 * (never an unrelated profile's runtime, and never during unit tests that
 * merely exercise `apply()`).
 */
const activeFloatingStateDirs = new Set<string>()

/**
 * Stop a detached server + native window owned by one state directory. The
 * old window goes first so it does not hold the single-instance mutex; the
 * server gets a graceful `/api/shutdown`, then a bounded force-kill fallback
 * so an old/leaked runtime can never keep files open during a plugin update.
 * Read-only data is untouched.
 */
async function stopStaleFloatingRuntime(ctx: ResolvedContext, paths: FloatingPaths): Promise<void> {
  const windowState = await readJsonFile<FloatingWindowState>(paths.windowState)
  const windowPid = windowState?.pid
  if (windowPid && pidAlive(windowPid)) {
    await killPidTree(ctx, windowPid)
    const windowDeadline = ctx.now() + 1200
    while (ctx.now() < windowDeadline && pidAlive(windowPid)) await ctx.sleep(60)
  }
  const info = await readJsonFile<FloatingServerInfo>(paths.serverJson)
  const serverPid = info?.pid
  if (info && info.port > 0 && pidAlive(serverPid)) {
    await httpJson(ctx, `http://127.0.0.1:${info.port}/api/shutdown`, { method: 'POST', timeoutMs: 900 })
    const grace = ctx.now() + 1800
    while (ctx.now() < grace && pidAlive(serverPid)) await ctx.sleep(80)
  }
  if (pidAlive(serverPid)) {
    await killPidTree(ctx, serverPid)
    const deadline = ctx.now() + 1200
    while (ctx.now() < deadline && pidAlive(serverPid)) await ctx.sleep(60)
  }
  try {
    const { unlink } = await import('node:fs/promises')
    if (!pidAlive(serverPid)) await unlink(paths.serverJson).catch(() => {})
    if (!pidAlive(windowPid)) await unlink(paths.windowState).catch(() => {})
    await unlink(paths.showRequest).catch(() => {})
  } catch { /* stale markers are harmless; the next spawn overwrites them */ }
}

export interface EnsureFloatingServerOptions {
  /** 0.3.34: silently pre-download the 15 wallpaper clips as soon as the detached server listens. */
  readonly prewarm?: boolean
  /** 0.3.34: mark the detached prewarm server below-normal priority. */
  readonly lowPriority?: boolean
  /** 0.3.34: lets plugin teardown cancel an in-flight background prewarm spawn. */
  readonly isCancelled?: () => boolean
}

/** Start (or reuse) the detached loopback server that serves the floating panel. */
export async function ensureFloatingServer(
  ctx: ResolvedContext,
  seed: JsonRecord | null,
  extra: EnsureFloatingServerOptions = {},
): Promise<{ info: FloatingServerInfo; reused: boolean; spawnedPid: number | null }> {
  const paths = floatingPaths(ctx)
  const { mkdir, unlink } = await import('node:fs/promises')
  await mkdir(ctx.stateDir, { recursive: true })
  const existing = await readJsonFile<FloatingServerInfo>(paths.serverJson)
  const sameOwner = existing?.parentPid === undefined || existing.parentPid === null || existing.parentPid === process.pid
  if (existing && existing.port > 0 && pidAlive(existing.pid) && sameOwner) {
    const health = await httpJson(ctx, serverHealthUrl(existing), { timeoutMs: 900 })
    if (health.ok && health.json?.ok === true && serverVersionMatches(health.json.version, ctx.version)) {
      activeFloatingStateDirs.add(ctx.stateDir)
      return { info: existing, reused: true, spawnedPid: null }
    }
    // A detached server left over from an older plugin version (or one that
    // stopped answering health checks) would keep serving the old bundle and
    // could still hold files in the package directory. Stop both the stale
    // native window and server, then stage/start the current version outside
    // the package.
    await stopStaleFloatingRuntime(ctx, paths)
  } else if (existing) {
    if (pidAlive(existing.pid)) {
      if (existing.parentPid !== undefined && existing.parentPid !== null && existing.parentPid !== process.pid) {
        // 0.3.34: do not reuse an orphaned prewarm server from a previous DSH
        // process; ask it to pause/exit cleanly (persisting its Range
        // breakpoints) before spawning this process's owner runtime.
        const oldPort = existing.port
        if (oldPort > 0) await httpJson(ctx, `http://127.0.0.1:${oldPort}/api/shutdown`, { method: 'POST', timeoutMs: 900 })
        const oldDeadline = ctx.now() + 1500
        while (ctx.now() < oldDeadline && pidAlive(existing.pid)) await ctx.sleep(70)
      }
      if (pidAlive(existing.pid)) {
        await killPidTree(ctx, existing.pid)
        const deadline = ctx.now() + 1000
        while (ctx.now() < deadline && pidAlive(existing.pid)) await ctx.sleep(60)
      }
    }
    await unlink(paths.serverJson).catch(() => {})
  }
  if (extra.isCancelled?.()) throw new Error('floating server start cancelled')
  // 0.3.25: stage the server bundle, assets, native-window sources and video
  // playlist under `<stateDir>` before spawning. The detached runtime must
  // never execute from, set its cwd to, or stream media out of the installed
  // plugin directory — otherwise pnpm cannot replace that directory on update.
  const staged = await stageFloatingRuntimeForContext(ctx)
  const runtimePaths = staged.paths
  if (!(await pathExists(runtimePaths.serverScript))) {
    throw new Error(`floating server bundle missing after staging: ${runtimePaths.serverScript}`)
  }
  if (extra.isCancelled?.()) throw new Error('floating server start cancelled')
  const args = [
    runtimePaths.serverScript,
    '--state-dir', ctx.stateDir,
    '--audit-dir', ctx.auditDir,
    '--project-root', ctx.projectRoot,
    '--port', '0',
    '--assets-dir', runtimePaths.assetsDir,
    '--media-dir', runtimePaths.mediaDir,
    '--media-manifest', runtimePaths.runtimeMediaManifest,
    '--parent-pid', String(process.pid),
  ]
  if (extra.prewarm === true) args.push('--media-prewarm')
  if (extra.lowPriority === true) args.push('--low-priority')
  if (ctx.pythonPath) args.push('--python', ctx.pythonPath)
  if (ctx.workspaceDir) args.push('--workspace-dir', ctx.workspaceDir)
  if (ctx.sessionId) args.push('--session-id', ctx.sessionId)
  if (ctx.sessionCreatedAt !== null) args.push('--session-created-at', String(ctx.sessionCreatedAt))
  if (seed) args.push('--seed', runtimePaths.seedFile)
  const child = await doSpawn(ctx, process.execPath, args, {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
    cwd: runtimePaths.runtimeDir,
    env: { ...ctx.env, ELECTRON_RUN_AS_NODE: '1' },
  })
  child.unref?.()
  const deadline = ctx.now() + ctx.startTimeoutMs
  while (ctx.now() < deadline) {
    if (extra.isCancelled?.()) {
      await killPidTree(ctx, child.pid)
      throw new Error('floating server start cancelled')
    }
    await ctx.sleep(120)
    const info = await readJsonFile<FloatingServerInfo>(paths.serverJson)
    if (info && info.port > 0 && (info.pid === child.pid || pidAlive(info.pid))) {
      const health = await httpJson(ctx, serverHealthUrl(info), { timeoutMs: 900 })
      if (health.ok && health.json?.ok === true) {
        activeFloatingStateDirs.add(ctx.stateDir)
        return { info, reused: false, spawnedPid: child.pid ?? null }
      }
    }
  }
  throw new Error('floating server did not become healthy in time')
}

/** Compile the C# WebView2 window host with the in-box .NET Framework csc, cached by source hash. */
async function ensureFloatingWindowExeForContext(ctx: ResolvedContext): Promise<{ ok: boolean; exe: string; compiled: boolean; reason?: string }> {
  const paths = floatingPaths(ctx)
  // Stage window sources + vendored SDK outside the plugin package first.
  // csc.exe then runs with cwd/out/r under stateDir, so compilation never
  // reads or writes the installed package directory.
  await stageRuntimeScaffold(ctx, paths)
  const sourcePath = paths.windowSource
  const manifestPath = paths.windowManifest
  const sdkDir = paths.windowSdk
  if (!(await pathExists(sourcePath))) {
    return { ok: false, exe: paths.windowExe, compiled: false, reason: `window source missing: ${paths.sourceWindowSource}` }
  }
  for (const dll of SDK_DLLS) {
    if (!(await pathExists(joinPath(sdkDir, dll)))) {
      return { ok: false, exe: paths.windowExe, compiled: false, reason: `WebView2 SDK file missing: ${dll}` }
    }
  }
  const { copyFile, mkdir, readFile, writeFile } = await import('node:fs/promises')
  const { createHash } = await import('node:crypto')
  const source = (await readTextFile(sourcePath)) ?? ''
  const manifest = (await readTextFile(manifestPath)) ?? ''
  const hasher = createHash('sha256')
  hasher.update(source, 'utf8')
  hasher.update('\n--manifest--\n', 'utf8')
  hasher.update(manifest, 'utf8')
  hasher.update('\n--sdk--\n', 'utf8')
  for (const dll of SDK_DLLS) hasher.update(await readFile(joinPath(sdkDir, dll)))
  const hash = hasher.digest('hex')
  const binDir = joinPath(paths.stateDir, 'bin', hash.slice(0, 16))
  const exe = joinPath(binDir, WINDOW_EXE)
  const stampFile = joinPath(binDir, 'build.json')
  const stamp = await readJsonFile<{ hash?: string }>(stampFile)
  if ((await pathExists(exe)) && stamp?.hash === hash) return { ok: true, exe, compiled: false }

  const windir = ctx.env.WINDIR ?? ctx.env.SystemRoot ?? 'C:\\Windows'
  const csc = joinPath(windir, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe')
  if (!(await pathExists(csc))) return { ok: false, exe, compiled: false, reason: `csc.exe not found: ${csc}` }
  await mkdir(binDir, { recursive: true })
  for (const dll of SDK_DLLS) await copyFile(joinPath(sdkDir, dll), joinPath(binDir, dll))
  const args = [
    '/nologo',
    '/target:winexe',
    '/platform:x64',
    '/optimize+',
    `/out:${exe}`,
    '/r:System.Windows.Forms.dll',
    '/r:System.Drawing.dll',
    `/r:${joinPath(sdkDir, 'Microsoft.Web.WebView2.Core.dll')}`,
    `/r:${joinPath(sdkDir, 'Microsoft.Web.WebView2.WinForms.dll')}`,
  ]
  if (await pathExists(manifestPath)) args.push(`/win32manifest:${manifestPath}`)
  args.push(sourcePath)
  try {
    await doExecFile(ctx, csc, args, { windowsHide: true, timeout: 90000, cwd: binDir })
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    try { await writeFile(joinPath(binDir, 'compile-error.log'), detail, 'utf8') } catch { /* read-only fs */ }
    return { ok: false, exe, compiled: false, reason: `csc failed: ${detail.slice(0, 220)}` }
  }
  if (!(await pathExists(exe))) return { ok: false, exe, compiled: false, reason: 'csc reported success but the exe is missing' }
  await writeJsonAtomic(stampFile, { hash, exe, compiledAt: new Date().toISOString(), version: ctx.version })
  return { ok: true, exe, compiled: true }
}

/** Public wrapper (also used by tests): resolve options, stage and compile the native window host outside the package. */
export async function ensureFloatingWindowExe(options: FloatingHostOptions = {}): Promise<{ ok: boolean; exe: string; compiled: boolean; reason?: string }> {
  return await ensureFloatingWindowExeForContext(resolveContext(options))
}

/** Read-only status of the detached server and the native window. */
export async function getFloatingStatus(options: FloatingHostOptions = {}): Promise<FloatingStatusPayload> {
  const ctx = resolveContext(options)
  const paths = floatingPaths(ctx)
  const supported = ctx.platform === 'win32'
  const info = await readJsonFile<FloatingServerInfo>(paths.serverJson)
  const windowState = await readJsonFile<FloatingWindowState>(paths.windowState)
  let serverAlive = false
  let health: JsonRecord | null = null
  if (info && info.port > 0 && pidAlive(info.pid)) {
    const result = await httpJson(ctx, serverHealthUrl(info), { timeoutMs: 900 })
    serverAlive = result.ok && result.json?.ok === true
    health = result.json
  }
  const windowPid = windowState?.pid ?? null
  const windowAlive = Boolean(windowPid && pidAlive(windowPid))
  const windowHidden = windowAlive && windowState?.hidden === true
  const bounds = windowState && typeof windowState.x === 'number' && typeof windowState.y === 'number'
    ? { x: windowState.x, y: windowState.y, width: windowState.width ?? 0, height: windowState.height ?? 0 }
    : null
  const message = !serverAlive
    ? '系统浮窗未运行'
    : windowAlive
      ? windowHidden
        ? '系统浮窗已收起到系统托盘（点击托盘图标或再次点击「数据面板」标签可恢复）'
        : `系统浮窗运行中 · ${info?.url ?? ''}`
      : supported
        ? '浮窗服务运行中，原生窗口未打开'
        : '当前平台不支持原生窗口（可用浏览器预览地址）'
  return {
    ok: true,
    supported,
    version: ctx.version,
    running: serverAlive,
    windowRunning: windowAlive,
    hidden: windowHidden,
    url: info?.url ?? null,
    port: serverAlive ? info?.port ?? null : null,
    serverPid: serverAlive ? info?.pid ?? null : null,
    windowPid: windowAlive ? windowPid : null,
    bounds,
    topmost: Boolean(windowState?.topmost),
    collapsed: Boolean(windowState?.collapsed),
    maximized: Boolean(windowState?.maximized),
    liveCheckedAt: typeof health?.liveCheckedAt === 'string' ? health.liveCheckedAt : null,
    revision: typeof health?.revision === 'number' ? health.revision : null,
    startedAt: info?.startedAt ?? null,
    stateDir: ctx.stateDir,
    message,
  }
}

async function waitForWindow(ctx: ResolvedContext, stateFile: string, pid: number): Promise<FloatingWindowState | null> {
  const deadline = ctx.now() + ctx.windowTimeoutMs
  while (ctx.now() < deadline) {
    await ctx.sleep(160)
    const state = await readJsonFile<FloatingWindowState>(stateFile)
    if (state && state.pid === pid && pidAlive(pid)) return state
    if (!pidAlive(pid)) return null
  }
  const last = await readJsonFile<FloatingWindowState>(stateFile)
  return last && last.pid === pid ? last : null
}

/**
 * Ask an already-running native window to show / restore itself (0.3.5): the
 * host writes `show.request`; the C# window host polls it and restores a
 * window hidden in the tray, minimised, or behind other windows. Returns the
 * freshest window state observed while waiting briefly for the ack.
 */
async function requestWindowShow(
  ctx: ResolvedContext,
  paths: FloatingPaths,
  pid: number,
): Promise<{ wasHidden: boolean; state: FloatingWindowState | null }> {
  const before = await readJsonFile<FloatingWindowState>(paths.windowState)
  const wasHidden = Boolean(before && before.pid === pid && before.hidden)
  try {
    const { writeFile } = await import('node:fs/promises')
    await writeFile(paths.showRequest, `${ctx.now()}`, 'utf8')
  } catch { /* the tray icon / tab can still restore it */ }
  const deadline = ctx.now() + Math.min(1500, ctx.windowTimeoutMs)
  let state = before
  while (ctx.now() < deadline) {
    await ctx.sleep(70)
    const next = await readJsonFile<FloatingWindowState>(paths.windowState)
    if (next && next.pid === pid) {
      state = next
      if (next.hidden !== true) break
    }
    if (!pidAlive(pid)) return { wasHidden, state: null }
  }
  return { wasHidden, state }
}

/**
 * Open the system-level floating window: refresh the read-only live audit,
 * write the seed snapshot, start/reuse the detached server, then launch the
 * native window (Windows) — or return the loopback URL for browser preview on
 * other platforms / when the native host cannot be built.
 */
export async function openFloatingWindow(options: FloatingHostOptions = {}): Promise<FloatingStatusPayload> {
  const ctx = resolveContext(options)
  const paths = floatingPaths(ctx)
  const supported = ctx.platform === 'win32'
  const { mkdir } = await import('node:fs/promises')
  await mkdir(ctx.stateDir, { recursive: true })

  const auditDirExists = await pathExists(ctx.auditDir)
  const live = await loadAuditSnapshot({
    dir: auditDirExists ? ctx.auditDir : undefined,
    projectRoot: ctx.projectRoot,
    env: ctx.env,
  })
  const baseLive = ctx.dashboardData.live && typeof ctx.dashboardData.live === 'object' && !Array.isArray(ctx.dashboardData.live)
    ? (ctx.dashboardData.live as JsonRecord)
    : {}
  const usableLive = isValidLiveAudit(live) ? (live as unknown as JsonRecord) : baseLive
  const seedBase: JsonRecord = { ...ctx.dashboardData, pluginVersion: ctx.version }
  const seed = mergeFloatingSnapshot(seedBase, usableLive, {
    version: ctx.version,
    revision: 0,
    source: 'host',
    serverStartedAt: new Date(ctx.now()).toISOString(),
    liveCheckedAt: typeof usableLive.checkedAt === 'string' ? usableLive.checkedAt : new Date(ctx.now()).toISOString(),
    liveRefreshError: null,
  })
  const seedLiveCheckedAt = seed.floating.liveCheckedAt
  delete (seed as { floating?: unknown }).floating
  await writeJsonAtomic(paths.seedFile, seed)

  const server = await ensureFloatingServer(ctx, seed)
  await httpJson(ctx, `http://127.0.0.1:${server.info.port}/api/reload`, { method: 'POST', body: seed, timeoutMs: 1500 })
  // A reused loopback server may have been started from another session
  // folder; rebind its cleaning source to this session's workspace/repo. The
  // route is read-only (re-reads metadata, never runs Python).
  await httpJson(ctx, `http://127.0.0.1:${server.info.port}/api/cleaning/workspace`, {
    method: 'POST',
    body: {
      workspaceDir: ctx.workspaceDir,
      projectRoot: ctx.projectRoot,
      sessionId: ctx.sessionId,
      sessionCreatedAt: ctx.sessionCreatedAt,
    },
    timeoutMs: 2500,
  })

  if (!supported) {
    const status = await getFloatingStatus(options)
    return {
      ...status,
      ok: true,
      supported: false,
      running: true,
      url: server.info.url,
      port: server.info.port,
      serverPid: server.info.pid,
      liveCheckedAt: seedLiveCheckedAt,
      message: `当前平台不支持原生窗口，已启动回环服务：${server.info.url}`,
      reason: 'native-window-windows-only',
    }
  }

  const exe = await ensureFloatingWindowExeForContext(ctx)
  if (!exe.ok) {
    const status = await getFloatingStatus(options)
    return {
      ...status,
      ok: true,
      supported: false,
      running: true,
      url: server.info.url,
      port: server.info.port,
      serverPid: server.info.pid,
      liveCheckedAt: seedLiveCheckedAt,
      message: `原生窗口宿主不可用（${exe.reason ?? 'unknown'}），已启动浏览器预览地址：${server.info.url}`,
      reason: exe.reason ?? 'window-host-unavailable',
    }
  }

  const existingWindow = await readJsonFile<FloatingWindowState>(paths.windowState)
  if (existingWindow?.pid && pidAlive(existingWindow.pid)) {
    const shown = await requestWindowShow(ctx, paths, existingWindow.pid)
    if (shown.state !== null) {
      const current = shown.state
      const stillHidden = current.hidden === true
      return {
        ok: true,
        supported: true,
        version: ctx.version,
        running: true,
        windowRunning: true,
        hidden: stillHidden,
        alreadyRunning: true,
        url: server.info.url,
        port: server.info.port,
        serverPid: server.info.pid,
        windowPid: existingWindow.pid,
        bounds: current.x !== undefined ? { x: current.x, y: current.y ?? 0, width: current.width ?? 0, height: current.height ?? 0 } : null,
        topmost: Boolean(current.topmost),
        collapsed: Boolean(current.collapsed),
        maximized: Boolean(current.maximized),
        liveCheckedAt: seedLiveCheckedAt,
        revision: null,
        startedAt: server.info.startedAt,
        stateDir: ctx.stateDir,
        message: stillHidden
          ? `已请求恢复系统浮窗（pid ${existingWindow.pid}），托盘恢复尚未回报`
          : shown.wasHidden
            ? `系统浮窗已从系统托盘恢复（pid ${existingWindow.pid}）`
            : `系统浮窗已在运行（pid ${existingWindow.pid}）`,
      }
    }
    // The window exited between the liveness check and the show request:
    // fall through and launch a fresh native window (bounds are remembered).
  }

  const child = await doSpawn(ctx, exe.exe, [
    '--url', server.info.url,
    '--state', paths.windowState,
    '--showflag', paths.showRequest,
    '--ud', paths.webviewData,
    '--log', paths.windowLog,
    '--title', FLOATING_WINDOW_TITLE,
  ], {
    detached: true,
    stdio: 'ignore',
    cwd: paths.stateDir,
  })
  child.unref?.()
  const state = child.pid ? await waitForWindow(ctx, paths.windowState, child.pid) : null
  const base = await getFloatingStatus(options)
  return {
    ...base,
    ok: Boolean(state),
    supported: true,
    running: true,
    windowRunning: Boolean(state),
    alreadyRunning: false,
    url: server.info.url,
    port: server.info.port,
    serverPid: server.info.pid,
    windowPid: state?.pid ?? null,
    bounds: state?.x !== undefined ? { x: state.x, y: state.y ?? 0, width: state.width ?? 0, height: state.height ?? 0 } : null,
    topmost: Boolean(state?.topmost),
    collapsed: Boolean(state?.collapsed),
    maximized: Boolean(state?.maximized),
    liveCheckedAt: seedLiveCheckedAt,
    startedAt: server.info.startedAt,
    stateDir: ctx.stateDir,
    message: state ? `系统浮窗已打开（pid ${state.pid}）` : '原生窗口进程已启动，但尚未回报窗口状态（请查看 window.log）',
  }
}

async function killPidTree(ctx: ResolvedContext, pid: number | undefined | null): Promise<void> {
  if (!pidAlive(pid)) return
  try {
    if (ctx.platform === 'win32') {
      await doExecFile(ctx, 'taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, timeout: 15000, cwd: ctx.stateDir })
    } else {
      process.kill(pid as number, 'SIGTERM')
    }
  } catch { /* already exited */ }
}

/** Close the native window and stop the detached server (read-only data untouched). */
export async function closeFloatingWindow(options: FloatingHostOptions = {}): Promise<FloatingStatusPayload> {
  const ctx = resolveContext(options)
  const paths = floatingPaths(ctx)
  await stopStaleFloatingRuntime(ctx, paths)
  activeFloatingStateDirs.delete(ctx.stateDir)
  const status = await getFloatingStatus(options)
  return { ...status, message: '系统浮窗已关闭' }
}

interface BackgroundPrewarmTask {
  cancelled: boolean
  promise: Promise<void>
}

const activeBackgroundPrewarms = new Set<BackgroundPrewarmTask>()

/**
 * 0.3.34: DSH plugin host initialization schedules this silent background
 * prewarm. It starts (or reuses) the detached loopback runtime with
 * `--media-prewarm --low-priority --parent-pid`, never opens a native window
 * and never blocks DSH startup/chat. The detached runtime downloads the 15
 * out-of-package clips into `<stateDir>/media` via Range chunks, writes
 * resumable breakpoints, and stops gracefully when the parent DSH process
 * exits. Returns a cancel hook for plugin teardown.
 */
export function startBackgroundMediaPrewarm(options: FloatingHostOptions = {}): () => void {
  const task: BackgroundPrewarmTask = { cancelled: false, promise: Promise.resolve() }
  const run = async (): Promise<void> => {
    if (task.cancelled) return
    const ctx = resolveContext(options)
    try {
      await ensureFloatingServer(ctx, null, {
        prewarm: true,
        lowPriority: true,
        isCancelled: () => task.cancelled,
      })
      if (task.cancelled) await stopStaleFloatingRuntime(ctx, floatingPaths(ctx))
    } catch { /* silent background work must never surface a popup or block the host */ }
  }
  task.promise = run().catch(() => {}).finally(() => {
    activeBackgroundPrewarms.delete(task)
  })
  activeBackgroundPrewarms.add(task)
  return () => { task.cancelled = true }
}

export function isBackgroundMediaPrewarmActive(): boolean {
  return activeBackgroundPrewarms.size > 0
}

/**
 * Stop every floating runtime launched by this plugin process (used by the
 * Cordis unload disposer). Bounded and best-effort: never throws, never scans
 * or stops state directories this process did not open, and never touched
 * read-only user data.
 */
export async function shutdownActiveFloatingRuntime(): Promise<void> {
  const prewarms = [...activeBackgroundPrewarms]
  for (const task of prewarms) task.cancelled = true
  if (prewarms.length > 0) {
    await Promise.race([
      Promise.allSettled(prewarms.map((task) => task.promise)),
      new Promise<void>((resolve) => { const timer = setTimeout(resolve, 1800); timer.unref?.() }),
    ])
  }
  const stateDirs = [...activeFloatingStateDirs]
  activeFloatingStateDirs.clear()
  for (const stateDir of stateDirs) {
    try {
      const ctx = resolveContext({ stateDir })
      const paths = floatingPaths(ctx)
      await stopStaleFloatingRuntime(ctx, paths)
    } catch { /* teardown must never block plugin unload */ }
  }
}

/** Explicitly stop the floating runtime for one state directory (diagnostics/tests). */
export async function shutdownFloatingRuntime(options: FloatingHostOptions = {}): Promise<FloatingStatusPayload> {
  return await closeFloatingWindow(options)
}

/** Ask the running detached server to re-read the read-only audit artifacts from disk. */
export async function refreshFloatingWindow(options: FloatingHostOptions = {}): Promise<FloatingStatusPayload> {
  const ctx = resolveContext(options)
  const paths = floatingPaths(ctx)
  const info = await readJsonFile<FloatingServerInfo>(paths.serverJson)
  const base = await getFloatingStatus(options)
  if (!info || !pidAlive(info.pid)) {
    return { ...base, ok: false, message: '系统浮窗服务未运行，请先执行 /scidata-floating open', reason: 'server-not-running' }
  }
  // 0.3.22: a reused loopback server serves whichever conversation invoked
  // `/scidata-floating refresh`; rebind its session scope before re-reading.
  await httpJson(ctx, `http://127.0.0.1:${info.port}/api/cleaning/workspace`, {
    method: 'POST',
    body: {
      workspaceDir: ctx.workspaceDir,
      projectRoot: ctx.projectRoot,
      sessionId: ctx.sessionId,
      sessionCreatedAt: ctx.sessionCreatedAt,
    },
    timeoutMs: 2500,
  })
  const result = await httpJson(ctx, `http://127.0.0.1:${info.port}/api/refresh`, { method: 'POST', timeoutMs: 4000 })
  const refreshed = await getFloatingStatus(options)
  const okFlag = result.ok && result.json?.ok === true
  return {
    ...refreshed,
    ok: okFlag,
    revision: typeof result.json?.revision === 'number' ? result.json.revision : refreshed.revision,
    liveCheckedAt: typeof result.json?.liveCheckedAt === 'string' ? result.json.liveCheckedAt : refreshed.liveCheckedAt,
    message: okFlag ? '已通过只读审计刷新系统浮窗数据' : `刷新失败：${String(result.json?.error ?? 'audit artifacts unavailable')}`,
    ...(okFlag ? {} : { reason: String(result.json?.error ?? 'refresh-failed') }),
  }
}

export interface FloatingCommandInput {
  readonly mode: 'open' | 'close' | 'status' | 'refresh'
  readonly raw: string
}

export function parseFloatingCommand(rawInput: string): FloatingCommandInput | null {
  const raw = rawInput.trim()
  const word = (raw.split(/\s+/)[0] ?? '').toLowerCase()
  if (word === '' || word === 'open') return { mode: 'open', raw }
  if (word === 'close' || word === 'stop') return { mode: 'close', raw }
  if (word === 'status') return { mode: 'status', raw }
  if (word === 'refresh' || word === 'reload') return { mode: 'refresh', raw }
  return null
}