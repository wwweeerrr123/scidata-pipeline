/** A cleanup callback returned by every registration point. */
export type Disposer = () => void

/**
 * Name-keyed registry shared by every extension point of the plugin (tools,
 * commands, feedback channels, feature services).
 *
 * `register` returns its own idempotent disposer and refuses empty or
 * duplicate ids, so two features can never silently shadow each other and a
 * partial unload cannot remove somebody else's entry.
 */
export class Registry<T> {
  private readonly map = new Map<string, T>()

  constructor(readonly kind: string) {}

  get size(): number {
    return this.map.size
  }

  has(id: string): boolean {
    return this.map.has(id)
  }

  get(id: string): T | undefined {
    return this.map.get(id)
  }

  /** Like `get`, but fails loudly instead of returning undefined. */
  require(id: string): T {
    const value = this.map.get(id)
    if (value === undefined) throw new Error(`${this.kind} "${id}" is not registered`)
    return value
  }

  ids(): string[] {
    return [...this.map.keys()]
  }

  list(): T[] {
    return [...this.map.values()]
  }

  entries(): Array<[string, T]> {
    return [...this.map.entries()]
  }

  /** Register one item. Throws on blank/duplicate ids before changing state. */
  register(id: string, item: T): Disposer {
    this.assertFreshId(id)
    this.map.set(id, item)
    let disposed = false
    return () => {
      if (disposed) return
      disposed = true
      if (this.map.get(id) === item) this.map.delete(id)
    }
  }

  /**
   * Register many items, checking every id first so a duplicate leaves the
   * registry untouched. Returns one disposer that removes them in reverse.
   */
  registerAll(entries: Iterable<readonly [string, T]>): Disposer {
    const pending = [...entries]
    const seen = new Set<string>()
    for (const [id] of pending) {
      this.assertFreshId(id)
      if (seen.has(id)) throw new Error(`${this.kind} "${id}" is already registered`)
      seen.add(id)
    }
    const disposers = pending.map(([id, item]) => this.register(id, item))
    return () => {
      for (const dispose of disposers.reverse()) dispose()
    }
  }

  /** Drop every entry (used when the owning plugin unloads). */
  clear(): void {
    this.map.clear()
  }

  private assertFreshId(id: string): void {
    if (typeof id !== 'string' || id.trim() === '') {
      throw new RangeError(`${this.kind} id must be a non-empty string`)
    }
    if (this.map.has(id)) throw new Error(`${this.kind} "${id}" is already registered`)
  }
}