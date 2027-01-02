// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join, normalize, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SRC = join(ROOT, 'src')

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) walk(full, out)
    else if (/\.(ts|js|cs)$/.test(entry.name)) out.push(full)
  }
  return out
}

function posix(path: string): string {
  return path.split(sep).join('/')
}

function rel(path: string): string {
  return posix(relative(ROOT, path))
}

const allSourceFiles = walk(SRC)
const tsFiles = allSourceFiles.filter((file) => file.endsWith('.ts'))
const tsSet = new Set(tsFiles.map((file) => resolve(file)))

function relativeImports(file: string): string[] {
  const source = readFileSync(file, 'utf8')
  const out: string[] = []
  const pattern = /(?:import|export)\s+(?:type\s+)?(?:[^'";]*?\s+from\s+)?['"]([^'"]+)['"]/g
  let match: RegExpExecArray | null
  while ((match = pattern.exec(source)) !== null) {
    const spec = match[1]
    if (!spec.startsWith('.')) continue
    out.push(spec)
  }
  return out
}

function resolveTsImport(from: string, spec: string): string | null {
  const base = resolve(dirname(from), spec)
  const candidates = [base, base.replace(/\.js$/, '.ts'), `${base}.ts`, join(base, 'index.ts')]
  for (const candidate of candidates) {
    if (tsSet.has(resolve(candidate))) return resolve(candidate)
  }
  return null
}

const graph = new Map<string, string[]>()
for (const file of tsFiles) {
  const full = resolve(file)
  const deps: string[] = []
  for (const spec of relativeImports(full)) {
    const target = resolveTsImport(full, spec)
    if (target) deps.push(target)
  }
  graph.set(full, deps)
}

describe('architecture boundaries', () => {
  it('keeps the TypeScript module import graph acyclic', () => {
    const color = new Map<string, 0 | 1 | 2>()
    const cycles: string[][] = []
    const visit = (node: string, stack: string[]): void => {
      const state = color.get(node) ?? 0
      if (state === 1) {
        cycles.push([...stack.slice(stack.indexOf(node)), node].map(rel))
        return
      }
      if (state === 2) return
      color.set(node, 1)
      stack.push(node)
      for (const dep of graph.get(node) ?? []) visit(dep, stack)
      stack.pop()
      color.set(node, 2)
    }
    for (const node of graph.keys()) if (!color.get(node)) visit(node, [])
    expect(cycles).toEqual([])
  })

  it('keeps src/core dependency-free from business modules', () => {
    const coreFiles = tsFiles.filter((file) => rel(file).startsWith('src/core/'))
    expect(coreFiles.length).toBeGreaterThanOrEqual(5)
    for (const file of coreFiles) {
      const source = readFileSync(file, 'utf8')
      expect(source, `${rel(file)} must not use runtime value imports from outside core`).not.toMatch(/^import\s+(?!type\b)[^'"]*from\s+['"](?!\.\/)/m)
      for (const dep of graph.get(resolve(file)) ?? []) {
        expect(rel(dep), `${rel(file)} must only import within src/core`).toMatch(/^src\/core\//)
      }
    }
  })

  it('keeps the media resource layer decoupled from cleaning/audit/UI/server/host', () => {
    const mediaFiles = tsFiles.filter((file) => rel(file).startsWith('src/floating/media/'))
    expect(mediaFiles.length).toBeGreaterThanOrEqual(7)
    for (const file of mediaFiles) {
      for (const dep of graph.get(resolve(file)) ?? []) {
        const depRel = rel(dep)
        expect(
          depRel.startsWith('src/floating/media/') || depRel.startsWith('src/core/'),
          `${rel(file)} has forbidden dependency ${depRel}`,
        ).toBe(true)
      }
      const source = readFileSync(file, 'utf8')
      expect(source, `${rel(file)} must not couple to cleaning/UI/server`).not.toMatch(
        /from\s+['"][^'"]*(cleaning|sourceAudit|server|host|app|ui\/)/,
      )
    }
  })

  it('keeps wallpaper/client-side video scripts isolated from cleaning/audit modules', () => {
    const wallpaperDir = join(SRC, 'wallpaper')
    const files = readdirSync(wallpaperDir).filter((name) => name.endsWith('.js'))
    expect(files.length).toBeGreaterThanOrEqual(2)
    for (const name of files) {
      const source = readFileSync(join(wallpaperDir, name), 'utf8')
      expect(source, `${name} must not import cleaning/audit modules`).not.toMatch(
        /from\s+['"][^'"]*(cleaning|sourceAudit|floating\/server|floating\/host|floating\/ui)/,
      )
      expect(source, `${name} must stay decoupled from cleaning APIs`).not.toMatch(
        /\/api\/cleaning|CleaningManager|sourceAudit|renderCleaner|derivedCheck|cleaningPreset/,
      )
    }
  })

  it('keeps pure UI modules free of DOM globals and reverse UI imports', () => {
    const pureUi = ['src/floating/ui/types.ts', 'src/floating/ui/format.ts', 'src/floating/ui/chart-model.ts', 'src/floating/ui/charts.ts', 'src/floating/ui/model.ts', 'src/floating/ui/media-settings.ts']
    for (const relativePath of pureUi) {
      const full = resolve(ROOT, relativePath)
      expect(existsSync(full), `${relativePath} exists`).toBe(true)
      const source = readFileSync(full, 'utf8')
      expect(source, `${relativePath} must not reference DOM globals`).not.toMatch(
        /\b(document|window|localStorage|sessionStorage)\s*\.|:\s*HTMLElement\b|new\s+(EventSource|IntersectionObserver)\s*\(/,
      )
      for (const dep of graph.get(full) ?? []) {
        const depRel = rel(dep)
        expect(
          depRel.startsWith('src/floating/ui/') || depRel === 'src/floating/types.ts',
          `${relativePath} has forbidden dependency ${depRel}`,
        ).toBe(true)
        expect(depRel, `${relativePath} must not depend on app.ts`).not.toBe('src/floating/app.ts')
      }
    }
  })

  it('keeps the readonly audit export module pure and decoupled from app/cleaning/server/DOM', () => {
    const exportFile = join(SRC, 'floating', 'exports', 'readonly-audit.ts')
    expect(existsSync(exportFile), 'src/floating/exports/readonly-audit.ts exists').toBe(true)
    const source = readFileSync(exportFile, 'utf8')
    expect(source).not.toMatch(/\b(document|window|localStorage|sessionStorage)\s*\.|:\s*HTMLElement\b|new\s+(EventSource|IntersectionObserver)\s*\(/)
    expect(source).not.toMatch(/from\s+['"][^'"]*(app|cleaning\.ts|server|host|feedback|scidata|sourceAudit|template)/)
    expect(source).toContain('export function collectReadonlyAuditData')
    expect(source).toContain('export function buildReadonlyAuditSummary')
    expect(source).toContain('export function buildReadonlyAuditReportMarkdown')
    expect(source).toContain('export function buildReadonlyAuditReportJson')
    for (const dep of graph.get(exportFile) ?? []) {
      const depRel = rel(dep)
      expect(
        depRel === 'src/cleaning/rules.ts' || depRel === 'src/floating/types.ts' || depRel.startsWith('src/floating/ui/'),
        `readonly-audit export has forbidden dependency ${depRel}`,
      ).toBe(true)
    }
    // app.ts remains the compatible facade and re-exports the pure exports.
    const appSource = readFileSync(join(SRC, 'floating', 'app.ts'), 'utf8')
    expect(appSource).toContain("./exports/readonly-audit.ts")
    expect(appSource).toMatch(/export\s*\{[^}]*buildReadonlyAuditSummary/)
  })

  it('keeps server helper modules free of cleaning/UI/host dependencies', () => {
    const helpers = ['src/floating/server/http.ts', 'src/floating/server/media-routes.ts', 'src/floating/server/sse.ts']
    for (const relativePath of helpers) {
      const full = resolve(ROOT, relativePath)
      expect(existsSync(full), `${relativePath} exists`).toBe(true)
      for (const dep of graph.get(full) ?? []) {
        const depRel = rel(dep)
        expect(depRel, `${relativePath} has forbidden dependency ${depRel}`).not.toMatch(
          /(src\/floating\/(cleaning|app|host|template|sourceAudit)\.ts|src\/floating\/ui\/|src\/scidata\/|src\/feedback\/)/,
        )
      }
    }
    expect(rel(join(SRC, 'floating', 'server', 'media-routes.ts'))).toBe('src/floating/server/media-routes.ts')
  })

  it('keeps the host path adapter dependency-free and host.ts as its facade', () => {
    const pathsFile = join(SRC, 'floating', 'host', 'paths.ts')
    const source = readFileSync(pathsFile, 'utf8')
    expect(source).not.toMatch(/^import\s/m)
    expect(source).not.toMatch(/\brequire\s*\(/)
    const hostSource = readFileSync(join(SRC, 'floating', 'host.ts'), 'utf8')
    expect(hostSource).toContain("from './host/paths.ts'")
    expect(hostSource).toContain('export { joinPath, dirName, isAbsolutePath, resolvePath, resolveFloatingStateDir }')
  })

  it('documents module boundaries and shared contracts in docs/ARCHITECTURE.md', () => {
    const docPath = join(ROOT, 'docs', 'ARCHITECTURE.md')
    expect(existsSync(docPath), 'docs/ARCHITECTURE.md exists').toBe(true)
    const doc = readFileSync(docPath, 'utf8')
    for (const keyword of [
      'src/core/',
      'src/floating/host.ts',
      'src/floating/server.ts',
      'src/floating/media/',
      'src/floating/ui/',
      'src/floating/exports/readonly-audit.ts',
      'src/cleaning/rules.ts',
      'src/floating/cleaning.ts',
      'src/feedback/',
      'src/wallpaper/',
      '错误码',
      '生命周期',
      '依赖方向',
      '媒体与缓存',
      'MediaService',
      'MediaSettingsStore',
      'INVALID_MEDIA_SETTINGS',
    ]) {
      expect(doc, `docs/ARCHITECTURE.md should mention ${keyword}`).toContain(keyword)
    }
    expect(normalize(docPath)).toContain('ARCHITECTURE.md')
  })

  it('keeps the 0.3.40 ecosystem API modules pure, bounded, and documented', () => {
    const cardFile = join(SRC, 'scidata', 'audit-card.ts')
    const ecoFile = join(SRC, 'scidata', 'ecosystem.ts')
    const execFile = join(SRC, 'scidata', 'execution.ts')
    const docFile = join(ROOT, 'docs', 'ECOSYSTEM_API.md')
    for (const file of [cardFile, ecoFile, execFile, docFile]) {
      expect(existsSync(file), `${rel(file)} exists`).toBe(true)
    }
    const cardSource = readFileSync(cardFile, 'utf8')
    expect(cardSource).toContain("AUDIT_CARD_SCHEMA = 'scidata-audit-card/v1'")
    expect(cardSource).toContain('export function buildAuditCard')
    expect(cardSource).toContain('export function formatAuditCardMarkdown')
    expect(cardSource).not.toMatch(/\b(document|window|localStorage|sessionStorage)\s*\.|:\s*HTMLElement\b/)
    for (const dep of graph.get(resolve(cardFile)) ?? []) {
      expect(rel(dep), `audit-card has forbidden dependency ${rel(dep)}`).toBe('src/version.ts')
    }
    const ecoSource = readFileSync(ecoFile, 'utf8')
    expect(ecoSource).toContain("ECOSYSTEM_API_SCHEMA = 'scidata-ecosystem/v1'")
    expect(ecoSource).toContain('export function createScidataEcosystemService')
    expect(ecoSource).not.toMatch(/\b(document|window|localStorage|sessionStorage)\s*\.|:\s*HTMLElement\b/)
    for (const dep of graph.get(resolve(ecoFile)) ?? []) {
      const depRel = rel(dep)
      expect(
        depRel === 'src/version.ts' || depRel.startsWith('src/scidata/'),
        `ecosystem service has forbidden dependency ${depRel}`,
      ).toBe(true)
    }
    const execSource = readFileSync(execFile, 'utf8')
    expect(execSource).toContain('export async function executeScidataDemo')
    expect(execSource).toContain('export async function executeScidataRun')
    expect(execSource).toContain('export async function executeScidataValidate')
    const doc = readFileSync(docFile, 'utf8')
    for (const keyword of ['scidata-audit-card/v1', 'scidata-ecosystem/v1', '/scidata-audit card', 'bundle.ecosystem', 'ctx.provide', 'readonly']) {
      expect(doc, `ECOSYSTEM_API.md should mention ${keyword}`).toContain(keyword)
    }
    const toolsSource = readFileSync(join(SRC, 'scidata', 'tools.ts'), 'utf8')
    expect(toolsSource).toContain("from './execution.ts'")
    expect(toolsSource).toContain("services: { runner, cli, ecosystem }")
  })
})
