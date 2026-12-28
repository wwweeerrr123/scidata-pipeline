#!/usr/bin/env node
// Sync bench/dashboard-data-<version>.json from real artifacts (0.3.5+).
//
// 0.3.5 removed the in-tab dashboard entirely (the 「数据面板」 tab is now the
// full-page looping video page). client.js no longer embeds dashboard data;
// this script only writes the JSON that scripts/build-floating.mjs seeds into
// the detached loopback server (lib/floating-server.js), read-only.
//
// Inputs (all checked into the repo / produced by local real runs):
//   bench/quality/demo-audit.json         read-only live audit snapshot (scidata_pipeline audit)
//   bench/quality/results-0.3.0.json      P0 offline synthetic quality benchmark (injected errors)
//   bench/quality/contract-demo.yaml      profile(demo) contract
//   bench/quality/validation-demo.json    validate --baseline result
//   bench/quality/demo-run-manifest.json  manifest with deterministic fingerprint
//   bench/results-0.3.5.json              plugin vs CLI benchmark (Python core 1.0.4 unchanged; baseline reused)
//   bench/results-load-0.3.23.json        0.3.22 vs 0.3.23 load/memory comparison
//   bench/package-stats-0.3.23.json       pack tarball stats (passed via --stats or default)
//   bench/package-stats-0.3.22.json       previous tarball stats (measured from 0.3.22 tarball)
//   bench/interaction-0.3.23.json         0.3.23 floating interaction benchmark
//   bench/interaction-0.3.22.json         previous (0.3.22 floating) interaction benchmark, "before" column
//   bench/floating-0.3.5.json             native window / process / bundle measurements (real UAT baseline)
//   bench/video-0.3.13.json               data-panel video playlist UAT 0.3.13 (0.3.23 carried baseline)
//   bench/audit-0.3.23.json               SHA-256 audit manifest (scripts/audit.mjs)
//   examples/sample_raw.csv                read-only sample series (line/treemap/bubble charts)
//
// Usage:
//   node scripts/sync-dashboard.mjs [--stats bench/package-stats-0.3.23.json] [--check]

import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildSampleSeries, SAMPLE_CSV_PATH } from './sample-series.mjs'

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url))
const PLUGIN_DIR = resolve(SCRIPT_DIR, '..')
const REPO_DIR = resolve(PLUGIN_DIR, '..')
const PLUGIN_VERSION_FILE = '0.3.23'
const PREVIOUS_VERSION = '0.3.22'

const args = process.argv.slice(2)
const checkOnly = args.includes('--check')
const statsIdx = args.indexOf('--stats')
const statsPath = resolve(PLUGIN_DIR, statsIdx >= 0 ? args[statsIdx + 1] : 'bench/package-stats-0.3.23.json')

function readText(path) {
  return readFileSync(path, 'utf8')
}
function readJson(path) {
  return JSON.parse(readText(path))
}
function sha256File(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex')
}
function round(value, digits = 4) {
  const n = Number(value)
  if (!Number.isFinite(n)) return 0
  const factor = 10 ** digits
  return Math.round(n * factor) / factor
}
function mean(values) {
  const nums = values.map(Number).filter(Number.isFinite)
  return nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : 0
}

const pkg = readJson(resolve(PLUGIN_DIR, 'package.json'))
if (pkg.version !== PLUGIN_VERSION_FILE) {
  throw new Error(`sync-dashboard.mjs targets ${PLUGIN_VERSION_FILE} but package.json is ${pkg.version}`)
}
const quality = readJson(resolve(REPO_DIR, 'bench/quality/results-0.3.0.json'))
const validation = readJson(resolve(REPO_DIR, 'bench/quality/validation-demo.json'))
const manifest = readJson(resolve(REPO_DIR, 'bench/quality/demo-run-manifest.json'))
const demoAudit = readJson(resolve(REPO_DIR, 'bench/quality/demo-audit.json'))
const bench = readJson(resolve(PLUGIN_DIR, 'bench/results-0.3.5.json'))
const load = readJson(resolve(PLUGIN_DIR, 'bench/results-load-0.3.23.json'))
const interaction = readJson(resolve(PLUGIN_DIR, 'bench/interaction-0.3.23.json'))
const prevInteraction = readJson(resolve(PLUGIN_DIR, `bench/interaction-${PREVIOUS_VERSION}.json`))
const floating = readJson(resolve(PLUGIN_DIR, 'bench/floating-0.3.5.json'))
const audit = readJson(resolve(PLUGIN_DIR, 'bench/audit-0.3.23.json'))
const stats = readJson(statsPath)
const prevStats = readJson(resolve(PLUGIN_DIR, `bench/package-stats-${PREVIOUS_VERSION}.json`))
const prevInteractionAfter = prevInteraction.after || {}
const contractSha = sha256File(resolve(REPO_DIR, 'bench/quality/contract-demo.yaml'))
const sampleSha = sha256File(resolve(REPO_DIR, 'examples/sample_raw.csv'))

// The live section is a verbatim read-only snapshot produced by the Python core
// (`python -m scidata_pipeline audit ...`). Refuse to embed a stale or writable one.
if (demoAudit.schema !== 'scidata-audit/v1' || demoAudit.readonly !== true || demoAudit.available !== true) {
  throw new Error('bench/quality/demo-audit.json is not a valid read-only scidata-audit/v1 snapshot; regenerate it with `python -m scidata_pipeline audit`')
}
if (demoAudit.contract?.sha256 !== `sha256:${contractSha}`) {
  throw new Error('bench/quality/demo-audit.json contract digest is stale; regenerate it with `python -m scidata_pipeline audit`')
}
if (demoAudit.input?.sha256 !== sampleSha) {
  throw new Error('bench/quality/demo-audit.json input digest does not match examples/sample_raw.csv; regenerate it')
}
const sampleText = readFileSync(SAMPLE_CSV_PATH, 'utf8')
const series = buildSampleSeries(sampleText)
const auditInputSha = String(demoAudit.input?.sha256 ?? '').replace(/^sha256:/, '')
if (!auditInputSha || series.sha256 !== auditInputSha) {
  throw new Error('examples/sample_raw.csv digest does not match bench/quality/demo-audit.json input; refusing to embed a mismatched series')
}

const s = quality.summary || {}
const missing = quality.scenarios?.missing || {}
const outlier = quality.scenarios?.outlier || {}
const drift = quality.scenarios?.drift || {}
const schema = quality.scenarios?.schema?.metrics || {}
const pluginConsistency = quality.consistency?.plugin_vs_cli || {}
const coreConsistency = quality.consistency?.core_vs_cli || {}
const missingMetric = missing.metrics || {}
const outlierMetric = outlier.metrics || {}
const driftMetric = drift.metrics || {}
const clipReport = outlier.clip_report || {}
const fillReport = missing.filled_report || {}
const filled = Object.values(fillReport).reduce((sum, n) => sum + Number(n || 0), 0)
const clipped = Number(clipReport.clipped || 0)
const driftColumns = (drift.column_metrics || []).map((item) => ({
  name: String(item.name),
  type: item.type || null,
  psi: round(item.psi || 0, 6),
  ks: round(item.ks || 0, 6),
  status: item.status || 'ok',
  drifted: Boolean(item.drifted),
  reasons: Array.isArray(item.reasons) ? item.reasons.slice(0, 4) : [],
}))
const driftedCount = driftColumns.filter((item) => item.drifted).length
const schemaGatePass = Boolean(
  validation.schema?.ok
  && schema.missing_required_fails
  && schema.new_column_warned
  && schema.extra_new_column_ok,
)
const qualityGateOk = validation.quality === null || validation.quality === undefined
  ? true
  : Boolean(validation.quality.ok)
const driftGateOk = Boolean(validation.drift?.ok)
const overallPass = Boolean(validation.ok) && schemaGatePass && qualityGateOk && driftGateOk
  && pluginConsistency.matched === pluginConsistency.total
  && coreConsistency.matched === coreConsistency.total

const pluginWarm = mean((bench.samples || []).map((sample) => sample.plugin?.warmMedianMs))
const pluginCold = mean((bench.samples || []).map((sample) => sample.plugin?.coldMs))
const baselineWarm = mean((bench.samples || []).map((sample) => sample.baseline?.medianMs))
const overheadMs = pluginWarm - baselineWarm
const overheadPct = baselineWarm > 0 ? (overheadMs / baselineWarm) * 100 : 0
const loadPrev = load.a || {}
const loadCur = load.b || {}

const timestamps = [quality.meta?.generated_at, bench.meta?.generatedAt, load.generatedAt, interaction.generatedAt, floating.generatedAt, demoAudit.generatedAt].map((value) => Date.parse(value || ''))
  .filter(Number.isFinite)
const generatedAt = new Date(timestamps.length ? Math.max(...timestamps) : 0).toISOString().replace(/\.\d{3}Z$/, 'Z')
const coreVersion = manifest.version || '1.0.4'
const pythonVersion = manifest.runtime?.python || quality.meta?.runtime?.python || 'unknown'

const live = {
  ...demoAudit,
  sourceNote: 'scidata_pipeline audit → bench/quality/demo-audit.json（只读快照；0.3.5 起由独立回环服务按需读取/刷新，运行时可由 /scidata-audit 刷新）',
}

const generated = {
  pluginVersion: pkg.version,
  pythonVersion: coreVersion,
  generatedAt,
  mode: 'read-only',
  live,
  series,
  benchmark: {
    kind: 'synthetic-offline',
    overall: round(s.overall_accuracy || 0, 6),
    title: '离线合成基准评测 · Benchmark（注入错误 · synthetic/offline）',
    disclaimer: '注入错误 · synthetic/offline · 离线合成基准，不代表实时数据被自动修改',
    kpis: [
      {
        key: 'missing',
        label: '缺失修复准确率',
        sub: 'Missing accuracy',
        value: round(s.missing_accuracy || 0, 6),
        display: `${((s.missing_accuracy || 0) * 100).toFixed(1)}%`,
        hint: `1σ 容差 · MAE ${Number(s.imputation_mae || 0).toFixed(2)}`,
      },
      {
        key: 'outlier',
        label: '异常检测 F1',
        sub: 'Outlier F1',
        value: round(s.outlier_f1 || 0, 6),
        display: Number(s.outlier_f1 || 0).toFixed(3),
        hint: `P ${Number(s.outlier_precision || 0).toFixed(3)} · R ${Number(s.outlier_recall || 0).toFixed(3)}`,
      },
      {
        key: 'drift',
        label: '漂移检测 F1',
        sub: 'Drift F1',
        value: round(s.drift_f1 || 0, 6),
        display: `${((s.drift_f1 || 0) * 100).toFixed(0)}%`,
        hint: `${driftedCount} / ${driftColumns.length} 列漂移 · FPR ${((s.drift_false_positive_rate || 0) * 100).toFixed(0)}%`,
      },
      {
        key: 'consistency',
        label: '插件 / CLI 一致率',
        sub: 'Consistency',
        value: pluginConsistency.total ? pluginConsistency.matched / pluginConsistency.total : 0,
        display: `${pluginConsistency.matched ?? '—'} / ${pluginConsistency.total ?? '—'}`,
        hint: `核心 ${coreConsistency.matched ?? '—'}/${coreConsistency.total ?? '—'} · 基准 ${bench.accuracy?.matched ?? '—'}/${bench.accuracy?.samples ?? '—'}`,
      },
    ],
    quality: {
      overall: round(s.overall_accuracy || 0, 6),
      missing: {
        accuracy: round(missingMetric.accuracy || 0, 6),
        mae: round(missingMetric.imputation_mae || 0, 6),
        rmse: round(missingMetric.imputation_rmse || 0, 6),
        completeness: round(missingMetric.completeness || 0, 6),
        injectedCells: filled,
        injectedRows: missing.injected_missing ?? null,
        rows: Number(missing.cleaning?.rows_in ?? quality.meta?.rows ?? 0),
      },
      outlier: {
        accuracy: round(outlierMetric.accuracy || 0, 6),
        f1: round(outlierMetric.detection_f1 || 0, 6),
        precision: round(outlierMetric.detection_precision || 0, 6),
        recall: round(outlierMetric.detection_recall || 0, 6),
        repairAccuracy: round(outlierMetric.repair_accuracy || 0, 6),
        repairMae: round(outlierMetric.repair_mae || 0, 6),
        repairRmse: round(outlierMetric.repair_rmse || 0, 6),
        injectedOutliers: outlier.injected_outliers ?? null,
        clipped: Number(clipReport.clipped || 0),
      },
      drift: {
        accuracy: round(driftMetric.accuracy || 0, 6),
        f1: round(driftMetric.f1 || 0, 6),
        precision: round(driftMetric.precision || 0, 6),
        recall: round(driftMetric.recall || 0, 6),
        fpr: round(driftMetric.false_positive_rate || 0, 6),
        meanPsiDrifted: round(driftMetric.mean_psi_drifted || 0, 6),
        meanPsiStable: round(driftMetric.mean_psi_stable || 0, 6),
        drifted: driftedCount,
        checked: driftColumns.length,
      },
      rows: [
        {
          id: 'Q1',
          scenario: '缺失注入 · Missing',
          injected: `${filled} 格 / ${missing.injected_missing ?? '—'} 行`,
          accuracy: round(s.missing_accuracy || 0, 6),
          f1: null,
          error: `MAE ${Number(s.imputation_mae || 0).toFixed(2)} · RMSE ${Number(s.imputation_rmse || 0).toFixed(2)}`,
          consistency: `${pluginConsistency.matched ?? '—'} / ${pluginConsistency.total ?? '—'}`,
        },
        {
          id: 'Q2',
          scenario: '异常注入 · Outlier',
          injected: `${outlier.injected_outliers ?? '—'} 点`,
          accuracy: round(s.outlier_accuracy || 0, 6),
          f1: round(s.outlier_f1 || 0, 6),
          error: `MAE ${Number(s.repair_mae || 0).toFixed(2)} · RMSE ${Number(s.repair_rmse || 0).toFixed(2)}`,
          consistency: `${pluginConsistency.matched ?? '—'} / ${pluginConsistency.total ?? '—'}`,
        },
        {
          id: 'Q3',
          scenario: '分布漂移 · Drift',
          injected: `${driftedCount} / ${driftColumns.length} 列`,
          accuracy: round(s.drift_accuracy || 0, 6),
          f1: round(s.drift_f1 || 0, 6),
          error: `FPR ${((s.drift_false_positive_rate || 0) * 100).toFixed(1)}% · PSI ${Number(s.drift_mean_psi_drifted ?? driftMetric.mean_psi_drifted ?? 0).toFixed(2)}`,
          consistency: `${pluginConsistency.matched ?? '—'} / ${pluginConsistency.total ?? '—'}`,
        },
        {
          id: 'Q4',
          scenario: 'Schema 门禁 · Gates',
          injected: '缺列 / 新列 / 规则',
          accuracy: schemaGatePass ? 1 : 0,
          f1: null,
          error: schemaGatePass ? '缺列拒绝 · 新列告警' : '门禁未通过',
          consistency: `${[schema.missing_required_fails, schema.new_column_warned, schema.extra_new_column_ok].filter(Boolean).length} / 3`,
        },
      ],
    },
    drift: {
      columns: driftColumns,
      drifted: driftedCount,
      checked: driftColumns.length,
      schemaOk: schemaGatePass,
    },
  },
  performance: {
    benchmarkConsistency: { matched: bench.accuracy?.matched ?? 0, total: bench.accuracy?.samples ?? 0 },
    qualityConsistency: { matched: pluginConsistency.matched ?? 0, total: pluginConsistency.total ?? 0 },
    coreCli: { matched: coreConsistency.matched ?? 0, total: coreConsistency.total ?? 0 },
    latency: {
      pluginWarmMean: round(pluginWarm, 2),
      pluginColdMean: round(pluginCold, 2),
      baselineMean: round(baselineWarm, 2),
      overheadMs: round(overheadMs, 2),
      overheadPct: round(overheadPct, 2),
    },
    load: {
      importMs: round(loadCur.importMsMedian || 0, 2),
      createMs: round(loadCur.createMsMedian || 0, 2),
      heapImportMB: round((loadCur.heapDeltaImportMedian || 0) / 1048576, 3),
      rssImportMB: round((loadCur.rssDeltaImportMedian || 0) / 1048576, 3),
    },
    loadPrevious: {
      version: loadPrev.version || PREVIOUS_VERSION,
      importMs: round(loadPrev.importMsMedian || 0, 2),
      heapImportMB: round((loadPrev.heapDeltaImportMedian || 0) / 1048576, 3),
      rssImportMB: round((loadPrev.rssDeltaImportMedian || 0) / 1048576, 3),
    },
    size: {
      // Round the self-referential tarball size to KiB so repacking with the synced
      // client does not oscillate by a few gzip bytes; the dashboard formats it as MB.
      tarballBytes: Math.round(Number(stats.tarball_bytes || 0) / 1024) * 1024,
      previousTarballBytes: Number(prevStats.tarball_bytes || 0),
      previousVersion: PREVIOUS_VERSION,
      libBytes: Number(stats.lib_bytes || 0),
      clientBytes: Number(stats.client_bytes || 0),
      files: Number(stats.files || 0),
      dependencies: Object.keys(pkg.dependencies || {}).length,
      // Rounded to KiB like the tarball size so repacking with synced screenshots does
      // not oscillate by a few PNG bytes; the dashboard formats it as MB.
      screenshotsBytes: Math.round(Number(stats.png_bytes || 0) / 1024) * 1024,
    },
    interaction: {
      environment: interaction.environment?.browser || 'Chrome headless CDP',
      runs: interaction.runs || 5,
      before: {
        version: prevInteractionAfter.version || PREVIOUS_VERSION,
        surface: prevInteractionAfter.surface || 'floating-system-window',
        openMs: round(prevInteractionAfter.openMs || 0, 2),
        domNodes: Number(prevInteractionAfter.domNodes || 0),
        filterSwitchMs: round(prevInteractionAfter.filterSwitchMs || 0, 2),
        dragMoveMs: round(prevInteractionAfter.dragMoveMs || 0, 2),
        resizeMoveMs: round(prevInteractionAfter.resizeMoveMs || 0, 2),
      },
      after: {
        version: interaction.after?.version || pkg.version,
        surface: interaction.after?.surface || 'floating-system-window',
        kind: interaction.after?.kind || 'floating-system-window',
        openMs: round(interaction.after?.openMs || 0, 2),
        domNodes: Number(interaction.after?.domNodes || 0),
        cards: Number(interaction.after?.cards || 0),
        items: Number(interaction.after?.items || 0),
        filterSwitchMs: round(interaction.after?.filterSwitchMs || 0, 2),
        pinMs: round(interaction.after?.pinMs ?? 0, 2),
        searchMs: round(interaction.after?.searchMs ?? 0, 2),
        sortMs: round(interaction.after?.sortMs ?? 0, 2),
        themeMs: round(interaction.after?.themeMs ?? 0, 2),
        benchToggleMs: round(interaction.after?.benchToggleMs ?? 0, 2),
        keyboardMs: round(interaction.after?.keyboardMs ?? 0, 2),
        refreshRoundtripMs: round(interaction.after?.refreshRoundtripMs ?? 0, 2),
        dragMoveMs: round(interaction.after?.dragMoveMs || 0, 2),
        resizeMoveMs: round(interaction.after?.resizeMoveMs || 0, 2),
      },
      methodology: interaction.methodology || null,
    },
    floating: {
      firstPaintMs: Number(floating.window?.firstPaintMs || 0),
      navToReadyMs: round(floating.window?.navToReadyMs || 0, 2),
      exeBytes: Number(floating.window?.exeBytes || 0),
      sdkBytes: Number(floating.window?.sdkBytes || 0),
      serverBytes: Number(floating.bundle?.serverBytes || 0),
      appJsBytes: Number(floating.bundle?.appJsBytes || 0),
      appCssBytes: Number(floating.bundle?.appCssBytes || 0),
      windowWorkingSetMB: round(floating.processes?.windowWorkingSetMB || 0, 1),
      serverWorkingSetMB: round(floating.processes?.serverWorkingSetMB || 0, 1),
      webview2Processes: Number(floating.processes?.webview2Processes || 0),
      webview2WorkingSetMB: round(floating.processes?.webview2WorkingSetMB || 0, 1),
      singleInstance: Boolean(floating.window?.singleInstance),
      topmostStyle: Boolean(floating.window?.topmostStyle),
      dpr: Number(floating.window?.dpr || 0),
    },
  },
  audit: {
    checked: Number(audit.checked ?? (audit.files || []).length),
    total: Number(audit.total ?? (audit.files || []).length),
    algorithm: audit.algorithm || 'sha256',
    generatedAt: audit.generatedAt || null,
    note: audit.note || '哈希由 scripts/audit.mjs 核对；同一输入 + 配置 + 版本可复现同一指纹。审计只读，不修改数据。',
    files: (audit.files || []).map((file) => ({
      path: String(file.path || '').replace(/^dsh-plugin\//, ''),
      label: file.label || file.path,
      sha256: file.sha256 || '',
      bytes: Number(file.bytes || 0),
      verified: file.verified !== false,
    })),
  },
  provenance: '真实执行：bench/quality/demo-audit.json（scidata_pipeline audit）· bench/quality/results-0.3.0.json · bench/results-0.3.5.json（0.3.23 沿用基线）· bench/results-load-0.3.23.json（真实 A/B：0.3.22 vs 0.3.23）· bench/interaction-0.3.23.json（悬浮窗统一当前对话数据列表 / 派生结果确认删除 / 空对话无 demo / 门禁布局与只读审计同步的真实交互）· bench/video-0.3.13.json（0.3.23 沿用 0.3.13 基线，视频逻辑未改）· bench/floating-0.3.5.json（原生窗基线）· bench/audit-0.3.23.json · examples/sample_raw.csv（只读序列）',
}

const dashboardPath = resolve(PLUGIN_DIR, 'bench/dashboard-data-0.3.23.json')
const dashboardJson = `${JSON.stringify(generated, null, 2)}\n`
if (/#[0-9a-fA-F]{3,8}\b/.test(JSON.stringify(generated))) {
  throw new Error('generated dashboard data contains a literal hex color-like token')
}
if (checkOnly) {
  if (readText(dashboardPath) !== dashboardJson) {
    console.error('bench/dashboard-data-0.3.23.json is out of date; run node scripts/sync-dashboard.mjs')
    process.exit(1)
  }
  console.log('dashboard data is up to date (bench/dashboard-data-0.3.23.json)')
} else {
  writeFileSync(dashboardPath, dashboardJson)
  console.log(`wrote bench/dashboard-data-0.3.23.json (live gates=${generated.live.gates.overall} rows=${generated.live.rows} filled=${generated.live.cleaning.filled} clipped=${generated.live.cleaning.clipped} benchmark overall=${generated.benchmark.overall})`)
}