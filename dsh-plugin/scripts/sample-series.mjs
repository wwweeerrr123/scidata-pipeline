#!/usr/bin/env node
/**
 * Build the read-only sample series used by the floating panel's line, bubble
 * and composition charts.
 *
 * Source of truth: `examples/sample_raw.csv` — the same demo input that the
 * Python core audits. Nothing is synthesised here: missing cells stay `null`
 * and the outlier keeps its raw value; clipping thresholds are NOT applied
 * here (the UI reads them from the live audit snapshot).
 *
 * Usage:
 *   node scripts/sample-series.mjs                          # print summary
 *   node scripts/sample-series.mjs --apply bench/dashboard-data-0.3.4.json
 */
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const pluginRoot = resolve(here, '..')
const repoRoot = resolve(pluginRoot, '..')

export const SAMPLE_CSV_PATH = resolve(repoRoot, 'examples/sample_raw.csv')

export function parseSampleCsv(text) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).map((line) => line.trim()).filter((line) => line.length > 0)
  if (lines.length < 2) throw new Error('sample_raw.csv is empty')
  const header = lines[0].split(',').map((name) => name.trim())
  const rows = []
  for (let i = 1; i < lines.length; i += 1) {
    const cells = lines[i].split(',')
    if (cells.length !== header.length) throw new Error(`sample_raw.csv row ${i} has ${cells.length} cells, expected ${header.length}`)
    rows.push(cells.map((cell, index) => {
      const name = header[index]
      const raw = cell.trim()
      if (name === 'sim_id') return raw
      if (raw === '') return null
      const value = Number(raw)
      if (!Number.isFinite(value)) throw new Error(`sample_raw.csv row ${i} column ${name} is not numeric: ${raw}`)
      return value
    }))
  }
  return { columns: header, rows }
}

export function buildSampleSeries(csvText, bytes) {
  const { columns, rows } = parseSampleCsv(csvText)
  const valueIndex = columns.indexOf('value')
  let missingIndex = -1
  let outlierIndex = -1
  for (let i = 0; i < rows.length; i += 1) {
    const value = rows[i][valueIndex]
    if (value === null) { missingIndex = i; continue }
    // The demo input injects one extreme outlier (9999.0); record its position
    // from the raw values themselves instead of hard-coding an index.
    if (typeof value === 'number' && value > 1000) outlierIndex = i
  }
  const sha256 = createHash('sha256').update(csvText, 'utf8').digest('hex')
  return {
    source: 'examples/sample_raw.csv',
    sha256,
    bytes: typeof bytes === 'number' ? bytes : Buffer.byteLength(csvText, 'utf8'),
    columns,
    rows,
    rowsCount: rows.length,
    missingIndex,
    outlierIndex,
    note: '只读输入样本逐行原始值：缺失保留 null，异常保留原值；截断阈值来自实时审计快照，不在前端改数。',
  }
}

async function main() {
  const args = process.argv.slice(2)
  const csvText = await readFile(SAMPLE_CSV_PATH, 'utf8')
  const series = buildSampleSeries(csvText)
  const applyAt = args.indexOf('--apply')
  if (applyAt >= 0) {
    const target = resolve(process.cwd(), args[applyAt + 1] ?? 'bench/dashboard-data-0.3.4.json')
    const data = JSON.parse(await readFile(target, 'utf8'))
    data.series = series
    await writeFile(target, `${JSON.stringify(data, null, 2)}\n`, 'utf8')
    console.log(`series applied to ${target}`)
  }
  console.log(JSON.stringify({
    source: series.source,
    sha256: series.sha256,
    bytes: series.bytes,
    rowsCount: series.rowsCount,
    columns: series.columns,
    missingIndex: series.missingIndex,
    outlierIndex: series.outlierIndex,
    firstRow: series.rows[0],
    missingRow: series.rows[series.missingIndex],
    outlierRow: series.rows[series.outlierIndex],
  }, null, 2))
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(String(error instanceof Error ? error.stack ?? error.message : error))
    process.exit(1)
  })
}