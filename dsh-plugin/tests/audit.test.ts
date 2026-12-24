import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { CommandDefinition } from '@deepseek-ai/dsh-commands'
import { afterEach, describe, expect, it } from 'vitest'
import {
  AUDIT_DIR_ENV,
  AUDIT_FILES,
  AUDIT_SCHEMA,
  auditArtifactExists,
  auditGates,
  buildAuditFromArtifacts,
  createAuditCommand,
  formatAuditText,
  loadAuditSnapshot,
  type AuditSnapshot,
} from '../src/scidata/audit.ts'

const HERE = dirname(fileURLToPath(import.meta.url))
// tests/ -> dsh-plugin -> repo
const REPO_DIR = resolve(HERE, '..', '..')
const QUALITY_DIR = join(REPO_DIR, 'bench', 'quality')

async function readJson(name: string): Promise<Record<string, unknown>> {
  const text = await readFile(join(QUALITY_DIR, name), 'utf8')
  return JSON.parse(text) as Record<string, unknown>
}

type CommandHandler = CommandDefinition['handler']
function invoke(command: CommandDefinition, rawInput: string) {
  return command.handler({ rawInput, sessionId: 's', commandId: 'c' } as unknown as Parameters<CommandHandler>[0])
}

const temps: string[] = []
afterEach(async () => {
  while (temps.length) {
    const dir = temps.pop()
    if (dir) await rm(dir, { recursive: true, force: true })
  }
})

describe('scidata audit snapshot (scidata-audit/v1)', () => {
  it('derives the read-only snapshot from the real demo artifacts', async () => {
    const summary = await readJson(AUDIT_FILES.summary)
    const manifest = await readJson(AUDIT_FILES.manifest)
    const validation = await readJson(AUDIT_FILES.validation)
    const snapshot = buildAuditFromArtifacts({ summary, manifest, validation, contractSha256: 'sha256:test' })

    expect(snapshot.schema).toBe(AUDIT_SCHEMA)
    expect(snapshot.readonly).toBe(true)
    expect(snapshot.available).toBe(true)
    // Demo semantics must never regress: 1 missing filled, 1 outlier clipped, 30 samples.
    expect(snapshot.rows).toBe(30)
    const cleaning = snapshot.cleaning as Record<string, unknown>
    expect(cleaning.filled).toBe(1)
    expect(cleaning.clipped).toBe(1)
    expect(cleaning.rowsIn).toBe(30)
    expect(cleaning.rowsOut).toBe(30)
    expect(cleaning.rowsDropped).toBe(0)
    expect(cleaning.retainedRatio).toBe(1)
    expect(cleaning.missingRate).toBeCloseTo(1 / 30, 5)
    const gates = snapshot.gates as Record<string, unknown>
    expect(gates).toEqual({ schema: 'OK', quality: 'OK', drift: 'OK', overall: 'PASS' })
    const drift = snapshot.drift as Record<string, unknown>
    expect(drift.checked).toBe(4)
    expect(drift.failed).toBe(0)
    expect(typeof snapshot.fingerprint === 'string' && snapshot.fingerprint.startsWith('sha256:')).toBe(true)
    const input = snapshot.input as Record<string, unknown>
    expect(input.name).toBe('sample_raw.csv')
    expect(input.bytes).toBe(491)
    expect(snapshot.contract).toEqual({ sha256: 'sha256:test' })
    const summaryOut = snapshot.summary as Record<string, unknown>
    expect(summaryOut.samples).toBe(30)
    const groups = summaryOut.groups as Record<string, unknown>
    expect(groups.idColumns).toEqual(['sim_id', 'step'])
    expect(groups.unique).toEqual({ unique_sim_id: 10 })
    const columns = snapshot.columns as Array<Record<string, unknown>>
    expect(columns.map(col => col.name).sort()).toEqual(['cost_ms', 'sim_id', 'step', 'value'].sort())
  })

  it('reports unavailable artifacts without inventing numbers', () => {
    const snapshot = buildAuditFromArtifacts({})
    expect(snapshot.schema).toBe(AUDIT_SCHEMA)
    expect(snapshot.readonly).toBe(true)
    expect(snapshot.available).toBe(false)
    expect(snapshot.rows).toBe(0)
    const gates = snapshot.gates as Record<string, unknown>
    expect(gates).toEqual({ schema: 'UNKNOWN', quality: 'UNKNOWN', drift: 'UNKNOWN', overall: 'UNKNOWN' })
  })

  it('maps validation gates and tolerates malformed artifacts', () => {
    expect(auditGates(null)).toEqual({ schema: 'UNKNOWN', quality: 'UNKNOWN', drift: 'UNKNOWN', overall: 'UNKNOWN' })
    expect(auditGates({ schema: { ok: true }, quality: { ok: true }, drift: { ok: false }, ok: true })).toEqual({
      schema: 'OK',
      quality: 'OK',
      drift: 'FAIL',
      overall: 'FAIL',
    })
    expect(auditGates({ ok: true })).toEqual({ schema: 'OK', quality: 'OK', drift: 'OK', overall: 'PASS' })
    // Non-object payloads never throw.
    const snapshot = buildAuditFromArtifacts({
      summary: { samples: 'n/a', mean: 'oops', metrics: { mae: 'x' } } as Record<string, unknown>,
      manifest: { cleaning: null } as unknown as Record<string, unknown>,
      validation: { drift: 'nope' } as unknown as Record<string, unknown>,
    })
    expect(snapshot.schema).toBe(AUDIT_SCHEMA)
    expect(snapshot.rows).toBe(0)
  })

  it('formats a compact text summary that states it is read-only', async () => {
    const summary = await readJson(AUDIT_FILES.summary)
    const manifest = await readJson(AUDIT_FILES.manifest)
    const validation = await readJson(AUDIT_FILES.validation)
    const snapshot = buildAuditFromArtifacts({ summary, manifest, validation })
    const text = formatAuditText(snapshot)
    expect(text).toContain('schema=scidata-audit/v1')
    expect(text).toContain('readonly=true')
    expect(text).toContain('样本数=30')
    expect(text).toContain('填充=1')
    expect(text).toContain('截断=1')
    expect(text).toContain('overall=PASS')
    expect(text).toContain('缺失率=')
    expect(text).toContain('保留率=100.0%')
    expect(text.split('\n')).toHaveLength(5)
  })
})

describe('scidata audit host command (/scidata-audit)', () => {
  it('is registered read-only and never records input', () => {
    const command = createAuditCommand({ dir: QUALITY_DIR })
    expect(command.name).toBe('scidata-audit')
    expect(command.recordInput).toBe(false)
    expect(command.description.toLowerCase()).toContain('read-only')
  })

  it('returns a JSON snapshot by default and in explicit snapshot mode', async () => {
    const command = createAuditCommand({ dir: QUALITY_DIR, checkedAt: '2026-12-24T00:00:00.000Z' })
    const empty = await invoke(command, '')
    expect(empty.kind).toBe('success')
    const parsedDefault = JSON.parse((empty.kind === 'success' ? empty.text : '{}') ?? '{}') as AuditSnapshot
    expect(parsedDefault.schema).toBe(AUDIT_SCHEMA)
    expect(parsedDefault.readonly).toBe(true)
    expect(parsedDefault.available).toBe(true)
    expect(parsedDefault.rows).toBe(30)
    expect(parsedDefault.checkedAt).toBe('2026-12-24T00:00:00.000Z')
    expect(parsedDefault.source).toBe('host-files')

    const explicit = await invoke(command, 'snapshot')
    expect(explicit.kind).toBe('success')
    expect(JSON.parse((explicit.kind === 'success' ? explicit.text : '{}') ?? '{}')).toMatchObject({
      schema: AUDIT_SCHEMA,
      rows: 30,
      available: true,
    })
  })

  it('returns compact text in text mode and rejects unknown modes', async () => {
    const command = createAuditCommand({ dir: QUALITY_DIR })
    const text = await invoke(command, 'text')
    expect(text.kind).toBe('success')
    if (text.kind === 'success') {
      const body = text.kind === 'success' ? text.text ?? '' : ''
      expect(body).toContain('[audit] schema=scidata-audit/v1')
      expect(body).toContain('样本数=30')
      expect(body.startsWith('{')).toBe(false)
    }
    const bad = await invoke(command, 'write')
    expect(bad.kind).toBe('error')
    if (bad.kind === 'error') expect(bad.text).toContain('Unknown scidata-audit mode')
  })

  it('reads from SCIDATA_AUDIT_DIR and degrades to an explicit unavailable snapshot', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'scidata-audit-'))
    temps.push(dir)
    const viaEnv = await loadAuditSnapshot({
      env: { [AUDIT_DIR_ENV]: QUALITY_DIR } as NodeJS.ProcessEnv,
      checkedAt: '2026-12-24T01:02:03.000Z',
    })
    expect(viaEnv.available).toBe(true)
    expect(viaEnv.dir).toBe(QUALITY_DIR)
    expect(viaEnv.checkedAt).toBe('2026-12-24T01:02:03.000Z')
    expect(viaEnv.rows).toBe(30)
    const contract = viaEnv.contract as Record<string, unknown>
    expect(String(contract.sha256)).toMatch(/^sha256:[0-9a-f]{64}$/)

    const missing = await loadAuditSnapshot({ dir })
    expect(missing.available).toBe(false)
    expect(missing.reason).toBeTruthy()
    expect(missing.rows).toBe(0)

    const command = createAuditCommand({ dir })
    const result = await invoke(command, 'snapshot')
    expect(result.kind).toBe('success')
    if (result.kind === 'success') {
      const parsed = JSON.parse(result.text ?? '{}') as AuditSnapshot
      expect(parsed.available).toBe(false)
      expect(parsed.readonly).toBe(true)
    }
  })

  it('loads a partial artifact directory without fabricating the rest', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'scidata-audit-partial-'))
    temps.push(dir)
    await mkdir(dir, { recursive: true })
    const manifest = await readJson(AUDIT_FILES.manifest)
    await writeFile(join(dir, AUDIT_FILES.manifest), JSON.stringify(manifest), 'utf8')
    const snapshot = await loadAuditSnapshot({ dir })
    expect(snapshot.available).toBe(true)
    expect(snapshot.gates).toEqual({ schema: 'UNKNOWN', quality: 'UNKNOWN', drift: 'UNKNOWN', overall: 'UNKNOWN' })
    expect(snapshot.input).toMatchObject({ name: 'sample_raw.csv', bytes: 491 })
    expect(snapshot.contract).toEqual({ sha256: null })
    expect(await auditArtifactExists(join(dir, AUDIT_FILES.manifest))).toBe(true)
    expect(await auditArtifactExists(join(dir, AUDIT_FILES.summary))).toBe(false)
  })
})