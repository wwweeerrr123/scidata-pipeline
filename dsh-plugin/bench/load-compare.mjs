#!/usr/bin/env node
// Compare import/create time and memory of two plugin builds in fresh Node processes.
// Usage: node bench/load-compare.mjs <entryA> <entryB> [runs=7] [--json out.json]
import { spawnSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const args = process.argv.slice(2)
const positional = args.filter((a, i) => !a.startsWith('--') && args[i - 1] !== '--json')
const entryA = resolve(positional[0])
const entryB = resolve(positional[1])
const runs = Number(positional[2] ?? 7)
const jsonAt = args.indexOf('--json')
const jsonOut = jsonAt >= 0 ? resolve(args[jsonAt + 1]) : null
const probe = join(dirname(fileURLToPath(import.meta.url)), 'load-probe.mjs')

function median(values) {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? sorted[mid] : Number(((sorted[mid - 1] + sorted[mid]) / 2).toFixed(2))
}

function run(entry) {
  const res = spawnSync(process.execPath, [probe, entry], { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 })
  if (res.status !== 0) throw new Error(`probe failed for ${entry}: ${res.stderr}`)
  const line = res.stdout.trim().split(/\r?\n/).pop()
  return JSON.parse(line)
}

function summarize(entry) {
  const runsOut = []
  for (let i = 0; i < runs; i += 1) runsOut.push(run(entry))
  const first = runsOut[0]
  return {
    entry,
    version: first.version,
    exportCount: first.exportCount,
    toolCount: first.toolCount,
    runs: runsOut.length,
    importMsMedian: median(runsOut.map(r => r.importMs)),
    createMsMedian: median(runsOut.map(r => r.createMs)),
    heapUsedAfterImportMedian: median(runsOut.map(r => r.m1.heapUsed)),
    heapUsedAfterCreateMedian: median(runsOut.map(r => r.m2.heapUsed)),
    rssAfterImportMedian: median(runsOut.map(r => r.m1.rss)),
    rssAfterCreateMedian: median(runsOut.map(r => r.m2.rss)),
    heapDeltaImportMedian: median(runsOut.map(r => r.m1.heapUsed - r.m0.heapUsed)),
    heapDeltaCreateMedian: median(runsOut.map(r => r.m2.heapUsed - r.m1.heapUsed)),
    rssDeltaImportMedian: median(runsOut.map(r => r.m1.rss - r.m0.rss)),
    rssDeltaCreateMedian: median(runsOut.map(r => r.m2.rss - r.m1.rss)),
  }
}

const a = summarize(entryA)
const b = summarize(entryB)
const report = { generatedAt: new Date().toISOString(), node: process.version, runs, a, b }
console.log(JSON.stringify(report, null, 2))
if (jsonOut) writeFileSync(jsonOut, `${JSON.stringify(report, null, 2)}\n`)