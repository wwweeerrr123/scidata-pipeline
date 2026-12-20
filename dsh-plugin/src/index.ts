import type { Context } from '@deepseek-ai/cordis'
import {
  ScidataToolError,
  createScidataBundle,
  parseScidataPluginConfig,
  type ScidataPluginConfig,
} from './tools/scidataTools.ts'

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
 * Register the SciData tools on the DSH tool registry.
 *
 * Tool registration is scoped to this plugin's Cordis context, so the tools are
 * unregistered automatically when the plugin unloads. Each registration is
 * explicitly owned by a ctx.effect, and another effect kills any Python
 * children still alive at unload.
 */
export function apply(ctx: Context, config: ScidataPluginConfig = {}): void {
  const parsed = parseScidataPluginConfig(config)
  if (!parsed.ok) {
    throw new ScidataToolError('INVALID_CONFIG', `invalid dsh-scidata-plugin config: ${parsed.issues.join('; ')}`)
  }
  const bundle = createScidataBundle(parsed.value)
  ctx.effect(() => () => {
    bundle.dispose()
  })
  for (const tool of bundle.tools) {
    ctx.effect(() => ctx.tools.register(tool))
  }
}

export {
  DEFAULT_CONFIG_PATH,
  DEFAULT_SCIDATA_MAX_OUTPUT_BYTES,
  DEFAULT_SCIDATA_TIMEOUT_MS,
  OUTLIER_METHODS,
  ScidataToolError,
  createScidataBundle,
  formatScidataOutput,
  parseScidataPluginConfig,
  resolveMaxOutputBytes,
  resolveScidataPaths,
  resolveTimeoutMs,
  scidataOutputSchema,
} from './tools/scidataTools.ts'
export type {
  ResolvedScidataPaths,
  ScidataErrorCode,
  ScidataPathRequest,
  ScidataPluginConfig,
  ScidataToolBundle,
  ScidataToolOptions,
  ScidataToolOutput,
} from './tools/scidataTools.ts'
