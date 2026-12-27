import { readFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { PLUGIN_VERSION } from '../src/version.ts'

const HERE = dirname(fileURLToPath(import.meta.url))
const PLUGIN_DIR = resolve(HERE, '..')

async function readJson(name: string): Promise<unknown> {
  return JSON.parse(await readFile(join(PLUGIN_DIR, name), 'utf8')) as unknown
}

function sentences(text: string): string[] {
  return text.split(/(?<=[.!?])\s+|(?<=[。！？])/u).map((part) => part.trim()).filter(Boolean)
}

describe('marketplace presentation (0.3.14)', () => {
  it('keeps every public intro short, single-line and focused on the core positioning', async () => {
    const pkg = await readJson('package.json') as { version: string; description: string }
    const en = await readJson('locale/en.json') as { meta: { description: string } }
    const zh = await readJson('locale/zh.json') as { meta: { description: string } }

    expect(pkg.version).toBe('0.3.14')
    expect(PLUGIN_VERSION).toBe(pkg.version)
    const description = String(pkg.description)
    expect(description).not.toContain('\n')
    expect(description.length).toBeGreaterThanOrEqual(120)
    expect(description.length).toBeLessThanOrEqual(320)
    expect(sentences(description).length).toBeLessThanOrEqual(3)
    expect(description).not.toMatch(/0\.3\.\d+|dashboard-loop|api\/media|onEnded|loop=false/i)
    expect(en.meta.description).toBe(description)

    const zhText = zh.meta.description
    expect(zhText).not.toContain('\n')
    expect(zhText.length).toBeGreaterThanOrEqual(60)
    expect(zhText.length).toBeLessThanOrEqual(140)
    expect(sentences(zhText).length).toBeLessThanOrEqual(3)
    expect(zhText).not.toMatch(/0\.3\.\d+|dashboard-loop|\/api\/media|onEnded/i)
    expect(zhText).toContain('只读')
    expect(zhText).toContain('1.0.4')
  })

  it('declares a marketplace-valid curated screenshot set (1-6, existing PNG files, no duplicates)', async () => {
    const shots = await readJson('screenshots.json')
    expect(Array.isArray(shots)).toBe(true)
    const list = shots as string[]
    // awesome-dsh-plugin caps declared screenshots at 8; dsh-market renders at most 6.
    expect(list.length).toBe(6)
    expect(new Set(list).size).toBe(list.length)
    for (const rel of list) {
      expect(rel).toMatch(/^assets\/screenshot-[\w-]+\.png$/)
      const bytes = await readFile(join(PLUGIN_DIR, rel))
      expect(bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe(true)
      expect(bytes.length).toBeGreaterThan(100_000)
    }
    expect(list).toEqual([
      'assets/screenshot-13-floating-window.png',
      'assets/screenshot-15-dashboard-video.png',
      'assets/screenshot-14-floating-light.png',
      'assets/screenshot-16-dashboard-video-light.png',
      'assets/screenshot-21-task-overlay.png',
      'assets/screenshot-20-inspector-reopened.png',
    ])
  })

  it('puts the short intro first and the same six screenshots directly under it in README', async () => {
    const readme = (await readFile(join(PLUGIN_DIR, 'README.md'), 'utf8')).replace(/\r\n/gu, '\n')
    const introMatch = /^# dsh-scidata-plugin\n\n([^\n]+)\n/u.exec(readme)
    expect(introMatch).not.toBeNull()
    const intro = introMatch?.[1] ?? ''
    expect(intro.length).toBeGreaterThanOrEqual(60)
    expect(intro.length).toBeLessThanOrEqual(140)
    expect(sentences(intro).length).toBeLessThanOrEqual(3)
    expect(intro).not.toMatch(/0\.3\.\d+/)

    const firstSection = readme.indexOf('\n## ')
    const firstImage = readme.indexOf('\n![')
    expect(firstImage).toBeGreaterThan(0)
    expect(firstImage).toBeLessThan(firstSection)

    const beforeSection = readme.slice(0, firstSection)
    const imagePaths = [...beforeSection.matchAll(/!\[[^\]]*\]\(([^)]+)\)/gu)].map((m) => m[1])
    const shots = await readJson('screenshots.json') as string[]
    expect(imagePaths).toEqual(shots)
  })
})