#!/usr/bin/env node
// Parity check: the Python core (`python -m scidata_pipeline audit --json`) and
// the DSH plugin (`buildAuditFromArtifacts` from lib/index.js) must derive the
// exact same read-only `scidata-audit/v1` snapshot from the same artifacts.
//
// Usage:
//   node bench/audit-parity.mjs --python <python.exe> --pydeps <dir> [--json <out.json>]

import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { isDeepStrictEqual } from 'node:util'

const BENCH_DIR = dirname(fileURLToPath(import.meta.url))
const PLUGIN_DIR = resolve(BENCH_DIR, '..')
const REPO_DIR = resolve(PLUGIN_DIR, '..')

const args = process.argv.slice(2)
const opt = (name, fallback = null) => {
  const idx = args.indexOf(name)
  return idx >= 0 && args[idx + 1] ? args[idx + 1] : fallback
}
const python = opt('--python')
const pydeps = opt('--pydeps')
const jsonOut = opt('--json')
if (!python) {
  console.error('usage: audit-parity.mjs --python <python.exe> --pydeps <dir> [--json <out.json>]')
  process.exit(2)
}

const qualityDir = resolve(REPO_DIR, 'bench/quality')
const paths = {
  summary: resolve(qualityDir, 'demo-summary.json'),
  manifest: resolve(qualityDir, 'demo-run-manifest.json'),
  validation: resolve(qualityDir, 'validation-demo.json'),
  contract: resolve(qualityDir, 'contract-demo.yaml'),
}
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'))
const contractSha256 = `sha256:${createHash('sha256').update(readFileSync(paths.contract)).digest('hex')}`

const env = { ...process.env }
const pyPath = [resolve(REPO_DIR, 'src'), ...(pydeps ? [resolve(pydeps)] : [])].join(process.platform === 'win32' ? ';' : ':')
env.PYTHONPATH = env.PYTHONPATH ? `${pyPath}${process.platform === 'win32' ? ';' : ':'}${env.PYTHONPATH}` : pyPath
const py = spawnSync(python, [
  '-m', 'scidata_pipeline', 'audit',
  '--summary', paths.summary,
  '--manifest', paths.manifest,
  '--validation', paths.validation,
  '--contract', paths.contract,
  '--json',
], { cwd: REPO_DIR, env, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 })
if (py.status !== 0) {
  console.error(py.stderr || py.stdout)
  process.exit(1)
}
const pythonSnapshot = JSON.parse(py.stdout)

const mod = await import(pathToFileURL(resolve(PLUGIN_DIR, 'lib/index.js')).href)
const tsSnapshot = mod.buildAuditFromArtifacts({
  summary: readJson(paths.summary),
  manifest: readJson(paths.manifest),
  validation: readJson(paths.validation),
  contractSha256,
})

const equal = isDeepStrictEqual(pythonSnapshot, tsSnapshot)
const report = {
  schema: 'scidata-audit-parity/v1',
  generatedAt: new Date().toISOString(),
  pythonVersion: pythonSnapshot.version,
  pluginVersion: mod.PLUGIN_VERSION,
  snapshotSchema: pythonSnapshot.schema,
  readonly: pythonSnapshot.readonly === true && tsSnapshot.readonly === true,
  equal,
  fields: Object.keys(pythonSnapshot).sort(),
  sample: {
    rows: pythonSnapshot.rows,
    filled: pythonSnapshot.cleaning?.filled,
    clipped: pythonSnapshot.cleaning?.clipped,
    missingRate: pythonSnapshot.cleaning?.missingRate,
    gates: pythonSnapshot.gates,
    fingerprint: pythonSnapshot.fingerprint,
    contract: pythonSnapshot.contract?.sha256,
    groups: pythonSnapshot.summary?.groups,
  },
}
if (!equal) {
  const diff = []
  for (const key of new Set([...Object.keys(pythonSnapshot), ...Object.keys(tsSnapshot)])) {
    if (!isDeepStrictEqual(pythonSnapshot[key], tsSnapshot[key])) {
      diff.push({ key, python: pythonSnapshot[key], typescript: tsSnapshot[key] })
    }
  }
  report.diff = diff
}
if (jsonOut) writeFileSync(resolve(jsonOut), `${JSON.stringify(report, null, 2)}\n`)
console.log(JSON.stringify({ equal, fields: report.fields.length, diff: report.diff ? report.diff.map(d => d.key) : [] }))
process.exit(equal ? 0 : 1)