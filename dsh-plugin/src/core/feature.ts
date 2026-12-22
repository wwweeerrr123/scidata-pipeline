import type { CommandDefinition } from '@deepseek-ai/dsh-commands'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import { Registry, type Disposer } from './registry.ts'

export type ConfigParseResult<T> =
  | { ok: true; value: T }
  | { ok: false; issues: string[] }

/**
 * One feature's slice of the top-level plugin config. `keys` declares which
 * top-level keys the section owns; `parse` receives the whole raw object and
 * returns either the slice's validated value or human-readable issues.
 */
export interface ConfigSection<T = unknown> {
  readonly keys: readonly string[]
  parse(source: Readonly<Record<string, unknown>>): ConfigParseResult<T>
}

export function defineConfigSection<T>(section: ConfigSection<T>): ConfigSection<T> {
  return section
}

/** Declarative result of a feature's `setup`. */
export interface FeatureContribution {
  readonly tools?: readonly ToolDefinition[]
  readonly commands?: readonly CommandDefinition[]
  /** Named services other features can look up through `context.service(name)`. */
  readonly services?: Readonly<Record<string, unknown>>
  /** Extra cleanup callbacks run (in reverse feature order) on dispose. */
  readonly disposers?: readonly Disposer[]
}

export interface FeatureContext<TOptions, TConfig> {
  readonly id: string
  /** The feature's own validated config slice. */
  readonly config: TConfig
  /** Runtime options handed to the plugin runtime (injections, env, ...). */
  readonly options: TOptions
  /** Look up a service registered by a feature that was set up earlier. */
  service<T = unknown>(name: string): T | undefined
}

export interface PluginFeature<TOptions = unknown, TConfig = any> {
  readonly id: string
  readonly config?: ConfigSection<TConfig>
  setup(context: FeatureContext<TOptions, TConfig>): FeatureContribution | void
}

export function defineFeature<TOptions, TConfig = Record<string, never>>(
  feature: PluginFeature<TOptions, TConfig>,
): PluginFeature<TOptions, TConfig> {
  return feature
}

export interface ComposedPlugin {
  readonly id: string
  /** Feature ids in setup order. */
  readonly features: readonly string[]
  readonly tools: ToolDefinition[]
  readonly commands: CommandDefinition[]
  readonly services: Registry<unknown>
  /** Run every disposer in reverse order and clear the registries. Idempotent. */
  dispose(): void
}

export interface PluginRuntimeSpec<TOptions> {
  readonly id: string
  readonly features: readonly PluginFeature<TOptions>[]
}

export interface PluginRuntime<TOptions> {
  readonly id: string
  readonly featureIds: readonly string[]
  /** Top-level config keys owned by features, in feature order. */
  readonly configKeys: readonly string[]
  /** Validate a raw plugin-row config object against every feature section. */
  parseConfig(value: unknown): ConfigParseResult<Record<string, unknown>>
  /**
   * Instantiate every feature in order, collect its tools/commands/services
   * and wire a single idempotent `dispose()`.
   */
  create(value: unknown, options: TOptions): ComposedPlugin
}

function describeKeys(keys: readonly string[]): string {
  if (keys.length === 0) return 'no configuration keys'
  if (keys.length === 1) return keys[0]
  return `${keys.slice(0, -1).join(', ')}, or ${keys[keys.length - 1]}`
}

/**
 * Compose independent features into one plugin runtime.
 *
 * - Every feature id and config key must be unique (checked eagerly).
 * - `parseConfig` rejects unknown top-level keys, then lets each section
 *   validate its own keys; the validated slices are merged into one object
 *   whose shape is what `apply`/`Config` hand back.
 * - `create` runs `setup` in feature order; tools, commands and services all
 *   land in duplicate-rejecting registries, and `dispose` tears everything
 *   down in reverse order.
 */
export function createPluginRuntime<TOptions>(spec: PluginRuntimeSpec<TOptions>): PluginRuntime<TOptions> {
  const { id, features } = spec
  const featureIds = new Set<string>()
  const keys: string[] = []
  for (const feature of features) {
    if (typeof feature.id !== 'string' || feature.id.trim() === '') {
      throw new Error('plugin feature id must be a non-empty string')
    }
    if (featureIds.has(feature.id)) throw new Error(`duplicate plugin feature "${feature.id}"`)
    featureIds.add(feature.id)
    for (const key of feature.config?.keys ?? []) {
      if (keys.includes(key)) throw new Error(`config key "${key}" is claimed by more than one feature`)
      keys.push(key)
    }
  }
  const sectioned = features.filter((feature): feature is PluginFeature<TOptions> & { config: ConfigSection<unknown> } => feature.config !== undefined)

  const parseConfig = (value: unknown): ConfigParseResult<Record<string, unknown>> => {
    if (value === undefined) return { ok: true, value: {} }
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      return { ok: false, issues: [`config must be an object with ${describeKeys(keys)}`] }
    }
    const source = value as Record<string, unknown>
    const issues: string[] = []
    for (const key of Object.keys(source)) {
      if (!keys.includes(key)) issues.push(`unknown config key "${key}" (allowed: ${keys.join(', ')})`)
    }
    const merged: Record<string, unknown> = {}
    for (const feature of sectioned) {
      const result = feature.config.parse(source)
      if (result.ok) Object.assign(merged, result.value)
      else issues.push(...result.issues)
    }
    return issues.length > 0 ? { ok: false, issues } : { ok: true, value: merged }
  }

  const create = (value: unknown, options: TOptions): ComposedPlugin => {
    const parsed = parseConfig(value)
    if (!parsed.ok) throw new Error(`invalid config: ${parsed.issues.join('; ')}`)
    const config = parsed.value
    const tools = new Registry<ToolDefinition>('tool')
    const commands = new Registry<CommandDefinition>('command')
    const services = new Registry<unknown>('service')
    const disposers: Disposer[] = []

    for (const feature of features) {
      let slice: unknown = {}
      if (feature.config) {
        const result = feature.config.parse(config)
        if (!result.ok) throw new Error(`invalid config for feature "${feature.id}": ${result.issues.join('; ')}`)
        slice = result.value
      }
      const contribution = feature.setup({
        id: feature.id,
        config: slice,
        options,
        service: <T>(name: string) => services.get(name) as T | undefined,
      }) ?? {}
      if (contribution.services) {
        for (const [name, service] of Object.entries(contribution.services)) {
          disposers.push(services.register(name, service))
        }
      }
      if (contribution.tools && contribution.tools.length > 0) {
        disposers.push(tools.registerAll(contribution.tools.map(tool => [tool.name, tool] as const)))
      }
      if (contribution.commands && contribution.commands.length > 0) {
        disposers.push(commands.registerAll(contribution.commands.map(command => [command.name, command] as const)))
      }
      if (contribution.disposers) disposers.push(...contribution.disposers)
    }

    let disposed = false
    return {
      id,
      features: features.map(feature => feature.id),
      tools: tools.list(),
      commands: commands.list(),
      services,
      dispose() {
        if (disposed) return
        disposed = true
        for (const dispose of [...disposers].reverse()) dispose()
        disposers.length = 0
        tools.clear()
        commands.clear()
        services.clear()
      },
    }
  }

  return { id, featureIds: features.map(feature => feature.id), configKeys: keys, parseConfig, create }
}