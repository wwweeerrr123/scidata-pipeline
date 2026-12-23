#!/usr/bin/env node
// Plugin-vs-CLI consistency check for the P0 `bench/quality` scenarios.
// Consumes the bundle emitted by quality_bench.py, runs the built DSH plugin
// tools (scidata_run / scidata_validate with baselinePath) against the same
// Python CLI under the same Python package copy, and compares deterministic
// summary JSON + cleaned.csv SHA-256 (run) or ok/exit verdict (validate).

import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { isDeepStrictEqual } from 'node:util'

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url))
const PLUGIN_DIR = resolve(SCRIPT_DIR, '..')
const REPO_DIR = resolve(PLUGIN_DIR, '..')

function parseArgs(argv) {
  const args = {}
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i]
    if (!key.startsWith('--')) continue
    const next = argv[i + 1]
    if (next === undefined || next.startsWith('--')) args[key.slice(2)] = true
    else { args[key.slice(2)] = next; i += 1 }
  }
  return args
}

const cli = parseArgs(process.argv.slice(2))
const python = cli.python
const bundlePath = cli.bundle
if (!python || !bundlePath) {
  console.error('usage: quality-plugin.mjs --bundle <scenarios.json> --python <python> --pydeps <paths> [--plugin <lib/index.js>] [--json <out>]')
  process.exit(2)
}
const pluginEntry = resolve(cli.plugin ?? join(PLUGIN_DIR, 'lib', 'index.js'))
if (!existsSync(pluginEntry)) {
  console.error(`plugin entry not found: ${pluginEntry} (run pnpm run build first)`)
  process.exit(2)
}
const bundleDir = dirname(resolve(bundlePath))
const bundle = JSON.parse(readFileSync(resolve(bundlePath), 'utf8'))
const pythonDeps = cli.pydeps ?? ''
const workRoot = cli.workdir ? resolve(cli.workdir) : mkdtempSync(join(tmpdir(), 'scidata-quality-plugin-'))
if (cli.workdir) rmSync(workRoot, { recursive: true, force: true })
mkdirSync(workRoot, { recursive: true })

const pluginRoot = join(workRoot, 'plugin')
const baselineRoot = join(workRoot, 'baseline')

const cleanEnv = { ...process.env }
delete cleanEnv.PYTHONPATH
delete cleanEnv.SCIDATA_TIMEOUT_MS
delete cleanEnv.SCIDATA_MAX_OUTPUT_BYTES
delete cleanEnv.SCIDATA_PYTHON
delete cleanEnv.SCIDATA_PROJECT_ROOT

function envFor(root) {
  const pythonPath = [join(root, 'pkg'), pythonDeps].filter(Boolean).join(delimiter)
  return { ...cleanEnv, PYTHONPATH: pythonPath }
}

function writeFile(root, rel, text) {
  const target = join(root, rel)
  mkdirSync(dirname(target), { recursive: true })
  writeFileSync(target, text, 'utf8')
}

for (const root of [pluginRoot, baselineRoot]) {
  mkdirSync(join(root, 'out'), { recursive: true })
  mkdirSync(join(root, 'configs'), { recursive: true })
  mkdirSync(join(root, 'contracts'), { recursive: true })
  cpSync(join(REPO_DIR, 'src', 'scidata_pipeline'), join(root, 'pkg', 'scidata_pipeline'), { recursive: true })
  cpSync(join(bundleDir, 'inputs'), join(root, 'inputs'), { recursive: true })
  writeFile(root, 'contracts/drift_baseline.contract.yaml', bundle.contract)
  for (const [name, template] of Object.entries(bundle.configs ?? {})) {
    const rendered = String(template).replaceAll('{{ROOT}}', root.replaceAll('\\', '/'))
    writeFile(root, `configs/${name}`, rendered)
  }
}

const mod = await import(pathToFileURL(pluginEntry).href)
const pluginVersion = mod.PLUGIN_VERSION ?? 'unknown'

function newBundle() {
  return mod.createScidataBundle({
    projectRoot: pluginRoot,
    pythonPath: python,
    env: envFor(pluginRoot),
    timeoutMs: 180000,
    maxOutputBytes: 4 * 1024 * 1024,
  })
}

function tool(bundleObj, name) {
  const found = bundleObj.tools.find(item => item.name === name)
  if (!found) throw new Error(`missing tool ${name}`)
  return found
}

const SAVED_LINE = /^\[4\/4\]\s*结果已保存:\s*(.+?)\s*\|\s*(.+?)\s*$/
function parseSaved(stdout) {
  for (const line of String(stdout).split(/\r?\n/)) {
    const match = SAVED_LINE.exec(line.trim())
    if (match && match[1] && match[2]) return { cleaned: match[1].trim(), summary: match[2].trim() }
  }
  return null
}

function sha256(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex')
}

function runBaseline(scenario) {
  const config = `configs/${scenario.config}`
  const args = scenario.kind === 'run'
    ? ['-m', 'scidata_pipeline', 'clean', '--config', config]
    : ['-m', 'scidata_pipeline', 'validate', '--config', config, '--baseline', `contracts/${scenario.baseline.split('/').pop()}`]
  const res = spawnSync(python, args, {
    cwd: baselineRoot,
    env: envFor(baselineRoot),
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
  return { status: res.status, stdout: res.stdout ?? '', stderr: res.stderr ?? '' }
}

const samples = []
for (const scenario of bundle.scenarios ?? []) {
  const bundleObj = newBundle()
  let pluginValue
  try {
    const toolName = scenario.kind === 'run' ? 'scidata_run' : 'scidata_validate'
    const configPath = `configs/${scenario.config}`
    const args = scenario.kind === 'run'
      ? { configPath }
      : { configPath, baselinePath: scenario.baseline }
    pluginValue = await tool(bundleObj, toolName).execute(args, { signal: new AbortController().signal })
  } finally {
    bundleObj.dispose()
  }
  const base = runBaseline(scenario)
  const pluginOk = pluginValue.ok === true
  const baselineOk = base.status === 0
  const okMatch = pluginOk === baselineOk
  const exitCodeMatch = pluginValue.exitCode === base.status
  let summaryMatch = true
  let cleanedMatch = true
  let verdictMatch = true
  if (scenario.kind === 'run') {
    const saved = parseSaved(base.stdout)
    if (saved && pluginValue.cleanedPath && pluginValue.summaryPath) {
      const pluginSummary = JSON.parse(readFileSync(pluginValue.summaryPath, 'utf8'))
      const baseSummary = JSON.parse(readFileSync(saved.summary, 'utf8'))
      delete pluginSummary.manifest
      delete baseSummary.manifest
      summaryMatch = isDeepStrictEqual(pluginSummary, baseSummary)
      cleanedMatch = sha256(pluginValue.cleanedPath) === sha256(saved.cleaned)
    } else {
      summaryMatch = false
      cleanedMatch = false
    }
  } else {
    verdictMatch = pluginOk === baselineOk
    if (scenario.expectFail !== undefined) {
      verdictMatch = verdictMatch && pluginOk === !scenario.expectFail && baselineOk === !scenario.expectFail
    }
  }
  const match = okMatch && exitCodeMatch && summaryMatch && cleanedMatch && verdictMatch
  const sample = {
    id: scenario.id,
    kind: scenario.kind,
    okMatch,
    exitCodeMatch,
    summaryMatch,
    cleanedMatch,
    verdictMatch,
    match,
    plugin: { ok: pluginOk, exitCode: pluginValue.exitCode, errorCode: pluginValue.error?.code ?? null },
    baseline: { ok: baselineOk, exitCode: base.status },
  }
  samples.push(sample)
  console.log(`${match ? 'OK  ' : 'FAIL'} ${scenario.id} | ok=${String(pluginOk)}/${String(baselineOk)} exit=${String(pluginValue.exitCode)}/${String(base.status)} summary=${String(summaryMatch)} cleaned=${String(cleanedMatch)}`)
}

const matched = samples.filter(item => item.match).length
const report = {
  matched,
  total: samples.length,
  ratio: samples.length ? Number((matched / samples.length).toFixed(4)) : 0,
  pluginVersion,
  workRoot,
  samples,
}
const jsonOut = cli.json ? resolve(cli.json) : join(workRoot, 'quality-plugin.json')
writeFileSync(jsonOut, `${JSON.stringify(report, null, 2)}\n`, 'utf8')
console.log(`plugin-vs-cli: ${matched}/${samples.length} matched | report: ${jsonOut}`)
if (!cli['keep-workdir'] && !cli.json) rmSync(workRoot, { recursive: true, force: true })
process.exit(matched === samples.length ? 0 : 1)