import { mkdtemp, mkdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import {
  ToolArgsError,
  validateJsonSchemaValue,
  valueSchemaSpecToJsonSchema,
  type ToolDefinition,
  type ToolRunContext,
} from '@deepseek-ai/dsh-tools'
import type { CommandDefinition } from '@deepseek-ai/dsh-commands'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { parse as parseYaml } from 'yaml'
import { Config, apply, inject, name } from '../src/index.ts'
import {
  DEFAULT_MAX_OUTPUT_BYTES,
  MAX_OUTPUT_BYTES_LIMIT,
  MIN_OUTPUT_BYTES,
  PythonRunner,
  type PythonRunRequest,
  type PythonRunResult,
} from '../src/runtime/pythonRunner.ts'
import {
  DEFAULT_SCIDATA_MAX_OUTPUT_BYTES,
  DEFAULT_SCIDATA_TIMEOUT_MS,
  MAX_RENDERED_SUMMARY_CHARS,
  MAX_SUMMARY_BYTES,
  ScidataToolError,
  createScidataBundle,
  formatScidataOutput,
  parseScidataPluginConfig,
  resolveMaxOutputBytes,
  resolveScidataPaths,
  resolveTimeoutMs,
  scidataOutputSchema,
  type ScidataToolOutput,
} from '../src/plugin.ts'

type Handler = (request: PythonRunRequest) => PythonRunResult | Promise<PythonRunResult>

class ScriptedRunner {
  readonly calls: PythonRunRequest[] = []
  disposed = false
  materializeArtifacts = true
  private readonly handlers: Handler[]

  constructor(...handlers: Handler[]) {
    this.handlers = handlers
  }

  async run(request: PythonRunRequest): Promise<PythonRunResult> {
    this.calls.push(request)
    const handler = this.handlers.shift()
    if (!handler) throw new Error(`unexpected runner call #${this.calls.length}: ${request.args.join(' ')}`)
    const result = await handler(request)
    if (this.materializeArtifacts) await materializeArtifacts(request, result)
    return result
  }

  dispose(): void {
    this.disposed = true
  }
}

/**
 * Fake the two files a real successful CLI writes after printing the saved-line.
 * Existing fixtures win (`wx`), so tests can pre-seed summary content.
 */
async function materializeArtifacts(request: PythonRunRequest, result: PythonRunResult): Promise<void> {
  if (result.exitCode !== 0 || result.timedOut || result.spawnError) return
  const pattern = /^\[4\/4\]\s*结果已保存:\s*(.+?)\s*\|\s*(.+?)\s*$/
  for (const rawLine of result.stdout.split(/\r?\n/)) {
    const match = pattern.exec(rawLine.trim())
    if (!match || !match[1] || !match[2]) continue
    const cleaned = resolve(request.cwd, match[1])
    const summary = resolve(request.cwd, match[2])
    await mkdir(dirname(cleaned), { recursive: true })
    await writeFile(cleaned, 'value\n', { flag: 'wx' }).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'EEXIST') throw error
    })
    await mkdir(dirname(summary), { recursive: true })
    await writeFile(summary, JSON.stringify({ rows: 30 }), { flag: 'wx' }).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'EEXIST') throw error
    })
    return
  }
}

function runResult(overrides: Partial<PythonRunResult> = {}): PythonRunResult {
  return {
    exitCode: 0,
    signal: null,
    stdout: '',
    stderr: '',
    timedOut: false,
    ...overrides,
  }
}

function errno(code: string, message: string): NodeJS.ErrnoException {
  return Object.assign(new Error(message), { code })
}

function context(signal?: AbortSignal): ToolRunContext {
  return { signal: signal ?? new AbortController().signal } as unknown as ToolRunContext
}

function savedLine(cleaned: string, summary: string): string {
  return `[4/4] 结果已保存: ${cleaned} | ${summary}\n`
}

let baseDir: string
let root: string
let outside: string
let configReal: string
let defaultSummaryReal: string

function bundleWith(runner: ScriptedRunner, options: {
  timeoutMs?: number
  maxOutputBytes?: number
  env?: NodeJS.ProcessEnv
  pythonPath?: string
} = {}) {
  return createScidataBundle({
    runner: runner as unknown as PythonRunner,
    env: options.env ?? {},
    projectRoot: root,
    timeoutMs: options.timeoutMs ?? 5000,
    ...(options.maxOutputBytes !== undefined ? { maxOutputBytes: options.maxOutputBytes } : {}),
    ...(options.pythonPath !== undefined ? { pythonPath: options.pythonPath } : {}),
  })
}

function toolNamed(tools: ToolDefinition[], toolName: string): ToolDefinition {
  const tool = tools.find(item => item.name === toolName)
  if (!tool) throw new Error(`missing tool ${toolName}`)
  return tool
}

const outputJsonSchema = valueSchemaSpecToJsonSchema(scidataOutputSchema)

function expectValidOutput(output: unknown): void {
  expect(validateJsonSchemaValue(outputJsonSchema, output)).toEqual([])
}

beforeEach(async () => {
  baseDir = await mkdtemp(join(tmpdir(), 'scidata-plugin-test-'))
  root = join(baseDir, 'repo')
  outside = join(baseDir, 'outside')
  await mkdir(join(root, 'configs'), { recursive: true })
  await mkdir(join(root, 'data'), { recursive: true })
  await mkdir(join(root, 'examples'), { recursive: true })
  await mkdir(join(root, 'src'), { recursive: true })
  await mkdir(outside, { recursive: true })
  await writeFile(join(root, 'configs', 'demo.yaml'), [
    'input: data/sample.csv',
    'value_columns: [value]',
    'output_cleaned: examples/cleaned.csv',
    'output_summary: examples/summary.json',
    'outlier_method: iqr',
    'chunksize: 100',
    '',
  ].join('\n'))
  await writeFile(join(root, 'configs', 'custom.yaml'), [
    'input: data/sample.csv',
    'value_columns: [value]',
    'outlier_method: zscore',
    '',
  ].join('\n'))
  await writeFile(join(root, 'data', 'sample.csv'), 'value\n1\n2\n')
  await writeFile(join(root, 'src', 'run_batch.py'), '# legacy entry fixture\n')
  await writeFile(join(outside, 'outside.yaml'), 'input: x\n')
  await writeFile(join(outside, 'outside.csv'), 'x\n1\n')
  configReal = await realpath(join(root, 'configs', 'demo.yaml'))
  defaultSummaryReal = join(await realpath(root), 'examples', 'summary.json')
})

afterEach(async () => {
  await rm(baseDir, { recursive: true, force: true })
})

describe('defineTool parameter and output contracts', () => {
  it('registers the four tools with the expected ParameterSchemaSpec-derived JSON schema', () => {
    const bundle = bundleWith(new ScriptedRunner())
    expect(bundle.tools.map(tool => tool.name)).toEqual([
      'scidata_demo',
      'scidata_run',
      'scidata_validate',
      'scidata_feedback',
    ])

    const run = toolNamed(bundle.tools, 'scidata_run')
    expect(run.parameters).toMatchObject({
      type: 'object',
      required: ['configPath'],
      properties: {
        configPath: { type: 'string' },
        chunksize: { type: 'integer' },
        outlierMethod: { type: 'string', enum: ['iqr', 'mad', 'zscore', 'percentile'] },
        workdir: { type: 'string' },
      },
    })
    const demo = toolNamed(bundle.tools, 'scidata_demo')
    expect(demo.parameters).toMatchObject({ type: 'object', properties: { configPath: { type: 'string' }, workdir: { type: 'string' } } })
    expect((demo.parameters as { required?: string[] }).required ?? []).toEqual([])
    const validate = toolNamed(bundle.tools, 'scidata_validate')
    expect(validate.parameters).toMatchObject({ type: 'object', required: ['configPath'], properties: { configPath: { type: 'string' }, workdir: { type: 'string' } } })
    const feedback = toolNamed(bundle.tools, 'scidata_feedback')
    expect(feedback.parameters).toMatchObject({
      type: 'object',
      required: ['category', 'title', 'details'],
      properties: {
        category: { type: 'string', enum: ['bug', 'idea', 'question', 'other'] },
        title: { type: 'string' },
        details: { type: 'string' },
        contact: { type: 'string' },
      },
    })
  })

  it('rejects missing/wrong-typed parameters and invalid enum values via defineTool', async () => {
    const runner = new ScriptedRunner()
    const bundle = bundleWith(runner)
    const demo = toolNamed(bundle.tools, 'scidata_demo')
    const run = toolNamed(bundle.tools, 'scidata_run')
    const validate = toolNamed(bundle.tools, 'scidata_validate')

    await expect(run.execute({}, context())).rejects.toMatchObject({ name: 'ToolArgsError', code: 'INVALID_ARGS' })
    await expect(run.execute({}, context())).rejects.toBeInstanceOf(ToolArgsError)
    await expect(run.execute({ configPath: 42 }, context())).rejects.toMatchObject({ code: 'INVALID_ARGS' })
    await expect(run.execute({ configPath: 'configs/demo.yaml', outlierMethod: 'median' }, context())).rejects.toMatchObject({ code: 'INVALID_ARGS' })
    await expect(run.execute({ configPath: 'configs/demo.yaml', chunksize: '10' }, context())).rejects.toMatchObject({ code: 'INVALID_ARGS' })
    await expect(run.execute({ configPath: 'configs/demo.yaml', chunksize: 1.5 }, context())).rejects.toMatchObject({ code: 'INVALID_ARGS' })
    await expect(validate.execute({}, context())).rejects.toBeInstanceOf(ToolArgsError)
    await expect(validate.execute({ configPath: null }, context())).rejects.toBeInstanceOf(ToolArgsError)
    await expect(demo.execute({ configPath: 123 }, context())).rejects.toBeInstanceOf(ToolArgsError)
    expect(runner.calls).toHaveLength(0)
  })

  it('rejects chunksize 0 inside execute before spawning Python', async () => {
    const runner = new ScriptedRunner()
    const bundle = bundleWith(runner)
    const run = toolNamed(bundle.tools, 'scidata_run')
    await expect(run.execute({ configPath: 'configs/demo.yaml', chunksize: 0 }, context())).rejects.toMatchObject({
      name: 'ToolArgsError',
      code: 'INVALID_ARGS',
      message: expect.stringContaining('chunksize'),
    })
    expect(runner.calls).toHaveLength(0)
  })

  it('accepts valid arguments and forwards them to execute', async () => {
    await mkdir(join(root, 'data', 'examples'), { recursive: true })
    await writeFile(join(root, 'data', 'examples', 'summary.json'), JSON.stringify({ rows: 30 }))
    const runner = new ScriptedRunner(
      () => runResult({ exitCode: 2, stderr: "error: argument command: invalid choice: 'run'" }),
      () => runResult({ stdout: savedLine('examples/cleaned.csv', 'examples/summary.json') }),
    )
    const bundle = bundleWith(runner)
    const run = toolNamed(bundle.tools, 'scidata_run')
    const output = await run.execute({
      configPath: '../configs/demo.yaml',
      chunksize: 17,
      outlierMethod: 'percentile',
      workdir: 'data',
    }, context()) as ScidataToolOutput
    expect(output.ok).toBe(true)
    expect(runner.calls).toHaveLength(2)
    expect(runner.calls[0].cwd).toBe(await realpath(join(root, 'data')))
    expect(runner.calls[0].timeoutMs).toBe(5000)
  })

  it('declares an object output schema that accepts success/failure values and rejects malformed ones', () => {
    const success: ScidataToolOutput = {
      ok: true,
      exitCode: 0,
      summary: { rows: 30, cleaning: { filled: 1, clipped: 1 } },
      cleanedPath: 'C:\\work\\cleaned.csv',
      summaryPath: 'C:\\work\\summary.json',
      stdout: 'out',
      stderr: 'err',
      error: null,
    }
    const failure: ScidataToolOutput = {
      ok: false,
      exitCode: 2,
      summary: null,
      cleanedPath: null,
      summaryPath: null,
      stdout: '',
      stderr: 'bad',
      error: { code: 'NON_ZERO_EXIT', message: 'exited with code 2' },
    }
    expectValidOutput(success)
    expectValidOutput(failure)
    expect(validateJsonSchemaValue(outputJsonSchema, { ok: true })).not.toEqual([])
    expect(validateJsonSchemaValue(outputJsonSchema, { ...success, exitCode: '0' })).not.toEqual([])
    expect(validateJsonSchemaValue(outputJsonSchema, { ...success, unexpected: true })).not.toEqual([])
    expect(validateJsonSchemaValue(outputJsonSchema, { ...success, error: { code: 1, message: 'x' } })).not.toEqual([])
  })

  it('renders canonical values into one text content block', () => {
    const bundle = bundleWith(new ScriptedRunner())
    const run = toolNamed(bundle.tools, 'scidata_run')
    const success: ScidataToolOutput = {
      ok: true,
      exitCode: 0,
      summary: { rows: 30, filled: 1 },
      cleanedPath: 'C:\\out\\cleaned.csv',
      summaryPath: 'C:\\out\\summary.json',
      stdout: 'done',
      stderr: '',
      error: null,
    }
    const render = run.output.render as unknown as (args: unknown, value: ScidataToolOutput) => Array<{ type: string; text: string }>
    const blocks = render({}, success)
    expect(blocks).toHaveLength(1)
    expect(blocks[0].type).toBe('text')
    expect(blocks[0].text).toContain('SciData pipeline: OK')
    expect(blocks[0].text).toContain('exitCode: 0')
    expect(blocks[0].text).toContain('cleanedPath: C:\\out\\cleaned.csv')
    expect(blocks[0].text).toContain('"rows": 30')
    expect(blocks[0].text).toContain('stdout:\ndone')

    const failureText = formatScidataOutput({
      ...success,
      ok: false,
      exitCode: null,
      summary: null,
      error: { code: 'TIMEOUT', message: 'timed out after 100 ms' },
    })
    expect(failureText).toContain('SciData pipeline: FAILED')
    expect(failureText).toContain('error: TIMEOUT: timed out after 100 ms')
    expect(failureText).toContain('exitCode: null')
  })
})

describe('path boundaries and realpath checks', () => {
  it('rejects lexical workdir/configPath escapes before spawning', async () => {
    const runner = new ScriptedRunner()
    const bundle = bundleWith(runner)
    const demo = toolNamed(bundle.tools, 'scidata_demo')
    const run = toolNamed(bundle.tools, 'scidata_run')

    await expect(demo.execute({ workdir: '../outside' }, context())).rejects.toMatchObject({ name: 'ScidataToolError', code: 'PATH_OUTSIDE_ROOT' })
    await expect(demo.execute({ workdir: outside }, context())).rejects.toMatchObject({ code: 'PATH_OUTSIDE_ROOT' })
    await expect(demo.execute({ workdir: join(root, 'data', '..', '..', 'outside') }, context())).rejects.toMatchObject({ code: 'PATH_OUTSIDE_ROOT' })
    await expect(run.execute({ configPath: '../outside/outside.yaml' }, context())).rejects.toMatchObject({ code: 'PATH_OUTSIDE_ROOT' })
    await expect(run.execute({ configPath: join(outside, 'outside.yaml') }, context())).rejects.toMatchObject({ code: 'PATH_OUTSIDE_ROOT' })
    await expect(run.execute({ configPath: '../outside/missing.yaml' }, context())).rejects.toMatchObject({ code: 'PATH_OUTSIDE_ROOT' })
    expect(runner.calls).toHaveLength(0)
  })

  it('rejects missing/non-file/non-directory targets', async () => {
    const runner = new ScriptedRunner()
    const bundle = bundleWith(runner)
    const demo = toolNamed(bundle.tools, 'scidata_demo')
    const run = toolNamed(bundle.tools, 'scidata_run')

    await expect(run.execute({ configPath: 'configs/missing.yaml' }, context())).rejects.toMatchObject({ code: 'CONFIG_NOT_FOUND' })
    await expect(run.execute({ configPath: 'configs' }, context())).rejects.toMatchObject({ code: 'INVALID_CONFIG' })
    await expect(run.execute({ configPath: '' }, context())).rejects.toMatchObject({ code: 'INVALID_CONFIG' })
    await expect(run.execute({ configPath: 'configs/demo.yaml', workdir: 'missing-dir' }, context())).rejects.toMatchObject({ code: 'INVALID_WORKDIR' })
    await expect(demo.execute({ workdir: 'configs/demo.yaml' }, context())).rejects.toMatchObject({ code: 'INVALID_WORKDIR' })
    await expect(demo.execute({ workdir: '' }, context())).rejects.toMatchObject({ code: 'INVALID_WORKDIR' })
    expect(runner.calls).toHaveLength(0)
  })

  it('rejects directory symlink/junction escapes after realpath', async () => {
    const link = join(root, 'escape-link')
    await symlink(outside, link, process.platform === 'win32' ? 'junction' : 'dir')
    const runner = new ScriptedRunner()
    const bundle = bundleWith(runner)
    const demo = toolNamed(bundle.tools, 'scidata_demo')
    const run = toolNamed(bundle.tools, 'scidata_run')

    await expect(demo.execute({ workdir: 'escape-link' }, context())).rejects.toMatchObject({
      name: 'ScidataToolError',
      code: 'PATH_OUTSIDE_ROOT',
      message: expect.stringContaining('resolves outside projectRoot'),
    })
    await expect(run.execute({ configPath: 'escape-link/outside.yaml' }, context())).rejects.toMatchObject({
      code: 'PATH_OUTSIDE_ROOT',
      message: expect.stringContaining('resolves outside projectRoot'),
    })
    expect(runner.calls).toHaveLength(0)
  })

  it('resolves valid relative paths against workdir/projectRoot and returns canonical paths', async () => {
    const resolved = await resolveScidataPaths({ projectRoot: root, workdir: 'data', configPath: '../configs/demo.yaml' })
    const realRoot = await realpath(root)
    expect(resolved.projectRoot).toBe(realRoot)
    expect(resolved.workdir).toBe(await realpath(join(root, 'data')))
    expect(resolved.configPath).toBe(configReal)
    expect(resolved.workdir.startsWith(realRoot)).toBe(true)
    expect(resolved.configPath.startsWith(realRoot)).toBe(true)

    const defaulted = await resolveScidataPaths({ projectRoot: root, defaultConfigPath: 'configs/demo.yaml' })
    expect(defaulted.workdir).toBe(realRoot)
    expect(defaulted.configPath).toBe(configReal)
  })

  it('validates projectRoot and timeout configuration cleanly', async () => {
    await expect(resolveScidataPaths({ projectRoot: join(baseDir, 'no-such-root') })).rejects.toMatchObject({ code: 'INVALID_PROJECT_ROOT' })
    await expect(resolveScidataPaths({ projectRoot: overrideFile() })).rejects.toMatchObject({ code: 'INVALID_PROJECT_ROOT' })
    expect(() => bundleWith(new ScriptedRunner(), { timeoutMs: 0 })).toThrow(ScidataToolError)
    expect(() => bundleWith(new ScriptedRunner(), { timeoutMs: -5 })).toThrow(/timeoutMs must be an integer/)
    expect(() => bundleWith(new ScriptedRunner(), { timeoutMs: 1.5 })).toThrow(/timeoutMs must be an integer/)
    expect(() => bundleWith(new ScriptedRunner(), { timeoutMs: Number.POSITIVE_INFINITY })).toThrow(/timeoutMs must be an integer/)
  })
})

function hasUnpairedSurrogate(text: string): boolean {
  return /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(text)
}

describe('configuration, output limits, and rendering safety', () => {
  it('validates plugin-row config strictly through the exported Standard Schema', () => {
    expect(Config['~standard'].version).toBe(1)
    expect(Config['~standard'].validate(undefined)).toEqual({ value: {} })
    expect(Config['~standard'].validate({
      projectRoot: '  C:\\repo  ',
      pythonPath: ' python3 ',
      timeoutMs: 5000,
      maxOutputBytes: 4096,
    })).toEqual({
      value: { projectRoot: 'C:\\repo', pythonPath: 'python3', timeoutMs: 5000, maxOutputBytes: 4096 },
    })

    const unknown = Config['~standard'].validate({ projectRoot: root, typo: true }) as { issues?: Array<{ message: string }> }
    expect(unknown.issues?.[0]?.message).toContain('unknown config key "typo"')
    expect(parseScidataPluginConfig(null)).toMatchObject({ ok: false })
    expect(parseScidataPluginConfig([])).toMatchObject({ ok: false })
    expect(parseScidataPluginConfig('config.yaml')).toMatchObject({ ok: false })
    expect(parseScidataPluginConfig({ projectRoot: '   ' })).toMatchObject({ ok: false })
    expect(parseScidataPluginConfig({ pythonPath: 42 })).toMatchObject({ ok: false })
    expect(parseScidataPluginConfig({ timeoutMs: 1.5 })).toMatchObject({ ok: false })
    expect(parseScidataPluginConfig({ timeoutMs: 2_147_483_648 })).toMatchObject({ ok: false })
    expect(parseScidataPluginConfig({ maxOutputBytes: MIN_OUTPUT_BYTES - 1 })).toMatchObject({ ok: false })
    expect(parseScidataPluginConfig({ maxOutputBytes: MAX_OUTPUT_BYTES_LIMIT + 1 })).toMatchObject({ ok: false })
  })

  it('fails apply() loudly for invalid programmatic config before touching tools or effects', () => {
    const register = vi.fn()
    const effect = vi.fn()
    const ctx = { tools: { register }, effect } as unknown as Parameters<typeof apply>[0]
    expect(() => apply(ctx, { projectRoot: root, typo: true } as never)).toThrow(ScidataToolError)
    expect(() => apply(ctx, { projectRoot: root, typo: true } as never)).toThrow(/unknown config key "typo"/)
    expect(register).not.toHaveBeenCalled()
    expect(effect).not.toHaveBeenCalled()
  })

  it('resolves and validates per-stream capture limits from config, environment, and defaults', () => {
    expect(DEFAULT_SCIDATA_MAX_OUTPUT_BYTES).toBe(DEFAULT_MAX_OUTPUT_BYTES)
    expect(resolveMaxOutputBytes(undefined, {})).toBe(DEFAULT_MAX_OUTPUT_BYTES)
    expect(resolveMaxOutputBytes(undefined, { SCIDATA_MAX_OUTPUT_BYTES: '4096' })).toBe(4096)
    expect(resolveMaxOutputBytes(2048, { SCIDATA_MAX_OUTPUT_BYTES: '4096' })).toBe(2048)
    for (const invalid of [0, 1, MIN_OUTPUT_BYTES - 1, MAX_OUTPUT_BYTES_LIMIT + 1, 1.5, Number.NaN]) {
      expect(() => resolveMaxOutputBytes(invalid, {})).toThrow(ScidataToolError)
      expect(() => resolveMaxOutputBytes(invalid, {})).toThrow(/maxOutputBytes must be an integer/)
    }
    expect(() => resolveMaxOutputBytes(undefined, { SCIDATA_MAX_OUTPUT_BYTES: 'nope' })).toThrow(/maxOutputBytes must be an integer/)
    expect(() => bundleWith(new ScriptedRunner(), { maxOutputBytes: 100 })).toThrow(/maxOutputBytes must be an integer/)
    const bundle = bundleWith(new ScriptedRunner(), { maxOutputBytes: MIN_OUTPUT_BYTES })
    expect(bundle.tools).toHaveLength(4)
  })

  it('rejects blank pythonPath from explicit config or environment', () => {
    expect(() => createScidataBundle({ env: { SCIDATA_PYTHON: '   ' }, projectRoot: root })).toThrow(/pythonPath must be a non-empty string/)
    expect(() => bundleWith(new ScriptedRunner(), { pythonPath: '  ' })).toThrow(/pythonPath must be a non-empty string/)
  })

  it('resolves timeoutMs from config, environment, or default and rejects non-integers consistently', () => {
    expect(resolveTimeoutMs(undefined, {})).toBe(DEFAULT_SCIDATA_TIMEOUT_MS)
    expect(resolveTimeoutMs(undefined, {})).toBe(60_000)
    expect(resolveTimeoutMs(undefined, { SCIDATA_TIMEOUT_MS: '1500' })).toBe(1500)
    expect(resolveTimeoutMs(2000, { SCIDATA_TIMEOUT_MS: '1500' })).toBe(2000)
    expect(resolveTimeoutMs(undefined, { SCIDATA_TIMEOUT_MS: '   ' })).toBe(60_000)
    expect(resolveTimeoutMs(1, {})).toBe(1)
    for (const invalid of [0, -1, 1.5, 2_147_483_648, Number.POSITIVE_INFINITY, Number.NaN]) {
      expect(() => resolveTimeoutMs(invalid, {})).toThrow(ScidataToolError)
      expect(() => resolveTimeoutMs(invalid, {})).toThrow(/timeoutMs must be an integer/)
    }
    for (const raw of ['abc', '1.5', '0', '-1']) {
      expect(() => resolveTimeoutMs(undefined, { SCIDATA_TIMEOUT_MS: raw })).toThrow(ScidataToolError)
    }
    expect(() => createScidataBundle({ env: { SCIDATA_TIMEOUT_MS: 'not-a-number' }, projectRoot: root, runner: new PythonRunner() }))
      .toThrow(/timeoutMs must be an integer/)
  })

  it('caps the rendered summary with head/tail context without splitting surrogate pairs', () => {
    const bundle = bundleWith(new ScriptedRunner())
    const run = toolNamed(bundle.tools, 'scidata_run')
    const blob = '😀'.repeat(Math.ceil(MAX_RENDERED_SUMMARY_CHARS * 1.5 / 2))
    const value: ScidataToolOutput = {
      ok: true,
      exitCode: 0,
      summary: { rows: 30, blob },
      cleanedPath: 'C:\\out\\cleaned.csv',
      summaryPath: 'C:\\out\\summary.json',
      stdout: 'done',
      stderr: '',
      error: null,
    }
    const render = run.output.render as unknown as (args: unknown, value: ScidataToolOutput) => Array<{ type: string; text: string }>
    const text = render({}, value)[0]?.text ?? ''
    expect(text).toContain('[rendered summary truncated:')
    expect(text).toContain('full JSON is stored in summaryPath')
    expect(text).toContain('"rows": 30')
    expect(text).toContain('😀')
    expect(text.length).toBeLessThan(blob.length + 2500)
    expect(hasUnpairedSurrogate(text)).toBe(false)

    const small = formatScidataOutput({ ...value, summary: { rows: 30 } })
    expect(small).toContain('"rows": 30')
    expect(small).not.toContain('rendered summary truncated')
  })
})

function overrideFile(): string {
  return join(root, 'configs', 'demo.yaml')
}

describe('scidata_demo', () => {
  it('runs native demo, forwards the signal, reads the summary JSON, and returns schema-valid output', async () => {
    const demoDir = join(root, 'scidata-demo')
    await mkdir(demoDir, { recursive: true })
    await writeFile(join(demoDir, 'summary.json'), JSON.stringify({ rows: 30, cleaning: { filled: 1, clipped: 1 } }))
    const controller = new AbortController()
    const runner = new ScriptedRunner(() => runResult({
      stdout: '[demo] 开始\n[4/4] 结果已保存: scidata-demo/cleaned.csv | scidata-demo/summary.json\n[demo] 产物目录: scidata-demo\n',
      stderr: 'demo-note',
    }))
    const bundle = bundleWith(runner)
    const demo = toolNamed(bundle.tools, 'scidata_demo')
    const output = await demo.execute({}, context(controller.signal)) as ScidataToolOutput
    const realRoot = await realpath(root)

    expect(runner.calls).toHaveLength(1)
    expect(runner.calls[0]).toMatchObject({
      executable: 'python',
      args: ['-m', 'scidata_pipeline', 'demo'],
      cwd: realRoot,
      timeoutMs: 5000,
    })
    expect(runner.calls[0].signal).toBe(controller.signal)
    expect(output).toMatchObject({
      ok: true,
      exitCode: 0,
      summary: { rows: 30, cleaning: { filled: 1, clipped: 1 } },
      cleanedPath: join(realRoot, 'scidata-demo', 'cleaned.csv'),
      summaryPath: join(realRoot, 'scidata-demo', 'summary.json'),
      stderr: 'demo-note',
      error: null,
    })
    expect(output.stdout).toContain('[demo] 开始')
    expectValidOutput(output)
  })

  it('honors an explicit path that resolves to the default demo config using the native demo', async () => {
    const realRoot = await realpath(root)
    await mkdir(join(root, 'scidata-demo'), { recursive: true })
    await writeFile(join(root, 'scidata-demo', 'summary.json'), JSON.stringify({ rows: 30 }))
    const runner = new ScriptedRunner(() => runResult({
      stdout: savedLine('scidata-demo/cleaned.csv', 'scidata-demo/summary.json'),
    }))
    const bundle = bundleWith(runner)
    const demo = toolNamed(bundle.tools, 'scidata_demo')
    const output = await demo.execute({ configPath: 'configs/demo.yaml' }, context()) as ScidataToolOutput
    expect(runner.calls).toHaveLength(1)
    expect(runner.calls[0].args).toEqual(['-m', 'scidata_pipeline', 'demo'])
    expect(runner.calls[0].cwd).toBe(realRoot)
    expect(output.ok).toBe(true)
  })

  it('uses the legacy config entry for a non-default configPath because native demo ignores --config', async () => {
    await writeFile(defaultSummaryReal, JSON.stringify({ custom: true }))
    const runner = new ScriptedRunner(() => runResult({
      stdout: savedLine('examples/cleaned.csv', 'examples/summary.json'),
    }))
    const bundle = bundleWith(runner)
    const demo = toolNamed(bundle.tools, 'scidata_demo')
    const output = await demo.execute({ configPath: 'configs/custom.yaml' }, context()) as ScidataToolOutput
    const realRoot = await realpath(root)
    expect(runner.calls).toHaveLength(1)
    expect(runner.calls[0].args).toEqual([
      join(realRoot, 'src', 'run_batch.py'),
      '--config',
      await realpath(join(root, 'configs', 'custom.yaml')),
    ])
    expect(output.ok).toBe(true)
    expect(output.summary).toEqual({ custom: true })
    expectValidOutput(output)
  })

  it('falls back to src/run_batch.py when the CLI has no demo subcommand, preserving the original fallback stdout', async () => {
    await writeFile(defaultSummaryReal, JSON.stringify({ rows: 30 }))
    const realRoot = await realpath(root)
    const runner = new ScriptedRunner(
      () => runResult({ exitCode: 2, stderr: "usage: cli\ncli: error: argument command: invalid choice: 'demo' (choose from 'clean', 'validate')\n" }),
      () => runResult({ stdout: `[legacy] 运行完成\n${savedLine('examples/cleaned.csv', 'examples/summary.json')}` }),
    )
    const output = await toolNamed(bundleWith(runner).tools, 'scidata_demo').execute({}, context()) as ScidataToolOutput
    expect(runner.calls).toHaveLength(2)
    expect(runner.calls[0].args).toEqual(['-m', 'scidata_pipeline', 'demo'])
    expect(runner.calls[1].args).toEqual([join(realRoot, 'src', 'run_batch.py'), '--config', configReal])
    expect(output.ok).toBe(true)
    expect(output.stdout).toContain('[legacy] 运行完成')
    expectValidOutput(output)
  })

  it('falls back to the legacy entry when the Python package is not importable', async () => {
    await writeFile(defaultSummaryReal, JSON.stringify({ rows: 30 }))
    const realRoot = await realpath(root)
    const runner = new ScriptedRunner(
      () => runResult({ exitCode: 1, stderr: "/usr/bin/python: No module named 'scidata_pipeline'\n" }),
      () => runResult({ stdout: savedLine('examples/cleaned.csv', 'examples/summary.json') }),
    )
    const output = await toolNamed(bundleWith(runner).tools, 'scidata_demo').execute({}, context()) as ScidataToolOutput
    expect(runner.calls).toHaveLength(2)
    expect(runner.calls[1].args).toEqual([join(realRoot, 'src', 'run_batch.py'), '--config', configReal])
    expect(output.ok).toBe(true)
  })

  it('does not mask a genuine non-zero demo failure with a fallback', async () => {
    const runner = new ScriptedRunner(() => runResult({ exitCode: 1, stderr: '[error] 输入文件不存在\n' }))
    const output = await toolNamed(bundleWith(runner).tools, 'scidata_demo').execute({}, context()) as ScidataToolOutput
    expect(runner.calls).toHaveLength(1)
    expect(output).toMatchObject({
      ok: false,
      exitCode: 1,
      summary: null,
      cleanedPath: null,
      summaryPath: null,
      error: { code: 'NON_ZERO_EXIT' },
    })
    expect(output.stderr).toContain('输入文件不存在')
    expectValidOutput(output)
  })

  it('merges primary and fallback stderr when the fallback also fails', async () => {
    const runner = new ScriptedRunner(
      () => runResult({ exitCode: 2, stderr: "invalid choice: 'demo'" }),
      () => runResult({ exitCode: 1, stderr: '[error] legacy exploded' }),
    )
    const output = await toolNamed(bundleWith(runner).tools, 'scidata_demo').execute({}, context()) as ScidataToolOutput
    expect(runner.calls).toHaveLength(2)
    expect(output.ok).toBe(false)
    expect(output.exitCode).toBe(1)
    expect(output.error?.code).toBe('NON_ZERO_EXIT')
    expect(output.stderr).toContain('[primary attempt]')
    expect(output.stderr).toContain("invalid choice: 'demo'")
    expect(output.stderr).toContain('[fallback attempt]')
    expect(output.stderr).toContain('legacy exploded')
  })
})

describe('scidata_run', () => {
  it('falls back from missing run subcommand to clean --config on v1.0.3 and returns artifacts/summary', async () => {
    await writeFile(defaultSummaryReal, JSON.stringify({ rows: 30, cleaning: { filled: 1, clipped: 1 } }))
    const runner = new ScriptedRunner(
      () => runResult({ exitCode: 2, stderr: "error: argument command: invalid choice: 'run' (choose from 'demo', 'clean', 'summarize', 'validate')\n" }),
      () => runResult({ stdout: `[clean] 开始\n${savedLine('examples/cleaned.csv', 'examples/summary.json')}\n[clean] 明细已写出: examples/cleaned.csv\n` }),
    )
    const run = toolNamed(bundleWith(runner).tools, 'scidata_run')
    const output = await run.execute({ configPath: 'configs/demo.yaml' }, context()) as ScidataToolOutput
    expect(runner.calls.map(call => call.args)).toEqual([
      ['-m', 'scidata_pipeline', 'run', '--config', configReal],
      ['-m', 'scidata_pipeline', 'clean', '--config', configReal],
    ])
    expect(output).toMatchObject({
      ok: true,
      exitCode: 0,
      summary: { rows: 30, cleaning: { filled: 1, clipped: 1 } },
      cleanedPath: join(await realpath(root), 'examples', 'cleaned.csv'),
      summaryPath: defaultSummaryReal,
      error: null,
    })
    expect(output.stdout).toContain('[clean] 明细已写出')
    expectValidOutput(output)
  })

  it('applies chunksize/outlierMethod through a temp derived YAML, leaves the source untouched, and cleans up', async () => {
    await writeFile(defaultSummaryReal, JSON.stringify({ rows: 30 }))
    const original = await readFile(configReal, 'utf8')
    let tempConfigPath = ''
    let tempContent = ''
    const runner = new ScriptedRunner(
      () => runResult({ exitCode: 2, stderr: "invalid choice: 'run'" }),
      async (request) => {
        tempConfigPath = request.args[request.args.indexOf('--config') + 1] ?? ''
        tempContent = await readFile(tempConfigPath, 'utf8')
        return runResult({ stdout: savedLine('examples/cleaned.csv', 'examples/summary.json') })
      },
    )
    const run = toolNamed(bundleWith(runner).tools, 'scidata_run')
    const output = await run.execute({
      configPath: 'configs/demo.yaml',
      chunksize: 17,
      outlierMethod: 'mad',
    }, context()) as ScidataToolOutput

    expect(output.ok).toBe(true)
    expect(runner.calls).toHaveLength(2)
    expect(dirname(tempConfigPath)).toBe(await realpath(join(root, 'configs')))
    expect(tempConfigPath).not.toBe(configReal)
    expect(runner.calls[0].args).toEqual(['-m', 'scidata_pipeline', 'run', '--config', tempConfigPath])
    expect(runner.calls[1].args).toEqual(['-m', 'scidata_pipeline', 'clean', '--config', tempConfigPath])
    expect(tempContent).toContain('chunksize: 17\n')
    expect(tempContent).toContain('outlier_method: mad\n')
    expect(tempContent).toContain('outlier_chain: []\n')
    expect(await readFile(configReal, 'utf8')).toBe(original)
    await expect(readFile(tempConfigPath, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('falls back to the legacy entry when scidata_pipeline is not importable and writes through the validated config', async () => {
    await writeFile(defaultSummaryReal, JSON.stringify({ rows: 30 }))
    const realRoot = await realpath(root)
    const runner = new ScriptedRunner(
      () => runResult({ exitCode: 1, stderr: "ModuleNotFoundError: No module named 'scidata_pipeline'" }),
      () => runResult({ stdout: savedLine('examples/cleaned.csv', 'examples/summary.json') }),
    )
    const output = await toolNamed(bundleWith(runner).tools, 'scidata_run').execute({ configPath: 'configs/demo.yaml' }, context()) as ScidataToolOutput
    expect(runner.calls).toHaveLength(2)
    expect(runner.calls[1].args).toEqual([join(realRoot, 'src', 'run_batch.py'), '--config', configReal])
    expect(output.ok).toBe(true)
  })

  it('falls back to legacy when both run and clean are invalid choices', async () => {
    await writeFile(defaultSummaryReal, JSON.stringify({ rows: 30 }))
    const realRoot = await realpath(root)
    const runner = new ScriptedRunner(
      () => runResult({ exitCode: 2, stderr: "invalid choice: 'run'" }),
      () => runResult({ exitCode: 2, stderr: "invalid choice: 'clean'" }),
      () => runResult({ stdout: savedLine('examples/cleaned.csv', 'examples/summary.json') }),
    )
    const output = await toolNamed(bundleWith(runner).tools, 'scidata_run').execute({ configPath: 'configs/demo.yaml' }, context()) as ScidataToolOutput
    expect(runner.calls).toHaveLength(3)
    expect(runner.calls[2].args).toEqual([join(realRoot, 'src', 'run_batch.py'), '--config', configReal])
    expect(output.ok).toBe(true)
  })

  it('maps a genuine pipeline failure to ok:false without hiding the exit code or stderr', async () => {
    const runner = new ScriptedRunner(() => runResult({ exitCode: 1, stderr: '[error] 输入文件不存在: data/missing.csv\n' }))
    const output = await toolNamed(bundleWith(runner).tools, 'scidata_run').execute({ configPath: 'configs/demo.yaml' }, context()) as ScidataToolOutput
    expect(runner.calls).toHaveLength(1)
    expect(output).toMatchObject({
      ok: false,
      exitCode: 1,
      summary: null,
      cleanedPath: null,
      summaryPath: null,
      error: { code: 'NON_ZERO_EXIT' },
    })
    expect(output.stderr).toContain('输入文件不存在')
    expect(output.error?.message).toContain('exited with code 1')
    expectValidOutput(output)
  })

  it('reports INVALID_CLI_OUTPUT when exit 0 stdout lacks the saved-artifacts line', async () => {
    const runner = new ScriptedRunner(() => runResult({ exitCode: 0, stdout: 'done but no artifact marker' }))
    const output = await toolNamed(bundleWith(runner).tools, 'scidata_run').execute({ configPath: 'configs/demo.yaml' }, context()) as ScidataToolOutput
    expect(output.ok).toBe(false)
    expect(output.exitCode).toBe(0)
    expect(output.error?.code).toBe('INVALID_CLI_OUTPUT')
    expect(output.stdout).toContain('done but no artifact marker')
    expectValidOutput(output)
  })

  it('reports SUMMARY_READ_FAILED with artifact paths when the summary is missing or invalid JSON', async () => {
    const realRoot = await realpath(root)
    await writeFile(join(root, 'examples', 'cleaned.csv'), 'value\n')
    const runner = new ScriptedRunner(
      () => runResult({ stdout: savedLine('examples/cleaned.csv', 'examples/missing-summary.json') }),
      () => runResult({ stdout: savedLine('examples/cleaned.csv', 'examples/summary.json') }),
    )
    runner.materializeArtifacts = false
    const run = toolNamed(bundleWith(runner).tools, 'scidata_run')
    const missing = await run.execute({ configPath: 'configs/demo.yaml' }, context()) as ScidataToolOutput
    expect(missing.ok).toBe(false)
    expect(missing.exitCode).toBe(0)
    expect(missing.error?.code).toBe('SUMMARY_READ_FAILED')
    expect(missing.cleanedPath).toBe(join(realRoot, 'examples', 'cleaned.csv'))
    expect(missing.summaryPath).toBe(join(realRoot, 'examples', 'missing-summary.json'))
    expectValidOutput(missing)

    await writeFile(defaultSummaryReal, '{not valid json')
    const invalid = await run.execute({ configPath: 'configs/demo.yaml' }, context()) as ScidataToolOutput
    expect(invalid.ok).toBe(false)
    expect(invalid.error?.code).toBe('SUMMARY_READ_FAILED')
    expect(invalid.summaryPath).toBe(defaultSummaryReal)
    expectValidOutput(invalid)
  })

  it('reports ARTIFACT_MISSING when a successful CLI claims a cleaned file that does not exist', async () => {
    await writeFile(defaultSummaryReal, JSON.stringify({ rows: 30 }))
    const runner = new ScriptedRunner(
      () => runResult({ exitCode: 2, stderr: "invalid choice: 'run'" }),
      () => runResult({ stdout: savedLine('examples/missing-cleaned.csv', 'examples/summary.json') }),
    )
    runner.materializeArtifacts = false
    const output = await toolNamed(bundleWith(runner).tools, 'scidata_run')
      .execute({ configPath: 'configs/demo.yaml' }, context()) as ScidataToolOutput
    expect(output).toMatchObject({
      ok: false,
      exitCode: 0,
      summary: null,
      cleanedPath: join(await realpath(root), 'examples', 'missing-cleaned.csv'),
      summaryPath: defaultSummaryReal,
      error: { code: 'ARTIFACT_MISSING' },
    })
    expect(output.error?.message).toContain('cleaned output could not be verified')
    expect(output.stdout).toContain('missing-cleaned.csv')
    expectValidOutput(output)
  })

  it('refuses to load an oversized summary.json', async () => {
    await writeFile(join(root, 'examples', 'cleaned.csv'), 'value\n')
    await writeFile(defaultSummaryReal, 'x'.repeat(MAX_SUMMARY_BYTES + 1))
    const runner = new ScriptedRunner(
      () => runResult({ exitCode: 2, stderr: "invalid choice: 'run'" }),
      () => runResult({ stdout: savedLine('examples/cleaned.csv', 'examples/summary.json') }),
    )
    runner.materializeArtifacts = false
    const output = await toolNamed(bundleWith(runner).tools, 'scidata_run')
      .execute({ configPath: 'configs/demo.yaml' }, context()) as ScidataToolOutput
    expect(output).toMatchObject({ ok: false, exitCode: 0, summary: null, error: { code: 'SUMMARY_READ_FAILED' } })
    expect(output.error?.message).toContain(`exceeding the ${MAX_SUMMARY_BYTES}-byte limit`)
    expect(output.cleanedPath).toBe(join(await realpath(root), 'examples', 'cleaned.csv'))
    expect(output.summaryPath).toBe(defaultSummaryReal)
    expectValidOutput(output)
  })

  it('inserts derived overrides before a YAML document-end marker and keeps one document', async () => {
    const markerConfig = join(root, 'configs', 'marker.yaml')
    const original = 'input: data/sample.csv\nvalue_columns: [value]\noutlier_method: iqr\n...\n'
    await writeFile(markerConfig, original)
    let tempContent = ''
    const runner = new ScriptedRunner(
      () => runResult({ exitCode: 2, stderr: "invalid choice: 'run'" }),
      async (request) => {
        tempContent = await readFile(request.args[request.args.indexOf('--config') + 1] ?? '', 'utf8')
        return runResult({ stdout: savedLine('examples/cleaned.csv', 'examples/summary.json') })
      },
    )
    const output = await toolNamed(bundleWith(runner).tools, 'scidata_run').execute({
      configPath: 'configs/marker.yaml',
      chunksize: 9,
      outlierMethod: 'zscore',
    }, context()) as ScidataToolOutput
    expect(output.ok).toBe(true)
    expect(tempContent.match(/^\.\.\.$/gm)).toHaveLength(1)
    expect(tempContent.trimEnd().endsWith('...')).toBe(true)
    const chunksizeAt = tempContent.indexOf('chunksize: 9\n')
    const outlierAt = tempContent.indexOf('outlier_method: zscore\n')
    const endAt = tempContent.indexOf('\n...\n')
    expect(chunksizeAt).toBeGreaterThan(-1)
    expect(outlierAt).toBeGreaterThan(-1)
    expect(endAt).toBeGreaterThan(outlierAt)
    expect(tempContent).toContain('outlier_chain: []\n')
    expect(await readFile(markerConfig, 'utf8')).toBe(original)
  })

  it('derives valid YAML from flow-style roots and from files with comments after the document-end marker', async () => {
    const cases = [
      {
        name: 'flow-root.yaml',
        original: '{input: data/sample.csv, value_columns: [value], outlier_chain: [mad]}\n',
      },
      {
        name: 'trailing-comment.yaml',
        original: 'input: data/sample.csv\noutlier_method: iqr\n...\n# keep this comment\n\n',
      },
      {
        name: 'duplicate-keys.yaml',
        original: 'input: data/sample.csv\nchunksize: 3\nchunksize: 5\noutlier_method: iqr\noutlier_method: mad\noutlier_chain: [percentile]\noutlier_chain: [mad]\n',
      },
    ]
    for (const entry of cases) {
      const configPath = join(root, 'configs', entry.name)
      await writeFile(configPath, entry.original)
      let derived = ''
      const runner = new ScriptedRunner(
        () => runResult({ exitCode: 2, stderr: "invalid choice: 'run'" }),
        async (request) => {
          derived = await readFile(request.args[request.args.indexOf('--config') + 1] ?? '', 'utf8')
          return runResult({ stdout: savedLine('examples/cleaned.csv', 'examples/summary.json') })
        },
      )
      const output = await toolNamed(bundleWith(runner).tools, 'scidata_run').execute({
        configPath: `configs/${entry.name}`,
        chunksize: 12,
        outlierMethod: 'zscore',
      }, context()) as ScidataToolOutput
      expect(output.ok).toBe(true)
      const parsed = parseYaml(derived, { uniqueKeys: false }) as Record<string, unknown>
      expect(parsed).toMatchObject({
        input: 'data/sample.csv',
        chunksize: 12,
        outlier_method: 'zscore',
        outlier_chain: [],
      })
      expect(await readFile(configPath, 'utf8')).toBe(entry.original)
    }
  })

  it('rejects a non-mapping or syntactically invalid source config before spawning when an override is requested', async () => {
    await writeFile(join(root, 'configs', 'sequence.yaml'), '- input\n- value\n')
    await writeFile(join(root, 'configs', 'broken.yaml'), 'input: [unterminated\n')
    for (const name of ['sequence.yaml', 'broken.yaml']) {
      const runner = new ScriptedRunner(() => runResult())
      const execute = toolNamed(bundleWith(runner).tools, 'scidata_run').execute
      await expect(execute({
        configPath: `configs/${name}`,
        outlierMethod: 'mad',
      }, context())).rejects.toMatchObject({ code: 'INVALID_CONFIG' })
      expect(runner.calls).toHaveLength(0)
    }
  })

  it('removes the temporary override config even when the CLI fails', async () => {
    let tempPath = ''
    const runner = new ScriptedRunner(async (request) => {
      tempPath = request.args[request.args.indexOf('--config') + 1] ?? ''
      return runResult({ exitCode: 1, stderr: '[error] simulated pipeline failure\n' })
    })
    const output = await toolNamed(bundleWith(runner).tools, 'scidata_run').execute({
      configPath: 'configs/demo.yaml',
      chunksize: 5,
    }, context()) as ScidataToolOutput
    expect(output).toMatchObject({ ok: false, exitCode: 1, error: { code: 'NON_ZERO_EXIT' } })
    expect(tempPath).not.toBe('')
    expect(tempPath).not.toBe(configReal)
    await expect(readFile(tempPath, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
  })
})

describe('scidata_validate', () => {
  it('returns the native CLI validation stdout as a successful schema-valid result', async () => {
    const runner = new ScriptedRunner(() => runResult({
      stdout: '[validate] 行数=30 列=2\n[validate] schema: OK\n[validate] quality: OK\n',
      stderr: 'note',
    }))
    const validate = toolNamed(bundleWith(runner).tools, 'scidata_validate')
    const output = await validate.execute({ configPath: 'configs/demo.yaml' }, context()) as ScidataToolOutput
    expect(runner.calls).toHaveLength(1)
    expect(runner.calls[0].args).toEqual(['-m', 'scidata_pipeline', 'validate', '--config', configReal])
    expect(output).toMatchObject({
      ok: true,
      exitCode: 0,
      summary: { kind: 'validate', mode: 'cli', valid: true },
      cleanedPath: null,
      summaryPath: null,
      stderr: 'note',
      error: null,
    })
    expect(output.stdout).toContain('[validate] schema: OK')
    expect(output.stdout).toContain('[validate] quality: OK')
    expectValidOutput(output)
  })

  it('maps a real validation failure (exit 1 after validate started) to VALIDATION_FAILED without fallback', async () => {
    const runner = new ScriptedRunner(() => runResult({
      exitCode: 1,
      stdout: '[validate] schema: FAIL\n',
      stderr: '[error] schema invalid\n',
    }))
    const validate = toolNamed(bundleWith(runner).tools, 'scidata_validate')
    const output = await validate.execute({ configPath: 'configs/demo.yaml' }, context()) as ScidataToolOutput
    expect(runner.calls).toHaveLength(1)
    expect(output).toMatchObject({ ok: false, exitCode: 1, summary: null, error: { code: 'VALIDATION_FAILED' } })
    expect(output.stdout).toContain('schema: FAIL')
    expect(output.stderr).toContain('schema invalid')
    expectValidOutput(output)
  })

  it('keeps a generic exit-1 failure without validate output as NON_ZERO_EXIT', async () => {
    const runner = new ScriptedRunner(() => runResult({
      exitCode: 1,
      stdout: '',
      stderr: '[error] config invalid: boom\n',
    }))
    const validate = toolNamed(bundleWith(runner).tools, 'scidata_validate')
    const output = await validate.execute({ configPath: 'configs/demo.yaml' }, context()) as ScidataToolOutput
    expect(runner.calls).toHaveLength(1)
    expect(output).toMatchObject({ ok: false, exitCode: 1, summary: null, error: { code: 'NON_ZERO_EXIT' } })
    expect(output.stdout).toBe('')
    expectValidOutput(output)
  })

  it('keeps a validate crash (banner/verdict already printed plus traceback) as NON_ZERO_EXIT, not a data verdict', async () => {
    const runner = new ScriptedRunner(() => runResult({
      exitCode: 1,
      stdout: '[validate] 行数=30 列=2\n[validate] schema: OK\n',
      stderr: 'Traceback (most recent call last):\n  File "quality.py", line 42, in validate_quality\nRuntimeError: boom\n',
    }))
    const validate = toolNamed(bundleWith(runner).tools, 'scidata_validate')
    const output = await validate.execute({ configPath: 'configs/demo.yaml' }, context()) as ScidataToolOutput
    expect(output).toMatchObject({ ok: false, exitCode: 1, summary: null, error: { code: 'NON_ZERO_EXIT' } })
    expect(output.stderr).toContain('Traceback (most recent call last):')
    expectValidOutput(output)
  })

  it('keeps exit-1 output that only echoes the validate banner as NON_ZERO_EXIT', async () => {
    const runner = new ScriptedRunner(() => runResult({
      exitCode: 1,
      stdout: '[validate] 行数=30 列=2\n',
      stderr: '[error] unexpected internal error\n',
    }))
    const validate = toolNamed(bundleWith(runner).tools, 'scidata_validate')
    const output = await validate.execute({ configPath: 'configs/demo.yaml' }, context()) as ScidataToolOutput
    expect(output).toMatchObject({ ok: false, exitCode: 1, summary: null, error: { code: 'NON_ZERO_EXIT' } })
    expectValidOutput(output)
  })

  it('falls back to an explicitly labelled existence-only check when validate is not a CLI subcommand', async () => {
    const fallbackConfig = join(root, 'configs', 'fallback.yaml')
    await writeFile(fallbackConfig, '# comment\ninput: data/sample.csv # inline comment\nvalue_columns: [value]\n')
    const runner = new ScriptedRunner(() => runResult({
      exitCode: 2,
      stderr: "usage: cli\ncli: error: argument command: invalid choice: 'validate' (choose from 'demo', 'clean')\n",
    }))
    const validate = toolNamed(bundleWith(runner).tools, 'scidata_validate')
    const output = await validate.execute({ configPath: 'configs/fallback.yaml' }, context()) as ScidataToolOutput
    expect(runner.calls).toHaveLength(1)
    expect(output.ok).toBe(true)
    expect(output.exitCode).toBe(0)
    expect(output.summary).toEqual({
      kind: 'validate',
      mode: 'fallback',
      valid: true,
      inputPath: await realpath(join(root, 'data', 'sample.csv')),
    })
    expect(output.cleanedPath).toBeNull()
    expect(output.summaryPath).toBeNull()
    expect(output.stdout).toContain('[validate:fallback]')
    expect(output.stdout).toContain('existence check only')
    expect(output.stdout).toContain('schema and quality rules were not run')
    expect(output.stdout).toContain('config:')
    expect(output.stdout).toContain('exists,')
    expect(output.stdout).toContain('result: OK')
    expect(output.stderr).toContain("invalid choice: 'validate'")
    expectValidOutput(output)
  })

  it('falls back when scidata_pipeline is missing, and reports missing input as VALIDATION_FAILED', async () => {
    const fallbackConfig = join(root, 'configs', 'fallback-missing.yaml')
    await writeFile(fallbackConfig, 'input: data/does-not-exist.csv\nvalue_columns: [value]\n')
    const runner = new ScriptedRunner(() => runResult({
      exitCode: 1,
      stderr: "ModuleNotFoundError: No module named 'scidata_pipeline'",
    }))
    const validate = toolNamed(bundleWith(runner).tools, 'scidata_validate')
    const output = await validate.execute({ configPath: 'configs/fallback-missing.yaml' }, context()) as ScidataToolOutput
    expect(runner.calls).toHaveLength(1)
    expect(output).toMatchObject({ ok: false, exitCode: 1, summary: null, error: { code: 'VALIDATION_FAILED' } })
    expect(output.stdout).toContain('[validate:fallback]')
    expect(output.stdout).toContain('input file not found')
    expect(output.stdout).toContain('result: FAIL')
    expect(output.stderr).toContain('ModuleNotFoundError')
    expectValidOutput(output)
  })

  it('reports a missing top-level input field as a fallback validation failure', async () => {
    const fallbackConfig = join(root, 'configs', 'fallback-no-input.yaml')
    await writeFile(fallbackConfig, 'value_columns: [value]\n')
    const runner = new ScriptedRunner(() => runResult({ exitCode: 2, stderr: "invalid choice: 'validate'" }))
    const output = await toolNamed(bundleWith(runner).tools, 'scidata_validate').execute({ configPath: 'configs/fallback-no-input.yaml' }, context()) as ScidataToolOutput
    expect(output.ok).toBe(false)
    expect(output.exitCode).toBe(1)
    expect(output.error?.code).toBe('VALIDATION_FAILED')
    expect(output.stdout).toContain('missing or empty top-level "input"')
    expectValidOutput(output)
  })

  it('maps EPERM, ENOENT, and timeout runner outcomes to structured errors', async () => {
    const runner = new ScriptedRunner(
      () => runResult({ exitCode: null, spawnError: errno('EPERM', 'spawn python EPERM') }),
      () => runResult({ exitCode: null, spawnError: errno('ENOENT', 'spawn python ENOENT') }),
      () => runResult({ exitCode: null, timedOut: true, stdout: 'partial', stderr: 'slow' }),
    )
    const validate = toolNamed(bundleWith(runner).tools, 'scidata_validate')

    const eperm = await validate.execute({ configPath: 'configs/demo.yaml' }, context()) as ScidataToolOutput
    expect(eperm).toMatchObject({ ok: false, exitCode: null, summary: null, error: { code: 'SPAWN_EPERM' } })
    expect(eperm.error?.message).toContain('EPERM')
    expect(eperm.error?.message).toContain('sandbox or OS policy')
    expectValidOutput(eperm)

    const enoent = await validate.execute({ configPath: 'configs/demo.yaml' }, context()) as ScidataToolOutput
    expect(enoent).toMatchObject({ ok: false, exitCode: null, error: { code: 'CLI_NOT_FOUND' } })
    expect(enoent.error?.message).toContain('SCIDATA_PYTHON')
    expectValidOutput(enoent)

    const timedOut = await validate.execute({ configPath: 'configs/demo.yaml' }, context()) as ScidataToolOutput
    expect(timedOut).toMatchObject({ ok: false, exitCode: null, error: { code: 'TIMEOUT' } })
    expect(timedOut.error?.message).toContain('5000 ms')
    expect(timedOut.stdout).toBe('partial')
    expect(timedOut.stderr).toBe('slow')
    expectValidOutput(timedOut)
  })

  it('forwards baselinePath to validate --baseline and accepts a drift WARN verdict', async () => {
    await writeFile(join(root, 'contract.yaml'), 'contract_version: 1\n')
    const baselineReal = await realpath(join(root, 'contract.yaml'))
    const runner = new ScriptedRunner(() => runResult({
      stdout: '[validate] 行数=30 列=2\n[validate] schema: OK\n[validate] quality: OK\n[validate] drift: WARN\n',
    }))
    const validate = toolNamed(bundleWith(runner).tools, 'scidata_validate')
    const output = await validate.execute({ configPath: 'configs/demo.yaml', baselinePath: 'contract.yaml' }, context()) as ScidataToolOutput
    expect(runner.calls).toHaveLength(1)
    expect(runner.calls[0].args).toEqual([
      '-m', 'scidata_pipeline', 'validate', '--config', configReal, '--baseline', baselineReal,
    ])
    expect(output).toMatchObject({ ok: true, exitCode: 0, summary: { kind: 'validate', mode: 'cli', valid: true } })
    expect(output.stdout).toContain('[validate] drift: WARN')
    expectValidOutput(output)
  })

  it('maps a drift FAIL verdict to VALIDATION_FAILED instead of NON_ZERO_EXIT', async () => {
    await writeFile(join(root, 'contract.yaml'), 'contract_version: 1\n')
    const baselineReal = await realpath(join(root, 'contract.yaml'))
    const runner = new ScriptedRunner(() => runResult({
      exitCode: 1,
      stdout: '[validate] 行数=30 列=2\n[validate] schema: OK\n[validate] quality: OK\n[validate] drift: FAIL\n',
      stderr: '  - value: PSI 1.84 >= 0.25\n',
    }))
    const validate = toolNamed(bundleWith(runner).tools, 'scidata_validate')
    const output = await validate.execute({ configPath: 'configs/demo.yaml', baselinePath: 'contract.yaml' }, context()) as ScidataToolOutput
    expect(runner.calls[0].args).toEqual([
      '-m', 'scidata_pipeline', 'validate', '--config', configReal, '--baseline', baselineReal,
    ])
    expect(output).toMatchObject({ ok: false, exitCode: 1, summary: null, error: { code: 'VALIDATION_FAILED' } })
    expect(output.stdout).toContain('drift: FAIL')
    expectValidOutput(output)
  })

  it('rejects invalid, missing, directory and escaping baselinePath values before spawning', async () => {
    await mkdir(join(root, 'contract-dir'), { recursive: true })
    const runner = new ScriptedRunner()
    const validate = toolNamed(bundleWith(runner).tools, 'scidata_validate')
    await expect(validate.execute({ configPath: 'configs/demo.yaml', baselinePath: '   ' }, context())).rejects.toMatchObject({ code: 'INVALID_BASELINE' })
    await expect(validate.execute({ configPath: 'configs/demo.yaml', baselinePath: '../outside.yaml' }, context())).rejects.toMatchObject({ code: 'PATH_OUTSIDE_ROOT' })
    await expect(validate.execute({ configPath: 'configs/demo.yaml', baselinePath: 'missing-contract.yaml' }, context())).rejects.toMatchObject({ code: 'BASELINE_NOT_FOUND' })
    await expect(validate.execute({ configPath: 'configs/demo.yaml', baselinePath: 'contract-dir' }, context())).rejects.toMatchObject({ code: 'INVALID_BASELINE' })
    expect(runner.calls).toHaveLength(0)
  })
})

describe('plugin entry lifecycle', () => {
  it('exports name/inject, registers all tools and the command, and disposes everything on unload', () => {
    expect(name).toBe('dsh-scidata-plugin')
    expect(inject).toEqual(['tools'])

    const registered: ToolDefinition[] = []
    const unregistered: string[] = []
    const registeredCommands: CommandDefinition[] = []
    const unregisteredCommands: string[] = []
    const cleanups: Array<() => void> = []
    const register = vi.fn((tool: ToolDefinition) => {
      registered.push(tool)
      return () => { unregistered.push(tool.name) }
    })
    const effect = vi.fn((activate: () => (() => void)) => { cleanups.push(activate()) })
    const commands = {
      register: vi.fn((command: CommandDefinition) => {
        registeredCommands.push(command)
        return () => { unregisteredCommands.push(command.name) }
      }),
    }
    const injectContext = vi.fn((dependencies: string[], activate: (scope: { effect: typeof effect; commands: typeof commands }) => void) => {
      expect(dependencies).toEqual(['commands'])
      activate({ effect, commands })
    })
    const ctx = { tools: { register }, effect, inject: injectContext } as unknown as Parameters<typeof apply>[0]
    const disposeSpy = vi.spyOn(PythonRunner.prototype, 'dispose')
    try {
      apply(ctx, { projectRoot: root })
      expect(registered.map(tool => tool.name)).toEqual([
        'scidata_demo',
        'scidata_run',
        'scidata_validate',
        'scidata_feedback',
      ])
      expect(registeredCommands.map(command => command.name)).toEqual(['scidata-audit', 'scidata-floating', 'scidata-feedback'])
      expect(injectContext).toHaveBeenCalledTimes(1)
      expect(register).toHaveBeenCalledTimes(4)
      expect(commands.register).toHaveBeenCalledTimes(3)
      expect(effect).toHaveBeenCalledTimes(8)
      expect(cleanups.every(cleanup => typeof cleanup === 'function')).toBe(true)
      expect(disposeSpy).not.toHaveBeenCalled()
      for (const cleanup of [...cleanups].reverse()) cleanup()
      expect(unregisteredCommands).toEqual(['scidata-feedback', 'scidata-floating', 'scidata-audit'])
      expect(unregistered).toEqual(['scidata_feedback', 'scidata_validate', 'scidata_run', 'scidata_demo'])
      expect(disposeSpy).toHaveBeenCalledTimes(1)
    } finally {
      disposeSpy.mockRestore()
    }
  })
})
