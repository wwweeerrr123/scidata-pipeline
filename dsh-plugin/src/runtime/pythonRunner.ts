import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process'

/** Default wall-clock budget for one Python CLI invocation. */
export const DEFAULT_TIMEOUT_MS = 60_000

/** Default graceful-kill window before a timed-out or aborted child is force-killed. */
export const DEFAULT_KILL_GRACE_MS = 2_000

/** Default per-stream capture limit (stdout and stderr are bounded independently). */
export const DEFAULT_MAX_OUTPUT_BYTES = 32 * 1024

/** Hard upper bound accepted by config helpers for one captured stream. */
export const MAX_OUTPUT_BYTES_LIMIT = 4 * 1024 * 1024

/** Lower bound that still leaves room for meaningful head and tail output. */
export const MIN_OUTPUT_BYTES = 1_024

/** Extra time after SIGKILL (or taskkill) before abandoning an unresponsive pipe. */
const HARD_STOP_DELAY_MS = 1_000

/** The subset of Node's spawn signature the runner depends on (injectable for tests). */
export type SpawnFunction = (
  command: string,
  args: readonly string[],
  options: SpawnOptions,
) => ChildProcess

/**
 * Signals or force-kills one child (and its descendants when the runner knows
 * how). Injectable so tests can assert the escalation policy without touching
 * real processes.
 */
export type KillTreeFunction = (
  child: ChildProcess,
  signal: NodeJS.Signals,
  force: boolean,
) => void

export interface PythonRunnerOptions {
  /** Override child_process.spawn in unit tests. */
  spawnImpl?: SpawnFunction
  /** Override process-tree termination in unit tests. */
  killTreeImpl?: KillTreeFunction
  defaultTimeoutMs?: number
  killGraceMs?: number
  /** Maximum bytes retained from each of stdout and stderr (head + tail are kept). */
  maxOutputBytes?: number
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

/**
 * Bounded capture for one output stream. Memory stays O(limit): once the
 * stream exceeds the limit only the leading half and a rolling trailing half
 * are retained, and a marker records how many bytes were dropped from the
 * middle. Keeping the tail preserves summary-path lines printed at exit.
 * Head and tail cuts are moved to UTF-8 code-point boundaries so the returned
 * text never contains a replacement character produced by our own slicing.
 */
function utf8HeadEnd(buffer: Buffer, maxBytes: number): number {
  if (buffer.length <= maxBytes) return buffer.length
  let end = maxBytes
  // A continuation byte at the cut means we split a multi-byte code point;
  // back up to that code point's leading byte and exclude it from the head.
  while (end > 0 && ((buffer[end] as number) & 0xc0) === 0x80) end -= 1
  return end
}

function utf8TailStart(buffer: Buffer, maxBytes: number): number {
  let start = Math.max(0, buffer.length - maxBytes)
  if (start === 0) return 0
  // If the tail would begin inside a code point, advance past its remaining
  // continuation bytes to the next leading byte.
  while (start < buffer.length && ((buffer[start] as number) & 0xc0) === 0x80) start += 1
  return start
}

class BoundedOutput {
  private readonly chunks: Buffer[] = []
  private head: Buffer = Buffer.alloc(0)
  private tail: Buffer = Buffer.alloc(0)
  private readonly headBudget: number
  private readonly tailBudget: number
  private overflowed = false
  private totalBytes = 0

  constructor(private readonly limit: number) {
    this.headBudget = Math.ceil(limit / 2)
    this.tailBudget = Math.floor(limit / 2)
  }

  push(chunk: string | Buffer): void {
    const buffer = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk
    if (buffer.length === 0) return
    this.totalBytes += buffer.length

    if (!this.overflowed) {
      this.chunks.push(buffer)
      if (this.totalBytes <= this.limit) return
      // First overflow: split everything seen so far into a fixed head and a
      // tail that is subsequently rolled forward without growing.
      const all = Buffer.concat(this.chunks)
      this.chunks.length = 0
      this.overflowed = true
      const headEnd = utf8HeadEnd(all, this.headBudget)
      const tailStart = Math.max(headEnd, utf8TailStart(all, this.tailBudget))
      this.head = Buffer.from(all.subarray(0, headEnd))
      this.tail = Buffer.from(all.subarray(tailStart))
      return
    }

    const combined = this.tail.length === 0 ? buffer : Buffer.concat([this.tail, buffer])
    this.tail = combined.length > this.tailBudget
      ? Buffer.from(combined.subarray(utf8TailStart(combined, this.tailBudget)))
      : Buffer.from(combined)
  }

  text(): string {
    if (!this.overflowed) return Buffer.concat(this.chunks).toString('utf8')
    const omitted = Math.max(0, this.totalBytes - this.head.length - this.tail.length)
    return `${this.head.toString('utf8')}\n...[output truncated: ${omitted} bytes omitted]...\n${this.tail.toString('utf8')}`
  }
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
  return new Error(String(error)) as NodeJS.ErrnoException
}

/**
 * Windows process-tree kill. `taskkill /T` can only discover descendants while
 * their parent is still alive, so this runs as the FIRST termination step on
 * Windows (never after the direct child has already exited). If taskkill is
 * unavailable or fails, the callback falls back to killing the direct child.
 */
function taskkillTree(pid: number, fallback: () => void): void {
  let fellBack = false
  const fallbackOnce = (): void => {
    if (fellBack) return
    fellBack = true
    fallback()
  }
  try {
    const killer = spawn('taskkill', ['/pid', String(pid), '/t', '/f'], {
      stdio: 'ignore',
      windowsHide: true,
    })
    killer.on('error', fallbackOnce)
    killer.on('exit', (code) => {
      if (code !== 0) fallbackOnce()
    })
    killer.unref()
  } catch {
    fallbackOnce()
  }
}

/**
 * Asynchronous, cancellable Python child-process runner.
 *
 * Design notes:
 * - uses spawn (never spawnSync), shell:false and an argument array;
 * - observes the caller's AbortSignal explicitly and propagates AbortError;
 *   POSIX also forwards it to spawn and kills the detached process group;
 * - on Windows terminates the whole tree with `taskkill /T /F` while the
 *   parent is still alive (spawn does not receive the caller signal there,
 *   because Node's default direct-child kill would orphan descendants before
 *   taskkill could run);
 * - waits for the child's close event before settling, with a bounded hard-stop
 *   fallback if an orphaned pipe never closes;
 * - keeps stdout/stderr bounded while retaining their head and tail;
 * - keeps a registry of live children so dispose() can kill them on unload.
 */
export class PythonRunner {
  private readonly spawnImpl: SpawnFunction
  private readonly killTreeImpl: KillTreeFunction
  private readonly defaultTimeoutMs: number
  private readonly killGraceMs: number
  private readonly maxOutputBytes: number
  private readonly realChildren = new WeakSet<ChildProcess>()
  private readonly active = new Map<ChildProcess, () => void>()
  private disposed = false

  constructor(options: PythonRunnerOptions = {}) {
    this.spawnImpl = options.spawnImpl ?? (spawn as SpawnFunction)
    this.defaultTimeoutMs = options.defaultTimeoutMs ?? DEFAULT_TIMEOUT_MS
    this.killGraceMs = options.killGraceMs ?? DEFAULT_KILL_GRACE_MS
    this.maxOutputBytes = options.maxOutputBytes ?? DEFAULT_MAX_OUTPUT_BYTES
    if (!Number.isFinite(this.defaultTimeoutMs) || this.defaultTimeoutMs <= 0) {
      throw new RangeError('defaultTimeoutMs must be a positive finite number')
    }
    if (!Number.isFinite(this.killGraceMs) || this.killGraceMs < 0) {
      throw new RangeError('killGraceMs must be a non-negative finite number')
    }
    if (!Number.isInteger(this.maxOutputBytes) || this.maxOutputBytes < 64) {
      throw new RangeError('maxOutputBytes must be an integer of at least 64')
    }
    this.killTreeImpl = options.killTreeImpl ?? ((child, signal, force) => {
      this.killTree(child, signal, force)
    })
  }

  /** Number of live children tracked for unload-time cleanup (useful in tests). */
  get activeCount(): number {
    return this.active.size
  }

  /**
   * Terminate one child. POSIX children run in their own process group while
   * we know they are real. Real Windows children are killed as a tree on the
   * first attempt, while the parent PID is still valid.
   */
  private killTree(child: ChildProcess, signal: NodeJS.Signals, force: boolean): void {
    if (this.realChildren.has(child) && typeof child.pid === 'number' && child.pid > 0) {
      if (process.platform === 'win32') {
        const pid = child.pid
        taskkillTree(pid, () => {
          try {
            child.kill(force ? 'SIGKILL' : signal)
          } catch {
            // The process may already have exited.
          }
        })
        return
      }
      try {
        process.kill(-child.pid, signal)
        return
      } catch (error) {
        // ESRCH means it already exited. Otherwise fall back to the direct
        // handle below (for example a fake or unusually spawned process).
        if ((error as NodeJS.ErrnoException).code === 'ESRCH') return
      }
    }
    try {
      child.kill(force ? 'SIGKILL' : signal)
    } catch {
      // The process may already have exited; the forced kill below is best-effort.
    }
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
      const stdout = new BoundedOutput(this.maxOutputBytes)
      const stderr = new BoundedOutput(this.maxOutputBytes)
      let settled = false
      let timedOut = false
      let aborted = false
      let forceKilled = false
      let timeoutTimer: NodeJS.Timeout | undefined
      let forceKillTimer: NodeJS.Timeout | undefined
      let hardStopTimer: NodeJS.Timeout | undefined

      const cleanup = (): void => {
        if (timeoutTimer) clearTimeout(timeoutTimer)
        if (forceKillTimer) clearTimeout(forceKillTimer)
        if (hardStopTimer) clearTimeout(hardStopTimer)
        timeoutTimer = undefined
        forceKillTimer = undefined
        hardStopTimer = undefined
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

      // If a killed child leaves a grandchild holding stdout/stderr open, close
      // may never arrive. Settle with the best available outcome after a short
      // grace period instead of leaking a forever-pending tool call.
      const scheduleHardStop = (): void => {
        if (settled || hardStopTimer) return
        hardStopTimer = setTimeout(() => {
          if (settled) return
          if (aborted) {
            settleReject(toAbortError(signal))
            return
          }
          settleResolve({
            exitCode: null,
            signal: 'SIGKILL',
            stdout: stdout.text(),
            stderr: stderr.text(),
            timedOut,
          })
        }, HARD_STOP_DELAY_MS)
        hardStopTimer.unref?.()
      }

      const forceKill = (): void => {
        if (settled) return
        if (forceKillTimer) {
          clearTimeout(forceKillTimer)
          forceKillTimer = undefined
        }
        if (!forceKilled) {
          forceKilled = true
          if (child) this.killTreeImpl(child, 'SIGKILL', true)
        }
        scheduleHardStop()
      }

      const terminate = (): void => {
        if (!child || settled || forceKillTimer || forceKilled) return
        this.killTreeImpl(child, 'SIGTERM', false)
        forceKillTimer = setTimeout(forceKill, this.killGraceMs)
        forceKillTimer.unref?.()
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

      // Register OUR abort listener before spawn(). Node's built-in `signal`
      // option installs its own listener during spawn; on POSIX abort it kills
      // only the direct child and emits an AbortError event. Registering first
      // guarantees our process-group SIGTERM runs while the parent/group can
      // still be resolved, instead of settling early and removing this listener
      // before the descendants have been signalled.
      signal?.addEventListener('abort', onAbort, { once: true })

      try {
        // On POSIX, forwarding the signal lets Node begin terminating the
        // child while our listener kills the whole group. On Windows Node's
        // built-in abort handling only kills the direct child immediately,
        // which would let descendants outlive a later taskkill; the explicit
        // listener below is therefore the sole abort path on Windows.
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
          // A new process group on POSIX lets killTree reach grandchildren.
          detached: process.platform !== 'win32',
          stdio: ['ignore', 'pipe', 'pipe'],
          signal: process.platform === 'win32' ? undefined : signal,
        })
      } catch (error) {
        // On POSIX a signal forwarded to spawn can abort between the pre-check
        // above and spawn() itself; Node then throws AbortError synchronously.
        // Preserve the cancellation contract instead of reporting a spawnError.
        if (signal?.aborted) {
          settleReject(toAbortError(signal))
          return
        }
        if (error instanceof Error && error.name === 'AbortError') {
          settleReject(error)
          return
        }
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
      if (this.spawnImpl === (spawn as SpawnFunction)) this.realChildren.add(runningChild)
      this.active.set(runningChild, forceKill)
      runningChild.stdout?.on('data', (chunk: string | Buffer) => {
        stdout.push(chunk)
      })
      runningChild.stderr?.on('data', (chunk: string | Buffer) => {
        stderr.push(chunk)
      })

      runningChild.once('error', (error: Error) => {
        if (settled) return
        if (aborted || signal?.aborted) {
          // Node's own forwarded-signal handling emits an AbortError event (and
          // may kill only the direct child) before `close`. Make sure the tree
          // is signalled, but keep the same cancellation contract as our
          // explicit listener: wait for close, with the bounded hard-stop.
          aborted = true
          terminate()
          scheduleHardStop()
          return
        }
        settleResolve({
          exitCode: null,
          signal: null,
          stdout: stdout.text(),
          stderr: stderr.text(),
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
          stdout: stdout.text(),
          stderr: stderr.text(),
          timedOut,
        })
      })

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
   * Kill every live child immediately. Called by the plugin disposer when the
   * bundle unloads; pending run() promises settle from close (or the bounded
   * hard-stop fallback). Safe to call more than once.
   */
  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    const running = [...this.active.values()]
    this.active.clear()
    for (const forceKill of running) forceKill()
  }
}
