import { readFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { CommandDefinition } from '@deepseek-ai/dsh-commands'
import { describe, expect, it, vi } from 'vitest'
import { apply } from '../src/index.ts'
import {
  AUDIT_CARD_SCHEMA,
  AUDIT_DIR_ENV,
  AUDIT_FILES,
  AUDIT_SCHEMA,
  ECOSYSTEM_API_SCHEMA,
  PLUGIN_VERSION,
  PYTHON_CORE_VERSION,
  buildAuditCard,
  createAuditCommand,
  createScidataBundle,
  createScidataEcosystemService,
  formatAuditCardMarkdown,
  loadAuditSnapshot,
  type AuditCard,
  type AuditSnapshot,
} from '../src/plugin.ts'
import type { PythonRunRequest, PythonRunResult } from '../src/runtime/pythonRunner.ts'

const HERE = dirname(fileURLToPath(import.meta.url))
// tests/ -> dsh-plugin -> repo
const REPO_DIR = resolve(HERE, '..', '..')
const QUALITY_DIR = join(REPO_DIR, 'bench', 'quality')

async function readJson(name: string): Promise<Record<string, unknown>> {
  return JSON.parse(await readFile(join(QUALITY_DIR, name), 'utf8')) as Record<string, unknown>
}

type CommandHandler = CommandDefinition['handler']
function invoke(command: CommandDefinition, rawInput: string) {
  return command.handler({ rawInput, sessionId: 's', commandId: 'c' } as unknown as Parameters<CommandHandler>[0])
}

class FakeRunner {
  readonly calls: PythonRunRequest[] = []
  disposed = 0
  async run(request: PythonRunRequest): Promise<PythonRunResult> {
    this.calls.push(request)
    return {
      exitCode: 0,
      signal: null,
      stdout: '',
      stderr: '',
      timedOut: false,
      spawnError: undefined,
    } as unknown as PythonRunResult
  }
  dispose(): void {
    this.disposed += 1
  }
}

describe('ecosystem audit card (scidata-audit-card/v1)', () => {
  it('builds a structured readonly card from real audit artifacts', async () => {
    const snapshot = await loadAuditSnapshot({ dir: QUALITY_DIR, checkedAt: '2027-01-02T00:00:00.000Z' })
    const card = buildAuditCard(snapshot)
    expect(card.schema).toBe(AUDIT_CARD_SCHEMA)
    expect(card.readonly).toBe(true)
    expect(card.available).toBe(true)
    expect(card.checkedAt).toBe('2027-01-02T00:00:00.000Z')
    expect(card.title).toBe('SciData 只读审计')
    expect(card.badges.find(item => item.key === 'overall')?.value).toBe('PASS')
    expect(card.badges.find(item => item.key === 'readonly')?.value).toBe('READONLY')
    expect(card.metrics.find(item => item.key === 'rows')?.value).toBe(30)
    expect(card.metrics.find(item => item.key === 'filled')?.value).toBe(1)
    expect(card.metrics.find(item => item.key === 'clipped')?.value).toBe(1)
    expect(card.sections.gates).toEqual({ schema: 'OK', quality: 'OK', drift: 'OK', overall: 'PASS' })
    expect(card.sections.source).toMatchObject({ name: 'sample_raw.csv', bytes: 491 })
    expect(card.sections.evidence.fingerprint).toMatch(/^sha256:[0-9a-f]{64}$/)
    expect(card.sections.versions.pythonCore).toBe(PYTHON_CORE_VERSION)
    expect(card.sections.versions.plugin).toBe(PLUGIN_VERSION)
    expect(card.markdown).toContain('### SciData 只读审计')
    expect(card.markdown).toContain('schema=OK')
    expect(card.markdown).toContain('只读审计')
    expect(formatAuditCardMarkdown(card)).toBe(card.markdown)
    expect(card.snapshot).toMatchObject({ schema: AUDIT_SCHEMA, readonly: true, rows: 30 })
    // JSON-serializable for other plugins / report generators.
    const roundtrip = JSON.parse(JSON.stringify(card)) as AuditCard
    expect(roundtrip.schema).toBe(AUDIT_CARD_SCHEMA)
    expect(roundtrip.markdown).toBe(card.markdown)
  })

  it('stays honest for unavailable artifacts and does not mutate the snapshot', () => {
    const snapshot = {
      schema: AUDIT_SCHEMA,
      readonly: true,
      available: false,
      rows: 0,
      gates: { schema: 'UNKNOWN', quality: 'UNKNOWN', drift: 'UNKNOWN', overall: 'UNKNOWN' },
    } as unknown as AuditSnapshot
    const before = JSON.stringify(snapshot)
    const card = buildAuditCard(snapshot)
    expect(JSON.stringify(snapshot)).toBe(before)
    expect(card.available).toBe(false)
    expect(card.subtitle).toContain('暂无')
    expect(card.badges.find(item => item.key === 'overall')?.value).toBe('UNKNOWN')
    expect(card.markdown).toContain('UNKNOWN')
  })
})

describe('scidata-audit card command mode', () => {
  it('returns the structured card JSON without changing snapshot/text modes', async () => {
    const command = createAuditCommand({ dir: QUALITY_DIR, checkedAt: '2027-01-02T01:02:03.000Z' })
    const cardResult = await invoke(command, 'card')
    expect(cardResult.kind).toBe('success')
    const card = JSON.parse(cardResult.kind === 'success' ? cardResult.text ?? '{}' : '{}') as AuditCard
    expect(card.schema).toBe(AUDIT_CARD_SCHEMA)
    expect(card.readonly).toBe(true)
    expect(card.available).toBe(true)
    expect(card.checkedAt).toBe('2027-01-02T01:02:03.000Z')
    expect(card.sections.gates.overall).toBe('PASS')

    const snapshotResult = await invoke(command, 'snapshot')
    expect(snapshotResult.kind).toBe('success')
    if (snapshotResult.kind === 'success') {
      const parsed = JSON.parse(snapshotResult.text ?? '{}') as AuditSnapshot
      expect(parsed.schema).toBe(AUDIT_SCHEMA)
      expect(parsed.checkedAt).toBe('2027-01-02T01:02:03.000Z')
    }
    const textResult = await invoke(command, 'text')
    expect(textResult.kind).toBe('success')
    if (textResult.kind === 'success') {
      const text = textResult.text ?? ''
      expect(text).toContain('[audit] schema=scidata-audit/v1')
      expect(text.startsWith('{')).toBe(false)
    }
    const bad = await invoke(command, 'nope')
    expect(bad.kind).toBe('error')
    if (bad.kind === 'error') expect(bad.text).toContain('snapshot | text | card')
  })
})

describe('Scidata ecosystem service', () => {
  it('exposes a frozen structured service for audit and tool execution reuse', async () => {
    const runner = new FakeRunner()
    const bundle = createScidataBundle({
      projectRoot: REPO_DIR,
      runner: runner as unknown as import('../src/runtime/pythonRunner.ts').PythonRunner,
    })
    try {
      // Existing four tools remain unchanged (three scidata + one feedback).
      expect(bundle.tools.map(tool => tool.name)).toEqual([
        'scidata_demo',
        'scidata_run',
        'scidata_validate',
        'scidata_feedback',
      ])
      expect(bundle.ecosystem).toBe(bundle.api)
      expect(bundle.ecosystem.schema).toBe(ECOSYSTEM_API_SCHEMA)
      expect(bundle.ecosystem.readonly).toBe(true)
      expect(bundle.ecosystem.pluginVersion).toBe('0.3.40')
      expect(bundle.ecosystem.pythonCoreVersion).toBe('1.1.0')
      expect(Object.isFrozen(bundle.ecosystem)).toBe(true)

      const snapshot = await bundle.ecosystem.auditSnapshot({ dir: QUALITY_DIR })
      expect(snapshot.schema).toBe(AUDIT_SCHEMA)
      const card = await bundle.ecosystem.auditCard({ dir: QUALITY_DIR })
      expect(card.schema).toBe(AUDIT_CARD_SCHEMA)
      expect(card.readonly).toBe(true)
      const fromSnapshot = bundle.ecosystem.auditCardFromSnapshot(snapshot)
      expect(fromSnapshot.sections.gates.overall).toBe((snapshot.gates as Record<string, string>).overall)
      expect(bundle.ecosystem.formatAuditCardMarkdown(card)).toBe(card.markdown)
      expect(bundle.ecosystem.formatAuditText(snapshot)).toContain('[audit] schema=scidata-audit/v1')

      // Tool execution wrappers share the exact CLI adapters / structured output shape.
      const outcome = await bundle.ecosystem.validate(
        { configPath: 'configs/demo.yaml' },
        { signal: new AbortController().signal, workspaceDir: REPO_DIR },
      )
      expect(outcome.ok).toBe(true)
      expect(outcome.summary).toMatchObject({ kind: 'validate', mode: 'cli', valid: true })
      expect(runner.calls).toHaveLength(1)
      expect(runner.calls[0]?.args).toEqual([
        '-m', 'scidata_pipeline', 'validate', '--config', join(REPO_DIR, 'configs', 'demo.yaml'),
      ])
    } finally {
      bundle.dispose()
    }
    expect(runner.disposed).toBe(1)
  })

  it('creates the service directly with projectRoot/env fallbacks', async () => {
    const runner = new FakeRunner()
    // Create a real cli adapter through the public SciDataCli export is covered elsewhere;
    // here we assert option merging uses the injected projectRoot and env for audit loads.
    const { SciDataCli } = await import('../src/plugin.ts')
    const cli = new SciDataCli({
      runner: runner as unknown as import('../src/runtime/pythonRunner.ts').PythonRunner,
      projectRoot: REPO_DIR,
      pythonPath: 'python',
      timeoutMs: 5000,
      env: { [AUDIT_DIR_ENV]: QUALITY_DIR } as NodeJS.ProcessEnv,
    })
    const service = createScidataEcosystemService({
      cli,
      projectRoot: REPO_DIR,
      env: { [AUDIT_DIR_ENV]: QUALITY_DIR } as NodeJS.ProcessEnv,
    })
    const snapshot = await service.auditSnapshot()
    expect(snapshot.available).toBe(true)
    expect(snapshot.dir).toBe(QUALITY_DIR)
    const card = await service.auditCard()
    expect(card.sections.source.name).toBe('sample_raw.csv')
    expect(card.sections.gates.overall).toBe('PASS')
  })
})

describe('Cordis service exposure (ctx.provide scidata)', () => {
  it('provides the ecosystem service while keeping registrations intact', async () => {
    const provided: Array<{ name: string; value: unknown }> = []
    const registeredTools: string[] = []
    const disposers: Array<() => unknown> = []
    const provideDisposer = vi.fn()
    const ctx = {
      tools: {
        register(tool: { name: string }) {
          registeredTools.push(tool.name)
          return () => {}
        },
      },
      commands: {
        register() {
          return () => {}
        },
      },
      effect(fn: () => unknown) {
        const result = fn()
        if (typeof result === 'function') disposers.push(result as () => unknown)
        return result
      },
      inject(_deps: string[], callback: (scope: unknown) => void) {
        callback(ctx)
      },
      provide(name: string, value: unknown) {
        provided.push({ name, value })
        return provideDisposer
      },
    }
    apply(ctx as unknown as import('@deepseek-ai/cordis').Context, { projectRoot: REPO_DIR })
    expect(provided).toHaveLength(1)
    expect(provided[0]?.name).toBe('scidata')
    const service = provided[0]?.value as { schema: string; readonly: boolean }
    expect(service.schema).toBe(ECOSYSTEM_API_SCHEMA)
    expect(service.readonly).toBe(true)
    // Four tools only: scidata_demo, scidata_run, scidata_validate, scidata_feedback.
    expect(registeredTools).toEqual(['scidata_demo', 'scidata_run', 'scidata_validate', 'scidata_feedback'])
    expect(disposers.length).toBeGreaterThan(0)
    // Running disposers releases the provided service.
    for (const disposer of disposers) await disposer()
    expect(provideDisposer).toHaveBeenCalledTimes(1)
  })
})

// Keep the artifact names imported in this file in sync with audit.ts fixtures.
void AUDIT_FILES
