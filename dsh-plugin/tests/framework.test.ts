import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { CommandDefinition } from '@deepseek-ai/dsh-commands'
import {
  validateJsonSchemaValue,
  valueSchemaSpecToJsonSchema,
  type ToolDefinition,
  type ToolRunContext,
} from '@deepseek-ai/dsh-tools'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  FeedbackError,
  FeedbackService,
  Registry,
  SciDataCli,
  createPluginRuntime,
  createScidataBundle,
  createScidataRuntime,
  defineConfigSection,
  defineFeature,
  feedbackOutputSchema,
  parseScidataPluginConfig,
  type FeedbackChannelAdapter,
  type FeedbackChannelContext,
  type FeedbackReceipt,
  type FeedbackSubmission,
  type ScidataPluginOptions,
} from '../src/index.ts'
import type { PythonRunner, PythonRunRequest, PythonRunResult } from '../src/runtime/pythonRunner.ts'

type Handler = (request: PythonRunRequest) => PythonRunResult | Promise<PythonRunResult>

/** Queue of one-shot handlers with a final handler that is reused for later calls. */
class FakeRunner {
  readonly calls: PythonRunRequest[] = []
  disposed = 0
  private readonly queue: Handler[]
  private readonly fallback: Handler | undefined

  constructor(...handlers: Handler[]) {
    this.queue = handlers.slice(0, Math.max(0, handlers.length - 1))
    this.fallback = handlers[handlers.length - 1]
  }

  async run(request: PythonRunRequest): Promise<PythonRunResult> {
    this.calls.push(request)
    const handler = this.queue.shift() ?? this.fallback
    if (!handler) throw new Error(`unexpected runner call #${this.calls.length}: ${request.args.join(' ')}`)
    return await handler(request)
  }

  dispose(): void {
    this.disposed += 1
  }
}

function result(overrides: Partial<PythonRunResult> = {}): PythonRunResult {
  return { exitCode: 0, signal: null, stdout: '', stderr: '', timedOut: false, ...overrides }
}

function invalidChoice(command: string): PythonRunResult {
  return result({
    exitCode: 2,
    stderr: `usage: scidata_pipeline [-h] {demo,clean,summarize,validate,report,benchmark,version} ...\nscidata_pipeline: error: argument command: invalid choice: '${command}' (choose from 'demo', 'clean', 'summarize', 'validate', 'report', 'benchmark', 'version')\n`,
  })
}

function errno(code: string, message: string): NodeJS.ErrnoException {
  return Object.assign(new Error(message), { code })
}

function savedLine(cleaned: string, summary: string): string {
  return `[4/4] 结果已保存: ${cleaned} | ${summary}\n`
}

function fakeTool(name: string): ToolDefinition {
  return { name } as unknown as ToolDefinition
}

function fakeCommand(name: string): CommandDefinition {
  return { name } as unknown as CommandDefinition
}

const signal = (): AbortSignal => new AbortController().signal
const outputJsonSchema = valueSchemaSpecToJsonSchema(feedbackOutputSchema)

describe('Registry', () => {
  it('registers, requires, lists and disposes entries idempotently', () => {
    const registry = new Registry<number>('tool')
    const disposeA = registry.register('a', 1)
    expect(registry.ids()).toEqual(['a'])
    expect(registry.require('a')).toBe(1)
    expect(registry.size).toBe(1)
    const disposeB = registry.register('b', 2)
    expect(registry.entries()).toEqual([['a', 1], ['b', 2]])
    disposeA()
    disposeA()
    expect(registry.has('a')).toBe(false)
    expect(registry.ids()).toEqual(['b'])
    expect(registry.list()).toEqual([2])
    disposeB()
    expect(registry.size).toBe(0)
    expect(() => registry.require('a')).toThrow(/tool "a" is not registered/)
  })

  it('rejects blank and duplicate ids without changing state', () => {
    const registry = new Registry<string>('service')
    registry.register('x', 'one')
    expect(() => registry.register('x', 'two')).toThrow(/service "x" is already registered/)
    expect(() => registry.register('   ', 'two')).toThrow(RangeError)
    expect(registry.get('x')).toBe('one')
    expect(registry.size).toBe(1)
  })

  it('registerAll is atomic on duplicate ids and its disposer removes everything', () => {
    const registry = new Registry<number>('command')
    registry.register('a', 1)
    expect(() => registry.registerAll([['b', 2], ['a', 3], ['c', 4]])).toThrow(/command "a" is already registered/)
    expect(registry.ids()).toEqual(['a'])
    const disposeAll = registry.registerAll([['x', 7], ['y', 8]])
    expect(registry.ids()).toEqual(['a', 'x', 'y'])
    disposeAll()
    disposeAll()
    expect(registry.ids()).toEqual(['a'])
    registry.clear()
    expect(registry.size).toBe(0)
  })
})

describe('createPluginRuntime', () => {
  const alphaSection = defineConfigSection<{ alpha?: string }>({
    keys: ['alpha'],
    parse(source) {
      const raw = source.alpha
      if (raw === undefined) return { ok: true, value: {} }
      return typeof raw === 'string' ? { ok: true, value: { alpha: raw } } : { ok: false, issues: ['alpha must be a string'] }
    },
  })
  const betaSection = defineConfigSection<{ beta?: number }>({
    keys: ['beta'],
    parse(source) {
      const raw = source.beta
      if (raw === undefined) return { ok: true, value: {} }
      return typeof raw === 'number' ? { ok: true, value: { beta: raw } } : { ok: false, issues: ['beta must be a number'] }
    },
  })
  const alphaFeature = defineFeature<Record<string, never>, { alpha?: string }>({ id: 'alpha', config: alphaSection, setup: () => ({}) })
  const betaFeature = defineFeature<Record<string, never>, { beta?: number }>({ id: 'beta', config: betaSection, setup: () => ({}) })

  it('rejects duplicate or blank feature ids and shared config keys eagerly', () => {
    expect(() => createPluginRuntime({ id: 'p', features: [alphaFeature, alphaFeature] })).toThrow(/duplicate plugin feature "alpha"/)
    expect(() => createPluginRuntime({ id: 'p', features: [defineFeature({ id: ' ', setup() {} })] })).toThrow(/feature id must be a non-empty string/)
    const otherAlpha = defineFeature<Record<string, never>, { alpha?: string }>({ id: 'other', config: alphaSection, setup: () => ({}) })
    expect(() => createPluginRuntime({ id: 'p', features: [alphaFeature, otherAlpha] })).toThrow(/config key "alpha" is claimed by more than one feature/)
  })

  it('parses config across sections, rejects unknown keys and reports every issue', () => {
    const runtime = createPluginRuntime<Record<string, never>>({ id: 'p', features: [alphaFeature, betaFeature] })
    expect(runtime.featureIds).toEqual(['alpha', 'beta'])
    expect(runtime.configKeys).toEqual(['alpha', 'beta'])
    expect(runtime.parseConfig(undefined)).toEqual({ ok: true, value: {} })
    expect(runtime.parseConfig({ alpha: 'x', beta: 2 })).toEqual({ ok: true, value: { alpha: 'x', beta: 2 } })
    expect(runtime.parseConfig({ alpha: 'x' })).toEqual({ ok: true, value: { alpha: 'x' } })
    expect(runtime.parseConfig('nope')).toEqual({ ok: false, issues: ['config must be an object with alpha, or beta'] })
    const bad = runtime.parseConfig({ alpha: 1, beta: 'x', gamma: true })
    expect(bad.ok).toBe(false)
    if (!bad.ok) {
      expect(bad.issues).toContain('unknown config key "gamma" (allowed: alpha, beta)')
      expect(bad.issues).toContain('alpha must be a string')
      expect(bad.issues).toContain('beta must be a number')
    }
  })

  it('runs features in order, shares services and disposes in reverse order', () => {
    const events: string[] = []
    const first = defineFeature<{ flag?: string }, { alpha?: string }>({
      id: 'first',
      config: alphaSection,
      setup({ config, service, options }) {
        events.push(`first:${config.alpha ?? ''}:${options.flag ?? ''}`)
        expect(service('nothing')).toBeUndefined()
        return {
          tools: [fakeTool('first_tool')],
          services: { first: { ok: 1 } },
          disposers: [() => events.push('dispose:first')],
        }
      },
    })
    const second = defineFeature<{ flag?: string }, { beta?: number }>({
      id: 'second',
      config: betaSection,
      setup({ config, service }) {
        events.push(`second:${config.beta ?? ''}:${(service('first') as { ok: number } | undefined)?.ok}`)
        return {
          tools: [fakeTool('second_tool')],
          commands: [fakeCommand('second_cmd')],
          disposers: [() => events.push('dispose:second')],
        }
      },
    })
    const runtime = createPluginRuntime<{ flag?: string }>({ id: 'p', features: [first, second] })
    const plugin = runtime.create({ alpha: 'a', beta: 7 }, { flag: 'f' })
    expect(events).toEqual(['first:a:f', 'second:7:1'])
    expect(plugin.features).toEqual(['first', 'second'])
    expect(plugin.tools.map(tool => tool.name)).toEqual(['first_tool', 'second_tool'])
    expect(plugin.commands.map(command => command.name)).toEqual(['second_cmd'])
    expect(plugin.services.require('first')).toEqual({ ok: 1 })
    plugin.dispose()
    expect(events).toEqual(['first:a:f', 'second:7:1', 'dispose:second', 'dispose:first'])
    expect(plugin.services.size).toBe(0)
    expect(plugin.services.has('first')).toBe(false)
    plugin.dispose()
    expect(events.filter(event => event.startsWith('dispose'))).toEqual(['dispose:second', 'dispose:first'])
  })

  it('rejects invalid config and duplicate contribution ids at create time', () => {
    const runtime = createPluginRuntime<Record<string, never>>({ id: 'p', features: [alphaFeature] })
    expect(() => runtime.create({ alpha: 5 }, {})).toThrow(/invalid config: alpha must be a string/)
    const clashA = defineFeature<Record<string, never>>({ id: 'a', setup: () => ({ tools: [fakeTool('dup')] }) })
    const clashB = defineFeature<Record<string, never>>({ id: 'b', setup: () => ({ tools: [fakeTool('dup')] }) })
    expect(() => createPluginRuntime({ id: 'p', features: [clashA, clashB] }).create({}, {})).toThrow(/tool "dup" is already registered/)
    const serviceClashA = defineFeature<Record<string, never>>({ id: 'a', setup: () => ({ services: { shared: 1 } }) })
    const serviceClashB = defineFeature<Record<string, never>>({ id: 'b', setup: () => ({ services: { shared: 2 } }) })
    expect(() => createPluginRuntime({ id: 'p', features: [serviceClashA, serviceClashB] }).create({}, {})).toThrow(/service "shared" is already registered/)
  })
})

describe('scidata plugin runtime', () => {
  let baseDir: string
  let root: string

  const baseOptions = (runner: FakeRunner): ScidataPluginOptions => ({
    env: {},
    runner: runner as unknown as PythonRunner,
  })

  beforeEach(async () => {
    baseDir = await mkdtemp(join(tmpdir(), 'scidata-framework-'))
    root = join(baseDir, 'repo')
    await mkdir(join(root, 'configs'), { recursive: true })
    await mkdir(join(root, 'src'), { recursive: true })
    await writeFile(join(root, 'configs', 'demo.yaml'), 'input: samples/sample_raw.csv\n')
    await writeFile(join(root, 'src', 'run_batch.py'), '# legacy entry used only for fallbacks\n')
  })

  afterEach(async () => {
    await rm(baseDir, { recursive: true, force: true })
  })

  it('composes scidata + feedback features and lets extra features add config keys, tools, commands and services', () => {
    const runner = new FakeRunner()
    const disposed = vi.fn()
    const seen: Record<string, unknown> = {}
    let extraConfig: unknown
    const extraFeature = defineFeature<ScidataPluginOptions, { extra?: boolean }>({
      id: 'extra',
      config: defineConfigSection<{ extra?: boolean }>({
        keys: ['extra'],
        parse: source => source.extra === undefined
          ? { ok: true, value: {} }
          : typeof source.extra === 'boolean'
            ? { ok: true, value: { extra: source.extra } }
            : { ok: false, issues: ['extra must be a boolean'] },
      }),
      setup({ config, service }) {
        extraConfig = config
        seen.cli = service('cli')
        seen.runner = service('runner')
        seen.feedback = service('feedback')
        return {
          tools: [fakeTool('scidata_extra')],
          commands: [fakeCommand('scidata-extra')],
          disposers: [disposed],
        }
      },
    })
    const runtimeOptions: ScidataPluginOptions = { ...baseOptions(runner), features: [extraFeature] }
    const runtime = createScidataRuntime(runtimeOptions)
    expect(runtime.featureIds).toEqual(['scidata', 'feedback', 'extra'])
    expect(runtime.configKeys).toEqual(['projectRoot', 'pythonPath', 'timeoutMs', 'maxOutputBytes', 'feedback', 'extra'])
    const parsed = runtime.parseConfig({ projectRoot: root, extra: true })
    expect(parsed).toEqual({ ok: true, value: { projectRoot: root, extra: true } })
    expect(runtime.parseConfig({ extra: 'yes' })).toEqual({ ok: false, issues: ['extra must be a boolean'] })

    const plugin = runtime.create(parsed.ok ? parsed.value : {}, runtimeOptions)
    expect(plugin.features).toEqual(['scidata', 'feedback', 'extra'])
    expect(plugin.tools.map(tool => tool.name)).toEqual(['scidata_demo', 'scidata_run', 'scidata_validate', 'scidata_feedback', 'scidata_extra'])
    expect(plugin.commands.map(command => command.name)).toEqual(['scidata-audit', 'scidata-floating', 'scidata-feedback', 'scidata-extra'])
    expect(extraConfig).toEqual({ extra: true })
    expect(seen.runner).toBe(runner)
    expect(seen.cli).toBeInstanceOf(SciDataCli)
    expect(seen.feedback).toBeInstanceOf(FeedbackService)
    plugin.dispose()
    expect(disposed).toHaveBeenCalledTimes(1)
    expect(runner.disposed).toBe(1)
  })

  it('keeps the default plugin config contract unchanged', () => {
    expect(parseScidataPluginConfig(undefined)).toEqual({ ok: true, value: {} })
    expect(parseScidataPluginConfig({ projectRoot: ' /repo ', feedback: { channel: 'local' } })).toEqual({
      ok: true,
      value: { projectRoot: '/repo', feedback: { channel: 'local' } },
    })
    expect(parseScidataPluginConfig('bad')).toEqual({
      ok: false,
      issues: ['config must be an object with projectRoot, pythonPath, timeoutMs, maxOutputBytes, or feedback'],
    })
    const typo = parseScidataPluginConfig({ typo: 1 })
    expect(typo.ok).toBe(false)
    if (!typo.ok) expect(typo.issues[0]).toBe('unknown config key "typo" (allowed: projectRoot, pythonPath, timeoutMs, maxOutputBytes, feedback)')
  })

  describe('SciDataCli capability cache', () => {
    function makeCli(runner: FakeRunner): SciDataCli {
      return new SciDataCli({
        runner: runner as unknown as PythonRunner,
        projectRoot: root,
        pythonPath: 'python',
        timeoutMs: 5000,
        env: {},
      })
    }

    it('remembers that run is unavailable and goes straight to clean afterwards', async () => {
      const runner = new FakeRunner(
        () => invalidChoice('run'),
        () => result({ stdout: savedLine('out/cleaned.csv', 'out/summary.json') }),
      )
      const cli = makeCli(runner)
      const first = await cli.run({ configPath: 'configs/demo.yaml' }, signal())
      expect(first.run.exitCode).toBe(0)
      expect(runner.calls).toHaveLength(2)
      expect(runner.calls[0]?.args.slice(0, 4)).toEqual(['-m', 'scidata_pipeline', 'run', '--config'])
      expect(runner.calls[1]?.args.slice(0, 4)).toEqual(['-m', 'scidata_pipeline', 'clean', '--config'])
      expect(cli.capabilities).toMatchObject({ run: 'unsupported', clean: 'supported', package: 'supported' })

      const second = await cli.run({ configPath: 'configs/demo.yaml' }, signal())
      expect(second.run.exitCode).toBe(0)
      expect(runner.calls).toHaveLength(3)
      expect(runner.calls[2]?.args.slice(0, 4)).toEqual(['-m', 'scidata_pipeline', 'clean', '--config'])
      await first.cleanup()
      await second.cleanup()
    })

    it('caches the legacy fallback after a missing package but never caches spawn errors', async () => {
      const missing = (): PythonRunResult => result({ exitCode: 1, stderr: "python.exe: No module named scidata_pipeline\r\n" })
      const runner = new FakeRunner(missing, () => result({ stdout: savedLine('examples/cleaned.csv', 'examples/summary.json') }))
      const cli = makeCli(runner)
      const first = await cli.run({ configPath: 'configs/demo.yaml' }, signal())
      expect(first.run.stdout).toContain('结果已保存')
      expect(runner.calls).toHaveLength(2)
      expect(runner.calls[1]?.args[0]).toMatch(/run_batch\.py$/)
      expect(cli.capabilities).toMatchObject({ package: 'unsupported', run: 'unknown', clean: 'unknown' })
      const second = await cli.run({ configPath: 'configs/demo.yaml' }, signal())
      expect(second.run.exitCode).toBe(0)
      expect(runner.calls).toHaveLength(3)
      expect(runner.calls[2]?.args[0]).toMatch(/run_batch\.py$/)

      const transient = new FakeRunner(() => result({ exitCode: null, spawnError: errno('ENOENT', 'spawn python ENOENT') }))
      const flaky = makeCli(transient)
      const failed = await flaky.run({ configPath: 'configs/demo.yaml' }, signal())
      expect(failed.run.spawnError?.code).toBe('ENOENT')
      expect(flaky.capabilities).toEqual({ package: 'unknown', demo: 'unknown', run: 'unknown', clean: 'unknown', validate: 'unknown' })
      await flaky.run({ configPath: 'configs/demo.yaml' }, signal())
      expect(transient.calls).toHaveLength(2)
      expect(transient.calls[1]?.args[2]).toBe('run')
    })

    it('caches an unsupported validate subcommand and reuses its stderr for the fallback', async () => {
      const runner = new FakeRunner(() => invalidChoice('validate'))
      const cli = makeCli(runner)
      const first = await cli.validate({ configPath: 'configs/demo.yaml' }, signal())
      expect(first.kind).toBe('fallback')
      if (first.kind === 'fallback') expect(first.stderr).toContain("invalid choice: 'validate'")
      const second = await cli.validate({ configPath: 'configs/demo.yaml' }, signal())
      expect(second.kind).toBe('fallback')
      if (second.kind === 'fallback') expect(second.stderr).toContain("invalid choice: 'validate'")
      expect(runner.calls).toHaveLength(1)
      expect(cli.capabilities.validate).toBe('unsupported')
    })

    it('caches an unsupported demo subcommand and skips the native probe next time', async () => {
      const runner = new FakeRunner(() => invalidChoice('demo'), () => result({ stdout: 'legacy demo' }))
      const cli = makeCli(runner)
      const first = await cli.demo({}, signal())
      expect(first.run.stdout).toBe('legacy demo')
      expect(runner.calls).toHaveLength(2)
      expect(runner.calls[0]?.args).toEqual(['-m', 'scidata_pipeline', 'demo'])
      expect(runner.calls[1]?.args[0]).toMatch(/run_batch\.py$/)
      const second = await cli.demo({}, signal())
      expect(second.run.stdout).toBe('legacy demo')
      expect(runner.calls).toHaveLength(3)
      expect(runner.calls[2]?.args[0]).toMatch(/run_batch\.py$/)
      expect(cli.capabilities.demo).toBe('unsupported')
    })
  })
})

describe('pluggable feedback channels', () => {
  let baseDir: string

  beforeEach(async () => {
    baseDir = await mkdtemp(join(tmpdir(), 'scidata-channel-'))
  })

  afterEach(async () => {
    await rm(baseDir, { recursive: true, force: true })
  })

  interface PagerAdapter extends FeedbackChannelAdapter {
    deliveries: FeedbackSubmission[]
    contexts: FeedbackChannelContext[]
    disposed: number
  }

  function createPager(): PagerAdapter {
    const adapter: PagerAdapter = {
      id: 'pager',
      deliveries: [],
      contexts: [],
      disposed: 0,
      deliver(submission, context): FeedbackReceipt {
        adapter.deliveries.push(submission)
        adapter.contexts.push(context)
        return {
          ok: true,
          id: submission.id,
          createdAt: submission.createdAt,
          channel: 'pager',
          status: 'submitted',
          message: `paged "${submission.title}" via ${context.config.channel}`,
        }
      },
      dispose() {
        adapter.disposed += 1
      },
    }
    return adapter
  }

  it('delivers through an adapter registered via options.channels and accepts its output', async () => {
    const adapter = createPager()
    const runner = new FakeRunner()
    const bundle = createScidataBundle({
      projectRoot: baseDir,
      env: {},
      runner: runner as unknown as PythonRunner,
      channels: [adapter],
      feedback: { channel: 'pager' },
    })
    expect(bundle.features).toEqual(['scidata', 'feedback'])
    expect(bundle.feedback.config.channel).toBe('pager')
    const tool = bundle.tools.find(item => item.name === 'scidata_feedback')
    if (!tool) throw new Error('missing scidata_feedback tool')
    const value = await tool.execute(
      { category: 'bug', title: 'Adapter channel works', details: 'Delivered through a pluggable adapter.' },
      { signal: signal() } as unknown as ToolRunContext,
    )
    expect(value).toMatchObject({ ok: true, channel: 'pager', status: 'submitted', message: 'paged "Adapter channel works" via pager' })
    expect(validateJsonSchemaValue(outputJsonSchema, value)).toEqual([])
    expect(adapter.deliveries).toHaveLength(1)
    expect(adapter.deliveries[0]).toMatchObject({ plugin: { name: 'dsh-scidata-plugin', version: '0.3.24' } })
    expect(adapter.contexts[0]?.env).toEqual({})
    bundle.dispose()
    expect(adapter.disposed).toBe(1)
    expect(runner.disposed).toBe(1)
  })

  it('validates channel ids, adapter config hooks and duplicate adapters', () => {
    const runner = new FakeRunner()
    const base = { projectRoot: baseDir, env: {}, runner: runner as unknown as PythonRunner }
    expect(() => createScidataBundle({ ...base, channels: [createPager()], feedback: { channel: 'nope' } }))
      .toThrow(/feedback\.channel must be one of: local, webhook, github, pager/)
    expect(() => createScidataBundle({ ...base, channels: [{ id: 'github', deliver: () => { throw new Error('unused') } }] }))
      .toThrow(/feedback channel "github" is already registered/)
    expect(() => createScidataBundle({ ...base, channels: [{ id: '  ', deliver: () => { throw new Error('unused') } }] }))
      .toThrow(/feedback channel id must be a non-empty string/)

    const strict: FeedbackChannelAdapter = {
      id: 'strict',
      validateConfig(config) {
        if (config.timeoutMs > 1000) throw new FeedbackError('INVALID_FEEDBACK_CONFIG', 'timeoutMs too large for strict channel')
      },
      deliver: () => { throw new Error('unused') },
    }
    expect(() => new FeedbackService({ channel: 'strict', timeoutMs: 5000 }, { env: {}, channels: [strict] }))
      .toThrow(/timeoutMs too large for strict channel/)
    expect(new FeedbackService({ channel: 'strict', timeoutMs: 500 }, { env: {}, channels: [strict] }).config.channel).toBe('strict')
  })

  it('lets a custom feature add its own feedback channel through the runtime options', () => {
    const adapter = createPager()
    const runner = new FakeRunner()
    const runtime = createScidataRuntime({
      env: {},
      runner: runner as unknown as PythonRunner,
      channels: [adapter],
    })
    expect(runtime.parseConfig({ feedback: { channel: 'pager' } })).toEqual({ ok: true, value: { feedback: { channel: 'pager' } } })
    const plugin = runtime.create({ feedback: { channel: 'pager' } }, { env: {}, runner: runner as unknown as PythonRunner, channels: [adapter] })
    expect(plugin.features).toEqual(['scidata', 'feedback'])
    expect((plugin.services.require('feedback') as FeedbackService).config.channel).toBe('pager')
    plugin.dispose()
  })
})