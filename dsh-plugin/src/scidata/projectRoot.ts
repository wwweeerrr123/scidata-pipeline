/**
 * 0.3.16 — locate the real SciData project root from a DSH session workspace.
 *
 * DSH starts plugins from the profile directory (`~/.dsh/profiles/desktop`),
 * which does not contain `configs/demo.yaml` / `examples/sample_raw.csv`.
 * The conversation session header carries the user's workspace directory
 * (for example `C:\Users\admin\Desktop\Deepseek_2`), and the repository usually
 * lives at the workspace root or one/two levels below it. Resolving that root
 * consistently for both conversation tools and the data panels keeps the
 * default cleaning rules on the exact same `configs/demo.yaml` source.
 */
import { existsSync, readdirSync, statSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'

export interface ProjectRootResolveOptions {
  /** Explicit projectRoot from plugin config / host options (may point at a DSH profile). */
  readonly explicit?: string | null
  readonly env?: NodeJS.ProcessEnv
  /** Current process working directory fallback. */
  readonly cwd?: string | null
  /** DSH session workspace directory (`agent.session.header.cwd` or `ToolRunContext.cwd`). */
  readonly workspaceDir?: string | null
  /** Plugin installation directory (dev checkout support). */
  readonly pluginRoot?: string | null
}

const SKIP_DIRS = new Set([
  'node_modules', '.git', '.svn', '.hg', '.dsh', '.venv', 'venv', 'dist', 'build', 'out',
  'tmp', 'temp', 'vendor', 'logs', 'log', '.cache', '__pycache__', '.next', '.turbo',
  'AppData', 'Windows', 'Program Files', 'Program Files (x86)',
])

function cleanPath(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim().replace(/^["']|["']$/g, '')
  if (!trimmed) return null
  try {
    return resolve(trimmed)
  } catch {
    return isAbsolute(trimmed) ? trimmed : null
  }
}

/** True when `dir` looks like a scidata-pipeline checkout (the same source read by conversation calls). */
export function isScidataProjectRoot(dir: string | null | undefined): boolean {
  if (!dir) return false
  try {
    if (!statSync(dir).isDirectory()) return false
    return existsSync(join(dir, 'configs', 'demo.yaml'))
  } catch {
    return false
  }
}

/** Breadth-first bounded search for a checkout below a workspace directory. */
function findScidataRootBeneath(root: string, maxDepth: number): string | null {
  if (isScidataProjectRoot(root)) return root
  let level: string[] = [root]
  for (let depth = 0; depth < maxDepth; depth += 1) {
    const next: string[] = []
    for (const dir of level) {
      let entries: string[] = []
      try {
        entries = readdirSync(dir, { withFileTypes: true })
          .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.') && !SKIP_DIRS.has(entry.name))
          .map((entry) => entry.name)
      } catch {
        continue
      }
      // Prefer repository-like names so a workspace with several checkouts is deterministic.
      entries.sort((a, b) => {
        const score = (name: string): number => (name.toLowerCase().includes('scidata') ? 0 : 1)
        return score(a) - score(b) || a.localeCompare(b)
      })
      for (const name of entries) {
        const child = join(dir, name)
        if (isScidataProjectRoot(child)) return child
        next.push(child)
      }
    }
    level = next
    if (level.length === 0) break
  }
  return null
}

/**
 * Synchronous resolver shared by host context creation, floating server startup
 * and conversation tool invocations. Falls back to the legacy value when no
 * checkout with `configs/demo.yaml` can be found (keeps tests / custom roots).
 */
export function resolveScidataProjectRootSync(options: ProjectRootResolveOptions): string {
  const env = options.env ?? process.env
  const explicit = cleanPath(options.explicit)
  const fromEnv = cleanPath(env.SCIDATA_PROJECT_ROOT)
  const workspace = cleanPath(options.workspaceDir)
  const cwd = cleanPath(options.cwd) ?? cleanPath(process.cwd())
  const pluginRoot = cleanPath(options.pluginRoot)

  // Direct hits first (explicit repo > env > workspace > cwd).
  for (const candidate of [explicit, fromEnv, workspace, cwd]) {
    if (isScidataProjectRoot(candidate)) return candidate as string
  }
  // Bounded search under the session workspace (typical: <workspace>/scidata-pipeline).
  if (workspace) {
    const found = findScidataRootBeneath(workspace, 3)
    if (found) return found
  }
  if (cwd) {
    const found = findScidataRootBeneath(cwd, 2)
    if (found) return found
  }
  // Development checkout: this plugin lives in <repo>/dsh-plugin.
  if (pluginRoot) {
    const found = findScidataRootBeneath(pluginRoot, 2)
    if (found) return found
  }
  // Keep the legacy root when nothing matched (state still exposes a real hint).
  return explicit ?? fromEnv ?? workspace ?? cwd ?? process.cwd()
}