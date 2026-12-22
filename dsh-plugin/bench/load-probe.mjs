#!/usr/bin/env node
// Fresh-process probe: time and memory to import a plugin entry and create a bundle.
// Usage: node bench/load-probe.mjs <path/to/lib/index.js>
import { performance } from 'node:perf_hooks'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const entry = resolve(process.argv[2])
const mem = () => {
  const m = process.memoryUsage()
  return { rss: m.rss, heapUsed: m.heapUsed, heapTotal: m.heapTotal, external: m.external }
}

const m0 = mem()
const t0 = performance.now()
const mod = await import(pathToFileURL(entry).href)
const importMs = performance.now() - t0
const m1 = mem()

const t1 = performance.now()
const bundle = mod.createScidataBundle({ env: {}, projectRoot: process.cwd() })
const createMs = performance.now() - t1
const m2 = mem()

const toolCount = bundle.tools.length
bundle.dispose()

console.log(JSON.stringify({
  entry,
  version: mod.PLUGIN_VERSION ?? null,
  exportCount: Object.keys(mod).length,
  toolCount: toolCount,
  importMs: Number(importMs.toFixed(2)),
  createMs: Number(createMs.toFixed(2)),
  m0,
  m1,
  m2,
}))