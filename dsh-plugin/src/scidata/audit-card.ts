/**
 * Structured read-only audit card model + Markdown renderer (v0.3.40).
 *
 * Pure data module: takes an `scidata-audit/v1` snapshot and produces a
 * JSON-serializable `scidata-audit-card/v1` card for report generators,
 * other DSH plugins, or `/scidata-audit card`. No UI/DOM and no DSH imports.
 */
import { PLUGIN_VERSION, PYTHON_CORE_VERSION } from '../version.ts'

export const AUDIT_CARD_SCHEMA = 'scidata-audit-card/v1'

export type AuditCardJson = Record<string, unknown>

export interface AuditCard {
  schema: typeof AUDIT_CARD_SCHEMA
  readonly: true
  available: boolean
  checkedAt: string | null
  title: string
  subtitle: string
  badges: Array<{ key: string; label: string; value: string }>
  metrics: Array<{ key: string; label: string; value: number | string | null; unit?: string }>
  sections: {
    source: { name: string | null; sha256: string | null; bytes: number | null }
    gates: { schema: string; quality: string; drift: string; overall: string }
    cleaning: {
      rowsIn: number
      rowsOut: number
      rowsDropped: number
      missingCells: number
      missingRate: number
      retainedRatio: number
      filled: number
      clipped: number
      fillStrategy: string | null
      outlierMethod: string | null
    }
    drift: { checked: number; passed: number; warned: number; failed: number; maxPsi: number | null }
    evidence: { fingerprint: string | null; inputSha256: string | null; contractSha256: string | null }
    versions: { tool: string; pythonCore: string; plugin: string }
    runtime: { python: string | null; pandas: string | null; platform: string | null }
  }
  markdown: string
  snapshot: AuditCardJson
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' && value.length > 0 ? value : fallback
}

function asNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

function intValue(value: unknown): number {
  return Math.trunc(asNumber(value) ?? 0)
}

/** Build a deterministic, JSON-serializable audit card from an audit snapshot. */
export function buildAuditCard(
  snapshot: AuditCardJson,
  options: { checkedAt?: string | null; pluginVersion?: string } = {},
): AuditCard {
  const root = asRecord(snapshot)
  const cleaning = asRecord(root.cleaning)
  const gatesSrc = asRecord(root.gates)
  const drift = asRecord(root.drift)
  const input = asRecord(root.input)
  const contract = asRecord(root.contract)
  const runtime = asRecord(root.runtime)
  const rows = intValue(root.rows)
  const rowsIn = intValue(cleaning.rowsIn)
  const rowsOut = intValue(cleaning.rowsOut)
  const missingCells = intValue(cleaning.missingCells)
  const gates = {
    schema: asString(gatesSrc.schema, 'UNKNOWN'),
    quality: asString(gatesSrc.quality, 'UNKNOWN'),
    drift: asString(gatesSrc.drift, 'UNKNOWN'),
    overall: asString(gatesSrc.overall, 'UNKNOWN'),
  }
  const available = Boolean(root.available)
  const checkedAt = asString(root.checkedAt) || options.checkedAt || null
  const source = {
    name: asString(input.name) || null,
    sha256: asString(input.sha256) || null,
    bytes: asNumber(input.bytes),
  }
  const fingerprint = asString(root.fingerprint) || null
  const inputSha256 = source.sha256
  const contractSha256 = asString(contract.sha256) || null
  const versions = {
    tool: asString(root.tool, 'scidata-pipeline'),
    pythonCore: asString(root.version, PYTHON_CORE_VERSION),
    plugin: options.pluginVersion ?? PLUGIN_VERSION,
  }

  const card: AuditCard = {
    schema: AUDIT_CARD_SCHEMA,
    readonly: true,
    available,
    checkedAt,
    title: 'SciData 只读审计',
    subtitle: available ? '只读快照 · 不修改原始数据' : '暂无可读审计产物',
    badges: [
      { key: 'readonly', label: '模式', value: 'READONLY' },
      { key: 'overall', label: '门禁', value: gates.overall },
      { key: 'schema', label: 'Schema', value: gates.schema },
      { key: 'quality', label: '质量', value: gates.quality },
      { key: 'drift', label: '漂移', value: gates.drift },
      { key: 'version', label: 'Python 核心', value: versions.pythonCore },
    ],
    metrics: [
      { key: 'rows', label: '输入行数', value: rowsIn || rows },
      { key: 'rowsOut', label: '保留行数', value: rowsOut || rows },
      { key: 'missingCells', label: '缺失单元格', value: missingCells },
      { key: 'filled', label: '填充缺失', value: intValue(cleaning.filled) },
      { key: 'clipped', label: '截断异常', value: intValue(cleaning.clipped) },
      { key: 'missingRate', label: '缺失率', value: asNumber(cleaning.missingRate), unit: 'ratio' },
      { key: 'retainedRatio', label: '保留率', value: asNumber(cleaning.retainedRatio), unit: 'ratio' },
      { key: 'driftFailed', label: '漂移失败列', value: intValue(drift.failed) },
    ],
    sections: {
      source,
      gates,
      cleaning: {
        rowsIn,
        rowsOut,
        rowsDropped: intValue(cleaning.rowsDropped),
        missingCells,
        missingRate: asNumber(cleaning.missingRate) ?? 0,
        retainedRatio: asNumber(cleaning.retainedRatio) ?? 0,
        filled: intValue(cleaning.filled),
        clipped: intValue(cleaning.clipped),
        fillStrategy: asString(cleaning.fillStrategy) || null,
        outlierMethod: asString(cleaning.outlierMethod) || null,
      },
      drift: {
        checked: intValue(drift.checked),
        passed: intValue(drift.passed),
        warned: intValue(drift.warned),
        failed: intValue(drift.failed),
        maxPsi: asNumber(drift.maxPsi),
      },
      evidence: { fingerprint, inputSha256, contractSha256 },
      versions,
      runtime: {
        python: asString(runtime.python) || null,
        pandas: asString(runtime.pandas) || null,
        platform: asString(runtime.platform) || null,
      },
    },
    markdown: '',
    snapshot: root,
  }
  card.markdown = formatAuditCardMarkdown(card)
  return card
}

/** Render a compact Markdown report snippet from an audit card. */
export function formatAuditCardMarkdown(card: AuditCard): string {
  const c = card.sections.cleaning
  const g = card.sections.gates
  const d = card.sections.drift
  const e = card.sections.evidence
  const missingPct = (c.missingRate * 100).toFixed(2)
  const retainedPct = (c.retainedRatio * 100).toFixed(1)
  const lines = [
    `### ${card.title}`,
    '',
    card.subtitle,
    '',
    `- 数据源：${card.sections.source.name ?? '—'}（SHA-256：${e.inputSha256 ?? '—'}）`,
    `- 行数：${c.rowsIn} → ${c.rowsOut}（丢弃 ${c.rowsDropped}，保留率 ${retainedPct}%）`,
    `- 缺失：${c.missingCells} 格（${missingPct}%），填充 ${c.filled}；异常截断 ${c.clipped}`,
    `- 门禁：schema=${g.schema} · quality=${g.quality} · drift=${g.drift} · overall=${g.overall}`,
    `- 漂移：检查 ${d.checked} 列，通过 ${d.passed}，警告 ${d.warned}，失败 ${d.failed}，max PSI=${d.maxPsi ?? '—'}`,
    `- 指纹：fingerprint=${e.fingerprint ?? '—'} · contract=${e.contractSha256 ?? '—'}`,
    `- 版本：${card.sections.versions.tool} / Python 核心 ${card.sections.versions.pythonCore} / 插件 ${card.sections.versions.plugin}`,
    `- 模式：${card.readonly ? 'READONLY（只读审计，不修改原始数据）' : 'UNKNOWN'}`,
  ]
  return lines.join('\n')
}
