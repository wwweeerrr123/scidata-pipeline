import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import type { ChildProcess, SpawnOptions } from 'node:child_process'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PythonRunner, type KillTreeFunction, type SpawnFunction } from '../src/runtime/pythonRunner.ts'

class FakeChild extends EventEmitter {
  readonly stdout = new PassThrough()
  readonly stderr = new PassThrough()
  readonly kill = vi.fn((_signal?: NodeJS.Signals | number) => true)
  readonly pid = 4242
}

function asChild(child: FakeChild): ChildProcess {
  return child as unknown as ChildProcess
}

function makeRunner(options: {
  timeoutMs?: number
  killGraceMs?: number
  maxOutputBytes?: number
  killTreeImpl?: KillTreeFunction
} = {}) {
  const child = new FakeChild()
  const spawnImpl = vi.fn((_command: string, _args: readonly string[], _options: SpawnOptions) => asChild(child))
  const runner = new PythonRunner({
    spawnImpl,
    ...(options.timeoutMs !== undefined ? { defaultTimeoutMs: options.timeoutMs } : {}),
    ...(options.killGraceMs !== undefined ? { killGraceMs: options.killGraceMs } : {}),
    ...(options.maxOutputBytes !== undefined ? { maxOutputBytes: options.maxOutputBytes } : {}),
    ...(options.killTreeImpl !== undefined ? { killTreeImpl: options.killTreeImpl } : {}),
  })
  return { child, spawnImpl, runner }
}

function basicRequest(overrides: Record<string, unknown> = {}) {
  return {
    executable: 'python',
    args: ['-m', 'scidata_pipeline', 'demo'],
    cwd: 'C:\\work',
    ...overrides,
  }
}

afterEach(() => {
  vi.useRealTimers()
})

const GRANDCHILD_PARENT_SCRIPT = [
  "const { spawn } = process.getBuiltinModule('node:child_process')",
  "const { writeFileSync } = process.getBuiltinModule('node:fs')",
  "const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', windowsHide: true })",
  'writeFileSync(process.argv[1], String(child.pid))',
  'setInterval(() => {}, 1000)',
].join('\n')

const delay = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms))

async function waitForPidFile(path: string, timeoutMs = 5_000): Promise<number> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    try {
      const pid = Number((await readFile(path, 'utf8')).trim())
      if (Number.isInteger(pid) && pid > 0) return pid
    } catch {
      // The parent has not written the PID file yet.
    }
    if (Date.now() > deadline) throw new Error(`Timed out waiting for grandchild PID file ${path}`)
    await delay(25)
  }
}

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== 'ESRCH'
  }
  if (process.platform === 'linux') {
    try {
      // A zombie still answers signal 0 but is no longer running.
      if (readFileSync(`/proc/${pid}/stat`, 'utf8').split(' ')[2] === 'Z') return false
    } catch {
      return false
    }
  }
  return true
}

async function waitForProcessExit(pid: number, timeoutMs = 5_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (isProcessAlive(pid)) {
    if (Date.now() > deadline) throw new Error(`Process ${pid} is still alive after ${timeoutMs}ms`)
    await delay(25)
  }
}

function killProcessBestEffort(pid: number): void {
  try {
    process.kill(pid, 'SIGKILL')
  } catch {
    // Already exited.
  }
}

describe('PythonRunner', () => {
  it('uses asynchronous spawn with an argument array, shell:false, and forwards the signal on POSIX', async () => {
    const { child, spawnImpl, runner } = makeRunner()
    const controller = new AbortController()
    const promise = runner.run(basicRequest({ signal: controller.signal, env: { SCIDATA_TEST: 'yes' } }))

    // spawn happened synchronously, but run() has not settled before close.
    expect(spawnImpl).toHaveBeenCalledTimes(1)
    expect(spawnImpl.mock.calls[0][0]).toBe('python')
    expect(spawnImpl.mock.calls[0][1]).toEqual(['-m', 'scidata_pipeline', 'demo'])
    const spawnOptions = spawnImpl.mock.calls[0][2]
    expect(spawnOptions.shell).toBe(false)
    // On Windows spawn must not receive the signal: Node's built-in handler
    // kills only the direct child, which would orphan descendants before our
    // taskkill /T can discover them. The explicit abort listener still applies.
    expect(spawnOptions.signal).toBe(process.platform === 'win32' ? undefined : controller.signal)
    expect(spawnOptions.cwd).toBe('C:\\work')
    expect(spawnOptions.env?.SCIDATA_TEST).toBe('yes')
    expect(spawnOptions.env?.PYTHONIOENCODING).toBe('utf-8')
    expect(runner.activeCount).toBe(1)

    child.stdout.write('hello ')
    child.stdout.write('stdout')
    child.stderr.write('warning')
    child.emit('close', 0, null)

    await expect(promise).resolves.toEqual({
      exitCode: 0,
      signal: null,
      stdout: 'hello stdout',
      stderr: 'warning',
      timedOut: false,
    })
    expect(runner.activeCount).toBe(0)
  })

  it('returns the real non-zero exit code and captured stderr instead of throwing', async () => {
    const { child, runner } = makeRunner()
    const promise = runner.run(basicRequest())
    child.stderr.write('Traceback: boom')
    child.emit('close', 7, null)

    const result = await promise
    expect(result.exitCode).toBe(7)
    expect(result.stderr).toBe('Traceback: boom')
    expect(result.timedOut).toBe(false)
    expect(result.spawnError).toBeUndefined()
  })

  it('kills a timed-out child (SIGTERM then SIGKILL), resolves with timedOut, and captures partial output', async () => {
    vi.useFakeTimers()
    const { child, runner } = makeRunner({ timeoutMs: 100, killGraceMs: 25 })
    const promise = runner.run(basicRequest())

    child.stdout.write('partial')
    await vi.advanceTimersByTimeAsync(99)
    expect(child.kill).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(1)
    expect(child.kill).toHaveBeenCalledWith('SIGTERM')
    expect(runner.activeCount).toBe(1)

    await vi.advanceTimersByTimeAsync(25)
    expect(child.kill).toHaveBeenCalledWith('SIGKILL')

    child.emit('close', null, 'SIGKILL')
    const result = await promise
    expect(result).toEqual({
      exitCode: null,
      signal: 'SIGKILL',
      stdout: 'partial',
      stderr: '',
      timedOut: true,
    })
    expect(runner.activeCount).toBe(0)
  })

  it('kills on abort, waits for close, and rejects with a propagated AbortError', async () => {
    const { child, runner } = makeRunner({ timeoutMs: 10_000, killGraceMs: 25 })
    const controller = new AbortController()
    const promise = runner.run(basicRequest({ signal: controller.signal }))
    let settled = false
    promise.then(() => { settled = true }, () => { settled = true })

    controller.abort(new Error('cancelled by test'))
    await Promise.resolve()
    expect(settled).toBe(false)
    expect(child.kill).toHaveBeenCalledWith('SIGTERM')

    child.emit('close', null, 'SIGTERM')
    await expect(promise).rejects.toMatchObject({ name: 'AbortError', message: 'cancelled by test' })
    expect(runner.activeCount).toBe(0)

    // The abort listener was removed after settling.
    child.kill.mockClear()
    controller.abort()
    expect(child.kill).not.toHaveBeenCalled()
  })

  it('preserves an AbortError reason and exposes a stable AbortError name', async () => {
    const { child, runner } = makeRunner()
    const controller = new AbortController()
    const reason = new Error('custom abort reason')
    reason.name = 'AbortError'
    const promise = runner.run(basicRequest({ signal: controller.signal }))
    controller.abort(reason)
    child.emit('close', null, 'SIGTERM')
    await expect(promise).rejects.toBe(reason)
  })

  it('waits for close when a forwarded signal emits an AbortError event before close', async () => {
    const { child, runner } = makeRunner({ timeoutMs: 10_000, killGraceMs: 25 })
    const controller = new AbortController()
    const promise = runner.run(basicRequest({ signal: controller.signal }))
    let settled = false
    promise.then(() => { settled = true }, () => { settled = true })

    controller.abort(new Error('node abort event race'))
    const abortError = new Error('The operation was aborted')
    abortError.name = 'AbortError'
    child.emit('error', abortError)
    await Promise.resolve()
    await Promise.resolve()
    // Node's forwarded-signal AbortError must not settle (and clean up the
    // active child) before the close/hard-stop path has run.
    expect(settled).toBe(false)
    expect(runner.activeCount).toBe(1)

    child.emit('close', null, 'SIGTERM')
    await expect(promise).rejects.toMatchObject({ name: 'AbortError', message: 'node abort event race' })
    expect(runner.activeCount).toBe(0)
  })

  it('rejects an already-aborted signal without spawning', async () => {
    const { spawnImpl, runner } = makeRunner()
    const controller = new AbortController()
    controller.abort('too late')
    await expect(runner.run(basicRequest({ signal: controller.signal }))).rejects.toMatchObject({
      name: 'AbortError',
      message: 'too late',
    })
    expect(spawnImpl).not.toHaveBeenCalled()
    expect(runner.activeCount).toBe(0)
  })

  it('propagates AbortError when an abort races with a synchronously failing spawn', async () => {
    const controller = new AbortController()
    const spawnImpl = vi.fn(() => {
      controller.abort(new Error('aborted during spawn'))
      const error = new Error('The operation was aborted')
      error.name = 'AbortError'
      throw error
    })
    const runner = new PythonRunner({
      spawnImpl: spawnImpl as unknown as SpawnFunction,
    })
    await expect(runner.run(basicRequest({ signal: controller.signal }))).rejects.toMatchObject({
      name: 'AbortError',
      message: 'aborted during spawn',
    })
    expect(spawnImpl).toHaveBeenCalledTimes(1)
    expect(runner.activeCount).toBe(0)
  })

  it('surfaces asynchronous spawn errors (for example EPERM/ENOENT) as spawnError', async () => {
    const { child, runner } = makeRunner()
    const promise = runner.run(basicRequest())
    const error = Object.assign(new Error('spawn python EPERM'), { code: 'EPERM' })
    child.emit('error', error)
    child.emit('close', -4058, null)

    const result = await promise
    expect(result.exitCode).toBeNull()
    expect(result.spawnError?.code).toBe('EPERM')
    expect(result.spawnError?.message).toContain('EPERM')
    expect(runner.activeCount).toBe(0)
  })

  it('surfaces a synchronous spawn throw as spawnError without leaking a live child', async () => {
    const spawnImpl = vi.fn(() => {
      throw Object.assign(new Error('sync EACCES'), { code: 'EACCES' })
    })
    const runner = new PythonRunner({ spawnImpl })
    const result = await runner.run(basicRequest())
    expect(result.exitCode).toBeNull()
    expect(result.spawnError?.code).toBe('EACCES')
    expect(runner.activeCount).toBe(0)
  })

  it('dispose kills all active children and prevents new runs', async () => {
    const { child, runner } = makeRunner()
    const promise = runner.run(basicRequest())
    expect(runner.activeCount).toBe(1)

    runner.dispose()
    expect(child.kill).toHaveBeenCalledWith('SIGKILL')
    expect(runner.activeCount).toBe(0)
    runner.dispose()
    expect(child.kill).toHaveBeenCalledTimes(1)
    await expect(runner.run(basicRequest())).rejects.toThrow(/disposed/)

    child.emit('close', null, 'SIGKILL')
    await expect(promise).resolves.toMatchObject({ exitCode: null, timedOut: false })
  })

  it('bounds each captured stream with a head/tail marker while keeping the complete stderr contract', async () => {
    const { child, runner } = makeRunner({ maxOutputBytes: 64 })
    const promise = runner.run(basicRequest())

    child.stdout.write('A'.repeat(40))
    child.stdout.write('B'.repeat(40))
    child.stderr.write(`begin-${'x'.repeat(100)}-end`)
    child.emit('close', 0, null)

    const result = await promise
    expect(result.stdout.startsWith('A'.repeat(32))).toBe(true)
    expect(result.stdout).toContain('...[output truncated: 16 bytes omitted]...')
    expect(result.stdout.endsWith('B'.repeat(32))).toBe(true)
    expect(result.stderr.startsWith('begin-')).toBe(true)
    expect(result.stderr).toContain('[output truncated:')
    expect(result.stderr.endsWith('-end')).toBe(true)
    // Never more than the configured byte budget for each stream.
    expect(Buffer.byteLength(result.stdout.replace(/\n\.\.\.\[output truncated: \d+ bytes omitted\]\.\.\.\n/, ''))).toBe(64)
  })

  it('rolls the retained tail forward across later chunks and counts every omitted byte', async () => {
    const { child, runner } = makeRunner({ maxOutputBytes: 64 })
    const promise = runner.run(basicRequest())
    child.stdout.write('A'.repeat(40))
    child.stdout.write('B'.repeat(40))
    child.stdout.write('C'.repeat(20))
    child.emit('close', 0, null)
    const { stdout } = await promise
    expect(stdout.startsWith('A'.repeat(32))).toBe(true)
    expect(stdout).toContain('[output truncated: 36 bytes omitted]')
    expect(stdout.endsWith(`${'B'.repeat(12)}${'C'.repeat(20)}`)).toBe(true)
    expect(stdout).not.toContain('B'.repeat(13))
  })

  it('cuts head and tail at UTF-8 code-point boundaries instead of emitting replacement characters', async () => {
    const { child, runner } = makeRunner({ maxOutputBytes: 1024 })
    const promise = runner.run(basicRequest())
    child.stdout.write('中'.repeat(400))
    child.stdout.write('中'.repeat(600))
    child.emit('close', 0, null)
    const { stdout } = await promise
    expect(stdout).not.toContain('\uFFFD')
    expect(stdout.startsWith('中')).toBe(true)
    expect(stdout.endsWith('中')).toBe(true)
    expect(stdout).toContain('[output truncated: 1980 bytes omitted]')
    const retained = Buffer.byteLength(stdout.replace(/\n\.\.\.\[output truncated: \d+ bytes omitted\]\.\.\.\n/, ''))
    expect(retained).toBeLessThanOrEqual(1024)
    expect(retained % 3).toBe(0)
  })

  it('escalates through the injected tree-killer with signal/force flags exactly once', async () => {
    vi.useFakeTimers()
    const killTreeImpl = vi.fn<KillTreeFunction>()
    const { child, runner } = makeRunner({ timeoutMs: 100, killGraceMs: 25, killTreeImpl })
    const promise = runner.run(basicRequest())
    await vi.advanceTimersByTimeAsync(100)
    expect(killTreeImpl).toHaveBeenCalledTimes(1)
    expect(killTreeImpl).toHaveBeenLastCalledWith(asChild(child), 'SIGTERM', false)
    await vi.advanceTimersByTimeAsync(25)
    expect(killTreeImpl).toHaveBeenCalledTimes(2)
    expect(killTreeImpl).toHaveBeenLastCalledWith(asChild(child), 'SIGKILL', true)
    await vi.advanceTimersByTimeAsync(500)
    expect(killTreeImpl).toHaveBeenCalledTimes(2)
    child.emit('close', null, 'SIGKILL')
    await expect(promise).resolves.toMatchObject({ timedOut: true })
  })

  it('hard-stops a timed-out run whose pipes never close so the tool call cannot hang forever', async () => {
    vi.useFakeTimers()
    const { child, runner } = makeRunner({ timeoutMs: 100, killGraceMs: 25 })
    const promise = runner.run(basicRequest())
    child.stdout.write('partial')
    await vi.advanceTimersByTimeAsync(124)
    expect(child.kill).toHaveBeenLastCalledWith('SIGTERM')
    await vi.advanceTimersByTimeAsync(1)
    expect(child.kill).toHaveBeenLastCalledWith('SIGKILL')
    await vi.advanceTimersByTimeAsync(999)
    let settled = false
    promise.then(() => { settled = true })
    await Promise.resolve()
    expect(settled).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    await expect(promise).resolves.toEqual({
      exitCode: null,
      signal: 'SIGKILL',
      stdout: 'partial',
      stderr: '',
      timedOut: true,
    })
    expect(runner.activeCount).toBe(0)
    // A late close after the hard stop is ignored.
    child.emit('close', null, 'SIGKILL')
  })

  it('hard-stops an uncooperative aborted run with AbortError and does not kill twice', async () => {
    vi.useFakeTimers()
    const { child, runner } = makeRunner({ timeoutMs: 10_000, killGraceMs: 25 })
    const controller = new AbortController()
    const promise = runner.run(basicRequest({ signal: controller.signal }))
    controller.abort(new Error('operator cancelled'))
    controller.abort(new Error('duplicate abort'))
    expect(child.kill).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(25)
    expect(child.kill).toHaveBeenLastCalledWith('SIGKILL')
    const rejection = expect(promise).rejects.toMatchObject({ name: 'AbortError', message: 'operator cancelled' })
    await vi.advanceTimersByTimeAsync(1_000)
    await rejection
    expect(child.kill).toHaveBeenCalledTimes(2)
    expect(runner.activeCount).toBe(0)
  })

  it('dispose hard-stops an unresponsive child even when close never arrives', async () => {
    vi.useFakeTimers()
    const killTreeImpl = vi.fn<KillTreeFunction>()
    const { child, runner } = makeRunner({ killTreeImpl })
    const promise = runner.run(basicRequest())
    runner.dispose()
    runner.dispose()
    expect(killTreeImpl).toHaveBeenCalledTimes(1)
    expect(killTreeImpl).toHaveBeenLastCalledWith(asChild(child), 'SIGKILL', true)
    expect(runner.activeCount).toBe(0)
    await vi.advanceTimersByTimeAsync(1_000)
    await expect(promise).resolves.toEqual({
      exitCode: null,
      signal: 'SIGKILL',
      stdout: '',
      stderr: '',
      timedOut: false,
    })
    child.emit('close', null, 'SIGKILL')
    expect(killTreeImpl).toHaveBeenCalledTimes(1)
  })

  it('terminates the entire real process tree on timeout so no grandchild survives', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'scidata-runner-timeout-'))
    const pidFile = join(directory, 'grandchild.pid')
    const runner = new PythonRunner({ defaultTimeoutMs: 1_500, killGraceMs: 250 })
    let grandPid: number | undefined
    try {
      const result = await runner.run({
        executable: process.execPath,
        args: ['-e', GRANDCHILD_PARENT_SCRIPT, pidFile],
        cwd: directory,
      })
      expect(result.timedOut).toBe(true)
      grandPid = await waitForPidFile(pidFile)
      await waitForProcessExit(grandPid)
      expect(isProcessAlive(grandPid)).toBe(false)
    } finally {
      if (grandPid !== undefined) killProcessBestEffort(grandPid)
      runner.dispose()
      await rm(directory, { recursive: true, force: true })
    }
  })

  it('aborts a real run with AbortError and terminates its entire process tree', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'scidata-runner-abort-'))
    const pidFile = join(directory, 'grandchild.pid')
    const runner = new PythonRunner({ defaultTimeoutMs: 30_000, killGraceMs: 250 })
    const controller = new AbortController()
    let grandPid: number | undefined
    try {
      const promise = runner.run({
        executable: process.execPath,
        args: ['-e', GRANDCHILD_PARENT_SCRIPT, pidFile],
        cwd: directory,
        signal: controller.signal,
      })
      const rejection = expect(promise).rejects.toMatchObject({ name: 'AbortError', message: 'cancel real tree' })
      grandPid = await waitForPidFile(pidFile)
      controller.abort(new Error('cancel real tree'))
      await rejection
      await waitForProcessExit(grandPid)
      expect(isProcessAlive(grandPid)).toBe(false)
    } finally {
      if (grandPid !== undefined) killProcessBestEffort(grandPid)
      runner.dispose()
      await rm(directory, { recursive: true, force: true })
    }
  })

  it('validates constructor limits for timeout, grace, and output capture', () => {
    expect(() => new PythonRunner({ defaultTimeoutMs: 0 })).toThrow(RangeError)
    expect(() => new PythonRunner({ killGraceMs: -1 })).toThrow(RangeError)
    expect(() => new PythonRunner({ maxOutputBytes: 63 })).toThrow(RangeError)
    expect(() => new PythonRunner({ maxOutputBytes: 1.5 })).toThrow(RangeError)
  })
})
