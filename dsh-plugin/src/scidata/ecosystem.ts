/**
 * DSH ecosystem interface (v0.3.40): structured, read-only-friendly reuse of
 * SciData plugin capabilities by other DSH plugins, commands, or report tools.
 *
 * The service is exposed three ways:
 *  - `createScidataBundle(...).ecosystem` (programmatic composition);
 *  - `ctx.provide('scidata', ecosystem)` in `index.ts apply()` for Cordis plugins;
 *  - plugin runtime service registry key `ecosystem` (extra features via
 *    `FeatureContext.service('ecosystem')`).
 *
 * All audit helpers stay read-only; `run`/`demo`/`validate` delegate to the
 * exact same Python CLI adapters used by the four DSH tools.
 */
import type { DemoArgs, RunArgs, SciDataCli, ValidateArgs } from './cli.ts'
import {
  formatAuditText,
  loadAuditSnapshot,
  type AuditSnapshot,
  type AuditSnapshotOptions,
  type JsonObject,
} from './audit.ts'
import {
  AUDIT_CARD_SCHEMA,
  buildAuditCard,
  formatAuditCardMarkdown,
  type AuditCard,
} from './audit-card.ts'
import {
  executeScidataDemo,
  executeScidataRun,
  executeScidataValidate,
  type ScidataCallOptions,
} from './execution.ts'
import type { ScidataToolOutput } from './output.ts'
import { PLUGIN_VERSION, PYTHON_CORE_VERSION } from '../version.ts'

export const ECOSYSTEM_API_SCHEMA = 'scidata-ecosystem/v1'

export interface ScidataEcosystemServiceOptions {
  readonly cli: SciDataCli
  readonly projectRoot?: string
  readonly env?: NodeJS.ProcessEnv
}

export interface ScidataEcosystemService {
  readonly schema: typeof ECOSYSTEM_API_SCHEMA
  readonly pluginVersion: string
  readonly pythonCoreVersion: string
  /** Audit APIs never mutate files or run cleaning. */
  readonly readonly: true
  /** Load the read-only audit snapshot from host artifacts (`/scidata-audit` logic). */
  auditSnapshot(options?: AuditSnapshotOptions): Promise<AuditSnapshot>
  /** Load + transform the snapshot into the structured `scidata-audit-card/v1` card. */
  auditCard(options?: AuditSnapshotOptions): Promise<AuditCard>
  /** Pure transform from an existing snapshot to a card (no I/O). */
  auditCardFromSnapshot(snapshot: JsonObject, options?: { checkedAt?: string | null }): AuditCard
  /** Compact `scidata-audit/v1` text summary. */
  formatAuditText(snapshot: JsonObject): string
  /** Markdown rendering of an audit card for reports. */
  formatAuditCardMarkdown(card: AuditCard): string
  /** Structured wrappers matching scidata_demo / scidata_run / scidata_validate. */
  demo(args?: DemoArgs, options?: ScidataCallOptions): Promise<ScidataToolOutput>
  run(args: RunArgs, options?: ScidataCallOptions): Promise<ScidataToolOutput>
  validate(args: ValidateArgs, options?: ScidataCallOptions): Promise<ScidataToolOutput>
}

export function createScidataEcosystemService(
  options: ScidataEcosystemServiceOptions,
): ScidataEcosystemService {
  const { cli, projectRoot, env } = options

  const auditSnapshot = (snapshotOptions: AuditSnapshotOptions = {}): Promise<AuditSnapshot> => {
    const merged: AuditSnapshotOptions = {
      projectRoot: snapshotOptions.projectRoot ?? projectRoot,
      env: snapshotOptions.env ?? env,
      ...(snapshotOptions.dir === undefined ? {} : { dir: snapshotOptions.dir }),
      ...(snapshotOptions.checkedAt === undefined ? {} : { checkedAt: snapshotOptions.checkedAt }),
    }
    return loadAuditSnapshot(merged)
  }

  const service: ScidataEcosystemService = {
    schema: ECOSYSTEM_API_SCHEMA,
    pluginVersion: PLUGIN_VERSION,
    pythonCoreVersion: PYTHON_CORE_VERSION,
    readonly: true,
    auditSnapshot,
    auditCard: async (snapshotOptions: AuditSnapshotOptions = {}): Promise<AuditCard> => {
      const snapshot = await auditSnapshot(snapshotOptions)
      return buildAuditCard(snapshot, { checkedAt: typeof snapshot.checkedAt === 'string' ? snapshot.checkedAt : null })
    },
    auditCardFromSnapshot: (snapshot: JsonObject, cardOptions: { checkedAt?: string | null } = {}): AuditCard =>
      buildAuditCard(snapshot, { checkedAt: cardOptions.checkedAt ?? null }),
    formatAuditText,
    formatAuditCardMarkdown,
    demo: (args: DemoArgs = {}, callOptions: ScidataCallOptions = {}): Promise<ScidataToolOutput> =>
      executeScidataDemo(cli, args, callOptions),
    run: (args: RunArgs, callOptions: ScidataCallOptions = {}): Promise<ScidataToolOutput> =>
      executeScidataRun(cli, args, callOptions),
    validate: (args: ValidateArgs, callOptions: ScidataCallOptions = {}): Promise<ScidataToolOutput> =>
      executeScidataValidate(cli, args, callOptions),
  }
  return Object.freeze(service)
}

export { AUDIT_CARD_SCHEMA, buildAuditCard, formatAuditCardMarkdown }
export type { AuditCard }
