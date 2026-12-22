#!/usr/bin/env node
// Real comparative benchmark: DSH plugin (this package) vs direct Python CLI baseline.
//
// What it does, per workload sample:
//   1. runs the plugin tool in-process (built lib/index.js, real Python child)
//   2. runs the equivalent Python CLI command (python -m scidata_pipeline ...)
//   3. compares ok/exitCode, deterministic summary JSON (manifest excluded) and
//      cleaned.csv sha256 between the two sides
//   4. times a cold call (fresh bundle: no capability cache, lazy yaml not yet
//      loaded) and N warm calls (same bundle reused), plus N baseline CLI calls
//
// Usage (Windows example):
//   node bench/bench.mjs --label 0.2.8 --python <python.exe> \
//     --pydeps "<dir with PyYAML/pandas>" [--plugin <lib/index.js>] \
//     [--iterations 5] [--workdir <dir>] [--json <out.json>]
//
// Each side gets its own copy of src/scidata_pipeline under <root>/pkg and its
// own PYTHONPATH, so the Python pipeline's PROJECT_ROOT (= package root's
// parent) is that side's workspace: plugin and baseline never share files.
//
// The plugin entry defaults to ../lib/index.js (run `pnpm run build` first).
// Exits non-zero if any sample disagrees between plugin and baseline.

import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { performance } from 'node:perf_hooks'

const BENCH_DIR = dirname(fileURLToPath(import.meta.url))
const PLUGIN_DIR = resolve(BENCH_DIR, '..')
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
if (!python) {
  console.error('missing --python <python executable>')
  process.exit(2)
}
const pythonDeps = cli.pydeps ?? ''
const iterations = Number(cli.iterations ?? 5)
const label = cli.label ?? 'plugin'
const pluginEntry = resolve(cli.plugin ?? join(PLUGIN_DIR, 'lib', 'index.js'))
if (!existsSync(pluginEntry)) {
  console.error(`plugin entry not found: ${pluginEntry} (run pnpm run build first)`)
  process.exit(2)
}
const workRoot = cli.workdir
  ? resolve(cli.workdir)
  : mkdtempSync(join(tmpdir(), 'scidata-bench-'))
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

/** Environment for running Python against one side's isolated package copy. */
function envFor(root) {
  const pythonPath = [join(root, 'pkg'), pythonDeps].filter(Boolean).join(delimiter)
  return { ...cleanEnv, PYTHONPATH: pythonPath }
}

// ---------------------------------------------------------------- workspace

function write(root, rel, text) {
  const file = join(root, rel)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, text, 'utf8')
}

function syntheticCsv(rows = 4000) {
  const lines = ['sim_id,step,value,latency,cost_ms']
  for (let i = 0; i < rows; i += 1) {
    const sim = `S${String(Math.floor(i / 4) + 1).padStart(3, '0')}`
    const step = (i % 4) + 1
    let value = 100 + ((i * 37) % 41 - 20) * 0.35 + Math.sin(i / 7) * 0.8
    let latency = 12 + ((i * 13) % 17 - 8) * 0.25
    if (i % 97 === 13) value = Number.NaN
    if (i % 211 === 7) value += 40
    if (i % 173 === 5) latency = Number.NaN
    if (i % 307 === 11) latency += 9
    lines.push(`${sim},${step},${Number.isNaN(value) ? '' : value.toFixed(3)},${Number.isNaN(latency) ? '' : latency.toFixed(3)},${(110 + (i % 23)).toFixed(0)}`)
  }
  return `${lines.join('\n')}\n`
}

const VALIDATE_FAIL_SCHEMA = `# schema failure: required column does not exist
input: examples/sample_raw.csv
value_columns: [value]
cost_column: cost_ms
id_columns: [sim_id]
output_cleaned: examples/fail-cleaned.csv
output_summary: examples/fail-summary.json
schema:
  required: [sim_id, step, value, cost_ms, does_not_exist]
`

const VALIDATE_FAIL_QUALITY = `# quality failure: value_range excludes the real data
input: examples/sample_raw.csv
value_columns: [value]
cost_column: cost_ms
id_columns: [sim_id]
output_cleaned: examples/fail-cleaned.csv
output_summary: examples/fail-summary.json
schema:
  required: [sim_id, step, value, cost_ms]
quality:
  min_rows: 1
  value_range:
    value: [0, 50]
`

const LARGE_CONFIG = `input: samples/large_sim.csv
output_cleaned: out/large_cleaned.csv
output_summary: out/large_summary.json
value_columns: [value, latency]
cost_column: cost_ms
id_columns: [sim_id, step]
iqr_k: 1.5
outlier_method: mad
mad_k: 3.0
fill_strategy: median
`

for (const root of [pluginRoot, baselineRoot]) {
  mkdirSync(join(root, 'configs'), { recursive: true })
  mkdirSync(join(root, 'examples'), { recursive: true })
  mkdirSync(join(root, 'samples'), { recursive: true })
  mkdirSync(join(root, 'out'), { recursive: true })
  cpSync(join(REPO_DIR, 'src', 'scidata_pipeline'), join(root, 'pkg', 'scidata_pipeline'), { recursive: true })
  cpSync(join(REPO_DIR, 'configs', 'demo.yaml'), join(root, 'configs', 'demo.yaml'))
  cpSync(join(REPO_DIR, 'examples', 'sample_raw.csv'), join(root, 'examples', 'sample_raw.csv'))
  write(root, 'samples/large_sim.csv', syntheticCsv())
  write(root, 'configs/large.yaml', LARGE_CONFIG)
  write(root, 'configs/validate-fail-schema.yaml', VALIDATE_FAIL_SCHEMA)
  write(root, 'configs/validate-fail-quality.yaml', VALIDATE_FAIL_QUALITY)
}

// ------------------------------------------------------- baseline YAML derive

/** Independent override derivation using PyYAML (not the plugin's yaml parser). */
function deriveBaselineConfig(baseRel, outRel, chunksize, outlierMethod) {
  const script = [
    'import sys, yaml',
    'src, dst, chunksize, method = sys.argv[1:5]',
    "cfg = yaml.safe_load(open(src, encoding='utf-8'))",
    "if chunksize != '-': cfg['chunksize'] = int(chunksize)",
    "if method != '-':",
    "    cfg['outlier_method'] = method",
    "    cfg['outlier_chain'] = []",
    "open(dst, 'w', encoding='utf-8').write(yaml.safe_dump(cfg, allow_unicode=True, sort_keys=False))",
  ].join('\n')
  const res = spawnSync(python, ['-c', script, join(baselineRoot, baseRel), join(baselineRoot, outRel), String(chunksize ?? '-'), outlierMethod ?? '-'], {
    cwd: baselineRoot, env: envFor(baselineRoot), encoding: 'utf8',
  })
  if (res.status !== 0) throw new Error(`baseline config derivation failed: ${res.stderr}`)
}

// ------------------------------------------------------------------ samples

const SAMPLES = [
  {
    id: 'W1-demo',
    title: 'scidata_demo vs python -m scidata_pipeline demo',
    kind: 'demo',
    pluginArgs: {},
    baselineArgs: ['-m', 'scidata_pipeline', 'demo'],
  },
  {
    id: 'W2-run-default',
    title: 'scidata_run configs/demo.yaml vs clean --config configs/demo.yaml',
    kind: 'run',
    pluginArgs: { configPath: 'configs/demo.yaml' },
    baselineArgs: ['-m', 'scidata_pipeline', 'clean', '--config', 'configs/demo.yaml'],
  },
  {
    id: 'W3-override-17-mad',
    title: 'scidata_run chunksize=17 + outlierMethod=mad vs clean on PyYAML-derived config',
    kind: 'run',
    pluginArgs: { configPath: 'configs/demo.yaml', chunksize: 17, outlierMethod: 'mad' },
    derived: { from: 'configs/demo.yaml', to: 'configs/w3.yaml', chunksize: 17, outlierMethod: 'mad' },
    baselineArgs: ['-m', 'scidata_pipeline', 'clean', '--config', 'configs/w3.yaml'],
  },
  {
    id: 'W4-override-9-zscore',
    title: 'scidata_run chunksize=9 + outlierMethod=zscore vs clean on PyYAML-derived config',
    kind: 'run',
    pluginArgs: { configPath: 'configs/demo.yaml', chunksize: 9, outlierMethod: 'zscore' },
    derived: { from: 'configs/demo.yaml', to: 'configs/w4.yaml', chunksize: 9, outlierMethod: 'zscore' },
    baselineArgs: ['-m', 'scidata_pipeline', 'clean', '--config', 'configs/w4.yaml'],
  },
  {
    id: 'W5-override-5-percentile',
    title: 'scidata_run chunksize=5 + outlierMethod=percentile vs clean on PyYAML-derived config',
    kind: 'run',
    pluginArgs: { configPath: 'configs/demo.yaml', chunksize: 5, outlierMethod: 'percentile' },
    derived: { from: 'configs/demo.yaml', to: 'configs/w5.yaml', chunksize: 5, outlierMethod: 'percentile' },
    baselineArgs: ['-m', 'scidata_pipeline', 'clean', '--config', 'configs/w5.yaml'],
  },
  {
    id: 'W6-large-synthetic',
    title: 'scidata_run configs/large.yaml (4000 rows, 2 value columns, mad) vs clean --config configs/large.yaml',
    kind: 'run',
    pluginArgs: { configPath: 'configs/large.yaml' },
    baselineArgs: ['-m', 'scidata_pipeline', 'clean', '--config', 'configs/large.yaml'],
  },
  {
    id: 'W7-validate-ok',
    title: 'scidata_validate configs/demo.yaml vs validate --config configs/demo.yaml',
    kind: 'validate',
    expectFail: false,
    pluginArgs: { configPath: 'configs/demo.yaml' },
    baselineArgs: ['-m', 'scidata_pipeline', 'validate', '--config', 'configs/demo.yaml'],
  },
  {
    id: 'W8-validate-schema-fail',
    title: 'scidata_validate (schema failure) vs validate --config configs/validate-fail-schema.yaml',
    kind: 'validate',
    expectFail: true,
    pluginArgs: { configPath: 'configs/validate-fail-schema.yaml' },
    baselineArgs: ['-m', 'scidata_pipeline', 'validate', '--config', 'configs/validate-fail-schema.yaml'],
  },
  {
    id: 'W9-validate-quality-fail',
    title: 'scidata_validate (quality failure) vs validate --config configs/validate-fail-quality.yaml',
    kind: 'validate',
    expectFail: true,
    pluginArgs: { configPath: 'configs/validate-fail-quality.yaml' },
    baselineArgs: ['-m', 'scidata_pipeline', 'validate', '--config', 'configs/validate-fail-quality.yaml'],
  },
]

for (const sample of SAMPLES) {
  if (sample.derived) {
    deriveBaselineConfig(sample.derived.from, sample.derived.to, sample.derived.chunksize, sample.derived.outlierMethod)
  }
}

// ------------------------------------------------------------------ runners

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

function tool(bundle, name) {
  const found = bundle.tools.find(item => item.name === name)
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

function median(values) {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? sorted[mid] : Number(((sorted[mid - 1] + sorted[mid]) / 2).toFixed(2))
}

async function runPluginOnce(sample) {
  const bundle = newBundle()
  try {
    const name = sample.kind === 'demo' ? 'scidata_demo' : sample.kind === 'run' ? 'scidata_run' : 'scidata_validate'
    const t0 = performance.now()
    const value = await tool(bundle, name).execute(sample.pluginArgs, { signal: new AbortController().signal })
    const ms = performance.now() - t0
    return { value, ms }
  } finally {
    bundle.dispose()
  }
}

function runBaselineOnce(sample) {
  const t0 = performance.now()
  const res = spawnSync(python, sample.baselineArgs, {
    cwd: baselineRoot, env: envFor(baselineRoot), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
  })
  const ms = performance.now() - t0
  return { status: res.status, stdout: res.stdout ?? '', stderr: res.stderr ?? '', ms }
}

function pluginArtifacts(value) {
  if (!value.cleanedPath && !value.summaryPath) return null
  return { cleaned: value.cleanedPath, summary: value.summaryPath }
}

function baselineArtifacts(sample, res) {
  if (sample.kind === 'validate') return null
  const saved = parseSaved(res.stdout)
  if (!saved) return null
  return {
    cleaned: resolve(baselineRoot, saved.cleaned),
    summary: resolve(baselineRoot, saved.summary),
  }
}

async function measureSample(sample) {
  // cold: fresh bundle (no capability cache, lazy yaml not loaded)
  const cold = await runPluginOnce(sample)

  // warm: one bundle reused across iterations
  const warmBundle = newBundle()
  const toolName = sample.kind === 'demo' ? 'scidata_demo' : sample.kind === 'run' ? 'scidata_run' : 'scidata_validate'
  const warmTool = tool(warmBundle, toolName)
  const warmMs = []
  let warmValue = null
  try {
    await warmTool.execute(sample.pluginArgs, { signal: new AbortController().signal }) // warm-up call (fills cache)
    for (let i = 0; i < iterations; i += 1) {
      const t0 = performance.now()
      warmValue = await warmTool.execute(sample.pluginArgs, { signal: new AbortController().signal })
      warmMs.push(Number((performance.now() - t0).toFixed(2)))
    }
  } finally {
    warmBundle.dispose()
  }

  // baseline: one warm-up + N timed calls
  runBaselineOnce(sample)
  const baseMs = []
  let baseRes = null
  for (let i = 0; i < iterations; i += 1) {
    baseRes = runBaselineOnce(sample)
    baseMs.push(Number(baseRes.ms.toFixed(2)))
  }

  const pluginValue = warmValue ?? cold.value
  const pluginOk = pluginValue.ok === true
  const baselineOk = baseRes.status === 0

  const comparison = {
    okMatch: pluginOk === baselineOk,
    exitCodeMatch: pluginValue.exitCode === baseRes.status,
    expectedOutcomeMatch: sample.expectFail === undefined ? null : (pluginOk === !sample.expectFail && baselineOk === !sample.expectFail),
    summaryMatch: null,
    cleanedMatch: null,
  }

  if (sample.kind === 'validate') {
    comparison.summaryMatch = true // validate returns a tiny fixed {kind,mode,valid} summary; compared via ok below
    comparison.cleanedMatch = true
  } else {
    const pArt = pluginArtifacts(pluginValue)
    const bArt = baselineArtifacts(sample, baseRes)
    if (pArt && bArt && existsSync(pArt.summary) && existsSync(bArt.summary) && existsSync(pArt.cleaned) && existsSync(bArt.cleaned)) {
      const pSummary = JSON.parse(readFileSync(pArt.summary, 'utf8'))
      const bSummary = JSON.parse(readFileSync(bArt.summary, 'utf8'))
      delete pSummary.manifest
      delete bSummary.manifest
      comparison.summaryMatch = isDeepStrictEqual(pSummary, bSummary)
      comparison.cleanedMatch = sha256(pArt.cleaned) === sha256(bArt.cleaned)
    } else {
      comparison.summaryMatch = false
      comparison.cleanedMatch = false
    }
  }

  comparison.match = comparison.okMatch && comparison.exitCodeMatch && comparison.summaryMatch && comparison.cleanedMatch
    && comparison.expectedOutcomeMatch !== false

  return {
    id: sample.id,
    title: sample.title,
    kind: sample.kind,
    accuracy: comparison,
    plugin: {
      version: pluginVersion,
      ok: pluginOk,
      exitCode: pluginValue.exitCode,
      errorCode: pluginValue.error?.code ?? null,
      coldMs: Number(cold.ms.toFixed(2)),
      warmMedianMs: median(warmMs),
      warmMs,
    },
    baseline: {
      ok: baselineOk,
      exitCode: baseRes.status,
      medianMs: median(baseMs),
      ms: baseMs,
    },
  }
}

// --------------------------------------------------------------------- main

// python version for provenance
const pyVersion = spawnSync(python, ['-c', 'import sys; print(sys.version.split()[0])'], { encoding: 'utf8' }).stdout.trim()
const pyDeps = spawnSync(python, ['-c', 'import pandas, numpy, yaml; print("pandas", pandas.__version__, "numpy", numpy.__version__, "pyyaml", yaml.__version__)'], { env: envFor(baselineRoot), encoding: 'utf8' }).stdout.trim()

const sampleResults = []
for (const sample of SAMPLES) {
  const r = await measureSample(sample)
  sampleResults.push(r)
  console.log(`${r.accuracy.match ? 'OK  ' : 'FAIL'} ${r.id} | plugin cold ${r.plugin.coldMs}ms warm ${r.plugin.warmMedianMs}ms | baseline ${r.baseline.medianMs}ms | ok=${r.plugin.ok}/${r.baseline.ok} summary=${r.accuracy.summaryMatch} cleaned=${r.accuracy.cleanedMatch}`)
}

const matched = sampleResults.filter(r => r.accuracy.match).length
const report = {
  meta: {
    label,
    pluginEntry,
    pluginVersion,
    node: process.version,
    platform: `${process.platform}-${process.arch}`,
    cpu: (await import('node:os')).cpus()[0]?.model ?? 'unknown',
    pythonVersion: pyVersion,
    pythonDeps: pyDeps,
    iterations,
    generatedAt: new Date().toISOString(),
    workRoot,
    notes: [
      'summary comparison excludes manifest (contains absolute paths, timestamps, git/runtime info).',
      'timing: cold = fresh bundle (empty capability cache, yaml not loaded); warm = median of N calls on one reused bundle after one warm-up.',
      'baseline timing = median of N spawnSync(python -m scidata_pipeline ...) calls after one warm-up.',
      'override samples: baseline uses a PyYAML-derived copy of the config (independent of the plugin yaml parser).',
    ],
  },
  accuracy: { samples: sampleResults.length, matched, ratio: Number((matched / sampleResults.length).toFixed(4)) },
  samples: sampleResults,
}

const jsonOut = cli.json ? resolve(cli.json) : join(workRoot, `bench-${label}.json`)
writeFileSync(jsonOut, `${JSON.stringify(report, null, 2)}\n`)
console.log(`\naccuracy: ${matched}/${sampleResults.length} samples consistent`)
console.log(`report: ${jsonOut}`)
if (!cli['keep-workdir']) rmSync(workRoot, { recursive: true, force: true })
process.exit(matched === sampleResults.length ? 0 : 1)