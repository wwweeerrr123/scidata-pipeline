import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import type { ChildProcess, SpawnOptions } from 'node:child_process'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PythonRunner } from '../src/runtime/pythonRunner.ts'

class FakeChild extends EventEmitter {
  readonly stdout = new PassThrough()
  readonly stderr = new PassThrough()
  readonly kill = vi.fn((_signal?: NodeJS.Signals | number) => true)
  readonly pid = 4242
}

function asChild(child: FakeChild): ChildProcess {
  return child as unknown as ChildProcess
}

function makeRunner(options: { timeoutMs?: number; killGraceMs?: number } = {}) {
  const child = new FakeChild()
  const spawnImpl = vi.fn((_command: string, _args: readonly string[], _options: SpawnOptions) => asChild(child))
  const runner = new PythonRunner({
    spawnImpl,
    ...(options.timeoutMs !== undefined ? { defaultTimeoutMs: options.timeoutMs } : {}),
    ...(options.killGraceMs !== undefined ? { killGraceMs: options.killGraceMs } : {}),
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

describe('PythonRunner', () => {
  it('uses asynchronous spawn with an argument array, shell:false, and forwards the signal', async () => {
    const { child, spawnImpl, runner } = makeRunner()
    const controller = new AbortController()
    const promise = runner.run(basicRequest({ signal: controller.signal, env: { SCIDATA_TEST: 'yes' } }))

    // spawn happened synchronously, but run() has not settled before close.
    expect(spawnImpl).toHaveBeenCalledTimes(1)
    expect(spawnImpl.mock.calls[0][0]).toBe('python')
    expect(spawnImpl.mock.calls[0][1]).toEqual(['-m', 'scidata_pipeline', 'demo'])
    const spawnOptions = spawnImpl.mock.calls[0][2]
    expect(spawnOptions.shell).toBe(false)
    expect(spawnOptions.signal).toBe(controller.signal)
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
})
