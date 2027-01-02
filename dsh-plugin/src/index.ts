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
  let cancelPrewarm: (() => void) | null = null
  // 0.3.40: expose structured, read-only-friendly SciData capabilities as a
  // Cordis service for other DSH plugins/report commands. Guarded so the
  // lightweight unit-test mock contexts without `provide` keep working.
  const scoped = ctx as unknown as { provide?: (name: string, value: unknown) => unknown }
  if (typeof scoped.provide === 'function') {
    ctx.effect(() => {
      const disposer = scoped.provide!.call(ctx, 'scidata', bundle.ecosystem)
      return typeof disposer === 'function' ? (disposer as () => void) : () => {}
    })
  }
  ctx.effect(() => async () => {
    try { cancelPrewarm?.(); cancelPrewarm = null } catch { /* best effort */ }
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
  // 0.3.34: after the real Cordis host has finished loading this plugin, kick
  // off a silent, delayed, low-priority background prewarm of the 15
  // out-of-package wallpaper clips. It is fire-and-forget (never awaited by
  // apply), opens no window/popup, and is skipped for unit-test mock contexts.
  const maybePrewarm = scheduleSilentBackgroundPrewarm(ctx)
  if (maybePrewarm) cancelPrewarm = maybePrewarm
}

function scheduleSilentBackgroundPrewarm(ctx: Context): (() => void) | null {
  const env = process.env
  if (env.VITEST || env.NODE_ENV === 'test') return null
  if (env.SCIDATA_BACKGROUND_MEDIA === '0' || env.SCIDATA_BACKGROUND_MEDIA === 'false') return null
  const raw = ctx as unknown as Record<string, unknown>
  // Real Cordis contexts expose event/scope methods; lightweight unit-test
  // mocks only implement tools/effect/inject and must not spawn processes.
  if ((typeof raw.on !== 'function' || typeof raw.emit !== 'function') && !raw.events) return null
  let cancelled = false
  let hostCancel: (() => void) | null = null
  let timer: ReturnType<typeof setTimeout> | null = setTimeout(() => {
    timer = null
    if (cancelled) return
    void import('./floating/host.ts').then((host) => {
      if (cancelled) return
      hostCancel = host.startBackgroundMediaPrewarm()
    }).catch(() => { /* silent background prewarm */ })
  }, 1200)
  timer.unref?.()
  return () => {
    cancelled = true
    if (timer) { clearTimeout(timer); timer = null }
    try { hostCancel?.() } catch { /* best effort */ }
    hostCancel = null
  }
}

export * from './plugin.ts'