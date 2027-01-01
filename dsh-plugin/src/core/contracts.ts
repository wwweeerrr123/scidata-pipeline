/**
 * Core, dependency-free contracts shared by every plugin layer.
 *
 * Architectural rule: this module may only depend on standard TypeScript
 * primitives. Host adapters, loopback server routes, media downloaders, UI
 * renderers, cleaning/audit features and feedback all point *into* `core/`
 * and never the other way around.
 */

/** JSON-like object used at module boundaries where the shape is dynamic. */
export type JsonRecord = Record<string, unknown>

/** Successful or failed parse result with human-readable validation issues. */
export type Result<T, E = string[]> =
  | { ok: true; value: T }
  | { ok: false; error: E }

/** Lightweight health contract for long-lived services and controllers. */
export interface HealthReport {
  readonly ok: boolean
  readonly detail?: string
}

/** Cleanup callback returned by every registration point. */
export type Disposer = () => void

/** A resource or service that can be torn down deterministically. */
export interface Disposable {
  dispose(): void | Promise<void>
}

/**
 * Declarative module descriptor used by architecture docs/tests to keep
 * ownership and dependency direction explicit without a runtime framework.
 */
export type ArchitectureLayer =
  | 'core'
  | 'host'
  | 'server'
  | 'media'
  | 'scidata'
  | 'cleaning'
  | 'audit'
  | 'ui'
  | 'feedback'
  | 'runtime'
  | 'wallpaper'

export interface ModuleDescriptor {
  readonly id: string
  readonly layer: ArchitectureLayer
  /** Human-readable ownership summary shown in docs/tests. */
  readonly owns: readonly string[]
  /** Module ids this module is allowed to depend on. */
  readonly dependsOn: readonly string[]
}
