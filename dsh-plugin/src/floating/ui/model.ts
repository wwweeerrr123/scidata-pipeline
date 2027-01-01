/** Pure audit view-model builders extracted from app.ts (KPI / items / filters / CSV rows). */
import type { FloatingSnapshot } from '../types.ts'
import { arr, clockTime, esc, fmtBytes, fmtInt, fmtMb, fmtMs, fmtPct, isEmptySnapshot, num, rec, shortHash } from './format.ts'
import { bubbleMetrics, cellComposition, compareRows, fmtNum, sampleSeries } from './chart-model.ts'
import { ITEM_TYPES, PREFS_KEY, STATUS_ORDER, TYPE_LABEL, TYPE_ORDER, type AnyRec, type BrowserItem, type ItemStatus, type ItemType } from './types.ts'

export interface KpiDef {
  readonly id: string
  readonly label: string
  readonly sub: string
  readonly value: string
  readonly unit: string
  readonly foot: string
  readonly bar: number
  readonly tone: ItemStatus
  readonly hue: 'emerald' | 'blue' | 'amber' | 'violet' | 'cyan' | 'pink'
}

export function liveKpis(snapshot: FloatingSnapshot): KpiDef[] {
  // 0.3.23: an empty conversation shows an explicit empty state, never demo KPIs.
  if (isEmptySnapshot(snapshot)) return []
  const live = rec(snapshot.live)
  const cleaning = rec(live.cleaning)
  const gates = rec(live.gates)
  const drift = rec(live.drift)
  const rowsOut = num(cleaning.rowsOut)
  const rowsIn = num(cleaning.rowsIn)
  const missingCells = num(cleaning.missingCells)
  const filled = num(cleaning.filled)
  const clipped = num(cleaning.clipped)
  const retained = num(cleaning.retainedRatio, rowsIn > 0 ? rowsOut / rowsIn : 0)
  const gateTotal = 3
  const gatePass = ['schema', 'quality', 'drift'].filter((key) => String(gates[key] ?? '').toUpperCase() === 'OK').length
  const driftChecked = num(drift.checked)
  const driftPassed = num(drift.passed)
  const maxPsi = num(drift.maxPsi)
  const pending = cleaning.pending === true
  const baselineNA = drift.baselineApplicable === false
  const baselineStatus = String(drift.baselineStatus ?? '')
  const baselineReady = !baselineNA && pending
  const baselineLabel = baselineStatus === 'missing' ? '无基线' : baselineStatus === 'stale' ? '基线过期' : '跨数据集'
  const overallUpper = String(gates.overall ?? '').toUpperCase()
  const gateValue = overallUpper === 'CROSS_DATASET'
    ? '跨数据集'
    : overallUpper === 'NO_BASELINE'
      ? '无基线'
      : overallUpper === 'STALE_BASELINE'
        ? '基线过期'
        : overallUpper === 'PENDING'
          ? (baselineReady ? '待清洗' : '待校验')
          : String(gates.overall ?? '—')
  const gateTone: KpiDef['tone'] = overallUpper === 'PASS' ? 'ok' : overallUpper === 'FAIL' ? 'fail' : overallUpper === 'WARN' ? 'warn' : 'info'
  const outlierCandidates = num(cleaning.outlierCandidates)
  const gateFoot = baselineNA
    ? `${baselineLabel} · 需重建 baseline`
    : baselineReady
      ? '基线已就绪 · 确认清洗后给出 PASS/FAIL'
      : `Schema ${gates.schema ?? '—'} · 质量 ${gates.quality ?? '—'} · 漂移 ${gates.drift ?? '—'}`
  return [
    {
      id: 'clean:rows',
      label: '保留行数',
      sub: 'Rows retained',
      value: fmtInt(rowsOut),
      unit: `/ ${fmtInt(rowsIn)}`,
      foot: `丢弃 ${fmtInt(cleaning.rowsDropped)} · 保留率 ${fmtPct(retained)}`,
      bar: Math.max(0, Math.min(1, retained)),
      tone: retained >= 0.99 ? 'ok' : 'warn',
      hue: 'emerald',
    },
    {
      id: 'clean:fill',
      label: '缺失填充',
      sub: 'Missing filled',
      value: fmtInt(filled),
      unit: '格',
      foot: pending
        ? `待确认清洗 · 全表缺失 ${fmtInt(missingCells)} 格 · ${fmtPct(cleaning.missingRate, 2)}`
        : `填充 ${fmtInt(filled)}/${fmtInt(missingCells)} 格 · 缺失率 ${fmtPct(cleaning.missingRate, 2)}`,
      bar: pending ? 0 : (missingCells > 0 ? Math.max(0.04, Math.min(1, filled / missingCells)) : 0),
      tone: pending ? 'info' : (filled === missingCells ? 'ok' : 'warn'),
      hue: 'blue',
    },
    {
      id: 'clean:clip',
      label: '异常截断',
      sub: 'Outliers clipped',
      value: fmtInt(clipped),
      unit: '处',
      foot: pending ? `待确认清洗 · 异常候选 ${fmtInt(outlierCandidates)} 处` : `方法 ${String(cleaning.outlierMethod ?? '—').toUpperCase()} · 填充 ${String(cleaning.fillStrategy ?? '—')}`,
      bar: pending ? 0 : (clipped > 0 ? Math.min(1, clipped / Math.max(1, rowsOut)) * 4 : 0),
      tone: 'info',
      hue: 'amber',
    },
    {
      id: 'gate:overall',
      label: '质量门禁',
      sub: 'Quality gates',
      value: gateValue,
      unit: `${gatePass}/${gateTotal}`,
      foot: gateFoot,
      bar: gatePass / gateTotal,
      tone: gateTone,
      hue: 'violet',
    },
    {
      id: 'drift:summary',
      label: '漂移校验',
      sub: 'Drift checks',
      value: baselineNA ? baselineLabel : baselineReady ? '基线已保存' : `${fmtInt(driftPassed)}/${fmtInt(driftChecked)}`,
      unit: baselineNA || baselineReady ? '' : '列',
      foot: baselineNA
        ? '需重建 baseline · 不误报 FAIL'
        : baselineReady
          ? '已保存当前基线 · 确认清洗后比对'
          : `告警 ${fmtInt(drift.warned)} · 失败 ${fmtInt(drift.failed)} · max PSI ${maxPsi.toFixed(3)}`,
      bar: baselineNA ? 0 : (baselineReady ? 1 : (driftChecked > 0 ? driftPassed / driftChecked : 0)),
      tone: baselineNA ? 'info' : (baselineReady ? 'info' : (num(drift.failed) > 0 ? 'fail' : num(drift.warned) > 0 ? 'warn' : 'ok')),
      hue: 'cyan',
    },
    {
      id: 'fingerprint:run',
      label: '运行指纹',
      sub: 'Run fingerprint',
      value: shortHash(live.fingerprint, 10),
      unit: '',
      foot: `SHA-256 · ${live.version ? `核心 ${live.version}` : 'scidata-audit/v1'}`,
      bar: 1,
      tone: 'info',
      hue: 'pink',
    },
  ]
}
export function gateStatus(value: unknown): ItemStatus {
  const upper = String(value ?? '').toUpperCase()
  if (upper === 'OK' || upper === 'PASS') return 'ok'
  if (upper === 'WARN' || upper === 'WARNING') return 'warn'
  if (upper === 'FAIL' || upper === 'ERROR') return 'fail'
  // CROSS_DATASET / NO_BASELINE / NEEDS_BASELINE / PENDING: informational, never a false failure.
  return 'info'
}
export function buildItems(snapshot: FloatingSnapshot): BrowserItem[] {
  const items: BrowserItem[] = []
  // 0.3.23: no fake/zero metric rows and no demo artifacts for an empty conversation.
  if (isEmptySnapshot(snapshot)) return items
  const live = rec(snapshot.live)
  const cleaning = rec(live.cleaning)
  const gates = rec(live.gates)
  const drift = rec(live.drift)
  const summary = rec(live.summary)
  const metrics = rec(summary.metrics)
  const input = rec(live.input)
  const contract = rec(live.contract)
  const runtime = rec(live.runtime)
  const git = rec(live.git)
  const benchmark = rec(snapshot.benchmark)
  const performance = rec(snapshot.performance)
  const audit = rec(snapshot.audit)
  const pending = cleaning.pending === true
  const baselineNA = drift.baselineApplicable === false
  const baselineStatus = String(drift.baselineStatus ?? '')
  const baselineReady = !baselineNA && pending
  const series = sampleSeries(snapshot)
  const inputName = String(input.name ?? '')

  const push = (item: BrowserItem): void => { items.push(item) }

  // --- cleaning (real-time audit) ---
  push({
    id: 'clean:rows', type: 'clean', title: '行保留 / 丢弃', subtitle: 'Row retention',
    value: `${fmtInt(cleaning.rowsOut)} / ${fmtInt(cleaning.rowsIn)}`,
    status: num(cleaning.rowsDropped) === 0 ? 'ok' : 'warn',
    detail: [
      ['输入行 rowsIn', fmtInt(cleaning.rowsIn)],
      ['输出行 rowsOut', fmtInt(cleaning.rowsOut)],
      ['丢弃行 rowsDropped', fmtInt(cleaning.rowsDropped)],
      ['保留率 retainedRatio', fmtPct(cleaning.retainedRatio)],
      ['口径', '只读清洗审计（显式配置驱动 Python 核心）'],
    ],
    raw: { rowsIn: cleaning.rowsIn, rowsOut: cleaning.rowsOut, rowsDropped: cleaning.rowsDropped, retainedRatio: cleaning.retainedRatio },
  })
  push({
    id: 'clean:fill', type: 'clean', title: '缺失填充', subtitle: 'Missing cells filled (median)',
    value: `${fmtInt(cleaning.filled)} 格`,
    status: pending ? 'info' : (num(cleaning.filled) === num(cleaning.missingCells) ? 'ok' : 'warn'),
    detail: (() => {
      const fillMap = rec(cleaning.fill)
      const missingDist = Object.entries(fillMap)
        .map(([name, count]) => [name, num(count)] as const)
        .filter(([, count]) => count > 0)
        .map(([name, count]) => `${name} ${fmtInt(count)} 格`)
        .join(' · ') || '—'
      const rows: Array<readonly [string, string]> = [
        ['缺失格 missingCells', `${fmtInt(cleaning.missingCells)} 格（全表 ${fmtInt(cleaning.rowsIn)} 行 × ${fmtInt(arr(rec(live.columns)).length)} 列）`],
        ['缺失分布（按列）', missingDist],
        ['缺失率 missingRate', fmtPct(cleaning.missingRate, 3)],
        ['填充数 filled', fmtInt(cleaning.filled)],
        ['填充策略 fillStrategy', String(cleaning.fillStrategy ?? '—')],
      ]
      if (series) {
        rows.push(['主序列口径', `${series.primaryColumn}：有效 ${fmtInt(series.validCount)}/${fmtInt(series.rows.length)} 行 = ${fmtInt(series.rows.length)} − 缺失 ${fmtInt(series.missingIndices.length)} − 异常候选 ${fmtInt(series.outlierIndices.length)}`])
      }
      rows.push(['说明', pending ? `只读原始输入画像（${inputName}）：全表缺失 ${fmtInt(cleaning.missingCells)} 格 ≠ 主序列缺失行；尚未确认清洗，未填充任何缺失值` : '真实运行数据的缺失修复结果，不是合成基准准确率'])
      return rows
    })(),
    raw: { missingCells: cleaning.missingCells, missingRate: cleaning.missingRate, filled: cleaning.filled, fillStrategy: cleaning.fillStrategy, fill: cleaning.fill },
  })
  push({
    id: 'clean:clip', type: 'clean', title: '异常截断', subtitle: 'Outliers clipped (IQR)',
    value: `${fmtInt(cleaning.clipped)} 处`,
    status: 'info',
    detail: [
      ['截断数 clipped', fmtInt(cleaning.clipped)],
      ['异常候选 outlierCandidates', fmtInt(cleaning.outlierCandidates)],
      ['检测方法 outlierMethod', String(cleaning.outlierMethod ?? '—')],
      ['说明', pending ? '只读原始输入画像：尚未确认清洗，仅统计异常候选，不修改数据' : '只读审计：记录清洗阶段被截断/保留的异常点，不自动改数'],
    ],
    raw: { clipped: cleaning.clipped, outlierMethod: cleaning.outlierMethod, clip: cleaning.clip },
  })
  for (const [metricName, metric] of Object.entries(metrics)) {
    const m = rec(metric)
    push({
      id: `clean:metric:${metricName}`, type: 'clean', title: `指标分布 · ${metricName}`, subtitle: 'Post-cleaning summary',
      value: `x̄ ${num(m.mean).toFixed(3)} ± ${num(m.std).toFixed(3)}`,
      status: 'info',
      detail: [
        ['count', fmtInt(m.count)],
        ['mean', num(m.mean).toFixed(4)],
        ['std', num(m.std).toFixed(4)],
        ['min / max', `${num(m.min).toFixed(3)} / ${num(m.max).toFixed(3)}`],
        ['来源', 'scidata-audit/v1 · summary.metrics'],
      ],
      raw: m,
    })
  }

  // --- gates ---
  const validationDetails = rec(live.validationDetails)
  const schemaDetails = rec(validationDetails.schema)
  const schemaErrors = arr(schemaDetails.errors).map((entry) => String(entry)).filter((entry) => entry.trim() !== '')
  const schemaWarnings = arr(schemaDetails.warnings).map((entry) => String(entry)).filter((entry) => entry.trim() !== '')
  for (const key of ['schema', 'quality', 'drift', 'overall'] as const) {
    const label = key === 'overall' ? '总判定 overall' : `${key} 门禁`
    const detailRows: Array<readonly [string, string]> = [
      ['门禁', key],
      ['结果', String(gates[key] ?? '—')],
      ['说明', String(contract.message ?? (pending ? '只读原始输入画像（待确认清洗），未执行基线漂移比对' : '只读校验；门禁不通过不会自动修改数据'))],
    ]
    if (schemaErrors.length > 0 && (key === 'schema' || key === 'overall')) {
      detailRows.push(['schema 失败原因', schemaErrors.join('；')])
    }
    if (schemaWarnings.length > 0 && (key === 'schema' || key === 'overall')) {
      detailRows.push(['schema 告警', schemaWarnings.join('；')])
    }
    if (key === 'overall' && validationDetails.driftSummary && typeof validationDetails.driftSummary === 'object') {
      const driftSummary = rec(validationDetails.driftSummary)
      detailRows.push(['drift 摘要', `${fmtInt(driftSummary.passed)}/${fmtInt(driftSummary.checked)} 列通过 · failed ${fmtInt(driftSummary.failed)} · warned ${fmtInt(driftSummary.warned)} · max PSI ${num(driftSummary.max_psi).toFixed(3)}`])
    }
    if (key === 'overall' && String(gates.overall ?? '').toUpperCase() === 'FAIL') {
      detailRows.push(['说明', '门禁 FAIL 来自当前数据相对已保存基线的真实校验结果；不会自动修改原始数据，可修正数据后重建基线再确认清洗'])
    }
    push({
      id: `gate:${key}`, type: 'gate', title: label, subtitle: 'Quality gate',
      value: String(gates[key] ?? '—'),
      status: gateStatus(gates[key]),
      detail: detailRows,
      raw: { [key]: gates[key], gates, validationDetails },
    })
  }

  // --- columns (live profile) ---
  const liveColumns = arr<AnyRec>(live.columns)
  for (const column of liveColumns) {
    const name = String(column.name ?? '—')
    const status = gateStatus(column.status)
    const psiText = (v: unknown): string => (v === null || v === undefined ? '—' : num(v).toFixed(4))
    push({
      id: `column:${name}`, type: 'column', title: `列 · ${name}`, subtitle: `${String(column.type ?? '—')} · ${fmtInt(column.count)} 行`,
      value: `缺失 ${fmtPct(column.missingRatio, 2)} · PSI ${column.psi === null || column.psi === undefined ? '—' : num(column.psi).toFixed(3)}`,
      status,
      detail: [
        ['name', name],
        ['type', String(column.type ?? '—')],
        ['count', fmtInt(column.count)],
        ['missingRatio', fmtPct(column.missingRatio, 3)],
        ['filled / clipped', `${fmtInt(column.filled)} / ${fmtInt(column.clipped)}`],
        ['psi / ks / js', `${psiText(column.psi)} / ${psiText(column.ks)} / ${psiText(column.js)}`],
        ['status', String(column.status ?? '—')],
        ['reasons', arr(column.reasons).join(' · ') || '—'],
      ],
      raw: column,
    })
  }

  // --- drift (real-time) ---
  push({
    id: 'drift:summary', type: 'drift', title: '实时漂移校验',
    subtitle: baselineNA ? 'Baseline needs rebuild' : baselineReady ? 'Baseline saved · pending confirm' : 'Live drift check (contract baseline)',
    value: baselineNA
      ? (baselineStatus === 'missing' ? '无对应 baseline' : baselineStatus === 'stale' ? '基线过期 · 需重建 baseline' : '跨数据集 · 需重建 baseline')
      : baselineReady
        ? '基线已保存 · 待确认清洗'
        : `${fmtInt(drift.passed)}/${fmtInt(drift.checked)} 列通过`,
    status: baselineNA ? 'info' : baselineReady ? 'info' : (num(drift.failed) > 0 ? 'fail' : num(drift.warned) > 0 ? 'warn' : 'ok'),
    detail: baselineNA ? [
      ['baselineStatus', String(drift.baselineStatus ?? '—')],
      ['当前输入', `${inputName}（${fmtInt(cleaning.rowsIn)} 行）`],
      ['已有基线来源', `${String(drift.baselineSource ?? '—')}（${drift.baselineRows === null || drift.baselineRows === undefined ? '—' : fmtInt(drift.baselineRows)} 行）`],
      ['needsRebuild', 'true · 需重建 baseline 后再比对漂移'],
      ['说明', String(drift.message ?? '当前数据源与已有基线不是同一数据集，跳过旧基线比对，不误报 FAIL')],
      ['操作', '点击「重建/保存当前基线」为当前输入生成只读基线（不自动清洗）'],
    ] : baselineReady ? [
      ['baselineStatus', 'applicable · 已保存当前数据基线'],
      ['当前输入', `${inputName}（${fmtInt(cleaning.rowsIn)} 行）`],
      ['基线来源', `${String(drift.baselineSource ?? '—')}（${drift.baselineRows === null || drift.baselineRows === undefined ? '—' : fmtInt(drift.baselineRows)} 行）`],
      ['baselineManaged / createdAt', `${drift.baselineManaged === true ? 'true · 插件派生目录' : 'false'} / ${String(drift.baselineCreatedAt ?? '—')}`],
      ['needsRebuild', 'false · 基线已就绪'],
      ['说明', String(drift.message ?? '当前数据基线已保存；确认清洗后执行真实校验')],
      ['口径', '确认清洗后由 Python Core 1.0.4 输出 PASS/FAIL；未确认前不自动清洗'],
    ] : [
      ['checked', fmtInt(drift.checked)],
      ['passed / warned / failed', `${fmtInt(drift.passed)} / ${fmtInt(drift.warned)} / ${fmtInt(drift.failed)}`],
      ['maxPsi', num(drift.maxPsi).toFixed(4)],
      ['baselineStatus', `${String(drift.baselineStatus ?? 'applicable')} · ${String(drift.baselineSource ?? '—')}`],
      ['baselineManaged / createdAt', `${drift.baselineManaged === true ? 'true' : 'false'} / ${String(drift.baselineCreatedAt ?? '—')}`],
      ['口径', '实时数据相对当前已保存基线的漂移检查（PSI/KS/JS），可复现'],
    ],
    raw: drift,
  })

  // --- performance / package / consistency (real benchmarks on this build) ---
  const benchConsistency = rec(performance.benchmarkConsistency)
  const qualityConsistency = rec(performance.qualityConsistency)
  const coreCli = rec(performance.coreCli)
  const latency = rec(performance.latency)
  const load = rec(performance.load)
  const size = rec(performance.size)
  const interaction = rec(performance.interaction)
  const after = rec(interaction.after)
  const floating = rec(performance.floating)
  push({
    id: 'perf:consistency', type: 'perf', title: '插件 / CLI 一致性', subtitle: 'Plugin vs CLI parity',
    value: `${fmtInt(qualityConsistency.matched)}/${fmtInt(qualityConsistency.total)} · ${fmtInt(benchConsistency.matched)}/${fmtInt(benchConsistency.total)}`,
    status: num(qualityConsistency.matched) === num(qualityConsistency.total) ? 'ok' : 'warn',
    detail: [
      ['质量门禁一致', `${fmtInt(qualityConsistency.matched)}/${fmtInt(qualityConsistency.total)}`],
      ['合成基准一致', `${fmtInt(benchConsistency.matched)}/${fmtInt(benchConsistency.total)}`],
      ['核心 CLI 一致', `${fmtInt(coreCli.matched)}/${fmtInt(coreCli.total)}`],
    ],
    raw: { benchmarkConsistency: performance.benchmarkConsistency, qualityConsistency: performance.qualityConsistency, coreCli: performance.coreCli },
  })
  push({
    id: 'perf:latency', type: 'perf', title: '调用延迟 · 插件 vs CLI', subtitle: 'Plugin warm latency overhead',
    value: fmtMs(latency.pluginWarmMean),
    status: num(latency.overheadMs) <= 40 ? 'ok' : 'warn',
    detail: [
      ['插件热调用均值', fmtMs(latency.pluginWarmMean)],
      ['插件冷调用均值', fmtMs(latency.pluginColdMean)],
      ['CLI 基线均值', fmtMs(latency.baselineMean)],
      ['开销', `${num(latency.overheadMs).toFixed(2)} ms · ${num(latency.overheadPct).toFixed(2)}%`],
    ],
    raw: latency,
  })
  push({
    id: 'perf:load', type: 'perf', title: '插件加载开销', subtitle: 'Import / create / heap',
    value: fmtMs(load.importMs, 2),
    status: 'info',
    detail: [
      ['import', fmtMs(load.importMs, 2)],
      ['create', fmtMs(load.createMs, 2)],
      ['堆增 heapImportMB', fmtMb(load.heapImportMB, 3)],
      ['RSS rssImportMB', fmtMb(load.rssImportMB, 3)],
    ],
    raw: { load, loadPrevious: performance.loadPrevious },
  })
  push({
    id: 'perf:size', type: 'perf', title: '包体 · Tarball', subtitle: `npm pack · ${fmtInt(size.files)} files`,
    value: fmtBytes(size.tarballBytes),
    status: 'info',
    detail: [
      ['tarballBytes', `${fmtInt(size.tarballBytes)} B`],
      ['上一版本', `${fmtBytes(size.previousTarballBytes)} (${String(size.previousVersion ?? '—')})`],
      ['lib / client', `${fmtBytes(size.libBytes)} / ${fmtBytes(size.clientBytes)}`],
      ['依赖数', fmtInt(size.dependencies)],
    ],
    raw: size,
  })
  push({
    id: 'perf:interaction', type: 'perf', title: '面板交互基准', subtitle: String(interaction.environment ?? 'Chrome headless CDP'),
    value: `${fmtMs(after.openMs)} · ${fmtInt(after.domNodes)} DOM`,
    status: 'info',
    detail: [
      ['当前版本', String(after.version ?? '—')],
      ['打开耗时 openMs', fmtMs(after.openMs)],
      ['DOM 节点 domNodes', fmtInt(after.domNodes)],
      ['筛选 / 拖动 / 缩放', `${fmtMs(after.filterSwitchMs)} · ${fmtMs(after.dragMoveMs)} · ${fmtMs(after.resizeMoveMs)}`],
      ['基线', `v${String(rec(interaction.before).version ?? '—')} ${fmtMs(rec(interaction.before).openMs)} / ${fmtInt(rec(interaction.before).domNodes)} DOM`],
    ],
    raw: interaction,
  })
  if (Object.keys(floating).length > 0) {
    const timing = rec(floating.timings)
    push({
      id: 'perf:floating', type: 'perf', title: '系统浮窗基准', subtitle: 'Native window host (this release)',
      value: `${fmtMs(timing.firstPaintMs ?? floating.firstPaintMs)} 首屏`,
      status: 'info',
      detail: [
        ['exe 体积', fmtBytes(floating.exeBytes ?? rec(floating.size).exeBytes)],
        ['服务驻留内存', fmtMb(floating.serverRssMB ?? rec(floating.memory).serverRssMB)],
        ['窗口进程内存', fmtMb(floating.windowRssMB ?? rec(floating.memory).windowRssMB)],
        ['首屏', fmtMs(timing.firstPaintMs ?? floating.firstPaintMs)],
        ['启动耗时', fmtMs(timing.serverStartMs ?? rec(floating.timings).serverStartMs)],
      ],
      raw: floating,
    })
  }

  // --- fingerprint & provenance ---
  push({
    id: 'fingerprint:run', type: 'fingerprint', title: '运行指纹', subtitle: 'Run fingerprint (SHA-256)',
    value: shortHash(live.fingerprint, 16),
    status: 'info',
    detail: [
      ['fingerprint', String(live.fingerprint ?? '—')],
      ['输入文件', `${String(input.name ?? '—')} · ${fmtInt(input.bytes)} B`],
      ['输入 SHA-256', String(input.sha256 ?? '—')],
      ['contract SHA-256', String(contract.sha256 ?? '—')],
      ['git commit', `${String(git.commit ?? '—').slice(0, 12)}${git.dirty ? ' (dirty)' : ''}`],
      ['runtime', `Python ${String(runtime.python ?? '—')} · pandas ${String(runtime.pandas ?? '—')} · ${String(runtime.platform ?? '—')}`],
      ['generatedAt', String(live.generatedAt ?? '—')],
    ],
    raw: { fingerprint: live.fingerprint, input: live.input, contract: live.contract, runtime: live.runtime, git: live.git, generatedAt: live.generatedAt },
  })

  // --- audit manifest files ---
  for (const file of arr<AnyRec>(audit.files)) {
    const path = String(file.path ?? '—')
    push({
      id: `audit:${path}`, type: 'audit', title: String(file.label ?? path), subtitle: path,
      value: shortHash(file.sha256, 12),
      status: file.verified === false ? 'fail' : 'ok',
      detail: [
        ['path', path],
        ['label', String(file.label ?? '—')],
        ['sha256', String(file.sha256 ?? '—')],
        ['bytes', `${fmtInt(file.bytes)} B`],
        ['verified', file.verified === false ? 'false' : 'true'],
        ['algorithm', String(audit.algorithm ?? 'sha256')],
      ],
      raw: file,
    })
  }
  push({
    id: 'audit:summary', type: 'audit', title: '审计清单完整性', subtitle: 'Audit manifest',
    value: `${fmtInt(audit.checked)}/${fmtInt(audit.total)} verified`,
    status: num(audit.checked) === num(audit.total) ? 'ok' : 'fail',
    detail: [
      ['checked / total', `${fmtInt(audit.checked)} / ${fmtInt(audit.total)}`],
      ['algorithm', String(audit.algorithm ?? 'sha256')],
      ['generatedAt', String(audit.generatedAt ?? '—')],
      ['note', String(audit.note ?? '—')],
      ['provenance', String(snapshot.provenance ?? '—')],
    ],
    raw: audit,
  })

  // --- offline synthetic benchmark (clearly separated) ---
  push({
    id: 'bench:overall', type: 'bench', title: '离线合成基准 · 综合分', subtitle: 'synthetic / offline · 注入错误',
    value: num(benchmark.overall).toFixed(3),
    status: 'info',
    detail: [
      ['kind', String(benchmark.kind ?? 'synthetic-offline')],
      ['overall', num(benchmark.overall).toFixed(4)],
      ['口径', '离线合成基准（向真实数据注入已知错误后评测），不是实时数据审计指标'],
      ['说明', '实时首屏 KPI 不包含本区域任何准确率/F1'],
    ],
    raw: { kind: benchmark.kind, overall: benchmark.overall, kpis: benchmark.kpis },
  })
  for (const kpi of arr<AnyRec>(benchmark.kpis)) {
    push({
      id: `bench:${String(kpi.key ?? 'kpi')}`, type: 'bench', title: `基准 · ${String(kpi.label ?? kpi.key ?? '—')}`, subtitle: `${String(kpi.sub ?? '')} · synthetic/offline`,
      value: String(kpi.display ?? num(kpi.value).toFixed(3)),
      status: 'info',
      detail: [
        ['key', String(kpi.key ?? '—')],
        ['label', String(kpi.label ?? '—')],
        ['value', num(kpi.value).toFixed(4)],
        ['hint', String(kpi.hint ?? '—')],
        ['口径', '离线合成基准 · synthetic/offline · 注入错误'],
      ],
      raw: kpi,
    })
  }
  for (const row of arr<AnyRec>(rec(benchmark.quality).rows)) {
    push({
      id: `bench:row:${String(row.id ?? '')}`, type: 'bench', title: `基准场景 ${String(row.id ?? '')} · ${String(row.scenario ?? '')}`, subtitle: 'synthetic / offline',
      value: `acc ${fmtPct(row.accuracy, 1)}${row.f1 === null || row.f1 === undefined ? '' : ` · F1 ${num(row.f1).toFixed(3)}`}`,
      status: 'info',
      detail: [
        ['scenario', String(row.scenario ?? '—')],
        ['injected', String(row.injected ?? '—')],
        ['accuracy', fmtPct(row.accuracy, 2)],
        ['f1', row.f1 === null || row.f1 === undefined ? '—' : num(row.f1).toFixed(4)],
        ['error', String(row.error ?? '—')],
        ['consistency', String(row.consistency ?? '—')],
        ['口径', '离线合成基准 · synthetic/offline'],
      ],
      raw: row,
    })
  }
  for (const column of arr<AnyRec>(rec(benchmark.drift).columns)) {
    const name = String(column.name ?? '—')
    push({
      id: `bench:drift:${name}`, type: 'bench', title: `基准漂移列 · ${name}`, subtitle: 'synthetic / offline · injected drift',
      value: `PSI ${num(column.psi).toFixed(3)} · ${String(column.status ?? '—')}`,
      status: column.drifted === true ? (String(column.status) === 'fail' ? 'fail' : 'warn') : 'ok',
      detail: [
        ['name', name],
        ['type', String(column.type ?? '—')],
        ['psi / ks / js', `${num(column.psi).toFixed(4)} / ${num(column.ks).toFixed(4)} / ${num(column.js).toFixed(4)}`],
        ['drifted', String(column.drifted ?? false)],
        ['status', String(column.status ?? '—')],
        ['reasons', arr(column.reasons).join(' · ') || '—'],
        ['口径', '离线合成基准 · synthetic/offline'],
      ],
      raw: column,
    })
  }

  // --- chart-backed items (real read-only data only) ---
  const comp = cellComposition(snapshot)
  if (comp) {
    push({
      id: 'cells:composition', type: 'clean', title: '单元格构成 · 扇形图', subtitle: 'Rows × columns cell audit',
      value: `${fmtInt(comp.total)} 格`,
      status: 'ok',
      detail: [
        ['rows × columns', `${fmtInt(comp.rows)} × ${fmtInt(comp.columns)} = ${fmtInt(comp.total)} 格`],
        ['正常值', `${fmtInt(comp.clean)} 格 · ${fmtPct(comp.clean / comp.total, 1)}`],
        ['缺失 → 填充', pending ? `${fmtInt(comp.missing)} 格 · 待确认清洗（尚未填充）` : `${fmtInt(comp.filled)} 格 · 填充策略 ${String(cleaning.fillStrategy ?? '—')}`],
        ['异常 → 截断', `${fmtInt(comp.clipped)} 格 · 方法 ${String(cleaning.outlierMethod ?? '—').toUpperCase()}`],
        ['丢弃行', fmtInt(comp.droppedRows)],
        ['口径', '只读审计 · 不自动修改数据'],
      ],
      raw: { total: comp.total, clean: comp.clean, filled: comp.filled, clipped: comp.clipped, droppedRows: comp.droppedRows },
    })
  }
  if (series) {
    const valueCol = series.primaryColumn || 'value'
    const costCol = series.costColumn || 'cost_ms'
    const valueIdx = series.columns.indexOf(valueCol)
    const costIdx = series.columns.indexOf(costCol)
    const rawValues = valueIdx >= 0 ? series.rows.map((row) => row[valueIdx]) : []
    const costs = costIdx >= 0 ? series.rows.map((row) => row[costIdx]).filter((v): v is number => typeof v === 'number') : []
    const outlierSet = new Set(series.outlierIndices)
    const validValues = rawValues.filter((v, index): v is number => typeof v === 'number' && !outlierSet.has(index))
    const inputSha = String(rec(live.input).sha256 ?? '')
    const hashNote = inputSha && inputSha === series.sha256 ? `${shortHash(series.sha256, 16)} · 与实时审计输入一致` : `${shortHash(series.sha256, 16)} · 当前数据源输入`
    const clipValue = rec(rec(cleaning.clip)[valueCol])
    const rowRef = (idx: number, withStepSpace: boolean): string => {
      const row = series.rows[idx]
      if (!row) return '—'
      const simIdx = series.columns.indexOf('sim_id')
      const stepIdx = series.columns.indexOf('step')
      if (simIdx >= 0 && stepIdx >= 0) return `${String(row[simIdx] ?? '')}·step${withStepSpace ? ' ' : ''}${String(row[stepIdx] ?? '')}`
      if (simIdx >= 0) return String(row[simIdx] ?? `#${idx + 1}`)
      return `#${idx + 1}`
    }
    const joinLimited = (lines: string[]): string => {
      if (lines.length === 0) return '—'
      return lines.length > 6 ? `${lines.slice(0, 6).join('；')}；… 共 ${lines.length} 行` : lines.join('；')
    }
    const missingLines = series.missingIndices.map((idx) => `#${idx + 1} ${rowRef(idx, true)}`)
    const outlierLines = series.outlierIndices.map((idx) => `#${idx + 1} ${rowRef(idx, true)} = ${fmtNum(rawValues[idx], 2)}`)
    if (valueIdx >= 0) push({
      id: 'series:value', type: 'clean', title: `样本序列 · ${valueCol} 折线`, subtitle: `Original sample rows · ${valueCol}（只读输入）`,
      value: `${validValues.length} 有效 / ${fmtInt(series.rows.length)} 行`,
      status: series.missingIndices.length > 0 || series.outlierIndices.length > 0 ? 'warn' : 'ok',
      detail: [
        ['source', `${series.source} · ${fmtInt(series.rows.length)} 行`],
        ['有效序列 / 原始行', `${validValues.length} / ${fmtInt(series.rows.length)}（= ${fmtInt(series.rows.length)} 行 − 缺失 ${fmtInt(series.missingIndices.length)} − 异常候选 ${fmtInt(series.outlierIndices.length)}）`],
        [`缺失行（${fmtInt(series.missingIndices.length)}）`, joinLimited(missingLines) + (series.missingIndices.length > 0 ? `（原始值为空 → ${pending ? '待确认清洗后按所选策略填充' : `审计以 ${String(cleaning.fillStrategy ?? '—')} 填充`}）` : '')],
        [`异常候选（${fmtInt(series.outlierIndices.length)}）`, joinLimited(outlierLines) + (series.outlierIndices.length > 0 && pending ? '（待确认清洗）' : '')],
        ['截断区间（实时审计）', `${String(clipValue.low ?? '—')} … ${String(clipValue.high ?? '—')}`],
        ['输入 SHA-256', hashNote],
        ['口径', `折线仅绘制 ${validValues.length} 个有效点；缺失断线，异常候选不参与常规折线/均值带，但仍保留在原始审计；全表缺失格 ${fmtInt(cleaning.missingCells)} 含所有列，与主列缺失行数分开统计`],
      ],
      raw: {
        source: series.source, sha256: series.sha256,
        missingIndex: series.missingIndex, outlierIndex: series.outlierIndex,
        missingIndices: series.missingIndices, outlierIndices: series.outlierIndices,
        validCount: validValues.length, clip: clipValue,
      },
    })
    if (costIdx >= 0) push({
      id: 'series:cost', type: 'clean', title: `样本序列 · ${costCol} 折线`, subtitle: `Original sample rows · ${costCol}（只读输入）`,
      value: `${costs.length} 有效 / ${fmtInt(series.rows.length)} 行`,
      status: 'ok',
      detail: [
        ['source', `${series.source} · ${fmtInt(series.rows.length)} 行`],
        ['range', costs.length > 0 ? `${Math.min(...costs)} … ${Math.max(...costs)}` : '—'],
        ['mean', costs.length > 0 ? (costs.reduce((s, v) => s + v, 0) / costs.length).toFixed(3) : '—'],
        ['输入 SHA-256', hashNote],
        ['口径', '只读输入样本 · 前端不改数'],
      ],
      raw: { source: series.source, sha256: series.sha256, count: costs.length },
    })
  }
  const cmp = compareRows(snapshot)
  if (cmp.length > 0) {
    push({
      id: 'compare:versions', type: 'perf', title: '对比 · 基线与版本', subtitle: 'Real benchmarks · Δ% comparison',
      value: `${cmp.length} 组对比`,
      status: 'info',
      detail: cmp.map((row): [string, string] => [row.label, `${row.beforeText} (${row.beforeLabel}) → ${row.afterText} (${row.afterLabel}) · ${row.deltaText}${row.good ? ' · 改善' : ' · 回退/开销'}`]),
      raw: cmp.map((row) => ({ key: row.key, before: row.before, after: row.after, deltaPct: Number(row.deltaPct.toFixed(2)) })),
    })
  }
  return items
}
export function filterItems(items: readonly BrowserItem[], filter: ItemType | 'all', query: string, sort: 'type' | 'name' | 'status'): BrowserItem[] {
  const q = query.trim().toLowerCase()
  const filtered = items.filter((item) => {
    if (filter !== 'all' && item.type !== filter) return false
    if (q === '') return true
    const haystack = `${item.title} ${item.subtitle} ${item.value} ${item.id} ${TYPE_LABEL[item.type].zh} ${TYPE_LABEL[item.type].en}`.toLowerCase()
    return haystack.includes(q)
  })
  const sorted = [...filtered]
  sorted.sort((a, b) => {
    if (sort === 'name') return a.title.localeCompare(b.title, 'zh-Hans-CN')
    if (sort === 'status') return STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || TYPE_ORDER[a.type] - TYPE_ORDER[b.type] || a.title.localeCompare(b.title, 'zh-Hans-CN')
    return TYPE_ORDER[a.type] - TYPE_ORDER[b.type] || a.title.localeCompare(b.title, 'zh-Hans-CN')
  })
  return sorted
}
export function chartCsvRows(snap: FloatingSnapshot, chartId: string): string[][] {
  const live = rec(snap.live)
  if (chartId === 'cells:composition') {
    const comp = cellComposition(snap)
    if (!comp) return []
    return [['label', 'count', 'ratio'], ...comp.slices.map((s) => [s.label, String(s.count), s.ratio.toFixed(6)])]
  }
  if (chartId === 'treemap') {
    const columns = arr<AnyRec>(live.columns)
    return [['name', 'type', 'count', 'missingRatio', 'psi', 'filled', 'clipped'], ...columns.map((c) => [
      String(c.name ?? ''), String(c.type ?? ''), String(num(c.count)), num(c.missingRatio).toFixed(6),
      c.psi === null || c.psi === undefined ? '' : num(c.psi).toFixed(6), String(num(c.filled)), String(num(c.clipped)),
    ])]
  }
  if (chartId === 'bubble') {
    const metrics = bubbleMetrics(snap)
    return [['metric', 'min', 'max', 'mean', 'std'], ...metrics.map((m) => [m.name, String(m.min), String(m.max), String(m.mean), String(m.std)])]
  }
  if (chartId === 'series:value' || chartId === 'series:cost') {
    const series = sampleSeries(snap)
    if (!series) return []
    const colName = chartId === 'series:value' ? (series.primaryColumn || 'value') : (series.costColumn || '')
    const idx = series.columns.indexOf(colName)
    if (idx < 0) return []
    const header = ['row', ...series.columns]
    const rows = series.rows.map((row, i) => [String(i + 1), ...row.map((v) => (v === null || v === undefined ? '' : String(v)))])
    return [header, ...rows]
  }
  if (chartId.startsWith('bench:')) {
    const rows = arr<AnyRec>(rec(rec(snap.benchmark).quality).rows)
    if (chartId === 'bench:accuracy') {
      return [['id', 'scenario', 'accuracy', 'f1'], ...rows.map((r) => [String(r.id ?? ''), String(r.scenario ?? ''), String(r.accuracy ?? ''), r.f1 === null || r.f1 === undefined ? '' : String(r.f1)])]
    }
    const cols = arr<AnyRec>(rec(rec(snap.benchmark).drift).columns)
    return [['column', 'psi', 'status', 'drifted'], ...cols.map((c) => [String(c.name ?? ''), String(c.psi ?? ''), String(c.status ?? ''), String(c.drifted === true)])]
  }
  return []
}
