/**
 * Deterministic lifecycle management shared by the composition root and
 * long-lived adapters.
 *
 * - `SyncLifecycleScope` preserves the plugin feature runtime's synchronous
 *   reverse-order disposal contract.
 * - `AsyncLifecycleScope` is for detached server/media controllers that need
 *   ordered async teardown with idempotency and settled error reporting.
 */
import type { Disposable, Disposer } from './contracts.ts'

export type { Disposer } from './contracts.ts'
export type AsyncDisposer = () => void | Promise<void>

/**
 * Sync, idempotent cleanup registry. Runs disposers in reverse registration
 * order and always attempts every disposer even if an earlier one throws.
 */
export class SyncLifecycleScope implements Disposable {
  private readonly entries: Array<{ label: string; dispose: Disposer }> = []
  private disposed = false

  get isDisposed(): boolean {
    return this.disposed
  }

  get size(): number {
    return this.entries.length
  }

  add(label: string, dispose: Disposer): Disposer {
    if (this.disposed) throw new Error(`lifecycle scope is already disposed; cannot add "${label}"`)
    const entry = { label, dispose }
    this.entries.push(entry)
    let removed = false
    return () => {
      if (removed) return
      removed = true
      const index = this.entries.indexOf(entry)
      if (index >= 0) this.entries.splice(index, 1)
    }
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    const pending = this.entries.splice(0).reverse()
    let firstError: unknown = null
    for (const entry of pending) {
      try {
        entry.dispose()
      } catch (error) {
        if (firstError === null) firstError = error
      }
    }
    if (firstError !== null) throw firstError
  }
}

/**
 * Async, idempotent cleanup registry. Concurrent `dispose()` calls share the
 * same promise; every disposer runs in reverse order, and failures are
 * optionally aggregated instead of leaving later resources uncleaned.
 */
export class AsyncLifecycleScope implements Disposable {
  private readonly entries: Array<{ label: string; dispose: AsyncDisposer }> = []
  private disposed = false
  private disposing: Promise<void> | null = null

  get isDisposed(): boolean {
    return this.disposed
  }

  get size(): number {
    return this.entries.length
  }

  add(label: string, dispose: AsyncDisposer): Disposer {
    if (this.disposed || this.disposing) throw new Error(`lifecycle scope is already disposed; cannot add "${label}"`)
    const entry = { label, dispose }
    this.entries.push(entry)
    let removed = false
    return () => {
      if (removed) return
      removed = true
      const index = this.entries.indexOf(entry)
      if (index >= 0) this.entries.splice(index, 1)
    }
  }

  async dispose(): Promise<void> {
    if (this.disposing) return await this.disposing
    this.disposed = true
    const pending = this.entries.splice(0).reverse()
    this.disposing = (async () => {
      const errors: unknown[] = []
      for (const entry of pending) {
        try {
          await entry.dispose()
        } catch (error) {
          errors.push(error)
        }
      }
      if (errors.length === 1) throw errors[0]
      if (errors.length > 1) throw new AggregateError(errors, 'lifecycle disposal failed')
    })()
    return await this.disposing
  }
}
