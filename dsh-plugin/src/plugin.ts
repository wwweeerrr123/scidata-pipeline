import type { CommandDefinition } from '@deepseek-ai/dsh-commands'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import {
  createPluginRuntime,
  type PluginFeature,
  type PluginRuntime,
} from './core/feature.ts'
import type { FeedbackChannelAdapter } from './feedback/channels.ts'
import type { FeedbackConfig } from './feedback/model.ts'
import type { FeedbackService } from './feedback/service.ts'
import {
  createFeedbackFeature,
  type FeedbackFeatureOptions,
} from './feedback/tools.ts'
import type { PythonRunner } from './runtime/pythonRunner.ts'
import { ScidataToolError, type ScidataConfig } from './scidata/config.ts'
import type { ScidataEcosystemService } from './scidata/ecosystem.ts'
import { scidataFeature, type ScidataToolRuntimeOptions } from './scidata/tools.ts'
import { PLUGIN_NAME } from './version.ts'

/** Optional plugin-row configuration (also readable from SCIDATA_* environment variables). */
export interface ScidataPluginConfig extends ScidataConfig {
  /** Optional feedback delivery settings (local inbox, webhook, or prefilled GitHub issue). */
  feedback?: FeedbackConfig
}

export type ScidataPluginConfigResult =
  | { ok: true; value: ScidataPluginConfig }
  | { ok: false; issues: string[] }

/**
 * Creation-time options of the plugin runtime: config injections (env, runner,
 * feedback service, fetch, extra channels) plus optional extra features.
 */
export interface ScidataPluginOptions extends ScidataToolRuntimeOptions, FeedbackFeatureOptions {
  /** Extra features appended after the built-in scidata and feedback features. */
  features?: readonly PluginFeature<ScidataPluginOptions>[]
}

/** Flat options accepted by `createScidataBundle` (config + injections). */
export interface ScidataToolOptions extends ScidataPluginConfig, ScidataPluginOptions {}

export interface ScidataPluginBundle {
  tools: ToolDefinition[]
  commands: CommandDefinition[]
  runner: PythonRunner
  feedback: FeedbackService
  /** 0.3.40 ecosystem interface: structured audit card + tool execution reuse. */
  ecosystem: ScidataEcosystemService
  /** Alias of `ecosystem` for plugins that look for a generic API entry. */
  api: ScidataEcosystemService
  /** Feature ids in setup order. */
  features: string[]
  /** Kill live children and abort in-flight feedback deliveries; safe to call more than once. */
  dispose: () => void
}

/** Back-compat alias for the pre-0.2.8 bundle shape name. */
export type ScidataToolBundle = ScidataPluginBundle

/**
 * Compose the built-in features (scidata tools, feedback) plus any extra
 * features into one plugin runtime. `options.channels` widens the accepted
 * `feedback.channel` ids before config parsing happens.
 */
export function createScidataRuntime(options: ScidataPluginOptions = {}): PluginRuntime<ScidataPluginOptions> {
  const features: PluginFeature<ScidataPluginOptions>[] = [
    scidataFeature,
    createFeedbackFeature(options),
    ...(options.features ?? []),
  ]
  return createPluginRuntime<ScidataPluginOptions>({ id: PLUGIN_NAME, features })
}

/**
 * Strictly validate a plugin-row config object. Used both by the exported
 * Standard Schema `Config` (Cordis activation) and by `apply()` when called
 * programmatically. Unknown keys are rejected so typos cannot be ignored.
 */
export function parseScidataPluginConfig(value: unknown): ScidataPluginConfigResult {
  return createScidataRuntime().parseConfig(value) as ScidataPluginConfigResult
}

/**
 * Create the four plugin tools (scidata_demo, scidata_run, scidata_validate,
 * scidata_feedback) and the `/scidata-feedback` command bound to one runtime
 * configuration. index.ts registers them with ctx.tools / ctx.commands and
 * disposes the bundle through ctx.effect when the plugin unloads.
 */
export function createScidataBundle(options: ScidataToolOptions = {}): ScidataPluginBundle {
  const { env, runner, feedbackService, fetch: fetchImpl, channels, features, ...rawConfig } = options
  const runtimeOptions: ScidataPluginOptions = {
    ...(env === undefined ? {} : { env }),
    ...(runner === undefined ? {} : { runner }),
    ...(feedbackService === undefined ? {} : { feedbackService }),
    ...(fetchImpl === undefined ? {} : { fetch: fetchImpl }),
    ...(channels === undefined ? {} : { channels }),
    ...(features === undefined ? {} : { features }),
  }
  const runtime = createScidataRuntime(runtimeOptions)
  const parsed = runtime.parseConfig(rawConfig)
  if (!parsed.ok) {
    throw new ScidataToolError('INVALID_CONFIG', `invalid dsh-scidata-plugin config: ${parsed.issues.join('; ')}`)
  }
  const plugin = runtime.create(parsed.value, runtimeOptions)
  const ecosystem = plugin.services.require('ecosystem') as ScidataEcosystemService
  return {
    tools: plugin.tools,
    commands: plugin.commands,
    runner: plugin.services.require('runner') as PythonRunner,
    feedback: plugin.services.require('feedback') as FeedbackService,
    ecosystem,
    api: ecosystem,
    features: [...plugin.features],
    dispose: () => {
      plugin.dispose()
    },
  }
}

export {
  DEFAULT_CONFIG_PATH,
  DEFAULT_SCIDATA_MAX_OUTPUT_BYTES,
  DEFAULT_SCIDATA_TIMEOUT_MS,
  OUTLIER_METHODS,
  ScidataToolError,
  resolveMaxOutputBytes,
  resolveTimeoutMs,
} from './scidata/config.ts'
export type { ScidataConfig, ScidataErrorCode } from './scidata/config.ts'
export { isPathInside, resolveScidataPaths } from './scidata/paths.ts'
export type { ResolvedScidataPaths, ScidataPathRequest } from './scidata/paths.ts'
export { SciDataCli } from './scidata/cli.ts'
export type {
  CliCapabilities,
  CliCapability,
  DemoArgs,
  RunArgs,
  RunOutcome,
  ScidataRuntime,
  ValidateArgs,
  ValidateOutcome,
} from './scidata/cli.ts'
export {
  MAX_RENDERED_SUMMARY_CHARS,
  MAX_SUMMARY_BYTES,
  formatScidataOutput,
  scidataOutputSchema,
} from './scidata/output.ts'
export type { ScidataToolOutput } from './scidata/output.ts'
export { createScidataTools, scidataFeature } from './scidata/tools.ts'
export type { ScidataToolRuntimeOptions } from './scidata/tools.ts'
export {
  DEFAULT_FEEDBACK_CHANNEL,
  DEFAULT_FEEDBACK_DIRECTORY,
  DEFAULT_FEEDBACK_REPOSITORY,
  DEFAULT_FEEDBACK_TIMEOUT_MS,
  FEEDBACK_CATEGORIES,
  FEEDBACK_CHANNELS,
  FEEDBACK_LIMITS,
  FEEDBACK_STATUSES,
  FeedbackError,
  FeedbackService,
  WebhookChannelAdapter,
  buildGithubIssueUrl,
  createChannelIds,
  createDefaultChannelRegistry,
  createGithubChannelAdapter,
  createLocalChannelAdapter,
  decodeFeedbackPayload,
  encodeFeedbackPayload,
  formatFeedbackReceipt,
  parseFeedbackConfig,
  parseFeedbackInput,
  resolveFeedbackConfig,
} from './feedback/service.ts'
export type {
  AdapterFeedbackReceipt,
  BuiltinFeedbackChannel,
  FeedbackCategory,
  FeedbackChannel,
  FeedbackChannelAdapter,
  FeedbackChannelContext,
  FeedbackChannelRegistry,
  FeedbackConfig,
  FeedbackConfigResult,
  FeedbackErrorCode,
  FeedbackInput,
  FeedbackReceipt,
  FeedbackServiceOptions,
  FeedbackStatus,
  FeedbackSubmission,
  GithubFeedbackReceipt,
  LocalFeedbackReceipt,
  ResolvedFeedbackConfig,
  WebhookFeedbackReceipt,
} from './feedback/service.ts'
export {
  FEEDBACK_UI_SCHEMA,
  createFeedbackCommand,
  createFeedbackConfigSection,
  createFeedbackFeature,
  createFeedbackTool,
  feedbackFeature,
  feedbackOutputSchema,
  formatCommandFeedbackReceipt,
  formatFeedbackOutput,
} from './feedback/tools.ts'
export type {
  FeedbackConfigSlice,
  FeedbackFeatureOptions,
  FeedbackToolOutput,
} from './feedback/tools.ts'
export { PLUGIN_NAME, PLUGIN_VERSION, PYTHON_CORE_VERSION, REPOSITORY_OWNER, REPOSITORY_NAME, REPOSITORY_SLUG, REPOSITORY_URL } from './version.ts'
export {
  AUDIT_DIR_ENV,
  AUDIT_FILES,
  AUDIT_SCHEMA,
  auditArtifactExists,
  auditGates,
  buildAuditFromArtifacts,
  createAuditCommand,
  formatAuditText,
  loadAuditSnapshot,
} from './scidata/audit.ts'
export type { AuditArtifacts, AuditCommandOptions, AuditSnapshot, AuditSnapshotOptions } from './scidata/audit.ts'
export { AUDIT_CARD_SCHEMA, buildAuditCard, formatAuditCardMarkdown } from './scidata/audit-card.ts'
export type { AuditCard } from './scidata/audit-card.ts'
export { ECOSYSTEM_API_SCHEMA, createScidataEcosystemService } from './scidata/ecosystem.ts'
export type { ScidataEcosystemService, ScidataEcosystemServiceOptions } from './scidata/ecosystem.ts'
export {
  executeScidataDemo,
  executeScidataRun,
  executeScidataValidate,
} from './scidata/execution.ts'
export type { ScidataCallOptions } from './scidata/execution.ts'
export { Registry } from './core/registry.ts'
export type { Disposer } from './core/registry.ts'
export { createPluginRuntime, defineConfigSection, defineFeature } from './core/feature.ts'
export type {
  ComposedPlugin,
  ConfigParseResult,
  ConfigSection,
  FeatureContext,
  FeatureContribution,
  PluginFeature,
  PluginRuntime,
  PluginRuntimeSpec,
} from './core/feature.ts'