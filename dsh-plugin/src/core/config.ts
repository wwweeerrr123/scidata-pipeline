/**
 * Shared configuration primitives: feature config sections plus small
 * environment readers used by adapters (server/media/host). Keeping these
 * here avoids each layer inventing its own list/flag parser.
 */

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

/** Split comma/whitespace/semicolon-separated env/list strings, preserving order and dropping blanks. */
export function splitListInput(raw: string | undefined | null): string[] {
  if (typeof raw !== 'string' || raw.trim() === '') return []
  return raw.split(/[\s,;]+/).map((value) => value.trim()).filter((value) => value !== '')
}

/** Read and split a list from the first non-empty env variable in `names`. */
export function readEnvList(env: NodeJS.ProcessEnv, names: readonly string[]): string[] {
  for (const name of names) {
    const value = env[name]
    if (typeof value === 'string' && value.trim() !== '') return splitListInput(value)
  }
  return []
}

/**
 * Read a boolean flag from an env var. Defaults to `fallback` when absent;
 * accepts `1/true/yes/on` and `0/false/no/off` (case-insensitive), and treats
 * unknown non-empty values as the fallback.
 */
export function readEnvFlag(env: NodeJS.ProcessEnv, name: string, fallback = true): boolean {
  const raw = env[name]
  if (typeof raw !== 'string' || raw.trim() === '') return fallback
  const value = raw.trim().toLowerCase()
  if (['1', 'true', 'yes', 'on'].includes(value)) return true
  if (['0', 'false', 'no', 'off'].includes(value)) return false
  return fallback
}
