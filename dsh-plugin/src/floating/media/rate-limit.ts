/**
 * Shared token-bucket throughput limiter for background media downloads
 * (0.3.39). Rate is expressed in bytes/second; 0 disables limiting.
 *
 * Serialized scheduling guarantees aggregate throughput stays under the cap
 * even with multiple Range workers. Injectable clock/sleep keeps unit tests
 * deterministic without real waiting.
 */

export interface RateLimiterClock {
  now(): number
  sleep(ms: number, signal?: AbortSignal): Promise<void>
}

function abortError(): Error {
  const error = new Error('Aborted')
  error.name = 'AbortError'
  return error
}

const defaultClock: RateLimiterClock = {
  now: () => Date.now(),
  sleep: (ms, signal) => new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(abortError()); return }
    const timer = setTimeout(() => { cleanup(); resolve() }, Math.max(1, ms))
    timer.unref?.()
    const onAbort = (): void => { cleanup(); reject(abortError()) }
    const cleanup = (): void => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  }),
}

export class TokenBucketRateLimiter {
  private rateBytesPerSec: number
  private nextAvailableAt: number
  private chain: Promise<void> = Promise.resolve()
  private readonly clock: RateLimiterClock
  private epoch = new AbortController()

  constructor(bytesPerSecond = 0, clock: RateLimiterClock = defaultClock) {
    this.clock = clock
    this.rateBytesPerSec = Math.max(0, Number.isFinite(bytesPerSecond) ? bytesPerSecond : 0)
    this.nextAvailableAt = this.clock.now()
  }

  get rate(): number {
    return this.rateBytesPerSec
  }

  /** Apply a new rate immediately: pending waits wake up and re-reserve at the new cap. */
  setRate(bytesPerSecond: number): void {
    const next = Math.max(0, Number.isFinite(bytesPerSecond) ? bytesPerSecond : 0)
    this.rateBytesPerSec = next
    this.nextAvailableAt = this.clock.now()
    const previous = this.epoch
    this.epoch = new AbortController()
    try { previous.abort() } catch { /* already aborted */ }
  }

  /** Wait until `bytes` may be transferred through the shared cap. */
  acquire(bytes: number, signal?: AbortSignal): Promise<void> {
    const size = Math.max(0, Number.isFinite(bytes) ? bytes : 0)
    if (this.rateBytesPerSec <= 0 || size <= 0) {
      return signal?.aborted ? Promise.reject(abortError()) : Promise.resolve()
    }
    const run = async (): Promise<void> => {
      while (true) {
        if (signal?.aborted) throw abortError()
        const rate = this.rateBytesPerSec
        if (rate <= 0) return
        const epoch = this.epoch
        const now = this.clock.now()
        const start = Math.max(now, this.nextAvailableAt)
        this.nextAvailableAt = start + (size / rate) * 1000
        const wait = start - now
        if (wait <= 0) return
        const waitSignal = signal ? anySignal(signal, epoch.signal) : epoch.signal
        try {
          await this.clock.sleep(wait, waitSignal)
        } catch (error) {
          if (signal?.aborted) throw abortError()
          if (epoch !== this.epoch) continue // rate changed while waiting: re-reserve at new rate
          if (error instanceof Error && error.name === 'AbortError') return
          throw error
        }
        if (epoch !== this.epoch) continue
        return
      }
    }
    const task = this.chain.then(run)
    this.chain = task.catch(() => {})
    return task
  }
}

function anySignal(first: AbortSignal, second: AbortSignal): AbortSignal {
  if (first.aborted) return first
  if (second.aborted) return second
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.any === 'function') return AbortSignal.any([first, second])
  const controller = new AbortController()
  const abort = (): void => { if (!controller.signal.aborted) controller.abort() }
  first.addEventListener('abort', abort, { once: true })
  second.addEventListener('abort', abort, { once: true })
  return controller.signal
}
