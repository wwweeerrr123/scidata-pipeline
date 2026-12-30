#!/usr/bin/env node
// Build (or verify) the out-of-package wallpaper/video resource manifest.
//
// Source clips live in this repository under floating/media/ for release
// packaging, but are NOT included in the npm tarball. Runtime downloads the
// byte-identical clips from the GitHub Release asset URLs recorded here and
// verifies every file against its SHA-256 before it is served to the panel.
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const PLUGIN_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const MEDIA_DIR = join(PLUGIN_DIR, 'floating', 'media')
const OUT = join(PLUGIN_DIR, 'floating', 'media-manifest.json')
const OWNER = 'wwweeerrr123'
const REPO = 'scidata-pipeline'
const RELEASE_TAG = 'media-v1.0.0'
const NAMES = Array.from({ length: 7 }, (_, index) => `dashboard-0${index + 1}.mp4`)
const checkOnly = process.argv.includes('--check')

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex')
}

// In a published npm tarball the source clips are intentionally excluded
// (floating/media/ is not in package.json#files). Keep the packaged manifest
// usable so install-time lifecycle scripts never fail in that environment.
if (checkOnly && !existsSync(MEDIA_DIR)) {
  if (!existsSync(OUT)) {
    console.error('missing floating/media-manifest.json and no floating/media source directory')
    process.exit(1)
  }
  const packaged = JSON.parse(readFileSync(OUT, 'utf8'))
  const names = Array.isArray(packaged.items) ? packaged.items.map((item) => item?.name) : []
  if (packaged.schema !== 'scidata-wallpaper-media/v1' || names.length !== NAMES.length || NAMES.some((name) => !names.includes(name))) {
    console.error('packaged floating/media-manifest.json is invalid')
    process.exit(1)
  }
  console.log(`packaged media manifest OK: ${names.length} clips declared, ${packaged.totalBytes ?? 0} bytes (clips downloaded on demand)`)
  process.exit(0)
}

const items = []
let totalBytes = 0
for (const name of NAMES) {
  const full = join(MEDIA_DIR, name)
  if (!existsSync(full)) throw new Error(`missing source video: ${name}`)
  const bytes = readFileSync(full)
  const item = {
    name,
    bytes: bytes.length,
    sha256: sha256(bytes),
    url: `https://github.com/${OWNER}/${REPO}/releases/download/${RELEASE_TAG}/${name}`,
    fallbackUrls: [
      `https://raw.githubusercontent.com/${OWNER}/${REPO}/${RELEASE_TAG}/dsh-plugin/floating/media/${name}`,
    ],
  }
  totalBytes += bytes.length
  items.push(item)
}
const manifest = {
  schema: 'scidata-wallpaper-media/v1',
  version: '1.0.0',
  releaseTag: RELEASE_TAG,
  repository: `${OWNER}/${REPO}`,
  totalBytes,
  items,
}
const text = JSON.stringify(manifest, null, 2) + '\n'
if (checkOnly) {
  if (!existsSync(OUT)) {
    console.error('missing floating/media-manifest.json; run node scripts/build-media-manifest.mjs')
    process.exit(1)
  }
  const current = readFileSync(OUT, 'utf8').replace(/\r\n/g, '\n')
  if (current !== text) {
    console.error('floating/media-manifest.json is out of date; run node scripts/build-media-manifest.mjs')
    process.exit(1)
  }
  console.log(`media manifest OK: ${items.length} clips, ${totalBytes} bytes`)
} else {
  writeFileSync(OUT, text, 'utf8')
  console.log(`wrote floating/media-manifest.json: ${items.length} clips, ${totalBytes} bytes`)
}