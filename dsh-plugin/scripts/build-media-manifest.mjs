#!/usr/bin/env node
// Build (or verify) the out-of-package wallpaper/video resource manifest.
//
// Source clips live in this repository under floating/media/ for release
// packaging, but are NOT included in the npm tarball. Runtime downloads the
// byte-identical clips from the GitHub Release asset URLs recorded here and
// verifies every file against its SHA-256 before it is served to the panel.
//
// 0.3.30: scripts/media-clips.json is the pinned clip contract (name, bytes,
// SHA-256, release tag and optional mirror URL). Keeping the hashes pinned lets
// CI verify the manifest even when the new large clips are intentionally not
// committed to git (they live only in Release media-v1.1.0). When a local
// floating/media source file exists it is always re-hashed and checked.
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const PLUGIN_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const MEDIA_DIR = join(PLUGIN_DIR, 'floating', 'media')
const OUT = join(PLUGIN_DIR, 'floating', 'media-manifest.json')
const LOCK_PATH = join(PLUGIN_DIR, 'scripts', 'media-clips.json')
const OWNER = 'wwweeerrr123'
const REPO = 'scidata-pipeline'
const checkOnly = process.argv.includes('--check')

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex')
}

function fail(message) {
  console.error(message)
  process.exit(1)
}

function loadLock() {
  if (!existsSync(LOCK_PATH)) fail('missing scripts/media-clips.json clip contract')
  let lock
  try {
    lock = JSON.parse(readFileSync(LOCK_PATH, 'utf8').replace(/^\uFEFF/, ''))
  } catch (error) {
    fail(`invalid scripts/media-clips.json: ${error instanceof Error ? error.message : String(error)}`)
  }
  if (!lock || lock.schema !== 'scidata-wallpaper-media-clips/v1') fail('scripts/media-clips.json schema mismatch')
  if (lock.repository !== `${OWNER}/${REPO}`) fail('scripts/media-clips.json repository mismatch')
  if (typeof lock.manifestVersion !== 'string' || typeof lock.releaseTag !== 'string') fail('scripts/media-clips.json version/tag missing')
  if (!Array.isArray(lock.clips) || lock.clips.length === 0) fail('scripts/media-clips.json has no clips')
  const names = new Set()
  for (const clip of lock.clips) {
    if (!clip || typeof clip.name !== 'string' || !/^dashboard-\d{2}\.mp4$/.test(clip.name)) fail('invalid clip name in scripts/media-clips.json')
    if (names.has(clip.name)) fail(`duplicate clip in scripts/media-clips.json: ${clip.name}`)
    names.add(clip.name)
    if (!Number.isInteger(clip.bytes) || clip.bytes <= 0) fail(`invalid bytes for ${clip.name}`)
    if (typeof clip.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(clip.sha256)) fail(`invalid sha256 for ${clip.name}`)
    if (typeof clip.releaseTag !== 'string' || !/^media-v\d+\.\d+\.\d+$/.test(clip.releaseTag)) fail(`invalid releaseTag for ${clip.name}`)
    if (clip.fallbackUrl !== undefined && !/^https:\/\//.test(clip.fallbackUrl)) fail(`invalid fallbackUrl for ${clip.name}`)
    if (clip.sourceName !== undefined && typeof clip.sourceName !== 'string') fail(`invalid sourceName for ${clip.name}`)
  }
  return lock
}

function buildManifest(lock) {
  const items = []
  let totalBytes = 0
  for (const clip of lock.clips) {
    const item = {
      name: clip.name,
      bytes: clip.bytes,
      sha256: clip.sha256,
      url: `https://github.com/${OWNER}/${REPO}/releases/download/${clip.releaseTag}/${clip.name}`,
      ...(clip.fallbackUrl ? { fallbackUrls: [clip.fallbackUrl] } : {}),
    }
    totalBytes += clip.bytes
    items.push(item)
  }
  return {
    schema: 'scidata-wallpaper-media/v1',
    version: lock.manifestVersion,
    releaseTag: lock.releaseTag,
    repository: `${OWNER}/${REPO}`,
    totalBytes,
    items,
  }
}

function verifyLocalSources(lock, requireAll) {
  let verified = 0
  let missing = 0
  for (const clip of lock.clips) {
    const full = join(MEDIA_DIR, clip.name)
    if (!existsSync(full)) {
      if (requireAll) fail(`missing source video: ${clip.name}`)
      missing += 1
      continue
    }
    const bytes = readFileSync(full)
    if (bytes.length !== clip.bytes) fail(`source size mismatch for ${clip.name}: expected ${clip.bytes}, got ${bytes.length}`)
    const actual = sha256(bytes)
    if (actual !== clip.sha256) fail(`source SHA-256 mismatch for ${clip.name}: expected ${clip.sha256}, got ${actual}`)
    verified += 1
  }
  return { verified, missing }
}

// In a published npm tarball the source clips are intentionally excluded
// (floating/media/ is not in package.json#files). Keep the packaged manifest
// usable so install-time lifecycle scripts never fail in that environment.
if (checkOnly && !existsSync(MEDIA_DIR)) {
  if (!existsSync(OUT)) fail('missing floating/media-manifest.json and no floating/media source directory')
  let packaged
  try {
    packaged = JSON.parse(readFileSync(OUT, 'utf8').replace(/^\uFEFF/, ''))
  } catch {
    fail('packaged floating/media-manifest.json is invalid JSON')
  }
  if (!packaged || packaged.schema !== 'scidata-wallpaper-media/v1' || !Array.isArray(packaged.items) || packaged.items.length === 0) {
    fail('packaged floating/media-manifest.json is invalid')
  }
  if (existsSync(LOCK_PATH)) {
    const expected = buildManifest(loadLock())
    if (JSON.stringify(packaged) !== JSON.stringify(expected)) fail('packaged floating/media-manifest.json is out of date')
  }
  console.log(`packaged media manifest OK: ${packaged.items.length} clips declared, ${packaged.totalBytes ?? 0} bytes (clips downloaded on demand)`)
  process.exit(0)
}

const lock = loadLock()
const manifest = buildManifest(lock)
const text = JSON.stringify(manifest, null, 2) + '\n'

if (checkOnly) {
  if (!existsSync(OUT)) fail('missing floating/media-manifest.json; run node scripts/build-media-manifest.mjs')
  const current = readFileSync(OUT, 'utf8').replace(/\r\n/g, '\n')
  if (current !== text) fail('floating/media-manifest.json is out of date; run node scripts/build-media-manifest.mjs')
  const { verified, missing } = existsSync(MEDIA_DIR) ? verifyLocalSources(lock, false) : { verified: 0, missing: lock.clips.length }
  console.log(`media manifest OK: ${manifest.items.length} clips, ${manifest.totalBytes} bytes (local sources verified ${verified}/${lock.clips.length}${missing ? `, ${missing} release-only` : ''})`)
} else {
  verifyLocalSources(lock, true)
  writeFileSync(OUT, text, 'utf8')
  console.log(`wrote floating/media-manifest.json: ${manifest.items.length} clips, ${manifest.totalBytes} bytes`)
}
