// 0.3.15 — shared cleaning-rule model, confirm-gated CleaningManager and the
// loopback API used by both the embedded data panel and the floating window.
import { mkdtemp, readFile, rm, writeFile, mkdir, copyFile, utimes } from 'node:fs/promises'
import { existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  CLEANING_RULE_PARAM_SPECS,
  DEFAULT_CLEANING_RULES,
  cleaningRuleColumnAction,
  cleaningRuleSummary,
  diffCleaningRules,
  parseCleaningRules,
  rulesFromConfig,
  rulesToConfigFields,
  sameCleaningRules,
} from '../src/cleaning/rules.ts'
import { CleaningError, CleaningManager, type CleaningManagerOptions, type PythonRunnerImpl } from '../src/floating/cleaning.ts'
import { createFloatingServer, type FloatingServerHandle } from '../src/floating/server.ts'
import { buildItems, cellComposition, columnTreemap, liveKpis, sampleSeries } from '../src/floating/app.ts'

const HERE = process.cwd()
const PROJECT_ROOT = resolve(HERE, '..')
const QUALITY_DIR = join(PROJECT_ROOT, 'bench', 'quality')
const REAL_DATA = JSON.parse(readFileSync(join(HERE, 'bench', 'dashboard-data-0.3.5.json'), 'utf8')) as Record<string, any>

function fixture(name: string): string {
  return readFileSync(join(QUALITY_DIR, name), 'utf8')
}

function makeMockRunner(): { calls: Array<{ python: string; args: string[] }>; runner: PythonRunnerImpl } {
  const calls: Array<{ python: string; args: string[] }> = []
  const runner: PythonRunnerImpl = async (command) => {
    calls.push({ python: command.python, args: [...command.args] })
    if (command.args[0] === '-c') return { exitCode: 0, stdout: 'ok\n', stderr: '' }
    if (command.args[2] === 'clean') {
      const configPath = command.args[command.args.indexOf('--config') + 1]
      const outDir = dirname(configPath)
      await mkdir(outDir, { recursive: true })
      await writeFile(join(outDir, 'cleaned.csv'), 'sim_id,step,value,cost_ms\nS01,1,101.2,118\n', 'utf8')
      await writeFile(join(outDir, 'summary.json'), fixture('demo-summary.json'), 'utf8')
      await writeFile(join(outDir, 'manifest.json'), fixture('demo-run-manifest.json'), 'utf8')
      return { exitCode: 0, stdout: 'clean ok\n', stderr: '' }
    }
    if (command.args[2] === 'validate') {
      const reportPath = command.args[command.args.indexOf('--report') + 1]
      await writeFile(reportPath, fixture('validation-demo.json'), 'utf8')
      return { exitCode: 0, stdout: '{}\n', stderr: '' }
    }
    return { exitCode: 1, stdout: '', stderr: 'unexpected command' }
  }
  return { calls, runner }
}

const tempDirs: string[] = []

async function readSseUntil(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  decoder: TextDecoder,
  predicate: (text: string) => boolean,
  initial = '',
): Promise<string> {
  let text = initial
  while (!predicate(text)) {
    const next = await Promise.race([
      reader.read(),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`SSE wait timed out; got: ${text.slice(-300)}`)), 1500)),
    ])
    if (next.done) break
    text += decoder.decode(next.value)
  }
  return text
}

async function tempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

/**
 * 0.3.24: tests must no longer rely on the removed bundled demo fallback. This
 * creates an isolated current-conversation workspace holding a real copy of
 * `examples/sample_raw.csv` (30 rows) as the newest raw input, with a bound
 * session ledger. No files are ever written into the real project workspace.
 */
async function realConversationWorkspace(prefix = 'scidata-ws-', fileName = 'sample_raw.csv'): Promise<{
  workspaceDir: string
  stateDir: string
  sessionId: string
  sessionCreatedAt: number
  inputPath: string
}> {
  const root = await tempDir(prefix)
  const workspaceDir = join(root, 'workspace')
  const stateDir = join(root, 'state')
  await mkdir(workspaceDir, { recursive: true })
  const inputPath = join(workspaceDir, fileName)
  await copyFile(join(PROJECT_ROOT, 'examples', 'sample_raw.csv'), inputPath)
  const now = Date.now()
  // copyFile can preserve the source mtime on Windows; stamp it as produced in this session.
  await utimes(inputPath, new Date(now), new Date(now))
  const createdAt = now - 60_000
  return {
    workspaceDir,
    stateDir,
    sessionId: `session-test-${Math.random().toString(36).slice(2, 10)}`,
    sessionCreatedAt: createdAt,
    inputPath,
  }
}

function conversationManagerOptions(ws: Awaited<ReturnType<typeof realConversationWorkspace>>, extra: Partial<CleaningManagerOptions> = {}): CleaningManagerOptions {
  return {
    stateDir: ws.stateDir,
    projectRoot: PROJECT_ROOT,
    workspaceDir: ws.workspaceDir,
    sessionId: ws.sessionId,
    sessionCreatedAt: ws.sessionCreatedAt,
    auditDir: QUALITY_DIR,
    pluginVersion: '0.3.24',
    pythonPath: 'mock-python',
    ...extra,
  }
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    await rm(dir, { recursive: true, force: true })
  }
})

describe('shared cleaning rule model (0.3.15)', () => {
  it('defaults are the same source as conversation calls: configs/demo.yaml + Python Core 1.1.0 PipelineConfig defaults', () => {
    const demo = readFileSync(join(PROJECT_ROOT, 'configs', 'demo.yaml'), 'utf8')
    expect(demo).toContain('value_columns:')
    expect(demo).toContain('- value')
    expect(demo).toContain('cost_column: cost_ms')
    expect(demo).toContain('outlier_method: iqr')
    expect(demo).toContain('fill_strategy: median')
    expect(DEFAULT_CLEANING_RULES).toEqual({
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
    })
    const fromYaml = rulesFromConfig({
      value_columns: ['value'],
      cost_column: 'cost_ms',
      id_columns: ['sim_id', 'step'],
      iqr_k: 1.5,
      outlier_method: 'iqr',
      fill_strategy: 'median',
    })
    expect(sameCleaningRules(fromYaml, DEFAULT_CLEANING_RULES)).toBe(true)
    expect(rulesToConfigFields(fromYaml)).toMatchObject({
      value_columns: ['value'],
      cost_column: 'cost_ms',
      id_columns: ['sim_id', 'step'],
      fill_strategy: 'median',
      outlier_method: 'iqr',
      iqr_k: 1.5,
      mad_k: 3,
      zscore_k: 3,
      percentile: [1, 99],
    })
  })

  it('validates strategies, parameters, target columns and never silently coerces invalid values', () => {
    expect(parseCleaningRules({}).rules).toEqual(DEFAULT_CLEANING_RULES)
    expect(parseCleaningRules({ valueColumns: [] }).ok).toBe(false)
    expect(parseCleaningRules({ valueColumns: ['nope'] }, { availableColumns: ['value', 'cost_ms'] }).ok).toBe(false)
    expect(parseCleaningRules({ fillStrategy: 'drop' }).ok).toBe(false)
    expect(parseCleaningRules({ outlierMethod: 'magic' }).ok).toBe(false)
    expect(parseCleaningRules({ iqrK: 0 }).ok).toBe(false)
    expect(parseCleaningRules({ madK: -1 }).ok).toBe(false)
    expect(parseCleaningRules({ zscoreK: 0 }).ok).toBe(false)
    expect(parseCleaningRules({ percentileLow: 99, percentileHigh: 99 }).ok).toBe(false)
    expect(parseCleaningRules({ percentileLow: -1, percentileHigh: 99 }).ok).toBe(false)
    expect(parseCleaningRules({ fillValue: 'abc' }).ok).toBe(false)
    const parsed = parseCleaningRules({
      valueColumns: ['value', 'cost_ms'],
      fillStrategy: 'constant',
      fillValue: '2.5',
      outlierMethod: 'percentile',
      percentileLow: 5,
      percentileHigh: 95,
    })
    expect(parsed.ok).toBe(true)
    expect(parsed.rules).toMatchObject({
      valueColumns: ['value', 'cost_ms'],
      fillStrategy: 'constant',
      fillValue: 2.5,
      outlierMethod: 'percentile',
      percentileLow: 5,
      percentileHigh: 95,
    })
    expect(cleaningRuleSummary(parsed.rules!)).toContain('constant=2.5')
    expect(cleaningRuleSummary(parsed.rules!)).toContain('分位 5–95%')
  })

  it('0.3.38: exposes unified parameter specs, concrete rule diffs and per-column action labels', () => {
    expect(CLEANING_RULE_PARAM_SPECS.iqrK).toEqual({ min: 0.1, max: 10, step: 0.05, digits: 2 })
    expect(CLEANING_RULE_PARAM_SPECS.madK).toEqual({ min: 0.1, max: 10, step: 0.05, digits: 2 })
    expect(CLEANING_RULE_PARAM_SPECS.zscoreK).toEqual({ min: 0.1, max: 10, step: 0.05, digits: 2 })
    expect(CLEANING_RULE_PARAM_SPECS.percentileLow).toEqual({ min: 0, max: 100, step: 0.5, digits: 1 })
    expect(CLEANING_RULE_PARAM_SPECS.percentileHigh).toEqual({ min: 0, max: 100, step: 0.5, digits: 1 })
    expect(cleaningRuleColumnAction('value', DEFAULT_CLEANING_RULES)).toBe('数值化+填充+IQR截断')
    expect(cleaningRuleColumnAction('cost_ms', DEFAULT_CLEANING_RULES)).toBe('仅数值化/填充统计、不截断')
    expect(cleaningRuleColumnAction('other', DEFAULT_CLEANING_RULES)).toBe('未纳入清洗')
    expect(cleaningRuleColumnAction('value', { ...DEFAULT_CLEANING_RULES, outlierMethod: 'mad' })).toBe('数值化+填充+MAD截断')
    const changed = {
      ...DEFAULT_CLEANING_RULES,
      fillStrategy: 'mean' as const,
      iqrK: 1.0,
      valueColumns: ['value', 'cost_ms'],
    }
    expect(diffCleaningRules(DEFAULT_CLEANING_RULES, changed)).toEqual([
      '目标列：value → value, cost_ms',
      '填充策略：中位数 median → 均值 mean',
      'IQR 系数 k：1.5 → 1',
    ])
    expect(diffCleaningRules(DEFAULT_CLEANING_RULES, DEFAULT_CLEANING_RULES)).toEqual([])
  })
})

describe('CleaningManager (confirm-gated, read-only source)', () => {
  it('loads defaults/columns/presets without running Python and persists presets across restarts', async () => {
    const ws = await realConversationWorkspace('scidata-clean-')
    const stateDir = ws.stateDir
    const mock = makeMockRunner()
    const manager = new CleaningManager(conversationManagerOptions(ws, {
      pluginVersion: '0.3.15',
      runPython: mock.runner,
    }))
    await manager.init()
    expect(mock.calls).toHaveLength(0)
    const initial = manager.getState()
    expect(initial.ok).toBe(true)
    expect(initial.readonly).toBe(true)
    expect(initial.pluginVersion).toBe('0.3.15')
    expect(initial.defaults).toEqual(DEFAULT_CLEANING_RULES)
    expect(initial.defaultsConfig).toBe('configs/demo.yaml')
    expect(initial.defaultsConfigSha256).toMatch(/^[0-9a-f]{64}$/)
    expect(initial.availableColumns).toEqual(['value', 'cost_ms'])
    expect(initial.rowCount).toBe(30)
    expect(initial.input.exists).toBe(true)
    expect(initial.source.kind).toBe('auto')
    expect(initial.presets.map((p) => p.id)).toEqual(['builtin-default'])
    expect(initial.lastRun).toBeNull()

    const rules = parseCleaningRules({
      ...initial.defaults,
      fillStrategy: 'constant',
      fillValue: 0,
      outlierMethod: 'mad',
      madK: 2.5,
    }).rules!
    await manager.setDraft(rules, 'embed-1')
    expect(manager.getState().draft.fillStrategy).toBe('constant')
    expect(manager.getState().draftPresetId).toBeNull()
    const saved = await manager.savePreset({ name: '我的规则', rules }, 'embed-1')
    const preset = saved.presets.find((p) => p.name === '我的规则')
    expect(preset).toBeTruthy()
    expect(saved.draftPresetId).toBe(preset!.id)

    // Same-name save updates in place rather than duplicating.
    const rulesB = parseCleaningRules({ ...rules, madK: 4 }).rules!
    const updated = await manager.savePreset({ name: '我的规则', rules: rulesB })
    expect(updated.presets.filter((p) => p.name === '我的规则')).toHaveLength(1)
    expect(updated.draft.madK).toBe(4)

    // Reload in a fresh manager: presets/draft restored, Python still never called.
    const manager2 = new CleaningManager(conversationManagerOptions(ws, {
      pluginVersion: '0.3.15',
      runPython: mock.runner,
    }))
    await manager2.init()
    expect(mock.calls).toHaveLength(0)
    expect(manager2.getState().presets.some((p) => p.name === '我的规则')).toBe(true)
    expect(manager2.getState().draft.madK).toBe(4)
    expect(manager2.getState().lastRun).toBeNull()

    // Selecting a preset is read-only too; builtin cannot be deleted.
    const selected = await manager2.selectPreset('builtin-default', 'float-1')
    expect(selected.draft).toEqual(DEFAULT_CLEANING_RULES)
    expect(selected.draftPresetId).toBe('builtin-default')
    expect(mock.calls).toHaveLength(0)
    await expect(manager2.deletePreset('builtin-default')).rejects.toMatchObject({ code: 'BUILTIN_PRESET' })
    await expect(manager2.selectPreset('missing')).rejects.toMatchObject({ code: 'PRESET_NOT_FOUND' })
  })

  it('confirm runs Python Core 1.1.0 on derived output only, keeps original input/config unchanged, writes trace and restores read-only', async () => {
    const ws = await realConversationWorkspace('scidata-clean-confirm-')
    const stateDir = ws.stateDir
    const inputPath = ws.inputPath
    const configPath = join(PROJECT_ROOT, 'configs', 'demo.yaml')
    const inputBefore = readFileSync(inputPath)
    const configBefore = readFileSync(configPath)
    const mock = makeMockRunner()
    const manager = new CleaningManager(conversationManagerOptions(ws, {
      pluginVersion: '0.3.15',
      runPython: mock.runner,
    }))
    await manager.init()
    const rules = parseCleaningRules({
      ...DEFAULT_CLEANING_RULES,
      valueColumns: ['value', 'cost_ms'],
      fillStrategy: 'ffill',
      outlierMethod: 'zscore',
      zscoreK: 2,
    }).rules!
    const result = await manager.confirm({ rules, clientId: 'float-2', presetId: 'builtin-default' })
    expect(result.run.triggeredBy).toBe('explicit-confirm')
    expect(result.run.input.unchanged).toBe(true)
    expect(result.run.input.sha256Before).toBe(result.run.input.sha256After)
    expect(result.run.python.exitCode).toBe(0)
    expect(result.run.validationExitCode).toBe(0)
    expect(result.run.results.rowsOut).toBeGreaterThan(0)
    expect(result.run.results.gates.overall).toBeTruthy()
    expect(result.run.config.path.startsWith(stateDir)).toBe(true)
    expect(result.run.config.path).not.toBe(configPath)
    expect(result.run.artifacts.dir.startsWith(join(stateDir, 'cleaning-runs'))).toBe(true)
    expect(existsSync(result.run.artifacts.trace)).toBe(true)
    expect(existsSync(result.run.artifacts.cleaned)).toBe(true)
    const trace = JSON.parse(await readFile(result.run.artifacts.trace, 'utf8'))
    expect(trace.triggeredBy).toBe('explicit-confirm')
    expect(trace.readonlySource).toBe(true)
    expect(trace.rules).toEqual(rules)
    expect(trace.configBeforeSha256).toMatch(/^[0-9a-f]{64}$/)
    expect(trace.live.source).toBe('cleaning-run')
    // Original files untouched byte-for-byte.
    expect(readFileSync(inputPath).equals(inputBefore)).toBe(true)
    expect(readFileSync(configPath).equals(configBefore)).toBe(true)
    // Derived config carried the chosen rules.
    const derived = await readFile(result.run.artifacts.config, 'utf8')
    expect(derived).toContain('fill_strategy: ffill')
    expect(derived).toContain('outlier_method: zscore')
    expect(derived).toContain('zscore_k: 2')
    expect(derived).toContain('cost_ms')
    expect(derived).toContain(result.run.artifacts.cleaned)
    // Confirm called Python twice: clean + validate.
    expect(mock.calls.filter((c) => c.args[2] === 'clean')).toHaveLength(1)
    expect(mock.calls.filter((c) => c.args[2] === 'validate')).toHaveLength(1)
    expect(mock.calls[0]?.args[0]).toBe('-m')
    expect(mock.calls[0]?.args[1]).toBe('scidata_pipeline')
    // Latest live snapshot is readonly and points at the derived run.
    const live = manager.getLastRunLive()!
    expect(live.readonly).toBe(true)
    expect(live.source).toBe('cleaning-run')
    expect((live.cleaningRun as Record<string, unknown>).triggeredBy).toBe('explicit-confirm')

    // Restart with a runner that would fail if invoked: restoring lastRun is read-only.
    const forbidden: PythonRunnerImpl = async () => { throw new Error('must not run python on restore') }
    const manager2 = new CleaningManager(conversationManagerOptions(ws, {
      pluginVersion: '0.3.15',
      runPython: forbidden,
    }))
    await manager2.init()
    expect(manager2.getState().lastRun?.id).toBe(result.run.id)
    expect(manager2.getState().lastRun?.input.unchanged).toBe(true)
    expect(manager2.getLastRunLive()?.source).toBe('cleaning-run')
    const refresh = await manager2.refreshConfirmedLive()
    expect(refresh?.source).toBe('cleaning-run')
  })

  it('reports Python failures cleanly and keeps the previous confirmed run', async () => {
    const ws = await realConversationWorkspace('scidata-clean-fail-')
    const mock = makeMockRunner()
    const manager = new CleaningManager(conversationManagerOptions(ws, {
      pluginVersion: '0.3.15',
      runPython: mock.runner,
    }))
    await manager.init()
    const ok = await manager.confirm({ rules: DEFAULT_CLEANING_RULES })
    expect(ok.run.results.rowsOut).toBeGreaterThan(0)

    const failing = new CleaningManager(conversationManagerOptions(ws, {
      pluginVersion: '0.3.15',
      runPython: async (command) => {
        if (command.args[0] === '-c') return { exitCode: 0, stdout: 'ok', stderr: '' }
        return { exitCode: 2, stdout: '', stderr: 'boom cleaning failed' }
      },
    }))
    await failing.init()
    const previous = failing.getState().lastRun
    await expect(failing.confirm({
      rules: parseCleaningRules({ ...DEFAULT_CLEANING_RULES, fillStrategy: 'mean' }).rules!,
    })).rejects.toBeInstanceOf(CleaningError)
    const after = failing.getState()
    expect(after.lastRun?.id).toBe(previous?.id)
    expect(after.error).toContain('boom cleaning failed')
    expect(after.running).toBe(false)
  })
})

describe('loopback cleaning API shared by both panels', () => {
  let server: FloatingServerHandle | null = null

  afterEach(async () => {
    if (server) {
      await server.close()
      server = null
    }
  })

  it('serves state, syncs draft/presets, runs only on explicit confirm and broadcasts SSE', async () => {
    const ws = await realConversationWorkspace('scidata-clean-srv-')
    const stateDir = ws.stateDir
    const mock = makeMockRunner()
    server = await createFloatingServer({
      stateDir,
      workspaceDir: ws.workspaceDir,
      sessionId: ws.sessionId,
      sessionCreatedAt: ws.sessionCreatedAt,
      auditDir: QUALITY_DIR,
      projectRoot: PROJECT_ROOT,
      embedded: REAL_DATA,
      assets: { js: '', css: '' },
      version: '0.3.15',
      pythonPath: 'mock-python',
      runPython: mock.runner,
    })
    const base = server.url
    expect(mock.calls).toHaveLength(0)

    const health = await (await fetch(`${base}api/health`)).json() as Record<string, any>
    expect(health.version).toBe('0.3.15')
    expect(health.cleaningAvailable).toBe(true)
    expect(health.cleaningDefaultsConfig).toBe('configs/demo.yaml')
    expect(health.cleaningRevision).toBe(0)

    const stateRes = await fetch(`${base}api/cleaning/state`)
    expect(stateRes.headers.get('access-control-allow-origin')).toBe('*')
    const state = await stateRes.json() as Record<string, any>
    expect(state.ok).toBe(true)
    expect(state.readonly).toBe(true)
    expect(state.defaults).toEqual(DEFAULT_CLEANING_RULES)
    expect(state.availableColumns).toEqual(['value', 'cost_ms'])
    expect(state.lastRun).toBeNull()
    expect(mock.calls).toHaveLength(0)

    const sseController = new AbortController()
    const sse = await fetch(`${base}api/events`, { signal: sseController.signal })
    const reader = sse.body!.getReader()
    const decoder = new TextDecoder()
    let sseBuffer = decoder.decode((await reader.read()).value)
    expect(sseBuffer).toContain('event: hello')

    // Opening / loading / draft / preset save/select never runs Python.
    const draftRules = parseCleaningRules({
      ...DEFAULT_CLEANING_RULES,
      valueColumns: ['value', 'cost_ms'],
      fillStrategy: 'constant',
      fillValue: 7,
      outlierMethod: 'percentile',
      percentileLow: 2,
      percentileHigh: 98,
    }).rules!
    const draftRes = await fetch(`${base}api/cleaning/draft`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ rules: draftRules, clientId: 'embed-a' }),
    })
    const draftState = await draftRes.json() as Record<string, any>
    expect(draftState.draft.fillStrategy).toBe('constant')
    expect(draftState.draftClientId).toBe('embed-a')
    expect(draftState.lastRun).toBeNull()
    sseBuffer = await readSseUntil(reader, decoder, (text) => text.includes('"action":"draft"'), sseBuffer)
    expect(sseBuffer).toContain('event: cleaning')

    const saveRes = await fetch(`${base}api/cleaning/presets`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: '跨面板规则', rules: draftRules, clientId: 'embed-a' }),
    })
    const saved = await saveRes.json() as Record<string, any>
    const savedPreset = saved.presets.find((p: Record<string, any>) => p.name === '跨面板规则')
    expect(savedPreset).toBeTruthy()
    expect(saved.draftPresetId).toBe(savedPreset.id)
    sseBuffer = await readSseUntil(reader, decoder, (text) => text.includes('"action":"preset-saved"'), sseBuffer)
    expect(mock.calls).toHaveLength(0)

    // Both panels read the same state (the floating window sees the embedded panel's saved preset).
    const shared = await (await fetch(`${base}api/cleaning/state`)).json() as Record<string, any>
    expect(shared.presets.some((p: Record<string, any>) => p.id === savedPreset.id)).toBe(true)
    expect(shared.draft).toEqual(draftRules)

    const selectRes = await fetch(`${base}api/cleaning/presets/select`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ presetId: 'builtin-default', clientId: 'float-b' }),
    })
    const selected = await selectRes.json() as Record<string, any>
    expect(selected.draft).toEqual(DEFAULT_CLEANING_RULES)
    expect(selected.draftClientId).toBe('float-b')
    sseBuffer = await readSseUntil(reader, decoder, (text) => text.includes('"action":"preset-selected"'), sseBuffer)
    expect(mock.calls).toHaveLength(0)

    // Invalid rules produce a clean 400 without invoking Python.
    const badRes = await fetch(`${base}api/cleaning/confirm`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ rules: { ...draftRules, fillStrategy: 'drop' } }),
    })
    expect(badRes.status).toBe(400)
    const bad = await badRes.json() as Record<string, any>
    expect(bad.ok).toBe(false)
    expect(bad.code).toBe('INVALID_CLEANING_RULES')
    expect(mock.calls).toHaveLength(0)

    const beforeSnap = await (await fetch(`${base}api/snapshot`)).json() as Record<string, any>
    expect(beforeSnap.live.source).not.toBe('cleaning-run')

    // Explicit confirm is the only path that invokes Python.
    const confirmRes = await fetch(`${base}api/cleaning/confirm`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ rules: draftRules, presetId: savedPreset.id, clientId: 'embed-a' }),
    })
    expect(confirmRes.status).toBe(200)
    const confirmed = await confirmRes.json() as Record<string, any>
    expect(confirmed.ok).toBe(true)
    expect(confirmed.run.triggeredBy).toBe('explicit-confirm')
    expect(confirmed.run.input.unchanged).toBe(true)
    expect(confirmed.state.lastRun.id).toBe(confirmed.run.id)
    expect(confirmed.state.history).toHaveLength(1)
    expect(mock.calls.filter((c) => c.args[2] === 'clean')).toHaveLength(1)
    sseBuffer = await readSseUntil(reader, decoder, (text) => text.includes('"action":"confirmed"') && text.includes('event: update'), sseBuffer)
    expect(sseBuffer).toContain('event: update')
    expect(sseBuffer).toContain('event: cleaning')

    const afterSnap = await (await fetch(`${base}api/snapshot`)).json() as Record<string, any>
    expect(afterSnap.live.source).toBe('cleaning-run')
    expect(afterSnap.live.readonly).toBe(true)
    expect(afterSnap.live.dir).toBe(confirmed.run.artifacts.dir)
    expect(afterSnap.live.cleaningRun.id).toBe(confirmed.run.id)
    expect(afterSnap.floating.source).toBe('refresh')

    // Manual refresh re-reads the confirmed derived artifacts and never reruns Python.
    const runsBeforeRefresh = mock.calls.length
    const refreshRes = await fetch(`${base}api/refresh`, { method: 'POST' })
    expect(refreshRes.status).toBe(200)
    expect(mock.calls.length).toBe(runsBeforeRefresh)
    expect(server.snapshot().live?.source).toBe('cleaning-run')

    // Shutdown, restart on the same stateDir: last confirmed run is restored, Python never auto-runs.
    sseController.abort()
    await server.close()
    server = null
    const forbidden: PythonRunnerImpl = async () => { throw new Error('must not auto-run python on restart') }
    server = await createFloatingServer({
      stateDir,
      workspaceDir: ws.workspaceDir,
      sessionId: ws.sessionId,
      sessionCreatedAt: ws.sessionCreatedAt,
      auditDir: QUALITY_DIR,
      projectRoot: PROJECT_ROOT,
      embedded: REAL_DATA,
      assets: { js: '', css: '' },
      version: '0.3.15',
      pythonPath: 'mock-python',
      runPython: forbidden,
    })
    const restoredState = await (await fetch(`${server.url}api/cleaning/state`)).json() as Record<string, any>
    expect(restoredState.lastRun.id).toBe(confirmed.run.id)
    expect(restoredState.draft.fillStrategy).toBe('constant')
    expect(restoredState.presets.some((p: Record<string, any>) => p.id === savedPreset.id)).toBe(true)
    expect(server.snapshot().live?.source).toBe('cleaning-run')
    expect(server.snapshot().live?.readonly).toBe(true)
  })

  it('CORS preflight allows the embedded panel and delete removes custom presets only', async () => {
    const stateDir = await tempDir('scidata-clean-cors-')
    server = await createFloatingServer({
      stateDir,
      auditDir: QUALITY_DIR,
      projectRoot: PROJECT_ROOT,
      embedded: REAL_DATA,
      assets: { js: '', css: '' },
      version: '0.3.15',
      pythonPath: 'mock-python',
      runPython: makeMockRunner().runner,
    })
    const preflight = await fetch(`${server.url}api/cleaning/confirm`, { method: 'OPTIONS' })
    expect(preflight.status).toBe(204)
    expect(preflight.headers.get('access-control-allow-origin')).toBe('*')
    expect(preflight.headers.get('access-control-allow-methods')).toContain('POST')
    expect(preflight.headers.get('access-control-allow-headers')).toContain('Range')

    const saved = await (await fetch(`${server.url}api/cleaning/presets`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: '临时规则', rules: DEFAULT_CLEANING_RULES }),
    })).json() as Record<string, any>
    const preset = saved.presets.find((p: Record<string, any>) => p.name === '临时规则')
    expect(preset).toBeTruthy()
    const delBuiltin = await fetch(`${server.url}api/cleaning/presets/delete`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ presetId: 'builtin-default' }),
    })
    expect(delBuiltin.status).toBe(400)
    const delCustom = await fetch(`${server.url}api/cleaning/presets/delete`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ presetId: preset.id }),
    })
    expect(delCustom.status).toBe(200)
    const after = await delCustom.json() as Record<string, any>
    expect(after.presets.some((p: Record<string, any>) => p.id === preset.id)).toBe(false)
    expect(after.presets.some((p: Record<string, any>) => p.id === 'builtin-default')).toBe(true)
  })
})

describe('0.3.16 — workspace resolution and CSV source binding for the cleaning panel', () => {
  async function makeWorkspaceRepo(): Promise<{ root: string; profile: string; repo: string }> {
    const root = await tempDir('scidata-ws-')
    const repo = join(root, 'scidata-pipeline')
    await mkdir(join(repo, 'configs'), { recursive: true })
    await mkdir(join(repo, 'examples'), { recursive: true })
    const profile = join(root, 'profile')
    await mkdir(profile, { recursive: true })
    await copyFile(join(PROJECT_ROOT, 'configs', 'demo.yaml'), join(repo, 'configs', 'demo.yaml'))
    await copyFile(join(PROJECT_ROOT, 'examples', 'sample_raw.csv'), join(repo, 'examples', 'sample_raw.csv'))
    return { root, profile, repo }
  }

  it('resolves the real scidata-pipeline checkout below the session workspace instead of the DSH profile dir', async () => {
    const { root, profile, repo } = await makeWorkspaceRepo()
    const stateDir = await tempDir('scidata-clean-ws-')
    const runner: PythonRunnerImpl = async () => { throw new Error('must not auto-run python') }
    const manager = new CleaningManager({
      stateDir,
      projectRoot: profile,
      workspaceDir: root,
      auditDir: QUALITY_DIR,
      pluginVersion: '0.3.16',
      pythonPath: 'mock-python',
      runPython: runner,
    })
    await manager.init()
    const state = manager.getState()
    expect(state.projectRoot).toBe(repo)
    expect(state.workspaceDir).toBe(root)
    // 0.3.23: no bundled demo fallback — an empty workspace stays explicitly empty.
    expect(state.input.exists).toBe(false)
    expect(state.input.path).toBe('')
    expect(state.availableColumns).toEqual([])
    expect(state.rowCount).toBe(0)
    expect(state.defaultsConfigSha256).toMatch(/^[a-f0-9]{64}$/)
    expect(state.source).toMatchObject({ kind: 'empty', bound: false, exists: false, role: null })
    expect(state.sourceHint).toContain('未使用内置示例')
    expect(state.draft.valueColumns).toEqual(['value'])

    // Switching session workspace rebinds the manager to that workspace's repo (read-only).
    const other = await tempDir('scidata-ws-other-')
    const otherRepo = join(other, 'scidata-pipeline')
    await mkdir(join(otherRepo, 'configs'), { recursive: true })
    await mkdir(join(otherRepo, 'examples'), { recursive: true })
    await copyFile(join(PROJECT_ROOT, 'configs', 'demo.yaml'), join(otherRepo, 'configs', 'demo.yaml'))
    await copyFile(join(PROJECT_ROOT, 'examples', 'sample_raw.csv'), join(otherRepo, 'examples', 'sample_raw.csv'))
    const moved = await manager.setWorkspace(other, null)
    expect(moved.projectRoot).toBe(otherRepo)
    expect(moved.input.exists).toBe(false)
    expect(moved.source.kind).toBe('empty')
    expect(moved.availableColumns).toEqual([])
  })

  it('binds a CSV path relative to the session workspace, lists its numeric columns and stays confirm-gated', async () => {
    const { root, profile } = await makeWorkspaceRepo()
    const stateDir = await tempDir('scidata-clean-path-')
    const csv = 'sim_id,step,amount,latency\nS1,1,10,100\nS2,2,,120\nS3,3,30,130\n'
    await writeFile(join(root, 'saved-data.csv'), csv, 'utf8')
    const mock = makeMockRunner()
    const manager = new CleaningManager({
      stateDir,
      projectRoot: profile,
      workspaceDir: root,
      auditDir: QUALITY_DIR,
      pluginVersion: '0.3.16',
      pythonPath: 'mock-python',
      runPython: mock.runner,
    })
    await manager.init()
    const bound = await manager.bindSource({ kind: 'path', path: 'saved-data.csv' })
    // 0.3.23: selecting the newest raw input collapses into the unified "latest" state.
    expect(bound.source).toMatchObject({ kind: 'auto', bound: true, exists: true })
    expect(bound.input.name).toBe('saved-data.csv')
    expect(bound.availableColumns).toEqual(['amount', 'latency'])
    expect(bound.columns).toEqual(['sim_id', 'step', 'amount', 'latency'])
    expect(bound.rowCount).toBe(3)
    expect(bound.draft.valueColumns).toEqual(['amount'])
    expect(bound.draft.costColumn).toBe('latency')
    expect(bound.draft.idColumns).toEqual(['sim_id', 'step'])
    expect(bound.sourceHint).toContain('saved-data.csv')
    expect(mock.calls).toHaveLength(0)
    expect(await readFile(join(root, 'saved-data.csv'), 'utf8')).toBe(csv)
    expect(existsSync(join(stateDir, 'cleaning-runs', 'never-created'))).toBe(false)

    // Explicit confirm runs Python once for the bound input and preserves its bytes.
    const confirmed = await manager.confirm({ rules: bound.draft, presetId: null, clientId: 'embed-path' })
    expect(confirmed.run.triggeredBy).toBe('explicit-confirm')
    expect(confirmed.run.input.path).toBe(join(root, 'saved-data.csv'))
    expect(confirmed.run.input.unchanged).toBe(true)
    expect(mock.calls.filter((call) => call.args[2] === 'clean')).toHaveLength(1)
    const trace = JSON.parse(await readFile(confirmed.run.artifacts.trace, 'utf8')) as Record<string, any>
    expect(trace.source.kind).toBe('auto')
    expect(trace.source.bound).toBe(true)
    expect(trace.source.sha256).toBe(confirmed.run.input.sha256Before)
    expect(await readFile(join(root, 'saved-data.csv'), 'utf8')).toBe(csv)

    // 0.3.23: reset returns to the newest raw input; when the conversation has
    // NO data left it stays explicitly empty (never falls back to bundled demo).
    const resetAuto = await manager.bindSource({ kind: 'default' })
    expect(resetAuto.source).toMatchObject({ kind: 'auto', bound: true, auto: true })
    expect(resetAuto.input.name).toBe('saved-data.csv')
    expect(resetAuto.availableColumns).toEqual(['amount', 'latency'])
    expect(resetAuto.rowCount).toBe(3)
    await rm(join(root, 'saved-data.csv'), { force: true })
    const resetDefault = await manager.bindSource({ kind: 'default' })
    expect(resetDefault.source).toMatchObject({ kind: 'empty', bound: false, auto: false, role: null })
    expect(resetDefault.availableColumns).toEqual([])
    expect(resetDefault.rowCount).toBe(0)
    expect(resetDefault.input.path).toBe('')
    expect(resetDefault.sourceHint).toContain('未使用内置示例')
  })

  it('0.3.22 removes pasted CSV binding (HTTP 410) and never writes cleaning-sources copies', async () => {
    const { root, profile } = await makeWorkspaceRepo()
    const stateDir = await tempDir('scidata-clean-paste-removed-')
    const mock = makeMockRunner()
    const manager = new CleaningManager({
      stateDir,
      projectRoot: profile,
      workspaceDir: root,
      auditDir: QUALITY_DIR,
      pluginVersion: '0.3.22',
      pythonPath: 'mock-python',
      runPython: mock.runner,
    })
    await manager.init()
    const removed = { status: 410, code: 'PASTE_CSV_REMOVED' }
    await expect(manager.bindSource({ kind: 'csv', csvText: 'value\n1\n' } as never)).rejects.toMatchObject(removed)
    await expect(manager.bindSource({ kind: 'pasted', csvText: 'value\n1\n' } as never)).rejects.toMatchObject(removed)
    expect(existsSync(join(stateDir, 'cleaning-sources'))).toBe(false)
    expect(mock.calls).toHaveLength(0)
    // Without any conversation output the panel stays explicitly empty (no demo fallback).
    const missingState = await manager.bindSource({ kind: 'default' })
    expect(missingState.source.kind).toBe('empty')
    expect(missingState.input.path).toBe('')
  })

  it('server exposes /api/cleaning/source and /api/cleaning/workspace without invoking Python', async () => {
    const { root, profile, repo } = await makeWorkspaceRepo()
    const stateDir = await tempDir('scidata-clean-api-')
    await writeFile(join(root, 'api-new.csv'), 'value,cost_ms\n1,10\n,20\n3,30\n', 'utf8')
    const mock = makeMockRunner()
    const server = await createFloatingServer({
      stateDir,
      auditDir: QUALITY_DIR,
      projectRoot: profile,
      workspaceDir: root,
      embedded: REAL_DATA,
      assets: { js: '', css: '' },
      version: '0.3.16',
      pythonPath: 'mock-python',
      runPython: mock.runner,
    })
    try {
      const initial = await (await fetch(`${server.url}api/cleaning/state`)).json() as Record<string, any>
      expect(initial.projectRoot).toBe(repo)
      // 0.3.18: opening the floating panel auto-binds the newest workspace CSV.
      expect(initial.source).toMatchObject({ kind: 'auto', bound: true, auto: true, format: 'csv' })
      expect(initial.input.name).toBe('api-new.csv')
      expect(initial.availableColumns).toEqual(['value', 'cost_ms'])
      expect(initial.rowCount).toBe(3)
      const pathRes = await fetch(`${server.url}api/cleaning/source`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ kind: 'path', path: 'api-new.csv', clientId: 'embed-source' }),
      })
      expect(pathRes.status).toBe(200)
      const bound = await pathRes.json() as Record<string, any>
      // 0.3.23: selecting the newest raw input stays in the unified latest state.
      expect(bound.source).toMatchObject({ kind: 'auto', bound: true })
      expect(bound.availableColumns).toEqual(['value', 'cost_ms'])
      expect(bound.rowCount).toBe(3)
      expect(mock.calls).toHaveLength(0)
      const wsRes = await fetch(`${server.url}api/cleaning/workspace`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ workspaceDir: root, projectRoot: repo }),
      })
      expect(wsRes.status).toBe(200)
      const ws = await wsRes.json() as Record<string, any>
      expect(ws.state.projectRoot).toBe(repo)
      expect(mock.calls).toHaveLength(0)
    } finally {
      await server.close()
    }
  })
})

describe('0.3.18 — floating cleaning panel auto-binds newest workspace CSV/JSONL/Parquet outputs', () => {
  async function makeWorkspaceRepo(): Promise<{ root: string; profile: string; repo: string }> {
    const root = await tempDir('scidata-ws-auto-')
    const repo = join(root, 'scidata-pipeline')
    await mkdir(join(repo, 'configs'), { recursive: true })
    await mkdir(join(repo, 'examples'), { recursive: true })
    const profile = join(root, 'profile')
    await mkdir(profile, { recursive: true })
    await copyFile(join(PROJECT_ROOT, 'configs', 'demo.yaml'), join(repo, 'configs', 'demo.yaml'))
    await copyFile(join(PROJECT_ROOT, 'examples', 'sample_raw.csv'), join(repo, 'examples', 'sample_raw.csv'))
    return { root, profile, repo }
  }

  it('auto-selects the newest output across folders, recognizes JSONL columns read-only, and ignores bundled repo fixtures', async () => {
    const { root, profile } = await makeWorkspaceRepo()
    const stateDir = await tempDir('scidata-clean-auto-')
    const outDir = join(root, 'outputs')
    await mkdir(outDir, { recursive: true })
    await writeFile(join(outDir, 'older.csv'), 'value,cost_ms\n1,10\n2,20\n', 'utf8')
    // Newer JSONL output (numbers + numeric strings + a text id column).
    const jsonl = [
      '{"sim_id":"S1","step":1,"amount":10,"latency":100}',
      '{"sim_id":"S2","step":2,"amount":null,"latency":"120"}',
      '{"sim_id":"S3","step":3,"amount":"30","latency":130}',
      '',
    ].join('\n')
    const newer = join(outDir, 'latest.jsonl')
    await writeFile(newer, jsonl, 'utf8')
    const mock = makeMockRunner()
    const make = (runner: PythonRunnerImpl): CleaningManager => new CleaningManager({
      stateDir,
      projectRoot: profile,
      workspaceDir: root,
      auditDir: QUALITY_DIR,
      pluginVersion: '0.3.18',
      pythonPath: 'mock-python',
      runPython: runner,
    })
    const manager = make(mock.runner)
    await manager.init()
    const state = manager.getState()
    expect(state.source).toMatchObject({ kind: 'auto', bound: true, auto: true, format: 'jsonl' })
    expect(state.input.path).toBe(newer)
    expect(state.input.name).toBe('latest.jsonl')
    expect(state.columns).toEqual(['sim_id', 'step', 'amount', 'latency'])
    expect(state.availableColumns).toEqual(['amount', 'latency'])
    expect(state.rowCount).toBe(3)
    expect(state.sourceHint).toContain('自动绑定当前工作区/会话最新产出')
    expect(state.sourceHint).toContain('JSONL')
    expect(state.sourceHint).toContain('原始文件只读未改动')
    expect(state.draft.valueColumns).toEqual(['amount'])
    expect(state.draft.costColumn).toBe('latency')
    // Opening/auditing the panel never runs Python or cleaning.
    expect(mock.calls).toHaveLength(0)
    expect(await readFile(newer, 'utf8')).toBe(jsonl)

    // A newer CSV output overrides JSONL by mtime; manual path binding can still override.
    const newestCsv = join(root, 'exports', 'newest.csv')
    await mkdir(join(root, 'exports'), { recursive: true })
    await writeFile(newestCsv, 'id,score,latency_ms\nA,1,11\nB,,12\n', 'utf8')
    const future = new Date(Date.now() + 5000)
    const { utimes } = await import('node:fs/promises')
    await utimes(newestCsv, future, future)
    const switched = await manager.setWorkspace(root, null)
    expect(switched.source).toMatchObject({ kind: 'auto', format: 'csv' })
    expect(switched.input.name).toBe('newest.csv')
    expect(switched.columns).toEqual(['id', 'score', 'latency_ms'])
    expect(switched.availableColumns).toEqual(['score', 'latency_ms'])
    expect(mock.calls).toHaveLength(0)

    // Manual override by path to the JSONL file: explicit binding wins over auto.
    const bound = await manager.bindSource({ kind: 'path', path: 'outputs/latest.jsonl' })
    expect(bound.source).toMatchObject({ kind: 'file', bound: true, auto: false, format: 'jsonl' })
    expect(bound.input.path).toBe(newer)
    expect(bound.availableColumns).toEqual(['amount', 'latency'])
    expect(mock.calls).toHaveLength(0)

    // Restart preserves the manual override and never runs Python.
    const restarted = make(async () => { throw new Error('must not auto-run python on restart') })
    await restarted.init()
    const restored = restarted.getState()
    expect(restored.source).toMatchObject({ kind: 'file', bound: true, format: 'jsonl' })
    expect(restored.input.path).toBe(newer)
    expect(restored.availableColumns).toEqual(['amount', 'latency'])

    // Reset to default/auto returns to the newest workspace output (newest.csv).
    const reset = await restarted.bindSource({ kind: 'default' })
    expect(reset.source).toMatchObject({ kind: 'auto', format: 'csv' })
    expect(reset.input.name).toBe('newest.csv')
  })

  it('auto-binds the newest Parquet output via read-only Python metadata inspection (no cleaning)', async () => {
    const { root, profile } = await makeWorkspaceRepo()
    const stateDir = await tempDir('scidata-clean-parquet-')
    const parquet = join(root, 'outputs', 'metrics.parquet')
    await mkdir(join(root, 'outputs'), { recursive: true })
    await writeFile(parquet, 'PAR1-placeholder', 'utf8')
    const calls: Array<{ args: readonly string[] }> = []
    const runner: PythonRunnerImpl = async (command) => {
      calls.push({ args: command.args })
      if (command.args[0] === '-c' && command.args[1] === undefined) throw new Error('unexpected probe')
      if (command.args[0] === '-c') {
        return {
          exitCode: 0,
          stderr: '',
          stdout: `${JSON.stringify({ columns: ['sim_id', 'step', 'value', 'cost_ms'], numericColumns: ['value', 'cost_ms'], rowCount: 12 })}\n`,
        }
      }
      throw new Error(`unexpected python args: ${command.args.join(' ')}`)
    }
    const manager = new CleaningManager({
      stateDir,
      projectRoot: profile,
      workspaceDir: root,
      auditDir: QUALITY_DIR,
      pluginVersion: '0.3.18',
      pythonPath: 'mock-python',
      runPython: runner,
    })
    await manager.init()
    const state = manager.getState()
    expect(state.source).toMatchObject({ kind: 'auto', bound: true, auto: true, format: 'parquet' })
    expect(state.input.path).toBe(parquet)
    expect(state.columns).toEqual(['sim_id', 'step', 'value', 'cost_ms'])
    expect(state.availableColumns).toEqual(['value', 'cost_ms'])
    expect(state.rowCount).toBe(12)
    expect(state.readError).toBeNull()
    expect(state.sourceHint).toContain('Parquet')
    expect(state.sourceHint).toContain('未执行清洗')
    // Only the read-only metadata inspection ran (python -c ... <parquet>); no clean/validate.
    expect(calls).toHaveLength(1)
    expect(calls[0]!.args[0]).toBe('-c')
    expect(calls.some((c) => c.args.includes('clean') || c.args.includes('validate'))).toBe(false)
    expect(await readFile(parquet, 'utf8')).toBe('PAR1-placeholder')
  })

  it('surfaces an actionable hint when a Parquet file cannot be inspected (missing pyarrow) instead of crashing', async () => {
    const { root, profile } = await makeWorkspaceRepo()
    const stateDir = await tempDir('scidata-clean-parquet-err-')
    const parquet = join(root, 'latest.parquet')
    await writeFile(parquet, 'PAR1-placeholder', 'utf8')
    const runner: PythonRunnerImpl = async () => ({
      exitCode: 1,
      stdout: '',
      stderr: "读取 Parquet 需要额外依赖 pyarrow（pip install 'scidata-pipeline[parquet]'）：No module named 'pyarrow'",
    })
    const manager = new CleaningManager({
      stateDir,
      projectRoot: profile,
      workspaceDir: root,
      auditDir: QUALITY_DIR,
      pluginVersion: '0.3.18',
      pythonPath: 'mock-python',
      runPython: runner,
    })
    await manager.init()
    const state = manager.getState()
    expect(state.source).toMatchObject({ kind: 'auto', format: 'parquet' })
    expect(state.input.exists).toBe(true)
    expect(state.availableColumns).toEqual([])
    expect(state.readError).toContain('pyarrow')
    expect(state.sourceHint).toContain('Parquet')
    expect(state.sourceHint).toContain('pyarrow')
    expect(state.sourceHint).toContain('原始文件只读未改动')
    await expect(manager.confirm({ rules: state.draft })).rejects.toMatchObject({ status: 409, code: 'SOURCE_UNREADABLE' })
  })
})

describe('0.3.19 — auto-bind newest real workspace output even inside the nested scidata-pipeline checkout', () => {
  async function makeNestedRepo(): Promise<{ root: string; profile: string; repo: string }> {
    const root = await tempDir('scidata-ws-repo-auto-')
    const repo = join(root, 'scidata-pipeline')
    await mkdir(join(repo, 'configs'), { recursive: true })
    await mkdir(join(repo, 'examples'), { recursive: true })
    const profile = join(root, 'profile')
    await mkdir(profile, { recursive: true })
    await copyFile(join(PROJECT_ROOT, 'configs', 'demo.yaml'), join(repo, 'configs', 'demo.yaml'))
    await copyFile(join(PROJECT_ROOT, 'examples', 'sample_raw.csv'), join(repo, 'examples', 'sample_raw.csv'))
    return { root, profile, repo }
  }

  it('finds the newest out/ output inside the checkout, ignores bundled demo/fixtures, and switches when new data arrives', async () => {
    const { root, profile, repo } = await makeNestedRepo()
    const stateDir = await tempDir('scidata-clean-0319-')
    const outDir = join(repo, 'out', 'sim-cleanup-20261227')
    await mkdir(outDir, { recursive: true })
    const raw = join(outDir, 'raw.csv')
    const cleaned = join(outDir, 'cleaned.csv')
    await writeFile(raw, 'sim_id,step,value,cost_ms\nS1,1,10,100\nS2,2,,120\n', 'utf8')
    await writeFile(cleaned, 'sim_id,step,value,cost_ms\nS1,1,10,100\nS2,2,20,120\n', 'utf8')
    // Bundled demo/fixture files are deliberately NEWER, yet must never win over out/.
    const future = new Date(Date.now() + 60_000)
    const demoDir = join(repo, 'scidata-demo')
    await mkdir(demoDir, { recursive: true })
    const demoCsv = join(demoDir, 'sample_raw.csv')
    await writeFile(demoCsv, 'value,cost_ms\n999,999\n', 'utf8')
    await utimes(demoCsv, future, future)
    const testCsv = join(repo, 'tests', 'fixture.csv')
    await mkdir(join(repo, 'tests'), { recursive: true })
    await writeFile(testCsv, 'value,cost_ms\n888,888\n', 'utf8')
    await utimes(testCsv, future, future)
    const benchCsv = join(repo, 'bench', 'quality', 'fixture.csv')
    await mkdir(join(repo, 'bench', 'quality'), { recursive: true })
    await writeFile(benchCsv, 'value,cost_ms\n777,777\n', 'utf8')
    await utimes(benchCsv, future, future)
    const exampleCsv = join(repo, 'examples', 'sample_raw.csv')
    await utimes(exampleCsv, future, future)
    // Repo manifests/package.json are often newer after builds; never treat them as tabular data.
    const manifestJson = join(repo, 'package.json')
    await writeFile(manifestJson, '{"name":"scidata-pipeline","version":"1.0.0"}\n', 'utf8')
    await utimes(manifestJson, new Date(Date.now() + 30_000), new Date(Date.now() + 30_000))
    const past = new Date(Date.now() - 60_000)
    await utimes(raw, past, past)
    const newest = new Date(Date.now() + 5_000)
    await utimes(cleaned, newest, newest)

    const mock = makeMockRunner()
    const manager = new CleaningManager({
      stateDir,
      projectRoot: profile,
      workspaceDir: root,
      auditDir: QUALITY_DIR,
      pluginVersion: '0.3.19',
      pythonPath: 'mock-python',
      runPython: mock.runner,
    })
    await manager.init()
    const initial = manager.getState()
    expect(initial.projectRoot).toBe(repo)
    // 0.3.20: the newer cleaned.csv is a derived output and must be skipped; the raw sibling wins.
    expect(initial.source).toMatchObject({ kind: 'auto', bound: true, auto: true, format: 'csv', derived: false, role: 'raw-input' })
    expect(initial.input.path).toBe(raw)
    expect(initial.input.name).toBe('raw.csv')
    expect(initial.rowCount).toBe(2)
    expect(initial.availableColumns).toEqual(['value', 'cost_ms'])
    expect(initial.sourceHint).toContain('自动绑定当前工作区/会话最新产出')
    expect(initial.sourceHint).toContain('已自动跳过 cleaned 等已清洗派生输出')
    expect(mock.calls).toHaveLength(0)

    // A newer output inside the nested repo checkout is picked up by rescan (no Python).
    const nextDir = join(repo, 'out', 'sim-cleanup-2')
    await mkdir(nextDir, { recursive: true })
    const nextCsv = join(nextDir, 'next.csv')
    await writeFile(nextCsv, 'sim_id,step,amount,latency\nS1,1,10,100\nS2,2,,120\nS3,3,30,130\n', 'utf8')
    const later = new Date(Date.now() + 10_000)
    await utimes(nextCsv, later, later)
    expect(await manager.rescanAutoSource()).toBe(true)
    const switched = manager.getState()
    expect(switched.source).toMatchObject({ kind: 'auto', auto: true })
    expect(switched.input.path).toBe(nextCsv)
    expect(switched.availableColumns).toEqual(['amount', 'latency'])
    expect(switched.rowCount).toBe(3)
    expect(switched.draft.valueColumns).toEqual(['amount'])
    expect(switched.draft.costColumn).toBe('latency')
    expect(mock.calls).toHaveLength(0)
    // Unchanged metadata is a fast no-op.
    expect(await manager.rescanAutoSource()).toBe(false)

    // In-place update (newer mtime + new columns) reloads read-only metadata again.
    await writeFile(nextCsv, 'id,score,latency_ms\nA,1,11\nB,,12\n', 'utf8')
    const evenLater = new Date(Date.now() + 20_000)
    await utimes(nextCsv, evenLater, evenLater)
    expect(await manager.rescanAutoSource()).toBe(true)
    const updated = manager.getState()
    expect(updated.input.path).toBe(nextCsv)
    expect(updated.columns).toEqual(['id', 'score', 'latency_ms'])
    expect(updated.availableColumns).toEqual(['score', 'latency_ms'])
    expect(updated.draft.valueColumns).toEqual(['score'])
    expect(updated.draft.costColumn).toBe('latency_ms')

    // Manual override wins over auto discovery and is not changed by rescans;
    // a manually bound cleaned.csv is honestly labeled as a derived output.
    const bound = await manager.bindSource({ kind: 'path', path: 'scidata-pipeline/out/sim-cleanup-20261227/cleaned.csv' })
    expect(bound.source).toMatchObject({ kind: 'file', bound: true, auto: false, derived: true, role: 'derived-output' })
    expect(bound.sourceHint).toContain('派生输出（已清洗文件）')
    const manualNewer = join(root, 'manual-newer.csv')
    await writeFile(manualNewer, 'value,cost_ms\n1,2\n', 'utf8')
    const future2 = new Date(Date.now() + 30_000)
    await utimes(manualNewer, future2, future2)
    expect(await manager.rescanAutoSource()).toBe(false)
    expect(manager.getState().input.path).toBe(cleaned)

    // Reset to default returns to the newest auto output; confirm cleans that file, not demo.
    const reset = await manager.bindSource({ kind: 'default' })
    expect(reset.source).toMatchObject({ kind: 'auto', auto: true })
    expect(reset.input.path).toBe(manualNewer)
    const beforeBytes = await readFile(manualNewer, 'utf8')
    const confirmed = await manager.confirm({ rules: reset.draft })
    expect(confirmed.run.input.path).toBe(manualNewer)
    expect(confirmed.run.input.unchanged).toBe(true)
    expect(mock.calls.filter((call) => call.args[2] === 'clean')).toHaveLength(1)
    // 0.3.20: a non-demo dataset is never compared against the demo baseline.
    const validateCall = mock.calls.find((call) => call.args[2] === 'validate')!
    expect(validateCall.args).not.toContain('--baseline')
    expect(confirmed.live.gates).toMatchObject({ drift: 'CROSS_DATASET', overall: 'CROSS_DATASET' })
    expect(confirmed.live.drift).toMatchObject({ baselineApplicable: false, needsRebuild: true, failed: 0 })
    const trace = JSON.parse(await readFile(confirmed.run.artifacts.trace, 'utf8')) as Record<string, any>
    expect(trace.source.kind).toBe('auto')
    expect(trace.baseline.status).toBe('cross-dataset')
    expect(trace.input.path).toBe(manualNewer)
    expect(trace.input.unchanged).toBe(true)
    expect(await readFile(manualNewer, 'utf8')).toBe(beforeBytes)
  })

  it('confirm re-scans even if a newer output appears just before clicking confirm, using rules for the new columns', async () => {
    const { root, profile, repo } = await makeNestedRepo()
    const stateDir = await tempDir('scidata-clean-0319-confirm-')
    const outDir = join(repo, 'out', 'run')
    await mkdir(outDir, { recursive: true })
    const first = join(outDir, 'first.csv')
    await writeFile(first, 'sim_id,step,value,cost_ms\nS1,1,10,100\nS2,2,,120\n', 'utf8')
    const mock = makeMockRunner()
    const manager = new CleaningManager({
      stateDir,
      projectRoot: profile,
      workspaceDir: root,
      auditDir: QUALITY_DIR,
      pluginVersion: '0.3.19',
      pythonPath: 'mock-python',
      runPython: mock.runner,
    })
    await manager.init()
    const oldDraft = manager.getState().draft
    expect(manager.getState().input.path).toBe(first)

    const latest = join(outDir, 'latest.csv')
    await writeFile(latest, 'sim_id,step,amount,latency\nS1,1,10,100\nS2,2,,120\nS3,3,30,130\n', 'utf8')
    const future = new Date(Date.now() + 10_000)
    await utimes(latest, future, future)
    // UI still posts rules for the previous columns; confirm must clean the new latest file.
    const confirmed = await manager.confirm({ rules: oldDraft })
    expect(confirmed.run.input.path).toBe(latest)
    expect(confirmed.run.input.name).toBe('latest.csv')
    expect(confirmed.run.input.unchanged).toBe(true)
    expect(confirmed.state.source).toMatchObject({ kind: 'auto', auto: true })
    expect(confirmed.state.draft.valueColumns).toEqual(['amount'])
    expect(confirmed.run.rules.valueColumns).toEqual(['amount'])
    const trace = JSON.parse(await readFile(confirmed.run.artifacts.trace, 'utf8')) as Record<string, any>
    expect(trace.source.kind).toBe('auto')
    expect(trace.input.path).toBe(latest)
    expect(trace.input.name).toBe('latest.csv')
  })

  it('stays explicitly empty (never falls back to the bundled demo) when only excluded bundled fixtures exist', async () => {
    const { root, profile, repo } = await makeNestedRepo()
    const stateDir = await tempDir('scidata-clean-0319-fallback-')
    await mkdir(join(repo, 'scidata-demo'), { recursive: true })
    await writeFile(join(repo, 'scidata-demo', 'sample_raw.csv'), 'value,cost_ms\n1,2\n', 'utf8')
    await mkdir(join(repo, 'tests'), { recursive: true })
    await writeFile(join(repo, 'tests', 'raw.csv'), 'value,cost_ms\n1,2\n', 'utf8')
    await mkdir(join(repo, 'bench'), { recursive: true })
    await writeFile(join(repo, 'bench', 'raw.csv'), 'value,cost_ms\n1,2\n', 'utf8')
    const manager = new CleaningManager({
      stateDir,
      projectRoot: profile,
      workspaceDir: root,
      auditDir: QUALITY_DIR,
      pluginVersion: '0.3.24',
      pythonPath: 'mock-python',
      runPython: async () => { throw new Error('must not run Python on init') },
    })
    await manager.init()
    const state = manager.getState()
    // 0.3.23: demo fallback is gone; empty conversation is explicit.
    expect(state.source).toMatchObject({ kind: 'empty', bound: false, auto: false, role: null })
    expect(state.input.path).toBe('')
    expect(state.rowCount).toBe(0)
    expect(state.availableColumns).toEqual([])
    expect(state.sourceHint).toContain('未使用内置示例')
    const emptyView = await manager.getSourceReadonlyView()
    expect(emptyView.live.empty).toBe(true)
    expect(emptyView.live.rows).toBe(0)
    expect(emptyView.series).toBeNull()
  })

  it('GET /api/cleaning/state and POST /api/refresh pick up new repo-out outputs without running cleaning', async () => {
    const { root, profile, repo } = await makeNestedRepo()
    const stateDir = await tempDir('scidata-clean-0319-api-')
    const outDir = join(repo, 'out')
    await mkdir(outDir, { recursive: true })
    const first = join(outDir, 'first.csv')
    await writeFile(first, 'value,cost_ms\n1,10\n2,20\n', 'utf8')
    const mock = makeMockRunner()
    const runner: PythonRunnerImpl = async (command) => {
      if (command.args[0] === '-c') {
        mock.calls.push({ python: command.python, args: [...command.args] })
        return {
          exitCode: 0,
          stderr: '',
          stdout: `${JSON.stringify({ columns: ['sim_id', 'value', 'cost_ms'], numericColumns: ['value', 'cost_ms'], rowCount: 5 })}\n`,
        }
      }
      return mock.runner(command)
    }
    const server = await createFloatingServer({
      stateDir,
      auditDir: QUALITY_DIR,
      projectRoot: profile,
      workspaceDir: root,
      embedded: REAL_DATA,
      assets: { js: '', css: '' },
      version: '0.3.19',
      pythonPath: 'mock-python',
      runPython: runner,
    })
    try {
      const initial = await (await fetch(`${server.url}api/cleaning/state`)).json() as Record<string, any>
      expect(initial.source).toMatchObject({ kind: 'auto', auto: true })
      expect(initial.input.path).toBe(first)
      const second = join(outDir, 'second.jsonl')
      await writeFile(second, '{"id":"A","score":1,"latency":11}\n{"id":"B","score":2,"latency":12}\n', 'utf8')
      const future = new Date(Date.now() + 10_000)
      await utimes(second, future, future)
      const rescanned = await (await fetch(`${server.url}api/cleaning/state`)).json() as Record<string, any>
      expect(rescanned.source).toMatchObject({ kind: 'auto', auto: true, format: 'jsonl' })
      expect(rescanned.input.path).toBe(second)
      expect(rescanned.availableColumns).toEqual(['score', 'latency'])
      expect(mock.calls).toHaveLength(0)

      const third = join(outDir, 'third.parquet')
      await writeFile(third, 'PAR1-placeholder', 'utf8')
      const future2 = new Date(Date.now() + 20_000)
      await utimes(third, future2, future2)
      const refreshRes = await fetch(`${server.url}api/refresh`, { method: 'POST' })
      expect(refreshRes.status).toBe(200)
      const afterRefresh = await (await fetch(`${server.url}api/cleaning/state`)).json() as Record<string, any>
      expect(afterRefresh.input.path).toBe(third)
      // Mock python only inspected parquet metadata via `-c`; no clean/validate ran.
      expect(mock.calls.every((call) => call.args[0] === '-c')).toBe(true)
    } finally {
      await server.close()
    }
  })
})


describe('0.3.20 — raw-vs-derived source audit, whole-snapshot sync & cross-dataset gates', () => {
  async function makeNestedRepo(): Promise<{ root: string; profile: string; repo: string }> {
    const root = await tempDir('scidata-ws-0320-')
    const repo = join(root, 'scidata-pipeline')
    await mkdir(join(repo, 'configs'), { recursive: true })
    await mkdir(join(repo, 'examples'), { recursive: true })
    const profile = join(root, 'profile')
    await mkdir(profile, { recursive: true })
    await copyFile(join(PROJECT_ROOT, 'configs', 'demo.yaml'), join(repo, 'configs', 'demo.yaml'))
    await copyFile(join(PROJECT_ROOT, 'examples', 'sample_raw.csv'), join(repo, 'examples', 'sample_raw.csv'))
    return { root, profile, repo }
  }

  it('skips cleaned/derived outputs for auto-binding, exposes a read-only raw source view, and labels manual derived bindings', async () => {
    const { root, profile, repo } = await makeNestedRepo()
    const stateDir = await tempDir('scidata-clean-0320-')
    const outDir = join(repo, 'out', 'sim-cleanup-20261227')
    await mkdir(outDir, { recursive: true })
    const raw = join(outDir, 'raw.csv')
    const cleaned = join(outDir, 'cleaned.csv')
    await writeFile(raw, 'sim_id,step,value,cost_ms\nS1,1,10,100\nS2,2,,120\nS3,3,20,N/A\nS4,4,21,130\nS5,5,9999,130\n', 'utf8')
    await writeFile(cleaned, 'sim_id,step,value,cost_ms\nS1,1,10,100\nS2,2,10,120\nS3,3,20,120\nS4,4,20,130\n', 'utf8')
    const derivedRunFile = join(repo, 'out', 'cleaning-runs', 'r1', 'result.csv')
    await mkdir(dirname(derivedRunFile), { recursive: true })
    await writeFile(derivedRunFile, 'value,cost_ms\n1,2\n', 'utf8')
    const past = new Date(Date.now() - 30_000)
    const newer = new Date(Date.now() + 30_000)
    await utimes(raw, past, past)
    await utimes(cleaned, newer, newer)
    await utimes(derivedRunFile, newer, newer)

    const mock = makeMockRunner()
    const manager = new CleaningManager({
      stateDir,
      projectRoot: profile,
      workspaceDir: root,
      auditDir: QUALITY_DIR,
      pluginVersion: '0.3.20',
      pythonPath: 'mock-python',
      runPython: mock.runner,
    })
    await manager.init()
    const initial = manager.getState()
    expect(initial.source).toMatchObject({ kind: 'auto', auto: true, role: 'raw-input', derived: false })
    expect(initial.input.path).toBe(raw)
    expect(initial.rowCount).toBe(5)
    expect(initial.sourceHint).toContain('已自动跳过 cleaned 等已清洗派生输出')
    expect(mock.calls).toHaveLength(0)

    // Read-only raw audit snapshot carries real missing cells / outlier candidates, not zeros from cleaned.csv.
    const view = await manager.getSourceReadonlyView()
    expect(view).not.toBeNull()
    expect(view!.live.auditMode).toBe('source-readonly')
    expect(view!.live.rows).toBe(5)
    expect(view!.live.cleaning).toMatchObject({ rowsIn: 5, rowsOut: 5, missingCells: 2, filled: 0, clipped: 0, outlierCandidates: 1, pending: true })
    expect(view!.live.gates).toMatchObject({ overall: 'PENDING', drift: 'CROSS_DATASET' })
    expect(view!.live.drift).toMatchObject({ baselineApplicable: false, needsRebuild: true, failed: 0 })
    expect((view!.live.columns as unknown[]).length).toBe(4)
    expect(view!.series).not.toBeNull()
    expect(view!.series!.rows as unknown[]).toHaveLength(5)
    expect(String(view!.series!.source)).toContain('raw.csv')
    expect(String(view!.series!.source)).not.toContain('sample_raw')
    expect(view!.series!.primaryColumn).toBe('value')
    expect(view!.series!.costColumn).toBe('cost_ms')
    expect(Number(view!.series!.missingIndex)).toBeGreaterThanOrEqual(0)
    expect(Number(view!.series!.outlierIndex)).toBe(4)
    const auditFiles = view!.audit.files as Array<Record<string, unknown>>
    expect(auditFiles).toHaveLength(1)
    expect(auditFiles[0].path).toBe(raw)
    expect(JSON.stringify(view!.audit)).not.toContain('sample_raw.csv')

    // Manual binding of cleaned.csv still works but is explicitly flagged as a derived output.
    const manual = await manager.bindSource({ kind: 'path', path: 'scidata-pipeline/out/sim-cleanup-20261227/cleaned.csv' })
    expect(manual.source).toMatchObject({ kind: 'file', bound: true, derived: true, role: 'derived-output' })
    expect(manual.sourceHint).toContain('派生输出（已清洗文件）')
    expect(manual.sourceHint).toContain('建议改选原始输入文件')

    // Confirm on raw runs validate without the unrelated demo baseline, marks cross-dataset, and never FAILs.
    await manager.bindSource({ kind: 'default' })
    const confirmed = await manager.confirm({ rules: manager.getState().draft })
    const validateCall = mock.calls.find((call) => call.args[2] === 'validate')!
    expect(validateCall.args).not.toContain('--baseline')
    expect(confirmed.live.gates).toMatchObject({ schema: 'OK', quality: 'OK', drift: 'CROSS_DATASET', overall: 'CROSS_DATASET' })
    expect(confirmed.live.drift).toMatchObject({ checked: 0, passed: 0, failed: 0, baselineApplicable: false, needsRebuild: true })
    expect((confirmed.live.columns as unknown[]).length).toBeGreaterThan(0)
    expect(manager.getLastRunLive()).not.toBeNull()
    // A new dataset must not inherit the old run's live audit.
    const next = join(repo, 'out', 'next', 'fresh.csv')
    await mkdir(dirname(next), { recursive: true })
    await writeFile(next, 'sim_id,step,value,cost_ms\nS1,1,1,10\nS2,2,2,20\n', 'utf8')
    const future = new Date(Date.now() + 60_000)
    await utimes(next, future, future)
    expect(await manager.rescanAutoSource()).toBe(true)
    expect(manager.getLastRunLive()).toBeNull()
  })

  it('stays explicitly empty with a derived-only hint (no bundled demo) when only cleaned outputs exist', async () => {
    const { root, profile, repo } = await makeNestedRepo()
    const stateDir = await tempDir('scidata-clean-0320-derived-only-')
    const outDir = join(repo, 'out', 'only-cleaned')
    await mkdir(outDir, { recursive: true })
    await writeFile(join(outDir, 'cleaned.csv'), 'sim_id,step,value,cost_ms\nS1,1,10,100\n', 'utf8')
    const mock = makeMockRunner()
    const manager = new CleaningManager({
      stateDir,
      projectRoot: profile,
      workspaceDir: root,
      auditDir: QUALITY_DIR,
      pluginVersion: '0.3.24',
      pythonPath: 'mock-python',
      runPython: mock.runner,
    })
    await manager.init()
    const st = manager.getState()
    // 0.3.23: never substitute the bundled demo when only derived outputs exist.
    expect(st.source.kind).toBe('empty')
    expect(st.source.role).toBeNull()
    expect(st.input.path).toBe('')
    expect(st.rowCount).toBe(0)
    expect(st.availableColumns).toEqual([])
    expect(st.sourceHint).toContain('当前对话仅发现派生结果')
    expect(st.sourceHint).toContain('未使用内置示例')
    expect(mock.calls).toHaveLength(0)
    // The derived file is still listed so the user can inspect or delete it.
    const list = st.conversation as Record<string, any>
    expect((list.files as any[]).map((f) => f.name)).toContain('cleaned.csv')
    expect((list.files as any[]).find((f) => f.name === 'cleaned.csv')?.deletable).toBe(true)
  })

  it('refreshes live, series, audit and all cards consistently when the auto-bound source switches', async () => {
    const { root, profile, repo } = await makeNestedRepo()
    const stateDir = await tempDir('scidata-clean-0320-server-')
    const outDir = join(repo, 'out', 'sim-cleanup-20261227')
    await mkdir(outDir, { recursive: true })
    const raw = join(outDir, 'raw.csv')
    await writeFile(raw, 'sim_id,step,value,cost_ms\nS1,1,10,100\nS2,2,,120\nS3,3,20,N/A\nS4,4,21,130\nS5,5,9999,130\n', 'utf8')
    // cleaned.csv is newer but derived — it must be ignored at server startup too.
    const cleaned = join(outDir, 'cleaned.csv')
    await writeFile(cleaned, 'sim_id,step,value,cost_ms\nS1,1,10,100\nS2,2,10,120\nS3,3,20,120\nS4,4,20,130\n', 'utf8')
    const past = new Date(Date.now() - 30_000)
    const newer = new Date(Date.now() + 30_000)
    await utimes(raw, past, past)
    await utimes(cleaned, newer, newer)
    const mock = makeMockRunner()
    const runner: PythonRunnerImpl = async (command) => {
      if (command.args[0] === '-c') return mock.runner(command)
      return mock.runner(command)
    }
    const server = await createFloatingServer({
      stateDir,
      auditDir: QUALITY_DIR,
      projectRoot: profile,
      workspaceDir: root,
      embedded: REAL_DATA,
      assets: { js: '', css: '' },
      version: '0.3.20',
      pythonPath: 'mock-python',
      runPython: runner,
    })
    try {
      const snap = await (await fetch(`${server.url}api/snapshot`)).json() as Record<string, any>
      expect(snap.live.rows).toBe(5)
      expect(snap.live.input.path).toBe(raw)
      expect(snap.live.cleaning).toMatchObject({ rowsIn: 5, missingCells: 2, filled: 0, outlierCandidates: 1, pending: true })
      expect(snap.live.gates).toMatchObject({ overall: 'PENDING', drift: 'CROSS_DATASET' })
      const series = sampleSeries(snap as never)
      expect(series).not.toBeNull()
      expect(series!.rows.length).toBe(5)
      expect(series!.source).toContain('raw.csv')
      expect(series!.source).not.toContain('sample_raw')
      const items = buildItems(snap as never)
      const cleanAndAudit = items.filter((i) => i.type === 'clean' || i.type === 'audit' || i.type === 'column')
      const text = JSON.stringify(cleanAndAudit)
      expect(text).not.toContain('sample_raw')
      // Cross-dataset gate/drift explanations may name the demo baseline, but never as a FAIL.
      const gateItems = items.filter((i) => i.type === 'gate' || i.type === 'drift')
      expect(gateItems.every((i) => i.status === 'info')).toBe(true)
      expect(JSON.stringify(gateItems)).not.toContain('FAIL\"')
      expect(items.find((i) => i.id === 'series:value')?.detail[0][1]).toContain('raw.csv')
      expect(items.find((i) => i.id === 'series:value')?.detail[0][1]).toContain('5 行')
      expect(items.find((i) => i.id === 'seres:value')).toBeUndefined()
      expect(items.find((i) => i.id === 'series:cost')?.detail[0][1]).toContain('raw.csv')
      expect(items.find((i) => i.id === 'audit:summary')?.detail.every(([, v]) => !v.includes('sample_raw'))).toBe(true)
      expect((snap.audit.files as Array<Record<string, unknown>>).map((f) => f.path)).toEqual([raw])
      const kpis = liveKpis(snap as never)
      expect(kpis[0].value).toBe('5')
      expect(kpis.find((k) => k.id === 'gate:overall')?.tone).toBe('info')
      expect(kpis.find((k) => k.id === 'drift:summary')?.value).toBe('跨数据集')
      expect(cellComposition(snap as never)?.missing).toBe(2)
      expect(columnTreemap(snap as never)?.groups.length).toBe(4)

      // Newer JSONL raw output arrives: the snapshot must switch every layer, not only the cleaner state.
      const latestDir = join(repo, 'out', 'sim-cleanup-next')
      await mkdir(latestDir, { recursive: true })
      const latest = join(latestDir, 'latest.jsonl')
      await writeFile(latest, [
        '{"id":"A","step":1,"amount":5,"latency":11}',
        '{"id":"B","step":2,"amount":null,"latency":12}',
        '{"id":"C","step":3,"amount":"7","latency":13}',
        '',
      ].join('\n'), 'utf8')
      const future = new Date(Date.now() + 60_000)
      await utimes(latest, future, future)
      const state = await (await fetch(`${server.url}api/cleaning/state`)).json() as Record<string, any>
      expect(state.input.path).toBe(latest)
      expect(state.rowCount).toBe(3)
      const switched = await (await fetch(`${server.url}api/snapshot`)).json() as Record<string, any>
      expect(switched.live.rows).toBe(3)
      expect(switched.live.input.path).toBe(latest)
      expect(switched.live.columns.map((c: Record<string, unknown>) => c.name)).toEqual(['id', 'step', 'amount', 'latency'])
      expect(switched.live.cleaning).toMatchObject({ rowsIn: 3, missingCells: 1, filled: 0, pending: true })
      const switchedSeries = sampleSeries(switched as never)
      expect(switchedSeries!.rows.length).toBe(3)
      expect(switchedSeries!.columns).toEqual(['id', 'step', 'amount', 'latency'])
      expect(switchedSeries!.source).toContain('latest.jsonl')
      expect(switchedSeries!.primaryColumn).toBe('amount')
      expect(switchedSeries!.costColumn).toBe('latency')
      expect((switched.audit.files as Array<Record<string, unknown>>).map((f) => f.path)).toEqual([latest])
      const switchedItems = buildItems(switched as never)
      const switchedText = JSON.stringify(switchedItems.filter((i) => i.type === 'clean' || i.type === 'audit' || i.type === 'column'))
      expect(switchedText).not.toContain('raw.csv')
      expect(switchedText).not.toContain('sample_raw')
      expect(switchedItems.find((i) => i.id === 'series:value')?.title).toContain('amount')
      expect(switchedItems.find((i) => i.id === 'series:value')?.detail[0][1]).toContain('latest.jsonl')
      expect(switchedItems.find((i) => i.id === 'series:value')?.detail[0][1]).toContain('3 行')

      // Manual refresh keeps the non-default source (never reverts to demo audit artifacts).
      const refreshRes = await fetch(`${server.url}api/refresh`, { method: 'POST' })
      expect(refreshRes.status).toBe(200)
      const afterRefresh = await (await fetch(`${server.url}api/snapshot`)).json() as Record<string, any>
      expect(afterRefresh.live.rows).toBe(3)
      expect(afterRefresh.live.input.path).toBe(latest)
      expect(sampleSeries(afterRefresh as never)!.source).toContain('latest.jsonl')
    } finally {
      await server.close()
    }
  })
})

describe('0.3.21 — explicit baseline rebuild, full valid-series accounting & persistable baseline', () => {
  async function makeRepo(): Promise<{ root: string; repo: string }> {
    const root = await tempDir('scidata-ws-0321-')
    const repo = join(root, 'scidata-pipeline')
    await mkdir(join(repo, 'configs'), { recursive: true })
    await mkdir(join(repo, 'examples'), { recursive: true })
    await copyFile(join(PROJECT_ROOT, 'configs', 'demo.yaml'), join(repo, 'configs', 'demo.yaml'))
    await copyFile(join(PROJECT_ROOT, 'examples', 'sample_raw.csv'), join(repo, 'examples', 'sample_raw.csv'))
    return { root, repo }
  }

  function raw36Csv(): string {
    const lines = ['sim_id,step,value,cost_ms']
    for (let i = 0; i < 36; i += 1) {
      const sim = `S${String(Math.floor(i / 3) + 1).padStart(2, '0')}`
      const step = (i % 3) + 1
      const value = (i === 5 || i === 19) ? '' : i === 12 ? '9999.0' : i === 29 ? '-500.0' : String(100 + (i % 7))
      const cost = i === 9 ? 'N/A' : i === 27 ? '--' : String(120 + (i % 5))
      lines.push(`${sim},${step},${value},${cost}`)
    }
    return lines.join('\n') + '\n'
  }

  it('rebuilds a managed baseline via Python profile, persists it, applies it to confirm, and flags a modified input as stale', async () => {
    const { root, repo } = await makeRepo()
    const stateDir = await tempDir('scidata-clean-0321-baseline-')
    const outDir = join(repo, 'out', 'sim-cleanup-20261227')
    await mkdir(outDir, { recursive: true })
    const raw = join(outDir, 'raw.csv')
    await writeFile(raw, raw36Csv(), 'utf8')
    const beforeRaw = await readFile(raw, 'utf8')
    const baseMock = makeMockRunner()
    const calls: Array<{ python: string; args: string[] }> = []
    const runner: PythonRunnerImpl = async (command) => {
      calls.push({ python: command.python, args: [...command.args] })
      if (command.args[2] === 'profile') {
        const outputPath = command.args[command.args.indexOf('--output') + 1]
        await writeFile(outputPath, 'contract_version: 1\ntool: scidata-pipeline\nsource: raw.csv\nrows: 36\ncolumns:\n  value:\n    type: numeric\n', 'utf8')
        return { exitCode: 0, stdout: 'profile ok\n', stderr: '' }
      }
      return baseMock.runner(command)
    }
    const manager = new CleaningManager({
      stateDir,
      projectRoot: repo,
      workspaceDir: root,
      auditDir: QUALITY_DIR,
      pluginVersion: '0.3.21',
      pythonPath: 'mock-python',
      runPython: runner,
    })
    await manager.init()
    const initial = manager.getState()
    expect(initial.source).toMatchObject({ kind: 'auto', role: 'raw-input', derived: false })
    expect(initial.rowCount).toBe(36)
    expect(initial.baseline).toMatchObject({ applicable: false, status: 'cross-dataset' })
    expect(initial.baselineManaged).toBe(false)
    expect(initial.baselineCanRebuild).toBe(true)
    expect(calls).toHaveLength(0)

    // 0.3.21: all missing/outlier indices are surfaced, so 36 rows = 32 valid + 2 missing + 2 outlier candidates.
    const pendingView = await manager.getSourceReadonlyView()
    expect(pendingView!.series).toMatchObject({
      missingIndices: [5, 19],
      outlierIndices: [12, 29],
      validCount: 32,
    })
    expect(pendingView!.live.cleaning).toMatchObject({ missingCells: 4, outlierCandidates: 2, pending: true })
    expect(pendingView!.live.drift).toMatchObject({ baselineApplicable: false, needsRebuild: true })

    // Explicit rebuild runs only read-only `profile`, never `clean/validate`.
    const rebuilt = await manager.rebuildBaseline()
    expect(calls.map((call) => call.args[2])).toEqual(['profile'])
    expect(rebuilt.baseline).toMatchObject({ applicable: true, status: 'applicable', managed: true, rows: 36, source: 'out/sim-cleanup-20261227/raw.csv' })
    expect(rebuilt.baseline.path).toContain(join(stateDir, 'baselines'))
    expect(rebuilt.record.profileConfigPath).toContain(join(stateDir, 'baselines'))
    expect(rebuilt.record.inputNormalization).toMatchObject({ cells: 1, derivedFile: 'baseline-input.csv' })
    const profileArgs = calls[0].args
    const profileCfg = await readFile(profileArgs[profileArgs.indexOf('--config') + 1], 'utf8')
    expect(profileCfg).toContain('baseline-input.csv')
    expect(profileCfg).not.toContain('S09,2,101.7,--')
    expect(await readFile(rebuilt.record.contractPath.replace('contract.yaml', 'baseline-input.csv'), 'utf8')).not.toContain('--')
    expect(rebuilt.state.baseline).toMatchObject({ applicable: true, managed: true })
    expect(rebuilt.state.baselineCanRebuild).toBe(true)
    expect(rebuilt.state.running).toBe(false)
    const contractText = await readFile(rebuilt.record.contractPath, 'utf8')
    expect(contractText).toContain('source: out/sim-cleanup-20261227/raw.csv')
    expect(await readFile(raw, 'utf8')).toBe(beforeRaw)
    expect(manager.getState().baselineCanRebuild).toBe(true)

    const afterBaseline = await manager.getSourceReadonlyView()
    expect(afterBaseline!.live.drift).toMatchObject({
      baselineApplicable: true, baselineStatus: 'applicable', baselineManaged: true, needsRebuild: false,
    })
    expect(afterBaseline!.live.gates).toMatchObject({ schema: 'PENDING', drift: 'PENDING', overall: 'PENDING' })
    expect((afterBaseline!.live.contract as Record<string, unknown>).sha256).toBe(`sha256:${rebuilt.record.contractSha256}`)

    // Restart from persisted state: the managed baseline index must reload before live/confirm.
    const restarted = new CleaningManager({
      stateDir,
      projectRoot: repo,
      workspaceDir: root,
      auditDir: QUALITY_DIR,
      pluginVersion: '0.3.21',
      pythonPath: 'mock-python',
      runPython: runner,
    })
    await restarted.init()
    expect(restarted.getState().baseline).toMatchObject({ applicable: true, managed: true, path: rebuilt.record.contractPath })
    expect(restarted.getState().baselineManaged).toBe(true)

    // Confirm must pass the managed baseline to Python validate and expose real PASS/FAIL gates.
    const confirmed = await restarted.confirm({ rules: restarted.getState().draft })
    const validateCall = calls.find((call) => call.args[2] === 'validate')!
    expect(validateCall.args).toContain('--baseline')
    expect(validateCall.args[validateCall.args.indexOf('--baseline') + 1]).toBe(rebuilt.record.contractPath)
    expect(confirmed.run.validationInput).toMatchObject({ normalized: true, normalizedCells: 1 })
    expect(validateCall.args[validateCall.args.indexOf('--config') + 1]).toContain('validate-config.yaml')
    expect(await readFile(confirmed.run.validationInput!.path, 'utf8')).not.toContain('--')
    expect(confirmed.live.gates).toMatchObject({ schema: 'OK', quality: 'OK', drift: 'OK', overall: 'PASS' })
    expect(confirmed.live.drift).toMatchObject({
      baselineApplicable: true, baselineManaged: true, baselineStatus: 'applicable', checked: 4, passed: 4, failed: 0,
    })
    expect((confirmed.live.contract as Record<string, unknown>).sha256).toBe(`sha256:${rebuilt.record.contractSha256}`)
    expect(confirmed.run.input.unchanged).toBe(true)
    expect(await readFile(raw, 'utf8')).toBe(beforeRaw)

    // Same-path input change invalidates the saved baseline as stale (never silently reuses old data).
    await writeFile(raw, raw36Csv().replace('S01,1,100', 'S01,1,101'), 'utf8')
    const future = new Date(Date.now() + 60_000)
    await utimes(raw, future, future)
    expect(await restarted.rescanAutoSource()).toBe(true)
    const staleState = restarted.getState()
    expect(staleState.input.path).toBe(raw)
    expect(staleState.baseline).toMatchObject({ applicable: false, status: 'stale' })
    const staleView = await restarted.getSourceReadonlyView()
    expect(staleView!.live.drift).toMatchObject({ baselineApplicable: false, baselineStatus: 'stale', needsRebuild: true })
    expect(staleView!.live.gates).toMatchObject({ overall: 'PENDING', drift: 'STALE_BASELINE' })
    const staleConfirm = await restarted.confirm({ rules: restarted.getState().draft })
    const validateCalls = calls.filter((call) => call.args[2] === 'validate')
    expect(validateCalls[validateCalls.length - 1].args).not.toContain('--baseline')
    expect(staleConfirm.live.gates).toMatchObject({ drift: 'STALE_BASELINE', overall: 'STALE_BASELINE' })
    expect(JSON.stringify(staleConfirm.live.gates)).not.toContain('FAIL')
  })

  it('HTTP /api/cleaning/baseline rebuilds the pending snapshot without running clean or mutating the input', async () => {
    const { root, repo } = await makeRepo()
    const stateDir = await tempDir('scidata-clean-0321-http-')
    const outDir = join(repo, 'out', 'sim-cleanup-20261227')
    await mkdir(outDir, { recursive: true })
    const raw = join(outDir, 'raw.csv')
    await writeFile(raw, raw36Csv(), 'utf8')
    const beforeRaw = await readFile(raw, 'utf8')
    const baseMock = makeMockRunner()
    const calls: string[] = []
    const runner: PythonRunnerImpl = async (command) => {
      calls.push(String(command.args[2]))
      if (command.args[2] === 'profile') {
        const outputPath = command.args[command.args.indexOf('--output') + 1]
        await writeFile(outputPath, 'contract_version: 1\nsource: raw.csv\nrows: 36\ncolumns: {}\n', 'utf8')
        return { exitCode: 0, stdout: 'ok\n', stderr: '' }
      }
      return baseMock.runner(command)
    }
    const server = await createFloatingServer({
      stateDir,
      auditDir: QUALITY_DIR,
      projectRoot: repo,
      workspaceDir: root,
      embedded: REAL_DATA,
      assets: { js: '', css: '' },
      version: '0.3.21',
      pythonPath: 'mock-python',
      runPython: runner,
    })
    try {
      const state0 = await (await fetch(`${server.url}api/cleaning/state`)).json() as Record<string, any>
      const snap0 = await (await fetch(`${server.url}api/snapshot`)).json() as Record<string, any>
      expect(state0.baseline).toMatchObject({ applicable: false, status: 'cross-dataset' })
      expect(state0.baselineCanRebuild).toBe(true)
      expect(snap0.live.drift).toMatchObject({ baselineApplicable: false, needsRebuild: true })
      expect(snap0.series).toMatchObject({ validCount: 32, missingIndices: [5, 19], outlierIndices: [12, 29] })

      const rebuilt = await (await fetch(`${server.url}api/cleaning/baseline`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}',
      })).json() as Record<string, any>
      expect(rebuilt.ok).toBe(true)
      expect(rebuilt.baseline).toMatchObject({ applicable: true, managed: true, rows: 36 })
      expect(calls).toEqual(['profile'])
      const state1 = await (await fetch(`${server.url}api/cleaning/state`)).json() as Record<string, any>
      expect(state1.baseline).toMatchObject({ applicable: true, managed: true })
      const snap1 = await (await fetch(`${server.url}api/snapshot`)).json() as Record<string, any>
      expect(snap1.live.drift).toMatchObject({ baselineApplicable: true, baselineManaged: true, needsRebuild: false })
      expect(snap1.live.gates).toMatchObject({ schema: 'PENDING', drift: 'PENDING', overall: 'PENDING' })
      expect(snap1.live.cleaning.pending).toBe(true)
      expect(await readFile(raw, 'utf8')).toBe(beforeRaw)
    } finally {
      await server.close()
    }
  })
})

describe('0.3.22 — conversation-scoped data range, grouped history selection and paste removal', () => {
  async function makeWorkspaceRepo(): Promise<{ root: string; profile: string; repo: string }> {
    const root = await tempDir('scidata-ws-0322-')
    const repo = join(root, 'scidata-pipeline')
    await mkdir(join(repo, 'configs'), { recursive: true })
    await mkdir(join(repo, 'examples'), { recursive: true })
    const profile = join(root, 'profile')
    await mkdir(profile, { recursive: true })
    await copyFile(join(PROJECT_ROOT, 'configs', 'demo.yaml'), join(repo, 'configs', 'demo.yaml'))
    await copyFile(join(PROJECT_ROOT, 'examples', 'sample_raw.csv'), join(repo, 'examples', 'sample_raw.csv'))
    return { root, profile, repo }
  }

  const CSV_2 = 'sim_id,step,value,cost_ms\nS1,1,10,100\nS2,2,,120\n'
  const CSV_4 = 'sim_id,step,value,cost_ms\nS1,1,10,100\nS2,2,,120\nS3,3,30,130\nS4,4,40,140\n'
  const CSV_3 = 'sim_id,step,value,cost_ms\nS1,1,11,101\nS2,2,22,122\nS3,3,33,133\n'

  it('isolates auto-discovery per conversation session and excludes pre-existing / other-session files', async () => {
    const { root, profile } = await makeWorkspaceRepo()
    const stateDir = await tempDir('scidata-clean-0322-isolation-')
    const now = Date.now()
    const make = (sessionId: string, sessionCreatedAt: number, runner: PythonRunnerImpl): CleaningManager => new CleaningManager({
      stateDir,
      projectRoot: profile,
      workspaceDir: root,
      sessionId,
      sessionCreatedAt,
      auditDir: QUALITY_DIR,
      pluginVersion: '0.3.22',
      pythonPath: 'mock-python',
      runPython: runner,
    })

    const pre = join(root, 'pre-existing.csv')
    await writeFile(pre, 'sim_id,value,cost_ms\nS0,1,10\n', 'utf8')
    const oldTime = new Date(now - 10 * 60_000)
    await utimes(pre, oldTime, oldTime)
    const dirA = join(root, 'out', 'conv-a')
    await mkdir(dirA, { recursive: true })
    const fileA = join(dirA, 'raw-a.csv')
    await writeFile(fileA, CSV_2, 'utf8')
    const timeA = new Date(now - 90_000)
    await utimes(fileA, timeA, timeA)

    const mockA = makeMockRunner()
    const managerA = make('sess-A', now - 120_000, mockA.runner)
    await managerA.init()
    const stateA = managerA.getState()
    expect(stateA.session).toMatchObject({ bound: true, createdAt: new Date(now - 120_000).toISOString(), workspaceDir: root })
    expect(stateA.source).toMatchObject({ kind: 'auto', mode: 'latest', auto: true, bound: true, role: 'raw-input' })
    expect(stateA.sourceMode).toBe('latest')
    expect(stateA.input.path).toBe(fileA)
    expect(stateA.conversation).toMatchObject({ bound: true, isolated: true, mode: 'latest', total: 1, rawCount: 1, derivedCount: 0, latestPath: fileA, latestName: 'raw-a.csv' })
    expect(stateA.conversation.files.map((file) => file.path)).toEqual([fileA])
    expect(stateA.conversation.files[0]).toMatchObject({ role: 'raw-input', roleLabel: '原始输入', latest: true, status: 'latest', selected: true, rowCount: 2, format: 'csv' })
    // Session id itself is never exposed in the state payload.
    expect(JSON.stringify(stateA)).not.toContain('sess-A')
    expect(mockA.calls).toHaveLength(0)

    // Session B was created earlier in overlapping time but a later file is produced;
    // it must NOT claim A's already-recorded file, pre-existing files, or vice versa.
    const dirB = join(root, 'out', 'conv-b')
    await mkdir(dirB, { recursive: true })
    const fileB = join(dirB, 'raw-b.csv')
    await writeFile(fileB, CSV_4, 'utf8')
    const timeB = new Date(now - 30_000)
    await utimes(fileB, timeB, timeB)
    const mockB = makeMockRunner()
    const managerB = make('sess-B', now - 100_000, mockB.runner)
    await managerB.init()
    const stateB = managerB.getState()
    expect(stateB.input.path).toBe(fileB)
    expect(stateB.conversation.total).toBe(1)
    expect(stateB.conversation.files.map((file) => file.path)).toEqual([fileB])
    expect(stateB.conversation.files.map((file) => file.path)).not.toContain(fileA)
    expect(stateB.conversation.files.map((file) => file.path)).not.toContain(pre)
    expect(mockB.calls).toHaveLength(0)

    // Re-scanning session A later still excludes B's file (owned by another conversation ledger).
    expect(await managerA.rescanAutoSource()).toBe(false)
    const stateA2 = managerA.getState()
    expect(stateA2.input.path).toBe(fileA)
    expect(stateA2.conversation.files.map((file) => file.path)).toEqual([fileA])
  })

  it('groups raw inputs vs derived results, switches history selection read-only, confirms the selected file and explains derived-only fallback', async () => {
    const { root, profile } = await makeWorkspaceRepo()
    const stateDir = await tempDir('scidata-clean-0322-history-')
    const base = Date.now()
    const createdAt = base - 120_000
    const dir1 = join(root, 'out', 'batch-1')
    const dir2 = join(root, 'out', 'batch-2')
    const dirCleaned = join(root, 'out', 'batch-1', 'cleaned')
    await mkdir(dir1, { recursive: true })
    await mkdir(dir2, { recursive: true })
    await mkdir(dirCleaned, { recursive: true })
    const raw1 = join(dir1, 'raw.csv')
    const raw2 = join(dir2, 'latest.jsonl')
    const cleaned = join(dirCleaned, 'cleaned.csv')
    await writeFile(raw1, CSV_3, 'utf8')
    await utimes(raw1, new Date(base - 80_000), new Date(base - 80_000))
    await writeFile(raw2, '{"sim_id":"S1","step":1,"value":10,"cost_ms":100}\n{"sim_id":"S2","step":2,"value":20,"cost_ms":200}\n', 'utf8')
    await utimes(raw2, new Date(base - 60_000), new Date(base - 60_000))
    await writeFile(cleaned, CSV_2, 'utf8')
    // Derived output is the newest file on disk but must never become the latest raw input.
    await utimes(cleaned, new Date(base - 10_000), new Date(base - 10_000))
    const mock = makeMockRunner()
    const make = (runner: PythonRunnerImpl): CleaningManager => new CleaningManager({
      stateDir,
      projectRoot: profile,
      workspaceDir: root,
      sessionId: 'sess-history',
      sessionCreatedAt: createdAt,
      auditDir: QUALITY_DIR,
      pluginVersion: '0.3.22',
      pythonPath: 'mock-python',
      runPython: runner,
    })
    const manager = make(mock.runner)
    await manager.init()
    const initial = manager.getState()
    expect(initial.source).toMatchObject({ kind: 'auto', mode: 'latest', auto: true, derived: false, role: 'raw-input' })
    expect(initial.input.path).toBe(raw2)
    expect(initial.sourceMode).toBe('latest')
    expect(initial.conversation).toMatchObject({ total: 3, rawCount: 2, derivedCount: 1, latestPath: raw2, latestName: 'latest.jsonl' })
    expect(initial.conversation.groups.map((group) => [group.id, group.label, group.count])).toEqual([
      ['raw', '原始输入', 2],
      ['derived', '派生结果（已清洗）', 1],
    ])
    const raw2File = initial.conversation.files.find((file) => file.path === raw2)
    expect(raw2File).toMatchObject({ latest: true, status: 'latest', selected: true, derived: false, role: 'raw-input', rowCount: 2, format: 'jsonl', batch: 'out/batch-2' })
    const cleanedFile = initial.conversation.files.find((file) => file.path === cleaned)
    expect(cleanedFile).toMatchObject({ latest: false, status: 'history', selected: false, derived: true, role: 'derived-output', rowCount: 2, format: 'csv', batch: 'out/batch-1/cleaned' })
    expect(cleanedFile?.sourceLabel).toBe('本对话工作区产出')
    expect(mock.calls).toHaveLength(0)

    // Selecting a derived result in history is an explicit read-only audit choice (still no Python).
    const derivedSelected = await manager.bindSource({ kind: 'history', path: 'out/batch-1/cleaned/cleaned.csv' })
    expect(derivedSelected.source).toMatchObject({ kind: 'file', mode: 'history', bound: true, auto: false, derived: true, role: 'derived-output' })
    expect(derivedSelected.sourceMode).toBe('history')
    expect(derivedSelected.input.path).toBe(cleaned)
    expect(derivedSelected.conversation.selectedPath).toBe(cleaned)
    expect(derivedSelected.conversation.files.find((file) => file.path === cleaned)?.selected).toBe(true)
    expect(derivedSelected.conversation.latestPath).toBe(raw2)
    expect(derivedSelected.sourceHint).toContain('派生输出（已清洗文件）')
    expect(derivedSelected.sourceHint).toContain('建议改选原始输入文件')
    expect(mock.calls).toHaveLength(0)

    // Selecting a historical raw input updates columns/draft/audit metadata only.
    const rawSelected = await manager.bindSource({ kind: 'history', path: 'out/batch-1/raw.csv' })
    expect(rawSelected.source).toMatchObject({ kind: 'file', mode: 'history', derived: false, role: 'raw-input' })
    expect(rawSelected.input.path).toBe(raw1)
    expect(rawSelected.availableColumns).toEqual(['value', 'cost_ms'])
    expect(rawSelected.rowCount).toBe(3)
    expect(rawSelected.conversation.latestPath).toBe(raw2)
    expect(rawSelected.conversation.selectedPath).toBe(raw1)
    expect(mock.calls).toHaveLength(0)

    // Back to "当下最新数据" follows newest raw input.
    const latest = await manager.bindSource({ kind: 'latest' })
    expect(latest.source).toMatchObject({ kind: 'auto', mode: 'latest' })
    expect(latest.input.path).toBe(raw2)
    expect(mock.calls).toHaveLength(0)

    // Select raw1 again and explicitly confirm: it cleans the selected raw1, not latest raw2.
    const selected = await manager.bindSource({ kind: 'history', path: raw1 })
    expect(selected.input.path).toBe(raw1)
    const raw1Before = await readFile(raw1, 'utf8')
    const confirmed = await manager.confirm({ rules: selected.draft, clientId: 'history-confirm' })
    expect(confirmed.run.triggeredBy).toBe('explicit-confirm')
    expect(confirmed.run.input.path).toBe(raw1)
    expect(confirmed.run.input.unchanged).toBe(true)
    expect(confirmed.run.sessionId).toBe('sess-history')
    expect(await readFile(raw1, 'utf8')).toBe(raw1Before)
    expect(confirmed.state.source).toMatchObject({ kind: 'file', mode: 'history' })
    expect(confirmed.state.conversation.latestPath).toBe(raw2)
    expect(confirmed.state.conversation.derivedCount).toBe(2)
    expect(confirmed.state.conversation.files.some((file) => file.path === confirmed.run.artifacts.cleaned && file.derived && file.runId === confirmed.run.id)).toBe(true)
    expect(mock.calls.filter((call) => call.args[2] === 'clean')).toHaveLength(1)
    // 0.3.22: another conversation opening the same stateDir never sees this
    // conversation's confirmed run in its own cleaning state.
    const mockOther = makeMockRunner()
    const other = new CleaningManager({
      stateDir,
      projectRoot: profile,
      workspaceDir: root,
      sessionId: 'sess-history-other',
      sessionCreatedAt: createdAt,
      auditDir: QUALITY_DIR,
      pluginVersion: '0.3.22',
      pythonPath: 'mock-python',
      runPython: mockOther.runner,
    })
    await other.init()
    const otherState = other.getState()
    expect(otherState.lastRun).toBeNull()
    expect(otherState.history).toEqual([])
    expect(otherState.conversation.files.map((file) => file.path)).not.toContain(raw1)
    expect(manager.getState().lastRun?.id).toBe(confirmed.run.id)
    expect(mockOther.calls).toHaveLength(0)

    // Restarting the same conversation restores history mode + selection without running Python.
    const restarted = make(async () => { throw new Error('must not auto-run python on restart') })
    await restarted.init()
    const restored = restarted.getState()
    expect(restored.sourceMode).toBe('history')
    expect(restored.source).toMatchObject({ kind: 'file', mode: 'history', bound: true })
    expect(restored.input.path).toBe(raw1)
    expect(restored.conversation.derivedCount).toBe(2)

    // A conversation with only cleaned/derived outputs still falls back to same-source demo
    // for latest mode while listing the derived file in grouped history.
    const rootOnly = await tempDir('scidata-ws-0322-derived-')
    const repoOnly = join(rootOnly, 'scidata-pipeline')
    await mkdir(join(repoOnly, 'configs'), { recursive: true })
    await mkdir(join(repoOnly, 'examples'), { recursive: true })
    await copyFile(join(PROJECT_ROOT, 'configs', 'demo.yaml'), join(repoOnly, 'configs', 'demo.yaml'))
    await copyFile(join(PROJECT_ROOT, 'examples', 'sample_raw.csv'), join(repoOnly, 'examples', 'sample_raw.csv'))
    const onlyCleanedDir = join(rootOnly, 'out', 'only-cleaned')
    await mkdir(onlyCleanedDir, { recursive: true })
    const onlyCleaned = join(onlyCleanedDir, 'cleaned.csv')
    await writeFile(onlyCleaned, CSV_2, 'utf8')
    const mockOnly = makeMockRunner()
    const derivedOnly = new CleaningManager({
      stateDir: await tempDir('scidata-clean-0322-derived-only-'),
      projectRoot: profile,
      workspaceDir: rootOnly,
      sessionId: 'sess-derived-only',
      sessionCreatedAt: Date.now() - 60_000,
      auditDir: QUALITY_DIR,
      pluginVersion: '0.3.22',
      pythonPath: 'mock-python',
      runPython: mockOnly.runner,
    })
    await derivedOnly.init()
    const stOnly = derivedOnly.getState()
    // 0.3.23: no demo fallback even when only cleaned/derived outputs exist.
    expect(stOnly.source).toMatchObject({ kind: 'empty', mode: 'latest', role: null })
    expect(stOnly.input.path).toBe('')
    expect(stOnly.sourceHint).toContain('当前对话仅发现派生结果')
    expect(stOnly.sourceHint).toContain('未使用内置示例')
    expect(stOnly.conversation).toMatchObject({ rawCount: 0, derivedCount: 1, latestPath: null })
    expect(stOnly.conversation.groups.map((group) => group.id)).toEqual(['derived'])
    expect(mockOnly.calls).toHaveLength(0)
  })

  it('server isolates sessions, rejects paste (410) and out-of-scope paths (403), and refreshes read-only audit on selection', async () => {
    const { root, profile, repo } = await makeWorkspaceRepo()
    const stateDir = await tempDir('scidata-clean-0322-api-')
    const base = Date.now()
    const old = join(root, 'old-before-session.csv')
    await writeFile(old, CSV_2, 'utf8')
    await utimes(old, new Date(base - 10 * 60_000), new Date(base - 10 * 60_000))
    const dirA = join(root, 'out', 'a')
    await mkdir(dirA, { recursive: true })
    const fileA = join(dirA, 'raw-a.csv')
    await writeFile(fileA, CSV_2, 'utf8')
    await utimes(fileA, new Date(base - 90_000), new Date(base - 90_000))
    const mock = makeMockRunner()
    const server = await createFloatingServer({
      stateDir,
      auditDir: QUALITY_DIR,
      projectRoot: profile,
      workspaceDir: root,
      sessionId: 'sA',
      sessionCreatedAt: base - 120_000,
      embedded: REAL_DATA,
      assets: { js: '', css: '' },
      version: '0.3.22',
      pythonPath: 'mock-python',
      runPython: mock.runner,
    })
    try {
      const stateA = await (await fetch(`${server.url}api/cleaning/state`)).json() as Record<string, any>
      expect(stateA.input.path).toBe(fileA)
      expect(stateA.input.name).toBe('raw-a.csv')
      expect(stateA.rowCount).toBe(2)
      expect(stateA.conversation.files.map((file: any) => file.path)).toEqual([fileA])
      const snapA = await (await fetch(`${server.url}api/snapshot`)).json() as Record<string, any>
      expect(snapA.live.rows).toBe(2)
      expect(snapA.live.input.path).toBe(fileA)

      const pasteRes = await fetch(`${server.url}api/cleaning/source`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ kind: 'csv', csvText: 'value\n1\n', name: 'pasted.csv' }),
      })
      expect(pasteRes.status).toBe(410)
      expect(await pasteRes.json()).toMatchObject({ ok: false, code: 'PASTE_CSV_REMOVED' })

      const outOfScope = await fetch(`${server.url}api/cleaning/source`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ kind: 'path', path: old }),
      })
      expect(outOfScope.status).toBe(403)
      expect(await outOfScope.json()).toMatchObject({ ok: false, code: 'SOURCE_OUT_OF_SCOPE' })

      // A new file produced while session B is active is only visible to B.
      const dirB = join(root, 'out', 'b')
      await mkdir(dirB, { recursive: true })
      const fileB = join(dirB, 'raw-b.csv')
      const fileB2 = join(dirB, 'raw-b2.csv')
      await writeFile(fileB, CSV_4, 'utf8')
      await utimes(fileB, new Date(base - 30_000), new Date(base - 30_000))
      await writeFile(fileB2, CSV_3, 'utf8')
      await utimes(fileB2, new Date(base - 25_000), new Date(base - 25_000))
      const switchB = await fetch(`${server.url}api/cleaning/workspace`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ workspaceDir: root, projectRoot: repo, sessionId: 'sB', sessionCreatedAt: base - 60_000 }),
      })
      expect(switchB.status).toBe(200)
      const stateB = (await switchB.json() as Record<string, any>).state
      expect(stateB.input.path).toBe(fileB2)
      expect(stateB.conversation.files.map((file: any) => file.path).sort()).toEqual([fileB, fileB2].sort())

      // Selecting history raw-b.csv updates the read-only audit snapshot too (rows 4 vs latest raw-b2 3).
      const selectB = await fetch(`${server.url}api/cleaning/source`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ kind: 'history', path: 'out/b/raw-b.csv', clientId: 'embed-history' }),
      })
      expect(selectB.status).toBe(200)
      const boundB = await selectB.json() as Record<string, any>
      expect(boundB.source).toMatchObject({ kind: 'file', mode: 'history' })
      expect(boundB.input.path).toBe(fileB)
      expect(boundB.rowCount).toBe(4)
      expect(boundB.conversation.latestPath).toBe(fileB2)
      expect(boundB.conversation.selectedPath).toBe(fileB)
      const snapB = await (await fetch(`${server.url}api/snapshot`)).json() as Record<string, any>
      expect(snapB.live.rows).toBe(4)
      expect(snapB.live.input.path).toBe(fileB)

      // Session A's file is out of scope for session B (403, no switch).
      const crossSession = await fetch(`${server.url}api/cleaning/source`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ kind: 'history', path: fileA }),
      })
      expect(crossSession.status).toBe(403)
      expect(await crossSession.json()).toMatchObject({ ok: false, code: 'SOURCE_OUT_OF_SCOPE' })

      // Switching back to session A restores A's isolated data range (only raw-a.csv).
      const switchA = await fetch(`${server.url}api/cleaning/workspace`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ workspaceDir: root, projectRoot: repo, sessionId: 'sA', sessionCreatedAt: base - 120_000 }),
      })
      expect(switchA.status).toBe(200)
      const backA = (await switchA.json() as Record<string, any>).state
      expect(backA.input.path).toBe(fileA)
      expect(backA.conversation.files.map((file: any) => file.path)).toEqual([fileA])
      const snapBackA = await (await fetch(`${server.url}api/snapshot`)).json() as Record<string, any>
      expect(snapBackA.live.rows).toBe(2)
      expect(snapBackA.live.input.path).toBe(fileA)
      expect(mock.calls).toHaveLength(0)
      expect(existsSync(join(stateDir, 'cleaning-sources'))).toBe(false)
    } finally {
      await server.close()
    }
  })
})

describe('0.3.23 — explicit empty conversation, unified list and protected derived deletion', () => {
  it('stays explicitly empty without demo rows/series/audit and refuses confirm when the conversation has no data', async () => {
    const root = await tempDir('scidata-0323-empty-')
    const repo = join(root, 'scidata-pipeline')
    const workspaceDir = join(root, 'workspace')
    const stateDir = join(root, 'state')
    await mkdir(join(repo, 'configs'), { recursive: true })
    await mkdir(join(repo, 'examples'), { recursive: true })
    await mkdir(workspaceDir, { recursive: true })
    await copyFile(join(PROJECT_ROOT, 'configs', 'demo.yaml'), join(repo, 'configs', 'demo.yaml'))
    await copyFile(join(PROJECT_ROOT, 'examples', 'sample_raw.csv'), join(repo, 'examples', 'sample_raw.csv'))
    const mock = makeMockRunner()
    const server = await createFloatingServer({
      stateDir,
      auditDir: QUALITY_DIR,
      projectRoot: repo,
      workspaceDir,
      sessionId: 'sess-empty-0323',
      sessionCreatedAt: Date.now() - 60_000,
      embedded: REAL_DATA,
      assets: { js: '', css: '' },
      version: '0.3.24',
      pythonPath: 'mock-python',
      runPython: mock.runner,
    })
    try {
      const state = await (await fetch(`${server.url}api/cleaning/state`)).json() as Record<string, any>
      expect(state.source).toMatchObject({ kind: 'empty', bound: false, auto: false, role: null, path: '', exists: false })
      expect(state.input).toMatchObject({ path: '', name: '', exists: false })
      expect(state.rowCount).toBe(0)
      expect(state.availableColumns).toEqual([])
      expect(state.sourceHint).toContain('未使用内置示例')
      expect(state.conversation).toMatchObject({ total: 0, rawCount: 0, derivedCount: 0, latestPath: null, selectedPath: null })
      expect(state.conversation.files).toEqual([])
      expect(mock.calls).toHaveLength(0)

      const snap = await (await fetch(`${server.url}api/snapshot`)).json() as Record<string, any>
      expect(snap.mode).toBe('empty')
      expect(snap.live).toMatchObject({ schema: 'scidata-audit/v1', readonly: true, available: true, empty: true, rows: 0, auditMode: 'empty-conversation' })
      expect(snap.live.input).toMatchObject({ path: '', name: '', sha256: null, bytes: 0 })
      expect(snap.live.gates).toEqual({ schema: 'EMPTY', quality: 'EMPTY', drift: 'EMPTY', overall: 'EMPTY' })
      expect(snap.series).toBeNull()
      expect(snap.audit).toMatchObject({ checked: 0, total: 0, files: [] })
      expect(snap.benchmark).toEqual({})
      expect(snap.performance).toEqual({})
      expect(snap.provenance).toContain('当前对话暂无产出数据')
      expect(snap.live.fingerprint).toBeNull()
      expect(JSON.stringify(snap)).not.toContain('S01')
      expect(snap.live.rows).toBe(0)
      expect(snap.series).toBeNull()
      expect(mock.calls).toHaveLength(0)

      const confirmRes = await fetch(`${server.url}api/cleaning/confirm`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ rules: DEFAULT_CLEANING_RULES, clientId: 'embed-empty' }),
      })
      expect(confirmRes.status).toBe(409)
      expect(await confirmRes.json()).toMatchObject({ ok: false, code: 'INPUT_UNAVAILABLE' })
      expect(mock.calls).toHaveLength(0)
    } finally {
      await server.close()
    }
  })

  it('shows a single time-sorted list, deletes derived results single/batch and removes run dirs while raw inputs stay protected', async () => {
    const ws = await realConversationWorkspace('scidata-0323-delete-')
    const csv = 'sim_id,step,value,cost_ms\nS1,1,10,100\nS2,2,,120\nS3,3,30,130\n'
    const dirA = join(ws.workspaceDir, 'out', 'batch-a')
    const dirB = join(ws.workspaceDir, 'out', 'batch-b')
    const dirC = join(ws.workspaceDir, 'out', 'batch-c')
    const dirD = join(ws.workspaceDir, 'out', 'batch-d')
    await mkdir(dirA, { recursive: true })
    await mkdir(dirB, { recursive: true })
    await mkdir(dirC, { recursive: true })
    await mkdir(dirD, { recursive: true })
    const cleanedA = join(dirA, 'cleaned.csv')
    const cleanedB = join(dirB, 'cleaned.csv')
    const cleanedC = join(dirC, 'cleaned.csv')
    const cleanedD = join(dirD, 'cleaned.csv')
    await writeFile(cleanedA, csv, 'utf8')
    await writeFile(cleanedB, csv, 'utf8')
    await writeFile(cleanedC, csv, 'utf8')
    await writeFile(cleanedD, csv, 'utf8')
    const base = Date.now()
    await utimes(cleanedA, new Date(base + 1000), new Date(base + 1000))
    await utimes(cleanedB, new Date(base + 2000), new Date(base + 2000))
    await utimes(cleanedC, new Date(base + 3000), new Date(base + 3000))
    await utimes(cleanedD, new Date(base + 4000), new Date(base + 4000))
    const rawBefore = readFileSync(ws.inputPath)
    const mock = makeMockRunner()
    const manager = new CleaningManager(conversationManagerOptions(ws, {
      pluginVersion: '0.3.24',
      runPython: mock.runner,
    }))
    await manager.init()
    const initial = manager.getState()
    expect(initial.source).toMatchObject({ kind: 'auto', role: 'raw-input', derived: false, path: ws.inputPath })
    expect(initial.input.path).toBe(ws.inputPath)
    expect(initial.conversation).toMatchObject({ total: 5, rawCount: 1, derivedCount: 4 })
    expect(initial.conversation.files.map((file) => file.name)).toEqual(['cleaned.csv', 'cleaned.csv', 'cleaned.csv', 'cleaned.csv', 'sample_raw.csv'])
    const rawEntry = initial.conversation.files.find((file) => file.path === ws.inputPath)!
    expect(rawEntry).toMatchObject({ latest: true, status: 'latest', selected: true, role: 'raw-input', deletable: false })
    for (const derivedEntry of initial.conversation.files.filter((file) => file.role === 'derived-output')) {
      expect(derivedEntry).toMatchObject({ derived: true, roleLabel: '派生结果', latest: false, status: 'history', deletable: true })
    }
    expect(mock.calls).toHaveLength(0)

    // Raw inputs are rejected for single and mixed batch requests; nothing is deleted.
    await expect(manager.deleteDerivedResults([ws.inputPath])).rejects.toMatchObject({ status: 403, code: 'RAW_INPUT_PROTECTED' })
    await expect(manager.deleteDerivedResults([ws.inputPath, cleanedA])).rejects.toMatchObject({ status: 403, code: 'RAW_INPUT_PROTECTED' })
    for (const file of [ws.inputPath, cleanedA, cleanedB, cleanedC, cleanedD]) expect(existsSync(file)).toBe(true)

    // Single delete removes only the selected derived result; raw input stays byte-identical.
    const one = await manager.deleteDerivedResults([cleanedA])
    expect(one.deleted.map((item) => item.path)).toEqual([cleanedA])
    expect(existsSync(cleanedA)).toBe(false)
    expect(existsSync(ws.inputPath)).toBe(true)
    expect(readFileSync(ws.inputPath).equals(rawBefore)).toBe(true)
    expect(one.state.conversation).toMatchObject({ total: 4, rawCount: 1, derivedCount: 3 })
    expect(one.state.conversation.files.map((file) => file.name)).toEqual(['cleaned.csv', 'cleaned.csv', 'cleaned.csv', 'sample_raw.csv'])

    // Selecting a derived result and deleting it falls back to the newest raw input.
    const selected = await manager.bindSource({ kind: 'history', path: 'out/batch-b/cleaned.csv' })
    expect(selected.source).toMatchObject({ kind: 'file', role: 'derived-output', derived: true, bound: true })
    expect(selected.input.path).toBe(cleanedB)
    const two = await manager.deleteDerivedResults([cleanedB])
    expect(two.deleted.map((item) => item.path)).toEqual([cleanedB])
    expect(two.state.source).toMatchObject({ kind: 'auto', role: 'raw-input', path: ws.inputPath })
    expect(two.state.input.path).toBe(ws.inputPath)
    expect(two.state.conversation.selectedPath).toBe(ws.inputPath)
    expect(existsSync(cleanedB)).toBe(false)

    // Batch delete remaining derived results in one request.
    const batch = await manager.deleteDerivedResults([cleanedC, cleanedD])
    expect(batch.deleted.map((item) => item.path).sort()).toEqual([cleanedC, cleanedD].sort())
    expect(existsSync(cleanedC)).toBe(false)
    expect(existsSync(cleanedD)).toBe(false)
    expect(batch.state.conversation).toMatchObject({ total: 1, rawCount: 1, derivedCount: 0 })
    expect(batch.state.conversation.files.map((file) => file.path)).toEqual([ws.inputPath])
    expect(batch.state.source).toMatchObject({ kind: 'auto', role: 'raw-input', path: ws.inputPath })
    expect(readFileSync(ws.inputPath).equals(rawBefore)).toBe(true)

    // Unknown/out-of-conversation paths are rejected without touching the workspace.
    const stray = join(dirname(ws.workspaceDir), 'outside-cleaned.csv')
    await writeFile(stray, csv, 'utf8')
    await expect(manager.deleteDerivedResults([stray])).rejects.toMatchObject({ status: 404, code: 'DELETE_TARGET_NOT_FOUND' })
    expect(existsSync(stray)).toBe(true)
    await expect(manager.deleteDerivedResults([cleanedA])).rejects.toMatchObject({ status: 404, code: 'DELETE_TARGET_NOT_FOUND' })
    expect(mock.calls).toHaveLength(0)

    // Confirm still clears the raw input only; then deleting the generated run output removes its run directory/trace.
    const confirmed = await manager.confirm({ rules: DEFAULT_CLEANING_RULES, clientId: 'embed-0323' })
    expect(confirmed.run.input.path).toBe(ws.inputPath)
    expect(confirmed.run.input.unchanged).toBe(true)
    expect(existsSync(confirmed.run.artifacts.cleaned)).toBe(true)
    const cleanedCountBefore = mock.calls.filter((call) => call.args[2] === 'clean').length
    expect(cleanedCountBefore).toBe(1)
    const runDeleted = await manager.deleteDerivedResults([confirmed.run.artifacts.cleaned])
    expect(runDeleted.deleted).toHaveLength(1)
    expect(runDeleted.deleted[0]).toMatchObject({ runId: confirmed.run.id, source: 'cleaning-run' })
    expect(existsSync(confirmed.run.artifacts.dir)).toBe(false)
    expect(runDeleted.state.lastRun).toBeNull()
    expect(runDeleted.state.history.filter((run) => run.sessionId === ws.sessionId)).toEqual([])
    expect(existsSync(ws.inputPath)).toBe(true)
    expect(readFileSync(ws.inputPath).equals(rawBefore)).toBe(true)
    expect(mock.calls.filter((call) => call.args[2] === 'clean')).toHaveLength(1)
  })

  it('serves POST /api/cleaning/derived/delete with raw protection and refreshed read-only snapshot', async () => {
    const ws = await realConversationWorkspace('scidata-0323-http-delete-')
    const outDir = join(ws.workspaceDir, 'out', 'http')
    await mkdir(outDir, { recursive: true })
    const cleaned = join(outDir, 'cleaned.csv')
    await writeFile(cleaned, 'sim_id,step,value,cost_ms\nS1,1,10,100\nS2,2,,120\nS3,3,30,130\n', 'utf8')
    const now = Date.now() + 5000
    await utimes(cleaned, new Date(now), new Date(now))
    const mock = makeMockRunner()
    const server = await createFloatingServer({
      stateDir: ws.stateDir,
      workspaceDir: ws.workspaceDir,
      sessionId: ws.sessionId,
      sessionCreatedAt: ws.sessionCreatedAt,
      auditDir: QUALITY_DIR,
      projectRoot: PROJECT_ROOT,
      embedded: REAL_DATA,
      assets: { js: '', css: '' },
      version: '0.3.24',
      pythonPath: 'mock-python',
      runPython: mock.runner,
    })
    try {
      const beforeSnap = await (await fetch(`${server.url}api/snapshot`)).json() as Record<string, any>
      expect(beforeSnap.live.rows).toBe(30)
      expect(beforeSnap.live.input.path).toBe(ws.inputPath)
      expect(beforeSnap.series.source).toContain('sample_raw.csv')
      const health = await (await fetch(`${server.url}api/health`)).json() as Record<string, any>
      expect(health.cleaningAvailable).toBe(true)

      const rawReject = await fetch(`${server.url}api/cleaning/derived/delete`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ paths: [ws.inputPath], clientId: 'float-x' }),
      })
      expect(rawReject.status).toBe(403)
      expect(await rawReject.json()).toMatchObject({ ok: false, code: 'RAW_INPUT_PROTECTED' })
      expect(existsSync(ws.inputPath)).toBe(true)
      expect(existsSync(cleaned)).toBe(true)

      const okRes = await fetch(`${server.url}api/cleaning/derived/delete`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ paths: [cleaned], clientId: 'float-x' }),
      })
      expect(okRes.status).toBe(200)
      const body = await okRes.json() as Record<string, any>
      expect(body.ok).toBe(true)
      expect(body.deleted).toHaveLength(1)
      expect(body.deleted[0].path).toBe(cleaned)
      expect(body.state.conversation).toMatchObject({ total: 1, rawCount: 1, derivedCount: 0 })
      expect(body.state.input.path).toBe(ws.inputPath)
      expect(existsSync(cleaned)).toBe(false)
      expect(existsSync(ws.inputPath)).toBe(true)
      const afterSnap = await (await fetch(`${server.url}api/snapshot`)).json() as Record<string, any>
      expect(afterSnap.live.rows).toBe(30)
      expect(afterSnap.live.input.path).toBe(ws.inputPath)
      expect(afterSnap.series.source).toContain('sample_raw.csv')
      expect(afterSnap.series.rowsCount).toBe(30)
      expect(mock.calls).toHaveLength(0)
    } finally {
      await server.close()
    }
  })

  it('migrates legacy v1 ledgers to the unified list (clearing the old latest/history pin)', async () => {
    const ws = await realConversationWorkspace('scidata-0323-migrate-')
    const cleaned = join(ws.workspaceDir, 'out', 'legacy', 'cleaned.csv')
    await mkdir(join(ws.workspaceDir, 'out', 'legacy'), { recursive: true })
    await writeFile(cleaned, 'sim_id,step,value,cost_ms\nS1,1,10,100\n', 'utf8')
    const now = Date.now() + 3000
    await utimes(cleaned, new Date(now), new Date(now))
    const { createHash } = await import('node:crypto')
    const ledgerDir = join(ws.stateDir, 'session-files')
    await mkdir(ledgerDir, { recursive: true })
    const ledgerPath = join(ledgerDir, `session-${createHash('sha256').update(ws.sessionId, 'utf8').digest('hex').slice(0, 24)}.json`)
    const rawStat = await import('node:fs/promises').then((fs) => fs.stat(ws.inputPath))
    const cleanedStat = await import('node:fs/promises').then((fs) => fs.stat(cleaned))
    await writeFile(ledgerPath, JSON.stringify({
      schema: 'scidata-session-files/v1',
      sessionId: ws.sessionId,
      workspaceDir: ws.workspaceDir,
      createdAtMs: ws.sessionCreatedAt,
      attachedAtMs: ws.sessionCreatedAt,
      sourceMode: 'history',
      selectedPath: cleaned,
      files: [
        { path: ws.inputPath, name: 'sample_raw.csv', firstSeenAt: ws.sessionCreatedAt, lastSeenAt: ws.sessionCreatedAt, mtimeMs: rawStat.mtimeMs, bytes: rawStat.size, rowCount: 30, role: 'raw-input', source: 'workspace', runId: null },
        { path: cleaned, name: 'cleaned.csv', firstSeenAt: ws.sessionCreatedAt, lastSeenAt: ws.sessionCreatedAt, mtimeMs: cleanedStat.mtimeMs, bytes: cleanedStat.size, rowCount: 1, role: 'derived-output', source: 'workspace', runId: null },
      ],
      updatedAt: new Date().toISOString(),
    }), 'utf8')
    const manager = new CleaningManager(conversationManagerOptions(ws, {
      pluginVersion: '0.3.24',
      runPython: async () => { throw new Error('must not run Python during migration') },
    }))
    await manager.init()
    const state = manager.getState()
    expect(state.source).toMatchObject({ kind: 'auto', mode: 'latest', role: 'raw-input', path: ws.inputPath })
    expect(state.sourceMode).toBe('latest')
    expect(state.input.path).toBe(ws.inputPath)
    expect(state.conversation.selectedPath).toBe(ws.inputPath)
    expect(state.conversation.files).toHaveLength(2)
    expect(state.conversation.files.find((file) => file.path === cleaned)).toMatchObject({ derived: true, deletable: true, latest: false })
    expect(state.conversation.files.find((file) => file.path === ws.inputPath)).toMatchObject({ latest: true, deletable: false })
    const rewritten = JSON.parse(await readFile(ledgerPath, 'utf8')) as Record<string, any>
    expect(rewritten.schema).toBe('scidata-session-files/v2')
    expect(rewritten.selectedPath).toBeNull()
    expect(rewritten.sourceMode).toBe('latest')
  })
})

describe('0.3.26 — preset manager, cancellable confirm, per-input baseline & batch grouping', () => {
  it('renames, exports and imports presets without running Python or touching the input', async () => {
    const ws = await realConversationWorkspace('scidata-preset-0326-')
    const mock = makeMockRunner()
    const manager = new CleaningManager(conversationManagerOptions(ws, { pluginVersion: '0.3.26', runPython: mock.runner }))
    await manager.init()
    const initial = manager.getState()
    const rules = parseCleaningRules({ ...initial.defaults, fillStrategy: 'mean', outlierMethod: 'percentile', percentileLow: 2, percentileHigh: 98 }).rules!
    const saved = await manager.savePreset({ name: '区间缩尾规则', rules }, 'float-a')
    const preset = saved.presets.find((p) => p.name === '区间缩尾规则')!
    const renamed = await manager.renamePreset(preset.id, '稳健缩尾规则')
    expect(renamed.presets.find((p) => p.id === preset.id)?.name).toBe('稳健缩尾规则')
    expect(renamed.draftPresetId).toBe(preset.id)
    await expect(manager.renamePreset(preset.id, '稳健缩尾规则2')).resolves.toBeTruthy()
    await expect(manager.renamePreset(preset.id, '内置默认（与对话同源）')).rejects.toMatchObject({ code: 'PRESET_NAME_CONFLICT' })
    await expect(manager.renamePreset('builtin-default', 'x')).rejects.toMatchObject({ code: 'BUILTIN_PRESET' })
    expect(manager.getState().draft.fillStrategy).toBe('mean')

    const exported = manager.exportPresets()
    expect(exported.schema).toBe('scidata-cleaning-presets-export/v1')
    expect(exported.presets.some((p) => p.name === '稳健缩尾规则2')).toBe(true)
    expect(exported.presets.some((p) => p.builtin)).toBe(false)

    const imported = await manager.importPresets({ presets: [
      { name: '导入规则A', rules },
      { name: '稳健缩尾规则2', rules: { ...rules, madK: 2 } },
      { name: '内置默认（与对话同源）', rules },
      { name: '', rules },
      { name: '坏规则', rules: { valueColumns: [] } },
    ] })
    expect(imported.imported).toBe(1)
    expect(imported.updated).toBe(1)
    expect(imported.skipped).toBe(3)
    expect(imported.state.presets.some((p) => p.name === '导入规则A')).toBe(true)
    expect(mock.calls).toHaveLength(0)
  })

  it('cancels an in-flight confirm cleanly, leaves no partial derived run and keeps the input untouched', async () => {
    const ws = await realConversationWorkspace('scidata-cancel-0326-')
    const before = readFileSync(ws.inputPath)
    let markStarted!: () => void
    const started = new Promise<void>((resolve) => { markStarted = resolve })
    const runner: PythonRunnerImpl = (command) => new Promise((_resolve, reject) => {
      if (command.signal?.aborted) { reject(new Error('CLEANING_CANCELLED')); return }
      command.signal?.addEventListener('abort', () => reject(new Error('CLEANING_CANCELLED')), { once: true })
      markStarted()
    })
    const manager = new CleaningManager(conversationManagerOptions(ws, { pluginVersion: '0.3.26', runPython: runner }))
    await manager.init()
    const pending = manager.confirm({ rules: manager.getState().draft, clientId: 'float-cancel' })
    await started
    expect(manager.getState().running).toBe(true)
    const cancelling = await manager.cancelRun()
    expect(cancelling.cancelling).toBe(true)
    await expect(pending).rejects.toMatchObject({ code: 'CLEANING_CANCELLED' })
    const after = manager.getState()
    expect(after.running).toBe(false)
    expect(after.lastRun).toBeNull()
    expect(after.error).toBeNull()
    expect(readFileSync(ws.inputPath).equals(before)).toBe(true)
  })

  it('exposes derived batches and per-raw baseline flags in the conversation scope', async () => {
    const ws = await realConversationWorkspace('scidata-batch-0326-')
    const mock = makeMockRunner()
    const manager = new CleaningManager(conversationManagerOptions(ws, { pluginVersion: '0.3.26', runPython: mock.runner }))
    await manager.init()
    await manager.confirm({ rules: manager.getState().draft, clientId: 'float-batch' })
    const state = manager.getState()
    const conv = state.conversation!
    expect(conv.files.some((f) => f.derived)).toBe(true)
    expect(Array.isArray(conv.batches)).toBe(true)
    expect(conv.batches!.length).toBeGreaterThanOrEqual(1)
    expect(conv.batches![0]!.count).toBe(conv.files.filter((f) => f.derived).length)
    const raw = conv.files.find((f) => !f.derived)!
    expect(raw.deletable).toBe(false)
    expect(raw.baselineSaved).toBe(false)
    expect(state.baselineSuggestion?.needed).toBe(true)
    expect(state.baselineSuggestion?.afterFirstRun).toBe(true)
    expect(state.baselineSuggestion?.label).toContain('基线')
  })
})

describe('0.3.38 — workflow simplification (one-step baseline recheck, per-input isolation, clear all derived)', () => {
  function makeWorkflowRunner(mode: { validate: 'PASS' | 'FAIL' }): {
    calls: string[]
    validateArgs: string[][]
    runner: PythonRunnerImpl
  } {
    const calls: string[] = []
    const validateArgs: string[][] = []
    const baseMock = makeMockRunner()
    const runner: PythonRunnerImpl = async (command) => {
      const cmd = String(command.args[2] ?? '')
      calls.push(cmd)
      if (cmd === 'profile') {
        const outputPath = command.args[command.args.indexOf('--output') + 1]
        await writeFile(outputPath, 'contract_version: 1\nsource: sample_raw.csv\nrows: 30\ncolumns: {}\n', 'utf8')
        return { exitCode: 0, stdout: 'ok\n', stderr: '' }
      }
      if (cmd === 'validate') {
        validateArgs.push([...command.args])
        const reportPath = command.args[command.args.indexOf('--report') + 1]
        if (mode.validate === 'FAIL') {
          const report = JSON.parse(fixture('validation-demo.json')) as Record<string, any>
          report.ok = false
          report.quality = { ok: false, failures: ['value out-of-range'] }
          report.drift = { ...report.drift, status: 'FAIL', summary: { ...report.drift.summary, failed: 1, passed: 3 } }
          await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8')
          return { exitCode: 1, stdout: '', stderr: 'drift fail' }
        }
        return baseMock.runner(command)
      }
      return baseMock.runner(command)
    }
    return { calls, validateArgs, runner }
  }

  it('one-step baseline saves this input\'s baseline, re-validates read-only PASS/FAIL and never runs clean again', async () => {
    const ws = await realConversationWorkspace('scidata-0338-baseline-')
    const mode: { validate: 'PASS' | 'FAIL' } = { validate: 'PASS' }
    const workflow = makeWorkflowRunner(mode)
    const manager = new CleaningManager(conversationManagerOptions(ws, {
      pluginVersion: '0.3.38',
      runPython: workflow.runner,
    }))
    await manager.init()
    const beforeRaw = await readFile(ws.inputPath)
    const confirmed = await manager.confirm({ rules: manager.getState().draft, clientId: 'float-0338' })
    expect(workflow.calls).toEqual(['clean', 'validate'])
    expect(confirmed.run.results.gates.overall).toBe('CROSS_DATASET')
    expect(confirmed.state.baselineSuggestion?.afterFirstRun).toBe(true)
    expect(confirmed.state.baselineSuggestion?.label).toBe('设为当前数据基线并复验')
    const cleanedPath = confirmed.run.artifacts.cleaned
    const beforeCleaned = await readFile(cleanedPath)

    workflow.calls.length = 0
    workflow.validateArgs.length = 0
    const saved = await manager.rebuildBaseline()
    expect(workflow.calls).toEqual(['profile', 'validate'])
    expect(workflow.calls).not.toContain('clean')
    expect(workflow.validateArgs[0]).toContain('--baseline')
    expect(saved.recheck.status).toBe('PASS')
    expect(saved.recheck.overall).toBe('PASS')
    expect(saved.recheck.gates).toMatchObject({ schema: 'OK', quality: 'OK', drift: 'OK', overall: 'PASS' })
    expect(saved.recheck.rawUnchanged).toBe(true)
    expect(saved.recheck.runId).toBe(confirmed.run.id)
    expect(saved.state.lastRun?.id).toBe(confirmed.run.id)
    expect(saved.state.lastRun?.results.gates.overall).toBe('PASS')
    expect(saved.state.lastRunNeedsRecheck).toBe(false)
    expect(saved.state.baselineSuggestion).toBeNull()
    expect(saved.state.baseline.applicable).toBe(true)
    expect(saved.state.history).toHaveLength(1)
    expect(workflow.calls).not.toContain('clean')
    expect((await readFile(ws.inputPath)).equals(beforeRaw)).toBe(true)
    expect((await readFile(cleanedPath)).equals(beforeCleaned)).toBe(true)
    // A manual refresh or restart reloads the rechecked baseline/live snapshot (never reverts to CROSS_DATASET).
    const refreshed = await manager.refreshConfirmedLive()
    expect(refreshed?.gates).toMatchObject({ overall: 'PASS' })
    expect(refreshed?.drift).toMatchObject({ baselineApplicable: true, baselineStatus: 'applicable' })
    const reloaded = new CleaningManager(conversationManagerOptions(ws, { pluginVersion: '0.3.38', runPython: workflow.runner }))
    await reloaded.init()
    expect(reloaded.getState().lastRun?.results.gates.overall).toBe('PASS')
    expect(reloaded.getLastRunLive()?.gates).toMatchObject({ overall: 'PASS' })
    expect(reloaded.getLastRunLive()?.drift).toMatchObject({ baselineApplicable: true })

    // Same one-step action can report FAIL read-only without touching raw/derived bytes.
    mode.validate = 'FAIL'
    workflow.calls.length = 0
    const failed = await manager.rebuildBaseline()
    expect(workflow.calls).toEqual(['profile', 'validate'])
    expect(failed.recheck.status).toBe('FAIL')
    expect(failed.recheck.gates?.overall).toBe('FAIL')
    expect(failed.state.lastRun?.id).toBe(confirmed.run.id)
    expect(failed.state.lastRun?.results.gates.overall).toBe('FAIL')
    expect(failed.state.lastRunNeedsRecheck).toBe(false)
    expect((await readFile(ws.inputPath)).equals(beforeRaw)).toBe(true)
    expect((await readFile(cleanedPath)).equals(beforeCleaned)).toBe(true)
  })

  it('keeps each raw input\'s baseline isolated when switching files (never cross-dataset reuse)', async () => {
    const ws = await realConversationWorkspace('scidata-0338-multibase-', 'raw-a.csv')
    const rawBPath = join(ws.workspaceDir, 'raw-b.csv')
    const rawBText = readFileSync(join(PROJECT_ROOT, 'examples', 'sample_raw.csv'), 'utf8')
      .replace('S01,1,101.2,118', 'S01,1,102.2,118')
    await writeFile(rawBPath, rawBText, 'utf8')
    const now = Date.now()
    await utimes(rawBPath, new Date(now - 5000), new Date(now - 5000))
    const workflow = makeWorkflowRunner({ validate: 'PASS' })
    const manager = new CleaningManager(conversationManagerOptions(ws, {
      pluginVersion: '0.3.38',
      runPython: workflow.runner,
    }))
    await manager.init()
    const initial = manager.getState()
    expect(initial.input.path).toBe(ws.inputPath)
    const savedA = await manager.rebuildBaseline()
    expect(savedA.recheck.status).toBe('NO_RUN')
    expect(savedA.state.baseline.applicable).toBe(true)
    expect(savedA.state.baseline.createdAt).toBeTruthy()
    const aSha = initial.input.sha256

    const switchedB = await manager.bindSource({ kind: 'history', path: rawBPath }, 'float-0338')
    expect(switchedB.input.path).toBe(rawBPath)
    expect(switchedB.baseline.applicable).toBe(false)
    expect(switchedB.baseline.status).not.toBe('applicable')
    expect(switchedB.baselineSuggestion?.needed).toBe(true)
    const convBeforeB = switchedB.conversation!.files
    expect(convBeforeB.find((file) => file.path === ws.inputPath)?.baselineSaved).toBe(true)
    expect(convBeforeB.find((file) => file.path === rawBPath)?.baselineSaved).toBe(false)

    const savedB = await manager.rebuildBaseline()
    expect(savedB.recheck.status).toBe('NO_RUN')
    expect(savedB.state.baseline.applicable).toBe(true)
    expect(savedB.state.input.sha256).not.toBe(aSha)
    const bCreatedAt = savedB.state.baseline.createdAt

    // Switching back to raw-a must still show raw-a's own baseline (and raw-b keeps its own).
    const backA = await manager.bindSource({ kind: 'history', path: ws.inputPath }, 'float-0338')
    expect(backA.input.path).toBe(ws.inputPath)
    expect(backA.baseline.applicable).toBe(true)
    expect(backA.baseline.inputSha256).toBe(aSha)
    const convAfterBoth = backA.conversation!.files
    expect(convAfterBoth.find((file) => file.path === ws.inputPath)?.baselineSaved).toBe(true)
    expect(convAfterBoth.find((file) => file.path === rawBPath)?.baselineSaved).toBe(true)
    const switchedBAgain = await manager.bindSource({ kind: 'history', path: rawBPath }, 'float-0338')
    expect(switchedBAgain.baseline.applicable).toBe(true)
    expect(switchedBAgain.baseline.createdAt).toBe(bCreatedAt)
    expect(switchedBAgain.baseline.inputSha256).not.toBe(aSha)
  })

  it('clears all derived results/records for the current conversation while preserving raw inputs, raw baselines and server raw protection', async () => {
    const ws = await realConversationWorkspace('scidata-0338-clearall-')
    const workflow = makeWorkflowRunner({ validate: 'PASS' })
    const manager = new CleaningManager(conversationManagerOptions(ws, {
      pluginVersion: '0.3.38',
      runPython: workflow.runner,
    }))
    await manager.init()
    const beforeRaw = await readFile(ws.inputPath)
    const savedBaseline = await manager.rebuildBaseline()
    expect(savedBaseline.state.baseline.applicable).toBe(true)
    const baselineCreatedAt = savedBaseline.state.baseline.createdAt
    const confirmed = await manager.confirm({ rules: manager.getState().draft, clientId: 'float-0338' })
    const cleanedPath = confirmed.run.artifacts.cleaned
    expect(existsSync(cleanedPath)).toBe(true)
    const beforeState = manager.getState()
    expect(beforeState.conversation!.files.some((file) => file.derived)).toBe(true)

    const cleared = await manager.clearAllDerived('float-0338')
    expect(cleared.deleted.length).toBeGreaterThanOrEqual(1)
    expect(existsSync(cleanedPath)).toBe(false)
    expect(existsSync(ws.inputPath)).toBe(true)
    expect((await readFile(ws.inputPath)).equals(beforeRaw)).toBe(true)
    const after = manager.getState()
    expect(after.lastRun).toBeNull()
    expect(after.history).toHaveLength(0)
    expect(after.conversation!.files.filter((file) => file.derived)).toHaveLength(0)
    expect(after.conversation!.files.some((file) => file.path === ws.inputPath && !file.derived)).toBe(true)
    expect(after.baseline.applicable).toBe(true)
    expect(after.baseline.createdAt).toBe(baselineCreatedAt)
    expect(after.conversation!.files.find((file) => file.path === ws.inputPath)?.baselineSaved).toBe(true)
    expect(after.source.kind).toBe('auto')
    // Server-side raw-input protection is unchanged.
    await expect(manager.deleteDerivedResults([ws.inputPath], 'float-0338')).rejects.toMatchObject({ code: 'RAW_INPUT_PROTECTED' })
    const clearedAgain = await manager.clearAllDerived('float-0338')
    expect(clearedAgain.deleted).toHaveLength(0)
    expect((await readFile(ws.inputPath)).equals(beforeRaw)).toBe(true)
  })

  it('keeps default cost/id columns through an empty boot before a workspace binds (heals old empty drafts)', async () => {
    const root = await tempDir('scidata-0338-emptyboot-')
    const workspaceDir = join(root, 'workspace')
    const stateDir = join(root, 'state')
    await mkdir(workspaceDir, { recursive: true })
    await mkdir(stateDir, { recursive: true })
    const mock = makeMockRunner()
    const manager = new CleaningManager({
      stateDir, projectRoot: PROJECT_ROOT, workspaceDir, sessionId: 'session-empty-0338', sessionCreatedAt: Date.now(),
      auditDir: QUALITY_DIR, pluginVersion: '0.3.38', pythonPath: 'mock-python', runPython: mock.runner,
    })
    await manager.init()
    const empty = manager.getState()
    expect(empty.input.exists).toBe(false)
    expect(empty.draft.costColumn).toBe('cost_ms')
    expect(empty.draft.idColumns).toEqual(['sim_id', 'step'])
    expect(empty.draft.valueColumns).toEqual(['value'])
    const rawPath = join(workspaceDir, 'raw.csv')
    await writeFile(rawPath, readFileSync(join(PROJECT_ROOT, 'examples', 'sample_raw.csv')), 'utf8')
    const now = Date.now()
    await utimes(rawPath, new Date(now), new Date(now))
    await manager.rescanAutoSource()
    const bound = manager.getState()
    expect(bound.input.path).toBe(rawPath)
    expect(bound.rowCount).toBe(30)
    expect(bound.draft.costColumn).toBe('cost_ms')
    expect(bound.draft.idColumns).toEqual(['sim_id', 'step'])
    expect(bound.draft.fillStrategy).toBe('median')
    expect(bound.draftPresetId).toBe('builtin-default')
  })

  it('HTTP routes: one-step /api/cleaning/baseline updates gate snapshot read-only and /api/cleaning/derived/clear keeps raw protected', async () => {
    const ws = await realConversationWorkspace('scidata-0338-http-')
    const workflow = makeWorkflowRunner({ validate: 'PASS' })
    const server = await createFloatingServer({
      stateDir: ws.stateDir,
      workspaceDir: ws.workspaceDir,
      sessionId: ws.sessionId,
      sessionCreatedAt: ws.sessionCreatedAt,
      auditDir: QUALITY_DIR,
      projectRoot: PROJECT_ROOT,
      embedded: REAL_DATA,
      assets: { js: '', css: '' },
      version: '0.3.38',
      pythonPath: 'mock-python',
      runPython: workflow.runner,
    })
    try {
      const beforeRaw = await readFile(ws.inputPath)
      const state0 = await (await fetch(`${server.url}api/cleaning/state`)).json() as Record<string, any>
      const confirmed = await (await fetch(`${server.url}api/cleaning/confirm`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ rules: state0.draft, clientId: 'float-http-0338' }),
      })).json() as Record<string, any>
      expect(confirmed.ok).toBe(true)
      expect(confirmed.run.results.gates.overall).toBe('CROSS_DATASET')
      expect(workflow.calls).toEqual(['clean', 'validate'])
      const snap0 = await (await fetch(`${server.url}api/snapshot`)).json() as Record<string, any>
      expect(snap0.live.drift).toMatchObject({ baselineApplicable: false, needsRebuild: true })
      expect(snap0.live.gates.overall).toBe('CROSS_DATASET')
      const cleanedPath = String(confirmed.run.artifacts.cleaned ?? '')
      const beforeCleaned = await readFile(cleanedPath)

      workflow.calls.length = 0
      const saved = await (await fetch(`${server.url}api/cleaning/baseline`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ clientId: 'float-http-0338', recheck: true }),
      })).json() as Record<string, any>
      expect(saved.ok).toBe(true)
      expect(workflow.calls).toEqual(['profile', 'validate'])
      expect(workflow.calls).not.toContain('clean')
      expect(saved.recheck).toMatchObject({ status: 'PASS', overall: 'PASS', rawUnchanged: true, runId: confirmed.run.id })
      expect(saved.state.lastRun.id).toBe(confirmed.run.id)
      expect(saved.state.lastRun.results.gates.overall).toBe('PASS')
      expect(saved.baseline).toMatchObject({ applicable: true, managed: true })
      const snap1 = await (await fetch(`${server.url}api/snapshot`)).json() as Record<string, any>
      expect(snap1.live.gates.overall).toBe('PASS')
      expect(snap1.live.drift).toMatchObject({ baselineApplicable: true, needsRebuild: false })
      expect((await readFile(ws.inputPath)).equals(beforeRaw)).toBe(true)
      expect((await readFile(cleanedPath)).equals(beforeCleaned)).toBe(true)

      // Raw input cannot be deleted through the delete route.
      const rejectRaw = await fetch(`${server.url}api/cleaning/derived/delete`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ paths: [ws.inputPath], clientId: 'float-http-0338' }),
      })
      expect(rejectRaw.status).toBe(403)
      const rejectBody = await rejectRaw.json() as Record<string, any>
      expect(rejectBody.code).toBe('RAW_INPUT_PROTECTED')

      const clearedRes = await fetch(`${server.url}api/cleaning/derived/clear`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ clientId: 'float-http-0338' }),
      })
      expect(clearedRes.status).toBe(200)
      const cleared = await clearedRes.json() as Record<string, any>
      expect(cleared.ok).toBe(true)
      expect(cleared.deleted.length).toBeGreaterThanOrEqual(1)
      expect(existsSync(cleanedPath)).toBe(false)
      expect(existsSync(ws.inputPath)).toBe(true)
      expect((await readFile(ws.inputPath)).equals(beforeRaw)).toBe(true)
      expect(cleared.state.lastRun).toBeNull()
      expect(cleared.state.history).toHaveLength(0)
      expect(cleared.state.conversation.files.some((file: any) => file.derived)).toBe(false)
      expect(cleared.state.baseline.applicable).toBe(true)
      const snap2 = await (await fetch(`${server.url}api/snapshot`)).json() as Record<string, any>
      expect(snap2.live.rows).toBe(30)
      expect(snap2.live.input.path).toBe(ws.inputPath)
    } finally {
      await server.close()
    }
  })
})
