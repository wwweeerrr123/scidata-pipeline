/// <reference lib="dom" />
/**
 * Scroll-position preservation helpers for the floating panel DOM.
 *
 * Extracted from app.ts as a small self-contained DOM utility: callers pass
 * the current root element so this module has no module-level UI state.
 * Re-render paths capture scroll offsets and restore them synchronously so
 * SSE / cleaning refreshes never jump the left cleaner or list panels to top.
 */
export interface ScrollMemoryEntry {
  key: string
  top: number
  left: number
}

export const SCROLL_MEMORY_TARGETS: ReadonlyArray<{ key: string; selector: string }> = [
  { key: 'content', selector: '[data-role="scroll"]' },
  { key: 'cleaner-body', selector: '.cl-body' },
  { key: 'inspector-detail', selector: '.insp-detail' },
  { key: 'inspector-list', selector: '.insp-list' },
  { key: 'modal-card', selector: '.modal-card' },
]

export function captureScrollMemory(root: HTMLElement | null): ScrollMemoryEntry[] {
  if (!root) return []
  const out: ScrollMemoryEntry[] = []
  for (const target of SCROLL_MEMORY_TARGETS) {
    const el = root.querySelector<HTMLElement>(target.selector)
    if (!el) continue
    const top = Number(el.scrollTop) || 0
    const left = Number(el.scrollLeft) || 0
    if (top !== 0 || left !== 0) out.push({ key: target.key, top, left })
  }
  return out
}

export function restoreScrollMemory(root: HTMLElement | null, entries: readonly ScrollMemoryEntry[]): void {
  if (!root || entries.length === 0) return
  for (const entry of entries) {
    const target = SCROLL_MEMORY_TARGETS.find((item) => item.key === entry.key)
    if (!target) continue
    const el = root.querySelector<HTMLElement>(target.selector)
    if (!el) continue
    if (el.scrollTop !== entry.top) el.scrollTop = entry.top
    if (el.scrollLeft !== entry.left) el.scrollLeft = entry.left
  }
}

export function replaceHtmlPreservingScroll(
  root: HTMLElement | null,
  host: HTMLElement,
  html: string,
  options: { reset?: boolean } = {},
): void {
  const memory = options.reset ? [] : captureScrollMemory(root)
  host.innerHTML = html
  if (!options.reset) restoreScrollMemory(root, memory)
}

/** Called only after an explicit user data-source switch succeeds. */
export function scrollCleanerToTop(root: HTMLElement | null): void {
  const body = root?.querySelector<HTMLElement>('[data-region="cleaner"] .cl-body')
  if (body) body.scrollTop = 0
  const content = root?.querySelector<HTMLElement>('[data-role="scroll"]')
  if (content) content.scrollTop = 0
}
