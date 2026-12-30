// Build the runtime entry with esbuild: one self-contained lib/index.js.
//
// - `packages: 'external'` keeps `@deepseek-ai/*` peer imports and the lazily
//   imported `yaml` parser as real runtime imports (the host provides the
//   former; the plugin declares the latter in `dependencies`).
// - `__SCIDATA_VERSION__` / `__SCIDATA_DASHBOARD_DATA__` are compiled in from
//   package.json + the real-run snapshot `bench/dashboard-data-<version>.json`
//   so the host half can seed the 0.3.4 floating panel without extra I/O.
// - `lib/` is wiped first so stale per-file tsc output can never be published.
import { existsSync } from 'node:fs'
import { readFile, rm } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { dirname, join, resolve } from 'node:path'
import { build } from 'esbuild'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
process.chdir(root)

const pkg = JSON.parse(await readFile('package.json', 'utf8'))
let dataPath = join('bench', `dashboard-data-${pkg.version}.json`)
if (!existsSync(dataPath)) dataPath = join('bench', `dashboard-data-0.3.3.json`)
const dashboardData = JSON.parse(await readFile(dataPath, 'utf8'))
// 0.3.28: wallpaper clips are an out-of-package resource pack. The manifest
// (URLs + byte sizes + SHA-256) is tiny and compiled into the host bundle so
// runtime staging can always fall back to it when the source tree is absent.
let mediaManifestPath = join('floating', 'media-manifest.json')
if (!existsSync(mediaManifestPath)) mediaManifestPath = join('floating', 'media-manifest.empty.json')
const mediaManifest = existsSync(mediaManifestPath)
  ? JSON.parse(await readFile(mediaManifestPath, 'utf8'))
  : null

await rm('lib', { recursive: true, force: true })
await build({
  absWorkingDir: root,
  entryPoints: ['src/index.ts'],
  outfile: 'lib/index.js',
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node20',
  packages: 'external',
  legalComments: 'none',
  sourcemap: false,
  logLevel: 'info',
  define: {
    __SCIDATA_VERSION__: JSON.stringify(pkg.version),
    __SCIDATA_DASHBOARD_DATA__: JSON.stringify(dashboardData),
    __SCIDATA_MEDIA_MANIFEST__: JSON.stringify(mediaManifest),
  },
})