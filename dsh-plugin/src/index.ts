import type { Context } from '@deepseek-ai/cordis'
import {
  createScidataBundle,
  type ScidataPluginConfig,
  type ScidataToolBundle,
} from './tools/scidataTools.ts'

/** Plugin (bundle) name; must match package.json and cordis.patch.yml. */
export const name = 'dsh-scidata-plugin'

/** The tool registry service is the only Cordis service this plugin needs. */
export const inject = ['tools']

/**
 * Register the SciData tools on the DSH tool registry.
 *
 * Tool registration is scoped to this plugin's Cordis context, so the tools are
 * unregistered automatically when the plugin unloads. ctx.effect additionally
 * returns a disposer that kills any Python children still alive at unload.
 */
export function apply(ctx: Context, config: ScidataPluginConfig = {}): void {
  const bundle: ScidataToolBundle = createScidataBundle(config)
  ctx.effect(() => () => {
    bundle.dispose()
  })
  for (const tool of bundle.tools) {
    ctx.tools.register(tool)
  }
}
