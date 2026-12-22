// Build the runtime entry with esbuild: one self-contained lib/index.js.
//
// - `packages: 'external'` keeps `@deepseek-ai/*` peer imports and the lazily
//   imported `yaml` parser as real runtime imports (the host provides the
//   former; the plugin declares the latter in `dependencies`).
// - `lib/` is wiped first so stale per-file tsc output can never be published.
import { rm } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import { build } from 'esbuild'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
process.chdir(root)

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
})