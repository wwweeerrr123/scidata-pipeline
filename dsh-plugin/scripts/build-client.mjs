#!/usr/bin/env node
// Assemble the shipped client.js from:
//   - src/client/client.template.js (DSH feedback dock / plugin registration shell)
//   - src/wallpaper/media-client.js + src/wallpaper/video-layer.js (isolated
//     wallpaper / video background layer, 0.3.28)
// The generated client.js stays a single DSH ModuleLoader bundle, while the
// wallpaper layer keeps its own source boundary and cannot drift into
// cleaning/audit/derived-result code.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const TEMPLATE = join(ROOT, 'src', 'client', 'client.template.js')
const MEDIA_CLIENT = join(ROOT, 'src', 'wallpaper', 'media-client.js')
const VIDEO_LAYER = join(ROOT, 'src', 'wallpaper', 'video-layer.js')
const OUT = join(ROOT, 'client.js')
const MARKER = '/* __SCIDATA_WALLPAPER_LAYER__ */'

const eol = (text) => (text.includes('\r\n') ? '\r\n' : '\n')
const toEol = (text, target) => text.replace(/\r\n/g, '\n').replace(/\n/g, target)

const template = readFileSync(TEMPLATE, 'utf8')
if (!template.includes(MARKER)) {
  console.error(`client template is missing ${MARKER}`)
  process.exit(1)
}
const e = eol(template)
const mediaClient = toEol(readFileSync(MEDIA_CLIENT, 'utf8').trimEnd(), e)
const videoLayer = toEol(readFileSync(VIDEO_LAYER, 'utf8').trimEnd(), e)
const block = [
  '// ===== BEGIN GENERATED: isolated wallpaper / video layer (edit src/wallpaper/*.js) =====',
  mediaClient,
  '',
  videoLayer,
  '',
  'const SciDataWallpaper = createSciDataWallpaperLayer(React)',
  '// ===== END GENERATED: isolated wallpaper / video layer =====',
].join(e)
const out = template.replace(MARKER, () => block)
if (process.argv.includes('--check')) {
  if (!existsSync(OUT) || readFileSync(OUT, 'utf8') !== out) {
    console.error('client.js is out of date; run node scripts/build-client.mjs')
    process.exit(1)
  }
  console.log(`client.js bundle OK (${Buffer.byteLength(out)} bytes)`)
} else {
  writeFileSync(OUT, out, 'utf8')
  console.log(`built client.js from template + wallpaper layer (${Buffer.byteLength(out)} bytes)`)
}