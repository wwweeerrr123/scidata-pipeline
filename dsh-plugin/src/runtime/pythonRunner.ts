import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process'

/** Default wall-clock budget for one Python CLI invocation. */
export const DEFAULT_TIMEOUT_MS = 60_000

/** Default graceful-kill window before a timed-out or aborted child is force-killed. */
export const DEFAULT_KILL_GRACE_MS = 2_000

/** The subset of Node's spawn signature the runner depends on (injectable for tests). */
export type SpawnFunction = (
  command: string,
  args: readonly string[],
  options: SpawnOptions,
) => ChildProcess

export interface PythonRunnerOptions {
  /** Override child_process.spawn in unit tests. */
  spawnImpl?: SpawnFunction
  defaultTimeoutMs?: number
  killGraceMs?: number
}

export interface PythonRunRequest {
  /** Python executable or command name (resolved through PATH). */
  executable: string
  /** Arguments passed directly to the executable; never interpreted by a shell. */
  args: readonly string[]
  /** Validated working directory. */
  cwd: string
  /** Per-invocation wall-clock timeout. Defaults to the runner's default (60s). */
  timeoutMs?: number
  /** Caller-owned cancellation signal from the DSH tool execution context. */
  signal?: AbortSignal
  /** Additional environment variables layered over process.env. */
  env?: NodeJS.ProcessEnv
}

export interface PythonRunResult {
  /** Exit code, or null when the child was killed by a signal or never started. */
  exitCode: number | null
  /** Terminating signal reported by Node's close event, if any. */
  signal: NodeJS.Signals | null
  stdout: string
  stderr: string
  /** True when the runner's timeout fired and the child was terminated. */
  timedOut: boolean
  /** Errno-style error from a failed spawn (ENOENT, EPERM, ...). */
  spawnError?: NodeJS.ErrnoException
}

function toAbortError(signal: AbortSignal | undefined): Error {
  const reason: unknown = signal?.reason
  if (reason instanceof Error && reason.name === 'AbortError') return reason
  const message = reason instanceof Error
    ? reason.message || 'The operation was aborted'
    : typeof reason === 'string' && reason.length > 0
      ? reason
      : 'The operation was aborted'
  const error = new Error(message, reason instanceof Error ? { cause: reason } : undefined)
  error.name = 'AbortError'
  return error
}

function asErrnoException(error: unknown): NodeJS.ErrnoException {
  if (error instanceof Error) return error as NodeJS.ErrnoException
  const wrapped = new Error(String(error)) as NodeJS.ErrnoException
  return wrapped
}

/**
 * Asynchronous, cancellable Python child-process runner.
 *
 * Design notes:
 * - uses spawn (never spawnSync), shell:false and an argument array;
 * - forwards the caller's AbortSignal to spawn AND kills the child on abort;
 * - waits for the child's close event before rejecting an aborted run so the
 *   tool only settles once its process has reached quiescence;
 * - kills timed-out children and reports timedOut in a structured result;
 * - keeps a registry of live children so dispose() can kill them on plugin unload.
 */
export class PythonRunner {
  private readonly spawnImpl: SpawnFunction
  private readonly defaultTimeoutMs: number
  private readonly killGraceMs: number
  private readonly active = new Set<ChildProcess>()
  private disposed = false

  constructor(options: PythonRunnerOptions = {}) {
    this.spawnImpl = options.spawnImpl ?? (spawn as SpawnFunction)
    this.defaultTimeoutMs = options.defaultTimeoutMs ?? DEFAULT_TIMEOUT_MS
    this.killGraceMs = options.killGraceMs ?? DEFAULT_KILL_GRACE_MS
    if (!Number.isFinite(this.defaultTimeoutMs) || this.defaultTimeoutMs <= 0) {
      throw new RangeError('defaultTimeoutMs must be a positive finite number')
    }
    if (!Number.isFinite(this.killGraceMs) || this.killGraceMs < 0) {
      throw new RangeError('killGraceMs must be a non-negative finite number')
    }
  }

  /** Number of live children tracked for unload-time cleanup (useful in tests). */
  get activeCount(): number {
    return this.active.size
  }

  async run(request: PythonRunRequest): Promise<PythonRunResult> {
    if (this.disposed) throw new Error('PythonRunner has been disposed')

    const timeoutMs = request.timeoutMs ?? this.defaultTimeoutMs
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
      throw new RangeError('timeoutMs must be a positive finite number')
    }
    if (request.signal?.aborted) throw toAbortError(request.signal)

    const signal = request.signal

    return await new Promise<PythonRunResult>((resolve, reject) => {
      let child: ChildProcess | undefined
      let stdout = ''
      let stderr = ''
      let settled = false
      let timedOut = false
      let aborted = false
      let timeoutTimer: NodeJS.Timeout | undefined
      let forceKillTimer: NodeJS.Timeout | undefined

      const cleanup = (): void => {
        if (timeoutTimer) clearTimeout(timeoutTimer)
        if (forceKillTimer) clearTimeout(forceKillTimer)
        timeoutTimer = undefined
        forceKillTimer = undefined
        signal?.removeEventListener('abort', onAbort)
        if (child) this.active.delete(child)
      }

      const settleResolve = (result: PythonRunResult): void => {
        if (settled) return
        settled = true
        cleanup()
        resolve(result)
      }

      const settleReject = (error: Error): void => {
        if (settled) return
        settled = true
        cleanup()
        reject(error)
      }

      const terminate = (): void => {
        if (!child) return
        try {
          child.kill('SIGTERM')
        } catch {
          // The process may already have exited; the forced kill below is best-effort.
        }
        if (!forceKillTimer) {
          forceKillTimer = setTimeout(() => {
            if (settled) return
            try {
              child?.kill('SIGKILL')
            } catch {
              // Ignore: there is nothing more the runner can do for this child.
            }
          }, this.killGraceMs)
          forceKillTimer.unref?.()
        }
      }

      // Declared as a function declaration so cleanup can remove the same listener.
      function onAbort(): void {
        if (settled || aborted) return
        aborted = true
        if (timeoutTimer) {
          clearTimeout(timeoutTimer)
          timeoutTimer = undefined
        }
        terminate()
      }

      try {
        // Passing `signal` makes Node itself abort the child as well; the explicit
        // listener keeps abort handling independent of Node's internal timing.
        child = this.spawnImpl(request.executable, [...request.args], {
          cwd: request.cwd,
          env: {
            ...process.env,
            PYTHONIOENCODING: 'utf-8',
            PYTHONUTF8: '1',
            ...request.env,
          },
          shell: false,
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'pipe'],
          signal,
        })
      } catch (error) {
        settleResolve({
          exitCode: null,
          signal: null,
          stdout: '',
          stderr: '',
          timedOut: false,
          spawnError: asErrnoException(error),
        })
        return
      }

      const runningChild = child
      this.active.add(runningChild)
      runningChild.stdout?.setEncoding('utf8')
      runningChild.stderr?.setEncoding('utf8')
      runningChild.stdout?.on('data', (chunk: string | Buffer) => {
        stdout += typeof chunk === 'string' ? chunk : chunk.toString('utf8')
      })
      runningChild.stderr?.on('data', (chunk: string | Buffer) => {
        stderr += typeof chunk === 'string' ? chunk : chunk.toString('utf8')
      })

      runningChild.once('error', (error: Error) => {
        if (settled) return
        if (aborted || signal?.aborted) {
          // A spawn AbortError or an error raised while stopping the child: the
          // caller's AbortError is the outcome that must reach DSH.
          aborted = true
          settleReject(toAbortError(signal))
          return
        }
        settleResolve({
          exitCode: null,
          signal: null,
          stdout,
          stderr,
          timedOut,
          spawnError: asErrnoException(error),
        })
      })

      runningChild.once('close', (code: number | null, closeSignal: NodeJS.Signals | null) => {
        if (settled) return
        if (aborted) {
          settleReject(toAbortError(signal))
          return
        }
        settleResolve({
          exitCode: code,
          signal: closeSignal,
          stdout,
          stderr,
          timedOut,
        })
      })

      signal?.addEventListener('abort', onAbort, { once: true })
      if (signal?.aborted) onAbort()

      if (!settled) {
        timeoutTimer = setTimeout(() => {
          if (settled || aborted) return
          timedOut = true
          terminate()
        }, timeoutMs)
        // The live child keeps the event loop alive; unref only avoids a stray
        // timer if the child has already gone away between events.
        timeoutTimer.unref?.()
      }
    })
  }

  /**
   * Kill every live child. Called by the plugin disposer when the bundle unloads;
   * pending run() promises still settle from their child's close event.
   */
  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    for (const child of this.active) {
      try {
        child.kill('SIGKILL')
      } catch {
        // Best-effort cleanup during unload.
      }
    }
    this.active.clear()
  }
}
