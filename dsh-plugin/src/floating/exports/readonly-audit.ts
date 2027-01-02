/**
 * 0.3.39 read-only audit summary/export domain module.
 *
 * Pure functions that render the current read-only snapshot + cleaning state
 * into copyable/Markdown/JSON audit reports. They never trigger cleaning,
 * mutate data, or touch DOM/network APIs — the floating app owns clipboard
 * and download delivery only.
 */
import {
  cleaningRuleSummary,
  diffCleaningRules,
  sameCleaningRules,
  type CleaningRules,
} from '../../cleaning/rules.ts'
import type { FloatingSnapshot } from '../types.ts'
import { arr, fmtInt, fmtPct, num, rec, type AnyRec } from '../ui/format.ts'

/** Structural subset of the cleaning state payload used by read-only exports. */
export interface ReadonlyAuditCleaningState {
  readonly source?: unknown
  readonly baseline?: unknown
  readonly draft?: unknown
  readonly lastRun?: unknown
  readonly defaults?: unknown
  readonly input?: unknown
  readonly sourceMode?: unknown
  readonly format?: unknown
  readonly rowCount?: unknown
  readonly draftPresetId?: unknown
  readonly lastRunNeedsRecheck?: unknown
}

export function collectReadonlyAuditData(
  snap: FloatingSnapshot | null,
  st: ReadonlyAuditCleaningState | null,
  generatedAt: string,
): AnyRec {
  const live = rec(snap?.live)
  const cleaning = rec(live.cleaning)
  const gates = rec(live.gates)
  const drift = rec(live.drift)
  const input = rec(live.input)
  const stInput = rec(st?.input)
  const sourceInfo = rec(st?.source)
  const baseline = rec(st?.baseline)
  const lastRun = rec(st?.lastRun)
  const lastRunResults = rec(lastRun.results)
  const rules = (st?.draft ?? null) as CleaningRules | null
  const confirmedRules = (lastRun.rules ?? null) as CleaningRules | null
  const baseRules = confirmedRules ?? ((st?.defaults ?? null) as CleaningRules | null)
  const dirty = Boolean(rules && baseRules && !sameCleaningRules(rules, baseRules))
  const diffs = rules && baseRules ? diffCleaningRules(baseRules, rules) : []
  const sourceSha = String(sourceInfo.sha256 ?? stInput.sha256 ?? input.sha256 ?? '')
  const fingerprint = String(live.fingerprint ?? lastRunResults.fingerprint ?? '')
  const pending = cleaning.pending === true
  const pythonCore = String(snap?.pythonVersion ?? live.version ?? '1.0.4')
  const pluginVersion = String(snap?.pluginVersion ?? snap?.floating?.version ?? '')
  const sourceKind = String(sourceInfo.kind ?? 'empty')
  const sourceMode = String(sourceInfo.mode ?? st?.sourceMode ?? '')
  return {
    schema: 'scidata-readonly-audit-report/v1',
    generatedAt,
    readonly: true,
    note: '只读审计，不修改原始数据；仅在用户确认后才清洗；未自动清洗、未自动改数。',
    versions: {
      plugin: pluginVersion,
      pythonCore,
      pythonRuntime: String(rec(live.runtime).python ?? ''),
      pandas: String(rec(live.runtime).pandas ?? ''),
    },
    source: {
      name: String(stInput.name ?? input.name ?? sourceInfo.label ?? '—'),
      path: String(stInput.path ?? sourceInfo.path ?? input.path ?? ''),
      kind: sourceKind,
      mode: sourceMode,
      label: String(sourceInfo.label ?? ''),
      role: String(sourceInfo.role ?? (sourceInfo.derived === true ? 'derived-output' : 'raw-input')),
      derived: sourceInfo.derived === true,
      exists: Boolean(stInput.exists ?? input.path),
      format: String(st?.format ?? ''),
      rowCount: Number.isFinite(Number(st?.rowCount)) ? Number(st?.rowCount) : num(live.rows),
      sha256: sourceSha || null,
      inputSha256: String(stInput.sha256 ?? input.sha256 ?? '') || null,
    },
    rules: {
      summary: rules ? cleaningRuleSummary(rules) : '',
      current: rules,
      confirmedSummary: confirmedRules ? cleaningRuleSummary(confirmedRules) : null,
      confirmed: confirmedRules,
      dirty,
      diffs,
      presetId: st?.draftPresetId ?? null,
    },
    cleaning: {
      pending,
      stateLabel: pending ? '原始只读画像（待确认清洗）' : '已确认清洗只读结果',
      rowsIn: num(cleaning.rowsIn),
      rowsOut: num(cleaning.rowsOut),
      rowsDropped: num(cleaning.rowsDropped),
      missingCells: num(cleaning.missingCells),
      missingRate: num(cleaning.missingRate),
      retainedRatio: num(cleaning.retainedRatio),
      filled: num(cleaning.filled),
      clipped: num(cleaning.clipped),
      outlierCandidates: num(cleaning.outlierCandidates),
      fillStrategy: cleaning.fillStrategy ?? null,
      outlierMethod: cleaning.outlierMethod ?? null,
    },
    lastRun: st?.lastRun ? {
      id: lastRun.id,
      createdAt: lastRun.createdAt,
      presetId: lastRun.presetId,
      presetName: lastRun.presetName,
      rules: lastRun.rules,
      results: lastRun.results,
    } : null,
    gates: {
      schema: String(gates.schema ?? '—'),
      quality: String(gates.quality ?? '—'),
      drift: String(gates.drift ?? '—'),
      overall: String(gates.overall ?? '—'),
    },
    baseline: {
      status: String(baseline.status ?? drift.baselineStatus ?? '—'),
      applicable: baseline.applicable === true,
      managed: baseline.managed === true,
      source: String(baseline.source ?? drift.baselineSource ?? ''),
      rows: baseline.rows ?? drift.baselineRows ?? null,
      createdAt: baseline.createdAt ?? null,
      inputSha256: baseline.inputSha256 ?? null,
      contractSha256: baseline.contractSha256 ?? null,
      message: String(baseline.message ?? drift.message ?? ''),
      lastRunNeedsRecheck: st?.lastRunNeedsRecheck === true,
    },
    fingerprint: {
      run: fingerprint || null,
      sourceSha256: sourceSha || null,
    },
    provenance: String(snap?.provenance ?? ''),
  }
}

export function buildReadonlyAuditSummary(
  snap: FloatingSnapshot | null,
  st: ReadonlyAuditCleaningState | null,
  generatedAt = new Date().toISOString(),
): string {
  const data = collectReadonlyAuditData(snap, st, generatedAt)
  const src = rec(data.source)
  const rules = rec(data.rules)
  const cl = rec(data.cleaning)
  const gates = rec(data.gates)
  const base = rec(data.baseline)
  const fp = rec(data.fingerprint)
  const versions = rec(data.versions)
  const srcKindLabel = src.kind === 'auto' ? '当前对话最新原始输入' : src.derived === true ? '当前对话派生结果' : src.kind === 'file' ? '当前对话历史原始输入' : '当前对话暂无数据'
  const pending = cl.pending === true
  const ruleStatus = rules.dirty === true ? '有未确认修改（不会自动清洗）' : rules.confirmed ? '已确认' : '默认规则（尚未确认清洗）'
  const diffs = arr<string>(rules.diffs)
  const lines = [
    `SciData 只读审计摘要（插件 v${String(versions.plugin || '—')}）`,
    `数据源：${String(src.name || '—')}（${srcKindLabel} · ${String(src.role || '—')} · ${String(src.format || '—')} · ${fmtInt(src.rowCount)} 行）`,
    `规则：${String(rules.summary || '—')}（${ruleStatus}）`,
  ]
  if (diffs.length > 0) lines.push(`未确认差异：${diffs.join('；')}`)
  lines.push(
    `清洗结果：${pending ? '待确认清洗' : '已确认清洗'} · 保留 ${fmtInt(cl.rowsOut)}/${fmtInt(cl.rowsIn)} 行 · 缺失 ${fmtInt(cl.missingCells)} 格（填充 ${fmtInt(cl.filled)}）· 异常${pending ? '候选' : '截断'} ${fmtInt(pending ? cl.outlierCandidates : cl.clipped)} 处`,
    `门禁/基线：门禁 ${String(gates.overall || '—')}（schema=${String(gates.schema || '—')} · quality=${String(gates.quality || '—')} · drift=${String(gates.drift || '—')}）· 基线 ${String(base.status || '—')}${base.applicable === true ? ' · 已就绪' : ' · 需重建/未就绪'} · 当前原始文件独立基线 ${base.managed === true ? '已保存' : '未保存'}`,
    `SHA-256 指纹：数据文件 ${String(fp.sourceSha256 || '—')} · 运行指纹 ${String(fp.run || '—')}`,
    `版本：Python 核心 ${String(versions.pythonCore || '—')} · 插件 v${String(versions.plugin || '—')}`,
    '只读声明：只读审计，不修改原始数据；仅在点击确认后才清洗；未自动改数。',
  )
  return lines.join('\n')
}

function mdCell(value: unknown): string {
  return String(value ?? '—').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ')
}

export function buildReadonlyAuditReportMarkdown(
  snap: FloatingSnapshot | null,
  st: ReadonlyAuditCleaningState | null,
  generatedAt = new Date().toISOString(),
): string {
  const data = collectReadonlyAuditData(snap, st, generatedAt)
  const src = rec(data.source)
  const rules = rec(data.rules)
  const cl = rec(data.cleaning)
  const gates = rec(data.gates)
  const base = rec(data.baseline)
  const fp = rec(data.fingerprint)
  const versions = rec(data.versions)
  const pending = cl.pending === true
  const diffs = arr<string>(rules.diffs)
  const lines = [
    '# SciData 只读审计报告',
    '',
    `> 只读审计，不修改原始数据；仅在用户确认后才清洗；未自动改数。`,
    '',
    `- 生成时间：${generatedAt}`,
    `- 插件版本：v${String(versions.plugin || '—')}`,
    `- Python 核心：${String(versions.pythonCore || '—')}`,
    '',
    '## 数据源',
    '',
    '- 名称：' + mdCell(src.name),
    '- 路径：' + mdCell(src.path),
    '- 来源：' + mdCell(`${src.kind || '—'} / ${src.mode || '—'} · ${src.role || '—'}${src.derived === true ? '（派生结果）' : '（原始输入）'}`),
    `- 行数：${fmtInt(src.rowCount)} · 格式：${mdCell(src.format || '—')}`,
    `- 数据文件 SHA-256：${mdCell(fp.sourceSha256 || '—')}`,
    '',
    '## 清洗规则',
    '',
    '- 当前规则：' + mdCell(rules.summary || '—'),
    '- 规则状态：' + (rules.dirty === true ? '有未确认修改（不会自动清洗）' : rules.confirmed ? '已确认' : '默认规则（尚未确认清洗）'),
    '- 已确认规则：' + mdCell(rules.confirmedSummary || '—'),
  ]
  if (diffs.length > 0) {
    lines.push('- 未确认差异：')
    for (const item of diffs) lines.push(`  - ${mdCell(item)}`)
  }
  lines.push(
    '',
    '## 只读审计指标',
    '',
    `- 状态：${pending ? '待确认清洗（原始只读画像）' : '已确认清洗只读结果'}`,
    `- 保留行：${fmtInt(cl.rowsOut)} / ${fmtInt(cl.rowsIn)}（丢弃 ${fmtInt(cl.rowsDropped)}，保留率 ${fmtPct(cl.retainedRatio, 1)}）`,
    `- 缺失：${fmtInt(cl.missingCells)} 格（${fmtPct(cl.missingRate, 3)}），已填充 ${fmtInt(cl.filled)} 格`,
    `- 异常：${pending ? '候选' : '截断'} ${fmtInt(pending ? cl.outlierCandidates : cl.clipped)} 处`,
    `- 填充策略：${mdCell(cl.fillStrategy ?? '—')} · 异常方法：${mdCell(cl.outlierMethod ?? '—')}`,
    '',
    '## 质量门禁与基线',
    '',
    `- 门禁：overall=${mdCell(gates.overall)} · schema=${mdCell(gates.schema)} · quality=${mdCell(gates.quality)} · drift=${mdCell(gates.drift)}`,
    `- 基线：status=${mdCell(base.status)} · applicable=${base.applicable === true} · managed=${base.managed === true}`,
    `- 当前原始文件独立基线：${base.managed === true ? '已保存' : '未保存'}${base.rows === null || base.rows === undefined ? '' : ` · ${fmtInt(base.rows)} 行`}`,
    `- 基线来源：${mdCell(base.source || '—')}`,
    `- 基线契约 SHA-256：${mdCell(base.contractSha256 || '—')}`,
    `- 基线提示：${mdCell(base.message || '—')}`,
    '',
    '## 证据指纹与版本',
    '',
    `- 运行指纹：${mdCell(fp.run || '—')}`,
    `- 数据文件 SHA-256：${mdCell(fp.sourceSha256 || '—')}`,
    `- Python 核心：${String(versions.pythonCore || '—')}（运行时 ${mdCell(versions.pythonRuntime || '—')} · pandas ${mdCell(versions.pandas || '—')}）`,
    `- 插件版本：v${String(versions.plugin || '—')}`,
    '',
    '## 只读声明',
    '',
    data.note,
    '',
  )
  return lines.join('\n')
}

export function buildReadonlyAuditReportJson(
  snap: FloatingSnapshot | null,
  st: ReadonlyAuditCleaningState | null,
  generatedAt = new Date().toISOString(),
): string {
  return `${JSON.stringify(collectReadonlyAuditData(snap, st, generatedAt), null, 2)}\n`
}
