// Build the system-level floating data panel (0.3.4):
//   lib/floating-server.js  — detached loopback Node server (esm, node20),
//                             seeds from `bench/dashboard-data-<version>.json`
//   lib/floating-app.js     — vanilla TS/DOM panel (iife, browser, minified)
//   lib/floating-app.css    — copied stylesheet (dark-first, light theme)
//
// The native window host (floating/window/SciDataFloatingWindow.cs + vendored
// WebView2 SDK DLLs under floating/sdk) ships as source in the package and is
// compiled on first use by the DSH plugin host with the in-box csc.exe.
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join, resolve } from 'node:path'
import { build, transform } from 'esbuild'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
process.chdir(root)

const pkg = JSON.parse(await readFile('package.json', 'utf8'))
let dataPath = join('bench', `dashboard-data-${pkg.version}.json`)
if (!existsSync(dataPath)) dataPath = join('bench', `dashboard-data-0.3.3.json`)
const dashboardData = JSON.parse(await readFile(dataPath, 'utf8'))

await mkdir('lib', { recursive: true })

await build({
  absWorkingDir: root,
  entryPoints: ['src/floating/server.ts'],
  outfile: 'lib/floating-server.js',
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node20',
  // 0.3.25: the detached server is staged outside the plugin package (under
  // <stateDir>/runtime). Bundle its pure-JS dependencies (yaml) so running the
  // staged copy never resolves node_modules from inside the package directory.
  packages: 'bundle',
  // yaml's CJS build still calls require("process"); provide a real
  // createRequire shim so the bundled ESM works from any staged directory.
  banner: {
    js: "import { createRequire as __sdCreateRequire } from 'node:module'; const require = __sdCreateRequire(import.meta.url);",
  },
  legalComments: 'none',
  // 0.3.26: minify the detached server bundle as well (smaller package + faster cold parse).
  minify: true,
  sourcemap: false,
  logLevel: 'info',
  define: {
    __SCIDATA_VERSION__: JSON.stringify(pkg.version),
    __SCIDATA_DATA__: JSON.stringify(dashboardData),
  },
})

await build({
  absWorkingDir: root,
  entryPoints: ['src/floating/app.ts'],
  outfile: 'lib/floating-app.js',
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: 'chrome110',
  legalComments: 'none',
  minify: true,
  sourcemap: false,
  logLevel: 'info',
})

// 0.3.26: minify the shipped stylesheet (source app.css stays readable for tests/devs).
const cssSource = await readFile('src/floating/app.css', 'utf8')
const cssMin = await transform(cssSource, { loader: 'css', minify: true, target: 'chrome110', legalComments: 'none' })
await writeFile('lib/floating-app.css', cssMin.code, 'utf8')

for (const file of ['lib/floating-server.js', 'lib/floating-app.js', 'lib/floating-app.css']) {
  const info = await stat(file)
  console.log(`  ${file}  ${info.size.toLocaleString('en-US')} B`)
}
