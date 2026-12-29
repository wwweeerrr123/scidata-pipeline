import type { Context } from '@deepseek-ai/cordis'
import {
  ScidataToolError,
  createScidataBundle,
  parseScidataPluginConfig,
  type ScidataPluginConfig,
} from './plugin.ts'

/** Plugin (bundle) name; must match package.json and cordis.patch.yml. */
export const name = 'dsh-scidata-plugin'

/** The tool registry service is the only Cordis service this plugin needs. */
export const inject = ['tools']

/**
 * Standard Schema validator consumed by Cordis before `apply` runs. It rejects
 * mistyped values and unknown keys so configuration typos fail loudly instead
 * of silently falling back to defaults.
 */
export const Config = {
  '~standard': {
    version: 1 as const,
    vendor: 'scidata-pipeline',
    validate(value: unknown):
      | { value: ScidataPluginConfig }
      | { issues: Array<{ message: string }> } {
      const result = parseScidataPluginConfig(value)
      return result.ok
        ? { value: result.value }
        : { issues: result.issues.map((message) => ({ message })) }
    },
  },
}

/**
 * Register the SciData tools (and the feedback command when the host supports
 * commands) on the DSH registries.
 *
 * Every registration is owned by this plugin's Cordis context through
 * `ctx.effect`, so tools, commands and Python children are torn down
 * automatically when the plugin unloads. The bundle is assembled by
 * `createScidataBundle`, whose feature runtime contributes the tools/commands.
 */
export function apply(ctx: Context, config: ScidataPluginConfig = {}): void {
  const parsed = parseScidataPluginConfig(config)
  if (!parsed.ok) {
    throw new ScidataToolError('INVALID_CONFIG', `invalid dsh-scidata-plugin config: ${parsed.issues.join('; ')}`)
  }
  const bundle = createScidataBundle(parsed.value)
  ctx.effect(() => async () => {
    bundle.dispose()
    // 0.3.25: when DSH unloads or updates the plugin, release the native
    // floating window + detached loopback server this process opened. The
    // runtime itself already lives outside the package; this also stops the
    // processes promptly instead of leaving an orphan after uninstall.
    try {
      const host = await import('./floating/host.ts')
      await host.shutdownActiveFloatingRuntime()
    } catch { /* plugin teardown must never throw */ }
  })
  for (const tool of bundle.tools) {
    ctx.effect(() => ctx.tools.register(tool))
  }
  // `commands` is an optional host capability: keep the SciData tools working
  // on hosts that only provide `tools`, and install the UI command when the
  // command registry is available. Both fibers are owned by this context.
  ctx.inject(['commands'], (scope) => {
    for (const command of bundle.commands) {
      scope.effect(() => scope.commands.register(command))
    }
  })
}

export * from './plugin.ts'