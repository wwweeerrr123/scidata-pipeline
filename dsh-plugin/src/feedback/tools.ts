import type { CommandDefinition, CommandInvocation, CommandResult } from '@deepseek-ai/dsh-commands'
import {
  defineTool,
  type InferValue,
  type ToolDefinition,
  type ToolRunContext,
  type ValueSchemaSpec,
} from '@deepseek-ai/dsh-tools'
import { defineFeature, type ConfigSection, type PluginFeature } from '../core/feature.ts'
import { PLUGIN_NAME, PLUGIN_VERSION } from '../version.ts'
import { createChannelIds, type FeedbackChannelAdapter } from './channels.ts'
import {
  FEEDBACK_CATEGORIES,
  FeedbackError,
  FeedbackService,
  createAbortError,
  decodeFeedbackPayload,
  isAbortError,
  parseFeedbackConfig,
  type FeedbackConfig,
  type FeedbackReceipt,
  type GithubFeedbackReceipt,
  type LocalFeedbackReceipt,
  type WebhookFeedbackReceipt,
} from './service.ts'

/** Versioned envelope used only between the Feedback button and this command. */
export const FEEDBACK_UI_SCHEMA = 'scidata-feedback/v1'

const feedbackErrorSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    code: { type: 'string', required: true },
    message: { type: 'string', required: true },
  },
} as const

const nullableStringSchema = {
  oneOf: [{ type: 'string' }, { type: 'null' }],
} as const

/**
 * Canonical output schema for `scidata_feedback`. Failures stay structured.
 * `channel` is a plain string so adapter-provided channels validate too.
 */
export const feedbackOutputSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    ok: { type: 'boolean', required: true },
    id: { ...nullableStringSchema, required: true },
    createdAt: { ...nullableStringSchema, required: true },
    channel: { type: 'string', required: true },
    status: { type: 'string', enum: ['saved', 'submitted', 'ready', 'failed'], required: true },
    message: { type: 'string', required: true },
    path: { ...nullableStringSchema, required: true },
    url: { ...nullableStringSchema, required: true },
    statusCode: { oneOf: [{ type: 'integer' }, { type: 'null' }], required: true },
    error: { oneOf: [feedbackErrorSchema, { type: 'null' }], required: true },
  },
} as const satisfies ValueSchemaSpec

/** Canonical lossless-JSON value returned by `scidata_feedback`. */
export type FeedbackToolOutput = InferValue<typeof feedbackOutputSchema>

function failedFeedback(
  channel: FeedbackToolOutput['channel'],
  code: string,
  message: string,
  statusCode: number | undefined = undefined,
): FeedbackToolOutput {
  return {
    ok: false,
    id: null,
    createdAt: null,
    channel,
    status: 'failed',
    message,
    path: null,
    url: null,
    statusCode: statusCode ?? null,
    error: { code, message },
  }
}

function successfulFeedback(receipt: FeedbackReceipt): FeedbackToolOutput {
  return {
    ok: true,
    id: receipt.id,
    createdAt: receipt.createdAt,
    channel: receipt.channel,
    status: receipt.status,
    message: receipt.message,
    path: receipt.channel === 'local' ? (receipt as LocalFeedbackReceipt).path : null,
    url: receipt.channel === 'github' ? (receipt as GithubFeedbackReceipt).url : null,
    statusCode: receipt.channel === 'webhook' ? (receipt as WebhookFeedbackReceipt).statusCode : null,
    error: null,
  }
}

/** Render a feedback result as a single model-facing text content block. */
export function formatFeedbackOutput(value: FeedbackToolOutput): string {
  const lines = [value.ok ? `Scidata feedback: OK (${value.status})` : 'Scidata feedback: FAILED']
  if (value.error) lines.push(`error: ${value.error.code}: ${value.error.message}`)
  if (value.id) lines.push(`id: ${value.id}`)
  lines.push(`channel: ${value.channel}`)
  if (value.path) lines.push(`path: ${value.path}`)
  if (value.url) lines.push(`url: ${value.url}`)
  if (value.statusCode !== null) lines.push(`statusCode: ${value.statusCode}`)
  lines.push(value.message)
  return lines.join('\n')
}

/**
 * Receipt text safe to store in a session's `command/done` event. DSH records
 * command results even when `recordInput` is false, so this form deliberately
 * omits local absolute paths and the GitHub issue body (which the service still
 * holds in its richer in-memory receipt for the tool and tests).
 */
export function formatCommandFeedbackReceipt(receipt: FeedbackReceipt): string {
  switch (receipt.channel) {
    case 'local':
      return `Feedback saved (id ${receipt.id}).`
    case 'webhook':
      return `Feedback delivered (id ${receipt.id}, HTTP ${(receipt as WebhookFeedbackReceipt).statusCode}).`
    case 'github':
      return `Feedback prepared (id ${receipt.id}). Open the Feedback button to review and submit the prefilled GitHub issue. The feedback body is not repeated in the session log.`
    default:
      return `Feedback accepted (id ${receipt.id}, channel ${receipt.channel}, status ${receipt.status}).`
  }
}

/**
 * Create the agent-facing feedback tool. It shares the exact validation and
 * delivery service used by the Feedback button and slash command, so local
 * inbox, webhook, and prefilled-GitHub behavior cannot drift between surfaces.
 */
export function createFeedbackTool(service: FeedbackService): ToolDefinition {
  return defineTool({
    name: 'scidata_feedback',
    description: 'Submit feedback about the SciData-Pipeline DSH plugin (bug, idea, question, or other). Delivery follows the plugin feedback.channel setting: "github" (default) returns a prefilled GitHub new-issue URL (title, body with category/details/plugin version, optional labels) that the user opens and submits on GitHub — no token or network call is needed; "local" writes a real JSON record under the local feedback inbox and returns its receipt path; "webhook" POSTs to a configured HTTP(S) endpoint (prefer HTTPS; optional Bearer token from feedback.tokenEnv). Text is validated and normalized; secrets should never be included. Returns {ok, id, createdAt, channel, status, message, path, url, statusCode, error}; failures are structured with ok:false rather than hidden.',
    parameters: {
      category: {
        type: 'string',
        enum: FEEDBACK_CATEGORIES,
        required: true,
        description: 'Feedback category: bug, idea, question, or other.',
      },
      title: {
        type: 'string',
        required: true,
        description: 'Short summary after whitespace normalization: 3-120 characters.',
      },
      details: {
        type: 'string',
        required: true,
        description: 'What happened or what could improve, 5-8000 characters. Do not include secrets or sensitive data.',
      },
      contact: {
        type: 'string',
        description: 'Optional reply contact (email, GitHub handle, etc.), up to 200 characters. Omit to stay anonymous.',
      },
    },
    output: {
      schema: feedbackOutputSchema,
      render: (_args, value) => [{ type: 'text', text: formatFeedbackOutput(value) }],
    },
    execute: async (args, exec: ToolRunContext): Promise<FeedbackToolOutput> => {
      if (exec.signal.aborted) throw createAbortError()
      try {
        const receipt = await service.submit(args, { signal: exec.signal })
        return successfulFeedback(receipt)
      } catch (error) {
        if (isAbortError(error)) throw error
        if (error instanceof FeedbackError) {
          return failedFeedback(service.config.channel, error.code, error.message, error.statusCode)
        }
        return failedFeedback(
          service.config.channel,
          'FEEDBACK_FAILED',
          `unexpected feedback failure: ${error instanceof Error ? error.message : String(error)}`,
        )
      }
    },
  })
}

/**
 * Create the host `/scidata-feedback` command used by the Feedback button.
 * The canonical argument is `b64:<base64url JSON>` (single-token safe). The
 * Feedback button prefixes that with `ui:` to receive a versioned JSON envelope
 * instead of human receipt text. `recordInput: false` keeps arguments out of
 * the command log, and result text never includes the feedback body or the
 * prefilled GitHub URL.
 */
export function createFeedbackCommand(service: FeedbackService): CommandDefinition {
  return {
    name: 'scidata-feedback',
    description: 'Submit feedback for the SciData-Pipeline DSH plugin (prefilled GitHub issue by default; local inbox or webhook when configured).',
    input: {
      hint: 'Open the Feedback button, pass b64:<base64url JSON> with category, title, details, and optional contact, or use "info" to inspect the active channel.',
    },
    recordInput: false,
    handler: async (invocation: CommandInvocation): Promise<CommandResult> => {
      if (invocation.signal.aborted) throw createAbortError()
      const raw = invocation.rawInput.trim()
      const isUi = raw.startsWith('ui:')
      const commandInput = isUi ? raw.slice(3).trim() : raw

      if (commandInput === '' || commandInput === 'info') {
        if (isUi) {
          return {
            kind: 'success',
            text: JSON.stringify({
              schema: FEEDBACK_UI_SCHEMA,
              ok: true,
              kind: 'info',
              channel: service.config.channel,
              repository: service.config.repository,
              labels: [...service.config.labels],
              plugin: { name: PLUGIN_NAME, version: PLUGIN_VERSION },
            }),
          }
        }
        return {
          kind: 'success',
          text: `Feedback channel: ${service.config.channel}. Open the Feedback button to send feedback, or pass b64:<base64url JSON>.`,
        }
      }

      try {
        const input = decodeFeedbackPayload(commandInput)
        const receipt = await service.submit(input, { signal: invocation.signal })
        if (isUi) {
          const result = receipt.channel === 'local'
            ? { id: receipt.id, createdAt: receipt.createdAt, channel: 'local', status: 'saved' }
            : receipt.channel === 'webhook'
              ? { id: receipt.id, createdAt: receipt.createdAt, channel: 'webhook', status: 'submitted', statusCode: (receipt as WebhookFeedbackReceipt).statusCode }
              : receipt.channel === 'github'
                ? {
                    id: receipt.id,
                    createdAt: receipt.createdAt,
                    channel: 'github',
                    status: 'ready',
                    repository: service.config.repository,
                    labels: [...service.config.labels],
                    plugin: { name: PLUGIN_NAME, version: PLUGIN_VERSION },
                  }
                : { id: receipt.id, createdAt: receipt.createdAt, channel: receipt.channel, status: receipt.status }
          return {
            kind: 'success',
            text: JSON.stringify({ schema: FEEDBACK_UI_SCHEMA, ok: true, kind: 'result', result }),
          }
        }
        return { kind: 'success', text: formatCommandFeedbackReceipt(receipt) }
      } catch (error) {
        if (isAbortError(error)) throw error
        const code = error instanceof FeedbackError ? error.code : 'FEEDBACK_FAILED'
        const message = error instanceof Error ? error.message : String(error)
        const statusCode = error instanceof FeedbackError ? error.statusCode : undefined
        if (isUi) {
          return {
            kind: 'error',
            text: JSON.stringify({
              schema: FEEDBACK_UI_SCHEMA,
              ok: false,
              error: { code, message, statusCode: statusCode ?? null },
            }),
          }
        }
        // Command results are shown to the user; keep failures concise and
        // never echo the submitted body. The service redacts webhook tokens.
        if (error instanceof FeedbackError) {
          return { kind: 'error', text: `Feedback failed [${code}]: ${message}` }
        }
        return { kind: 'error', text: `Feedback failed: ${message}` }
      }
    },
  }
}

/** Options the feedback feature reads from the plugin runtime options. */
export interface FeedbackFeatureOptions {
  /** Environment snapshot used for defaults and webhook tokens. */
  env?: NodeJS.ProcessEnv
  /** Inject a feedback service (tests). By default one is created from `feedback`. */
  feedbackService?: FeedbackService
  /** Inject fetch for webhook feedback tests. */
  fetch?: typeof globalThis.fetch
  /** Extra delivery channels, appended to the built-in local/webhook/github. */
  channels?: readonly FeedbackChannelAdapter[]
}

/** The `feedback` config slice owned by the feedback feature. */
export interface FeedbackConfigSlice {
  feedback?: FeedbackConfig
}

/** Config section for the nested `feedback` key, accepting custom channel ids. */
export function createFeedbackConfigSection(channelIds: readonly string[]): ConfigSection<FeedbackConfigSlice> {
  return {
    keys: ['feedback'],
    parse(source) {
      const raw = source.feedback
      if (raw === undefined) return { ok: true, value: {} }
      const feedback = parseFeedbackConfig(raw, channelIds)
      return feedback.ok
        ? { ok: true, value: { feedback: feedback.value } }
        : { ok: false, issues: feedback.issues }
    },
  }
}

/**
 * The feedback feature: owns the `feedback` config key, builds the feedback
 * service (with any adapter-provided channels) and publishes the
 * `scidata_feedback` tool, the `/scidata-feedback` command and the `feedback`
 * service. Pass `channels` to plug in extra delivery channels.
 */
export function createFeedbackFeature(featureOptions: FeedbackFeatureOptions = {}): PluginFeature<FeedbackFeatureOptions, FeedbackConfigSlice> {
  const channelIds = createChannelIds(featureOptions.channels ?? [])
  return defineFeature({
    id: 'feedback',
    config: createFeedbackConfigSection(channelIds),
    setup({ config, options }) {
      const env = options.env ?? process.env
      const feedback = options.feedbackService ?? new FeedbackService(config.feedback ?? {}, {
        env,
        ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
        ...(options.channels === undefined ? {} : { channels: options.channels }),
      })
      return {
        tools: [createFeedbackTool(feedback)],
        commands: [createFeedbackCommand(feedback)],
        services: { feedback },
        disposers: [() => feedback.dispose()],
      }
    },
  })
}

export const feedbackFeature: PluginFeature<FeedbackFeatureOptions, FeedbackConfigSlice> = createFeedbackFeature()