import { readFile, realpath, stat } from 'node:fs/promises'
import { dirname, isAbsolute, resolve } from 'node:path'
import {
  ToolArgsError,
  defineTool,
  type ToolDefinition,
  type ToolRunContext,
} from '@deepseek-ai/dsh-tools'
import { defineFeature, type PluginFeature } from '../core/feature.ts'
import { PythonRunner, type PythonRunResult } from '../runtime/pythonRunner.ts'
import { createAuditCommand } from './audit.ts'
import { createFloatingCommand } from '../floating/command.ts'
import { SciDataCli, type DemoArgs, type RunArgs, type ValidateArgs } from './cli.ts'
import {
  OUTLIER_METHODS,
  ScidataToolError,
  formatError,
  resolveMaxOutputBytes,
  resolveTimeoutMs,
  scidataConfigSection,
  type ScidataConfig,
} from './config.ts'
import type { ResolvedScidataPaths } from './paths.ts'
import {
  finalizeRunOutput,
  formatScidataOutput,
  isValidationVerdictFailure,
  mapRunFailure,
  scidataOutputSchema,
  type ScidataToolOutput,
} from './output.ts'

/** Options the scidata feature reads from the plugin runtime options. */
export interface ScidataToolRuntimeOptions {
  /** Environment snapshot used for defaults and passed to the Python child. */
  env?: NodeJS.ProcessEnv
  /** Inject a runner (tests). The returned bundle owns and disposes it. */
  runner?: PythonRunner
}

/**
 * Minimal fallback used only when the Python validate subcommand/CLI is
 * unavailable. It reads the simple top-level `input:` scalar and checks that
 * the config and its input file exist; it deliberately does not claim to run
 * schema or quality validation.
 */
function extractTopLevelScalar(text: string, key: string): string | undefined {
  const pattern = new RegExp(`^${key}\\s*:\\s*(.*)$`)
  for (const rawLine of text.split(/\r?\n/)) {
    if (rawLine.length === 0 || /^\s/.test(rawLine) || rawLine.trimStart().startsWith('#')) continue
    const match = pattern.exec(rawLine.trimEnd())
    if (!match) continue
    let value = match[1].trim()
    if (value.startsWith("'")) {
      const end = value.indexOf("'", 1)
      return end > 0 ? value.slice(1, end) : undefined
    }
    if (value.startsWith('"')) {
      const end = value.indexOf('"', 1)
      return end > 0 ? value.slice(1, end) : undefined
    }
    const commentAt = value.search(/\s#/)
    if (commentAt >= 0) value = value.slice(0, commentAt).trim()
    return value.length > 0 ? value : undefined
  }
  return undefined
}

async function resolveConfigInput(rawInput: string, paths: ResolvedScidataPaths): Promise<string | null> {
  const candidates = isAbsolute(rawInput)
    ? [resolve(rawInput)]
    : [resolve(paths.projectRoot, rawInput), resolve(dirname(paths.configPath), rawInput)]
  for (const candidate of candidates) {
    try {
      const real = await realpath(candidate)
      const info = await stat(real)
      if (info.isFile()) return real
    } catch {
      // Try the next candidate.
    }
  }
  return null
}

function validationFallbackFailure(notes: string[], stderr: string, message: string): ScidataToolOutput {
  const stdout = `${notes.join('\n')}\n[validate:fallback] result: FAIL (${message})\n`
  return {
    ok: false,
    exitCode: 1,
    summary: null,
    cleanedPath: null,
    summaryPath: null,
    stdout,
    stderr,
    error: { code: 'VALIDATION_FAILED', message },
  }
}

async function runValidateFallback(paths: ResolvedScidataPaths, stderr: string): Promise<ScidataToolOutput> {
  const notes = [
    '[validate:fallback] scidata_pipeline CLI validate is unavailable; performed local config/file existence check only (schema and quality rules were not run).',
  ]
  let text: string
  try {
    text = await readFile(paths.configPath, 'utf8')
  } catch (error) {
    return validationFallbackFailure(notes, stderr, `config file is unreadable: ${paths.configPath} (${formatError(error)})`)
  }
  notes.push(`[validate:fallback] config: ${paths.configPath} (readable)`)
  const rawInput = extractTopLevelScalar(text, 'input')
  if (rawInput === undefined) {
    return validationFallbackFailure(notes, stderr, 'missing or empty top-level "input" scalar in config')
  }
  const inputPath = await resolveConfigInput(rawInput, paths)
  if (inputPath === null) {
    return validationFallbackFailure(notes, stderr, `input file not found (or not a regular file): ${rawInput}`)
  }
  let size = 0
  try {
    size = (await stat(inputPath)).size
  } catch (error) {
    return validationFallbackFailure(notes, stderr, `input file cannot be inspected: ${inputPath} (${formatError(error)})`)
  }
  notes.push(`[validate:fallback] input: ${inputPath} (exists, ${size} bytes)`)
  notes.push('[validate:fallback] result: OK (existence-only check)')
  return {
    ok: true,
    exitCode: 0,
    summary: { kind: 'validate', mode: 'fallback', valid: true, inputPath },
    cleanedPath: null,
    summaryPath: null,
    stdout: `${notes.join('\n')}\n`,
    stderr,
    error: null,
  }
}

/** Session workspace directory from the tool context (exec.cwd or agent session header). */
function toolWorkspaceDir(exec: ToolRunContext): string | null {
  try {
    const raw = exec as unknown as { cwd?: unknown; agent?: { session?: { header?: { cwd?: unknown } } } }
    if (typeof raw.cwd === 'string' && raw.cwd.trim() !== '') return raw.cwd.trim()
    const fromSession = raw.agent?.session?.header?.cwd
    return typeof fromSession === 'string' && fromSession.trim() !== '' ? fromSession.trim() : null
  } catch {
    return null
  }
}

async function executeDemo(args: DemoArgs, exec: ToolRunContext, cli: SciDataCli): Promise<ScidataToolOutput> {
  const { paths, run } = await cli.demo(args, exec.signal, toolWorkspaceDir(exec))
  return await finalizeRunOutput(run, paths.workdir, cli.runtime.timeoutMs)
}

async function executeRun(args: RunArgs, exec: ToolRunContext, cli: SciDataCli): Promise<ScidataToolOutput> {
  if (args.chunksize !== undefined && (!Number.isInteger(args.chunksize) || args.chunksize < 1)) {
    throw new ToolArgsError(['chunksize: must be a positive integer'])
  }
  const attempt = await cli.run(args, exec.signal, toolWorkspaceDir(exec))
  try {
    return await finalizeRunOutput(attempt.run, attempt.paths.workdir, cli.runtime.timeoutMs)
  } finally {
    await attempt.cleanup()
  }
}

async function executeValidate(args: ValidateArgs, exec: ToolRunContext, cli: SciDataCli): Promise<ScidataToolOutput> {
  const outcome = await cli.validate(args, exec.signal, toolWorkspaceDir(exec))
  if (outcome.kind === 'fallback') {
    return await runValidateFallback(outcome.paths, outcome.stderr)
  }
  const run: PythonRunResult = outcome.run
  const mapped = mapRunFailure(run, cli.runtime.timeoutMs)
  if (!mapped) {
    return {
      ok: true,
      exitCode: run.exitCode,
      summary: { kind: 'validate', mode: 'cli', valid: true },
      cleanedPath: null,
      summaryPath: null,
      stdout: run.stdout,
      stderr: run.stderr,
      error: null,
    }
  }
  // Only an explicit schema/quality verdict without a traceback is a data
  // verdict (still ok:false, but with the dedicated code); crashes and other
  // non-zero exits remain NON_ZERO_EXIT.
  if (isValidationVerdictFailure(run)) {
    return {
      ...mapped,
      error: {
        code: 'VALIDATION_FAILED',
        message: 'SciData CLI validate reported validation failure (exit code 1); see stdout/stderr for details.',
      },
    }
  }
  return mapped
}

const workdirParameter = {
  type: 'string',
  description: 'Optional working directory for the Python process. Relative paths resolve against projectRoot; absolute paths and symlinks must stay inside projectRoot. Defaults to projectRoot.',
} as const

/** Tool definitions for one CLI adapter: scidata_demo, scidata_run, scidata_validate. */
export function createScidataTools(cli: SciDataCli): ToolDefinition[] {
  const scidataDemo = defineTool({
    name: 'scidata_demo',
    description: 'Run the SciData-Pipeline end-to-end demo through the existing Python CLI. Prefers `python -m scidata_pipeline demo`; if that module/subcommand is unavailable it falls back to the legacy `src/run_batch.py --config <config>` entry. A non-default configPath is honored through the legacy entry. Returns {ok, exitCode, summary, cleanedPath, summaryPath, stdout, stderr, error} and writes demo outputs under workdir/scidata-demo for the native demo. This is a TS wrapper around Python; it does not reimplement cleaning.',
    parameters: {
      configPath: {
        type: 'string',
        description: 'Optional YAML config path. Defaults to configs/demo.yaml under projectRoot. Relative explicit paths resolve against workdir; the realpath must stay inside projectRoot.',
      },
      workdir: workdirParameter,
    },
    output: {
      schema: scidataOutputSchema,
      render: (_args, value) => [{ type: 'text', text: formatScidataOutput(value) }],
    },
    execute: async (args, exec) => await executeDemo(args, exec, cli),
  })

  const scidataRun = defineTool({
    name: 'scidata_run',
    description: 'Run SciData-Pipeline cleaning and summary through the existing Python CLI on a YAML config. Tries `python -m scidata_pipeline run --config <config>`; v1.0.3 has no run subcommand, so it falls back to `clean --config` (or the legacy `src/run_batch.py --config` entry when the Python package is not importable). Optional chunksize/outlierMethod overrides are applied through a temporary derived YAML file next to the config; the original config is never modified. Returns {ok, exitCode, summary, cleanedPath, summaryPath, stdout, stderr, error}.',
    parameters: {
      configPath: {
        type: 'string',
        required: true,
        description: 'YAML pipeline config. Relative paths resolve against workdir; after realpath the file must be a regular file inside projectRoot.',
      },
      chunksize: {
        type: 'integer',
        description: 'Optional positive integer overriding the config chunksize (a temp derived config is created and removed automatically).',
      },
      outlierMethod: {
        type: 'string',
        enum: OUTLIER_METHODS,
        description: 'Optional outlier method override: iqr, mad, zscore, or percentile. Clears any existing outlier_chain in the temp derived config.',
      },
      workdir: workdirParameter,
    },
    output: {
      schema: scidataOutputSchema,
      render: (_args, value) => [{ type: 'text', text: formatScidataOutput(value) }],
    },
    execute: async (args, exec) => await executeRun(args, exec, cli),
  })

  const scidataValidate = defineTool({
    name: 'scidata_validate',
    description: 'Validate a SciData-Pipeline dataset/config with `python -m scidata_pipeline validate --config <config> [--baseline <contract.yaml>]`. Pass baselinePath to run the P0 schema/distribution drift gate generated by `scidata profile`. If the validate subcommand/CLI is unavailable, falls back explicitly to a local existence-only check of the config and its top-level input file; the fallback is labelled [validate:fallback] and does not run schema, drift or quality rules. Returns {ok, exitCode, summary, cleanedPath, summaryPath, stdout, stderr, error}.',
    parameters: {
      configPath: {
        type: 'string',
        required: true,
        description: 'YAML pipeline config. Relative paths resolve against workdir; after realpath the file must be a regular file inside projectRoot.',
      },
      baselinePath: {
        type: 'string',
        description: 'Optional contract.yaml generated by `scidata profile`. Enables schema and distribution drift checks; relative paths resolve against workdir and the realpath must stay inside projectRoot.',
      },
      workdir: workdirParameter,
    },
    output: {
      schema: scidataOutputSchema,
      render: (_args, value) => [{ type: 'text', text: formatScidataOutput(value) }],
    },
    execute: async (args, exec) => await executeValidate(args, exec, cli),
  })

  return [scidataDemo, scidataRun, scidataValidate]
}

/**
 * The SciData tools feature: owns the `projectRoot`/`pythonPath`/`timeoutMs`/
 * `maxOutputBytes` config keys, builds the CLI adapter and publishes the
 * three SciData tools plus the `runner`/`cli` services.
 */
export const scidataFeature: PluginFeature<ScidataToolRuntimeOptions, ScidataConfig> = defineFeature({
  id: 'scidata',
  config: scidataConfigSection,
  setup({ config, options }) {
    const env = options.env ?? process.env
    const timeoutMs = resolveTimeoutMs(config.timeoutMs, env)
    const maxOutputBytes = resolveMaxOutputBytes(config.maxOutputBytes, env)
    const rawPythonPath = config.pythonPath ?? env.SCIDATA_PYTHON ?? 'python'
    if (typeof rawPythonPath !== 'string' || rawPythonPath.trim() === '') {
      throw new ScidataToolError('INVALID_CONFIG', 'pythonPath must be a non-empty string')
    }
    const configuredPythonPath = (config.pythonPath ?? env.SCIDATA_PYTHON ?? '').trim()
    const projectRoot = config.projectRoot ?? env.SCIDATA_PROJECT_ROOT ?? process.cwd()
    const runner = options.runner ?? new PythonRunner({ defaultTimeoutMs: timeoutMs, maxOutputBytes })
    const cli = new SciDataCli({ runner, projectRoot, pythonPath: rawPythonPath.trim(), timeoutMs, env })
    return {
      tools: createScidataTools(cli),
      commands: [
        createAuditCommand({ projectRoot, env }),
        createFloatingCommand({ projectRoot, env, pythonPath: configuredPythonPath || undefined }),
      ],
      services: { runner, cli },
      disposers: [() => runner.dispose()],
    }
  },
})