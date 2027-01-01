/**
 * Shared cleaning-rule model for both data panels (0.3.15).
 *
 * The built-in default matches the canonical Python-Core 1.0.4
 * `PipelineConfig` defaults and is refined at runtime from the same
 * `configs/demo.yaml` file that `scidata_demo` / `scidata_run` use, so the
 * panels and normal conversation calls share one source of truth. Pure module
 * (no Node/DOM imports) — bundled into both the loopback server and the
 * browser app.
 */

export const FILL_STRATEGIES = ['median', 'mean', 'ffill', 'bfill', 'constant'] as const
export const OUTLIER_METHODS = ['iqr', 'mad', 'zscore', 'percentile'] as const

export type FillStrategy = (typeof FILL_STRATEGIES)[number]
export type OutlierMethod = (typeof OUTLIER_METHODS)[number]

export interface CleaningRules {
  readonly valueColumns: string[]
  readonly costColumn: string
  readonly idColumns: string[]
  readonly fillStrategy: FillStrategy
  readonly fillValue: number
  readonly outlierMethod: OutlierMethod
  readonly iqrK: number
  readonly madK: number
  readonly zscoreK: number
  readonly percentileLow: number
  readonly percentileHigh: number
}

/** Canonical defaults: identical to Python Core 1.0.4 PipelineConfig + configs/demo.yaml. */
export const DEFAULT_CLEANING_RULES: CleaningRules = {
  valueColumns: ['value'],
  costColumn: 'cost_ms',
  idColumns: ['sim_id', 'step'],
  fillStrategy: 'median',
  fillValue: 0,
  outlierMethod: 'iqr',
  iqrK: 1.5,
  madK: 3,
  zscoreK: 3,
  percentileLow: 1,
  percentileHigh: 99,
}

export const DEFAULT_CLEANING_SOURCE = 'configs/demo.yaml + Python Core 1.0.4 PipelineConfig defaults'
export const CLEANING_PRESETS_SCHEMA = 'scidata-cleaning-presets/v1'
export const CLEANING_TRACE_SCHEMA = 'scidata-cleaning-trace/v1'

export interface CleaningPreset {
  readonly id: string
  readonly name: string
  readonly builtin: boolean
  readonly rules: CleaningRules
  readonly createdAt: string | null
  readonly updatedAt: string | null
}

export interface CleaningRuleParseResult {
  readonly ok: boolean
  readonly rules?: CleaningRules
  readonly error?: string
}

type UnknownRecord = Record<string, unknown>

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function numberValue(value: unknown, fallback: number): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    if (Number.isFinite(parsed)) return parsed
  }
  return fallback
}

function stringList(value: unknown, fallback: readonly string[]): string[] {
  if (value === undefined || value === null) return [...fallback]
  if (typeof value === 'string') {
    const one = value.trim()
    return one ? [one] : []
  }
  if (!Array.isArray(value)) return [...fallback]
  const out: string[] = []
  for (const item of value) {
    if (typeof item !== 'string') continue
    const trimmed = item.trim()
    if (trimmed && !out.includes(trimmed)) out.push(trimmed)
  }
  return out
}

/** Read rules from a YAML `configs/demo.yaml`-shaped object (snake_case keys). */
export function rulesFromConfig(config: unknown, base: CleaningRules = DEFAULT_CLEANING_RULES): CleaningRules {
  const record = isRecord(config) ? config : {}
  const fillRaw = record.fill_strategy
  const fillStrategy = typeof fillRaw === 'string' && (FILL_STRATEGIES as readonly string[]).includes(fillRaw)
    ? (fillRaw as FillStrategy)
    : base.fillStrategy
  const outlierRaw = record.outlier_method
  const outlierMethod = typeof outlierRaw === 'string' && (OUTLIER_METHODS as readonly string[]).includes(outlierRaw)
    ? (outlierRaw as OutlierMethod)
    : base.outlierMethod
  const percentileRaw = Array.isArray(record.percentile) && record.percentile.length === 2
    ? record.percentile.map((v) => numberValue(v, NaN))
    : null
  const percentileLow = percentileRaw && Number.isFinite(percentileRaw[0]) ? percentileRaw[0] : base.percentileLow
  const percentileHigh = percentileRaw && Number.isFinite(percentileRaw[1]) ? percentileRaw[1] : base.percentileHigh
  const costRaw = record.cost_column
  return {
    valueColumns: stringList(record.value_columns, base.valueColumns),
    costColumn: costRaw === undefined ? base.costColumn : (costRaw === null ? '' : String(costRaw).trim()),
    idColumns: stringList(record.id_columns, base.idColumns),
    fillStrategy,
    fillValue: numberValue(record.fill_value, base.fillValue),
    outlierMethod,
    iqrK: numberValue(record.iqr_k, base.iqrK),
    madK: numberValue(record.mad_k, base.madK),
    zscoreK: numberValue(record.zscore_k, base.zscoreK),
    percentileLow,
    percentileHigh,
  }
}

/** Convert normalized rules to the snake_case YAML keys expected by Python Core 1.0.4. */
export function rulesToConfigFields(rules: CleaningRules): Record<string, unknown> {
  return {
    value_columns: [...rules.valueColumns],
    cost_column: rules.costColumn || null,
    id_columns: [...rules.idColumns],
    fill_strategy: rules.fillStrategy,
    fill_value: rules.fillValue,
    outlier_method: rules.outlierMethod,
    outlier_chain: [],
    iqr_k: rules.iqrK,
    mad_k: rules.madK,
    zscore_k: rules.zscoreK,
    percentile: [rules.percentileLow, rules.percentileHigh],
  }
}

export interface ParseRulesOptions {
  /** Columns offered by the currently loaded dataset; chosen target columns must stay inside this set. */
  readonly availableColumns?: readonly string[]
  /** Base used for omitted fields (defaults to DEFAULT_CLEANING_RULES). */
  readonly base?: CleaningRules
}

/**
 * Normalize + validate an untrusted rules payload. Missing fields fall back to
 * `base`; invalid values return a user-facing error instead of silently
 * coercing to something different from what the user chose.
 */
export function parseCleaningRules(input: unknown, options: ParseRulesOptions = {}): CleaningRuleParseResult {
  if (!isRecord(input)) return { ok: false, error: '清洗规则必须是对象' }
  const base = options.base ?? DEFAULT_CLEANING_RULES
  const valueColumns = stringList(input.valueColumns ?? input.value_columns, base.valueColumns)
  if (valueColumns.length === 0) return { ok: false, error: '至少选择 1 个目标列' }
  const available = options.availableColumns
  if (available && available.length > 0) {
    const invalid = valueColumns.filter((name) => !available.includes(name))
    if (invalid.length > 0) return { ok: false, error: `目标列不在当前数据集中：${invalid.join(', ')}` }
  }
  const fillStrategy = input.fillStrategy ?? input.fill_strategy ?? base.fillStrategy
  if (typeof fillStrategy !== 'string' || !(FILL_STRATEGIES as readonly string[]).includes(fillStrategy)) {
    return { ok: false, error: `不支持的缺失值填充策略：${String(fillStrategy)}` }
  }
  const outlierMethod = input.outlierMethod ?? input.outlier_method ?? base.outlierMethod
  if (typeof outlierMethod !== 'string' || !(OUTLIER_METHODS as readonly string[]).includes(outlierMethod)) {
    return { ok: false, error: `不支持的异常值处理方法：${String(outlierMethod)}` }
  }
  const fillRaw = input.fillValue ?? input.fill_value
  const fillValue = fillRaw === undefined ? base.fillValue : Number(fillRaw)
  if (!Number.isFinite(fillValue)) return { ok: false, error: '常数填充值必须是有限数字' }
  const iqrRaw = input.iqrK ?? input.iqr_k
  const iqrK = iqrRaw === undefined ? base.iqrK : Number(iqrRaw)
  if (!Number.isFinite(iqrK) || iqrK <= 0) return { ok: false, error: 'IQR 系数 k 必须大于 0' }
  const madRaw = input.madK ?? input.mad_k
  const madK = madRaw === undefined ? base.madK : Number(madRaw)
  if (!Number.isFinite(madK) || madK <= 0) return { ok: false, error: 'MAD 系数 k 必须大于 0' }
  const zRaw = input.zscoreK ?? input.zscore_k
  const zscoreK = zRaw === undefined ? base.zscoreK : Number(zRaw)
  if (!Number.isFinite(zscoreK) || zscoreK <= 0) return { ok: false, error: 'Z-score 系数 k 必须大于 0' }
  const lowRaw = input.percentileLow ?? input.percentile_low
  const highRaw = input.percentileHigh ?? input.percentile_high
  let percentileLow = lowRaw === undefined ? base.percentileLow : Number(lowRaw)
  let percentileHigh = highRaw === undefined ? base.percentileHigh : Number(highRaw)
  const percentilePair = input.percentile
  if (Array.isArray(percentilePair) && percentilePair.length === 2) {
    percentileLow = Number(percentilePair[0])
    percentileHigh = Number(percentilePair[1])
  }
  if (!Number.isFinite(percentileLow) || !Number.isFinite(percentileHigh)) {
    return { ok: false, error: '分位数参数必须是有限数字' }
  }
  if (percentileLow < 0 || percentileHigh > 100 || percentileLow >= percentileHigh) {
    return { ok: false, error: '分位数需满足 0 ≤ 低分位 < 高分位 ≤ 100' }
  }
  const costColumn = input.costColumn ?? input.cost_column
  const idColumns = input.idColumns ?? input.id_columns
  return {
    ok: true,
    rules: {
      valueColumns,
      costColumn: costColumn === undefined ? base.costColumn : (costColumn === null ? '' : String(costColumn).trim()),
      idColumns: stringList(idColumns, base.idColumns),
      fillStrategy: fillStrategy as FillStrategy,
      fillValue,
      outlierMethod: outlierMethod as OutlierMethod,
      iqrK,
      madK,
      zscoreK,
      percentileLow,
      percentileHigh,
    },
  }
}

function sameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index])
}

export function sameCleaningRules(a: CleaningRules | null | undefined, b: CleaningRules | null | undefined): boolean {
  if (!a || !b) return false
  return (
    sameList(a.valueColumns, b.valueColumns)
    && a.costColumn === b.costColumn
    && sameList(a.idColumns, b.idColumns)
    && a.fillStrategy === b.fillStrategy
    && a.fillValue === b.fillValue
    && a.outlierMethod === b.outlierMethod
    && a.iqrK === b.iqrK
    && a.madK === b.madK
    && a.zscoreK === b.zscoreK
    && a.percentileLow === b.percentileLow
    && a.percentileHigh === b.percentileHigh
  )
}

export function cleaningRuleSummary(rules: CleaningRules): string {
  const method = rules.outlierMethod === 'iqr'
    ? `IQR k=${rules.iqrK}`
    : rules.outlierMethod === 'mad'
      ? `MAD k=${rules.madK}`
      : rules.outlierMethod === 'zscore'
        ? `Z-score k=${rules.zscoreK}`
        : `分位 ${rules.percentileLow}–${rules.percentileHigh}%`
  const fill = rules.fillStrategy === 'constant' ? `constant=${rules.fillValue}` : rules.fillStrategy
  return `${rules.valueColumns.join(', ')} · 填充 ${fill} · 异常 ${method}`
}

/**
 * 0.3.38: single source of truth for numeric rule parameter bounds. Both the
 * range slider and the number input render min/max/step from this table and
 * write through the same draft path, so the displayed value, rule summary and
 * confirmed run can never diverge (e.g. slider 0.1 vs summary k=1.5).
 */
export interface CleaningRuleParamSpec {
  readonly min: number
  readonly max: number
  readonly step: number
  readonly digits: number
}

export const CLEANING_RULE_PARAM_SPECS = {
  iqrK: { min: 0.1, max: 10, step: 0.05, digits: 2 },
  madK: { min: 0.1, max: 10, step: 0.05, digits: 2 },
  zscoreK: { min: 0.1, max: 10, step: 0.05, digits: 2 },
  percentileLow: { min: 0, max: 100, step: 0.5, digits: 1 },
  percentileHigh: { min: 0, max: 100, step: 0.5, digits: 1 },
} as const satisfies Record<string, CleaningRuleParamSpec>

export type CleaningNumericParam = keyof typeof CLEANING_RULE_PARAM_SPECS

export function roundCleaningParam(key: CleaningNumericParam, value: number): number {
  const spec = CLEANING_RULE_PARAM_SPECS[key]
  const factor = 10 ** spec.digits
  return Math.round(value * factor) / factor
}

const FILL_DIFF_LABELS: Record<FillStrategy, string> = {
  median: '中位数 median',
  mean: '均值 mean',
  ffill: '前向 ffill',
  bfill: '后向 bfill',
  constant: '常数 constant',
}

const OUTLIER_DIFF_LABELS: Record<OutlierMethod, string> = {
  iqr: 'IQR',
  mad: 'MAD',
  zscore: 'Z-score',
  percentile: '分位数缩尾',
}

function ruleNumber(value: number): string {
  return Number.isInteger(value) ? String(value) : String(Math.round(value * 100) / 100)
}

/**
 * 0.3.38: plain-language description of what each target-column checkbox does
 * in Python Core 1.0.4: value columns are numericized + filled + outlier
 * clipped; the cost column is only numericized + filled/aggregated, never
 * clipped.
 */
export function cleaningRuleColumnAction(column: string, rules: CleaningRules): string {
  if (rules.valueColumns.includes(column)) {
    const method = rules.outlierMethod === 'iqr'
      ? 'IQR截断'
      : rules.outlierMethod === 'mad'
        ? 'MAD截断'
        : rules.outlierMethod === 'zscore'
          ? 'Z-score截断'
          : '分位数缩尾'
    return `数值化+填充+${method}`
  }
  if (rules.costColumn === column) return '仅数值化/填充统计、不截断'
  return '未纳入清洗'
}

/** 0.3.38: concrete diffs between the last confirmed (or default) rules and the draft. */
export function diffCleaningRules(base: CleaningRules, draft: CleaningRules): string[] {
  const out: string[] = []
  const valuesEqual = sameList(base.valueColumns, draft.valueColumns)
  if (!valuesEqual) out.push(`目标列：${base.valueColumns.join(', ') || '—'} → ${draft.valueColumns.join(', ') || '—'}`)
  if (base.costColumn !== draft.costColumn) out.push(`成本列：${base.costColumn || '—'} → ${draft.costColumn || '—'}`)
  if (!sameList(base.idColumns, draft.idColumns)) out.push(`ID 列：${base.idColumns.join(', ') || '—'} → ${draft.idColumns.join(', ') || '—'}`)
  if (base.fillStrategy !== draft.fillStrategy) out.push(`填充策略：${FILL_DIFF_LABELS[base.fillStrategy]} → ${FILL_DIFF_LABELS[draft.fillStrategy]}`)
  if (base.fillValue !== draft.fillValue) out.push(`常数填充值：${ruleNumber(base.fillValue)} → ${ruleNumber(draft.fillValue)}`)
  if (base.outlierMethod !== draft.outlierMethod) out.push(`异常方法：${OUTLIER_DIFF_LABELS[base.outlierMethod]} → ${OUTLIER_DIFF_LABELS[draft.outlierMethod]}`)
  if (base.iqrK !== draft.iqrK) out.push(`IQR 系数 k：${ruleNumber(base.iqrK)} → ${ruleNumber(draft.iqrK)}`)
  if (base.madK !== draft.madK) out.push(`MAD 系数 k：${ruleNumber(base.madK)} → ${ruleNumber(draft.madK)}`)
  if (base.zscoreK !== draft.zscoreK) out.push(`Z-score 系数 k：${ruleNumber(base.zscoreK)} → ${ruleNumber(draft.zscoreK)}`)
  if (base.percentileLow !== draft.percentileLow) out.push(`分位下界 low：${ruleNumber(base.percentileLow)}% → ${ruleNumber(draft.percentileLow)}%`)
  if (base.percentileHigh !== draft.percentileHigh) out.push(`分位上界 high：${ruleNumber(base.percentileHigh)}% → ${ruleNumber(draft.percentileHigh)}%`)
  return out
}