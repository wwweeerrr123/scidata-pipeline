// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import * as React from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { parseFeedbackInput } from '../src/feedback/service.ts'

interface LoadedModule {
  id: string
  factory: (require: (id: string) => unknown) => {
    inject: string[]
    apply: (ctx: FakeContext) => void
  }
}

interface InjectedFeedbackProps {
  submitFeedback: (sessionId: string, payload: Record<string, unknown>) => Promise<unknown>
  loadFeedbackInfo: (sessionId: string) => Promise<unknown>
  createFeedbackSession: () => Promise<string>
}

interface SlotRegistration {
  meta: {
    name: string
    id: string
    order: number
    locale: string
    label?: () => string
    inject: () => InjectedFeedbackProps
  }
  component: React.ComponentType<Record<string, unknown>>
}

interface FakeContext {
  locale: {
    bind: ReturnType<typeof vi.fn>
    register: ReturnType<typeof vi.fn>
  }
  effect: ReturnType<typeof vi.fn>
  sessions: { create: ReturnType<typeof vi.fn> }
  slots: {
    inject: ReturnType<typeof vi.fn>
    register: ReturnType<typeof vi.fn>
  }
  remote: { commands: { execute: ReturnType<typeof vi.fn> } }
}

interface MountOptions {
  infoLoader?: (() => Promise<unknown>) | null
  useSessions?: (selector: (state: unknown) => unknown) => unknown
  createSession?: ReturnType<typeof vi.fn>
}

const UI_SCHEMA = 'scidata-feedback/v1'
const DEFAULT_REPOSITORY = 'wwweeerrr123/scidata-pipeline'
const DEFAULT_PLUGIN = { name: 'dsh-scidata-plugin', version: '0.3.3' }

let loaded: LoadedModule
let container: HTMLDivElement
let root: Root

const SESSION_STATE = {
  ids: ['session-background', 'session-42'],
  byId: {
    'session-background': { id: 'session-background', retainedBy: { mainView: 0 }, origin: 'user' },
    'session-42': { id: 'session-42', retainedBy: { mainView: 1 }, origin: 'user' },
  },
  phase: 'ready',
  projectionsBySession: {},
}

beforeAll(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  const target = window as unknown as { __ModuleLoader__?: { load: (module: LoadedModule) => void } }
  target.__ModuleLoader__ = { load: (module) => { loaded = module } }
  const source = readFileSync(resolve(process.cwd(), 'client.js'), 'utf8')
  new Function('window', source)(window)
})

beforeEach(() => {
  window.localStorage.clear()
  container = document.createElement('div')
  document.body.append(container)
})

afterEach(async () => {
  React.act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
  await React.act(async () => { root?.unmount() })
  container.remove()
  vi.restoreAllMocks()
})

function stubWindowOpen(result: unknown = { opener: {} }): ReturnType<typeof vi.fn> {
  const open = vi.fn(() => result as Window | null)
  vi.spyOn(window, 'open').mockImplementation(open as unknown as typeof window.open)
  return open
}

function createPlugin() {
  return loaded.factory((id) => {
    if (id === 'react') return React
    throw new Error(`unexpected client require: ${id}`)
  })
}

function mountDock(execute = vi.fn(), options: MountOptions = {}) {
  const disposers: Array<() => void> = []
  const locales: Record<string, { zh: Record<string, string>; en: Record<string, string> }> = {}
  const registrations = new Map<string, SlotRegistration>()
  const ctx: FakeContext = {
    locale: {
      bind: vi.fn((namespace: string) => (key: string) => locales[namespace]?.zh[key] ?? key),
      register: vi.fn((namespace: string, values: { zh: Record<string, string>; en: Record<string, string> }) => {
        locales[namespace] = values
        return vi.fn(() => { delete locales[namespace] })
      }),
    },
    effect: vi.fn((callback: () => (() => void) | void) => {
      const dispose = callback()
      if (typeof dispose === 'function') disposers.push(dispose)
      return dispose
    }),
    sessions: { create: options.createSession ?? vi.fn().mockResolvedValue('session-created') },
    slots: {
      inject: vi.fn((name: string, callback: () => SlotRegistration) => {
        const registered = callback()
        registrations.set(name, registered)
        return vi.fn()
      }),
      register: vi.fn((meta: SlotRegistration['meta'], component: SlotRegistration['component']) => ({ meta, component })),
    },
    remote: { commands: { execute } },
  }
  const plugin = createPlugin()
  plugin.apply(ctx)
  const feedbackRegistration = registrations.get('plugins.detail.actions')
  if (!feedbackRegistration) throw new Error('dock was not registered')
  const t = ctx.locale.bind.mock.results[0]?.value as (key: string) => string
  const injected = feedbackRegistration.meta.inject()
  // Channel discovery is an optional enhancement. Tests that are not about
  // discovery use an inert loader so the remote execute call count stays clear.
  const infoLoader = options.infoLoader === undefined
    ? vi.fn().mockResolvedValue(null)
    : options.infoLoader
  const useSessions = options.useSessions ?? ((selector: (state: unknown) => unknown) => selector(SESSION_STATE))
  const props: Record<string, unknown> = {
    t,
    useSessions,
    submitFeedback: injected.submitFeedback,
    loadFeedbackInfo: infoLoader ?? vi.fn().mockResolvedValue(null),
    createFeedbackSession: injected.createFeedbackSession,
  }
  root = createRoot(container)
  React.act(() => {
    root.render(React.createElement(feedbackRegistration.component, props))
  })
  lastProps = { ...props }
  lastComponent = feedbackRegistration.component
  return { ctx, registration: feedbackRegistration, registrations, injected, props, execute, disposers, locales, t, createSession: ctx.sessions.create, infoLoader }
}

let lastProps: Record<string, unknown> = {}
let lastComponent: React.ComponentType<Record<string, unknown>> | null = null

function mountProps(): Record<string, unknown> {
  return { ...lastProps }
}

function componentOf(): React.ComponentType<Record<string, unknown>> {
  if (!lastComponent) throw new Error('component was not registered')
  return lastComponent
}

function find<T extends Element = HTMLElement>(selector: string): T {
  const element = container.querySelector<T>(selector)
  if (!element) throw new Error(`element not found: ${selector}`)
  return element
}

function click(element: Element): void {
  React.act(() => { (element as HTMLElement).click() })
}

function setNativeValue(element: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string): void {
  const prototype = element instanceof HTMLSelectElement
    ? HTMLSelectElement.prototype
    : element instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype
  const setter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set
  if (!setter) throw new Error('native value setter unavailable')
  React.act(() => {
    setter.call(element, value)
    element.dispatchEvent(new Event(element instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }))
  })
}

function fillValidForm(): void {
  setNativeValue(find<HTMLSelectElement>('select[name="category"]'), 'idea')
  setNativeValue(find<HTMLInputElement>('input[name="contact"]'), 'reviewer@example.test')
  setNativeValue(find<HTMLInputElement>('input[name="title"]'), '  Add export support  ')
  setNativeValue(find<HTMLTextAreaElement>('textarea[name="details"]'), '  It would help to export a summary as CSV.  ')
}

async function submitForm(): Promise<void> {
  const form = find<HTMLFormElement>('form.dsh-sf-form')
  await React.act(async () => {
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

function legacyResponse(text: string) {
  return { ok: true, value: { result: { kind: 'success', text } } }
}

function uiEnvelope(payload: Record<string, unknown>) {
  return { ok: true, value: { result: { kind: 'success', text: JSON.stringify({ schema: UI_SCHEMA, ...payload }) } } }
}

function uiInfo(channel: 'local' | 'webhook' | 'github', extra: Record<string, unknown> = {}) {
  return uiEnvelope({
    ok: true,
    kind: 'info',
    channel,
    repository: DEFAULT_REPOSITORY,
    labels: ['feedback', 'dsh-plugin'],
    plugin: DEFAULT_PLUGIN,
    ...extra,
  })
}

function parsedUiInfo(channel: 'local' | 'webhook' | 'github', extra: Record<string, unknown> = {}) {
  return {
    schema: UI_SCHEMA,
    ok: true,
    kind: 'info',
    channel,
    repository: DEFAULT_REPOSITORY,
    labels: ['feedback', 'dsh-plugin'],
    plugin: DEFAULT_PLUGIN,
    ...extra,
  }
}

function uiResult(result: Record<string, unknown>) {
  return uiEnvelope({ ok: true, kind: 'result', result })
}

function uiError(code: string, message: string) {
  return uiEnvelope({ ok: false, error: { code, message } })
}

function decodeCommandPayload(line: string): Record<string, unknown> {
  const prefix = '/scidata-feedback ui:b64:'
  expect(line.startsWith(prefix)).toBe(true)
  return JSON.parse(Buffer.from(line.slice(prefix.length), 'base64url').toString('utf8')) as Record<string, unknown>
}

describe('client.js feedback UI', () => {
  it('loads through __ModuleLoader__ and registers a disposable locale plus the plugin-page action entry', () => {
    expect(loaded.id).toBe('dsh-scidata-plugin')
    const plugin = createPlugin()
    expect(plugin.inject).toEqual(['slots', 'locale', 'remote', 'remote.commands', 'sessions'])
    const { ctx, registration, disposers, injected } = mountDock()
    expect(ctx.effect).toHaveBeenCalledTimes(1)
    expect(ctx.locale.register).toHaveBeenCalledWith('scidataFeedback', expect.objectContaining({ zh: expect.any(Object), en: expect.any(Object) }))
    expect(ctx.slots.inject).toHaveBeenCalledWith('plugins.detail.actions', expect.any(Function))
    expect(registration.meta).toMatchObject({ name: 'plugins.detail.actions', id: 'scidata-feedback', order: 10, locale: 'scidataFeedback' })
    expect(typeof injected.submitFeedback).toBe('function')
    expect(typeof injected.loadFeedbackInfo).toBe('function')
    expect(typeof injected.createFeedbackSession).toBe('function')
    expect(disposers).toHaveLength(1)
    disposers[0]()
    expect(ctx.locale.bind.mock.calls.length).toBeGreaterThan(0)
  })

  it('renders the entry only for its own bundle, row or item and stays silent elsewhere', async () => {
    const cases: Array<[Record<string, unknown> | undefined, boolean]> = [
      [undefined, true],
      [{ kind: 'bundle', pkg: { name: 'dsh-scidata-plugin', version: '0.3.3' } }, true],
      [{ kind: 'bundle', pkg: { name: 'other-plugin', version: '1.0.0' } }, false],
      [{ kind: 'row', pkg: { name: 'some-monorepo' }, row: { rowId: 'scidata', moduleName: 'dsh-scidata-plugin' } }, true],
      [{ kind: 'row', pkg: { name: 'some-monorepo' }, row: { rowId: 'mobile', moduleName: 'dsh-mobile-plugin' } }, false],
      [{ kind: 'item', id: 'ui-cua' }, false],
    ]
    for (const [subject, visible] of cases) {
      await React.act(async () => { root?.unmount() })
      container.innerHTML = ''
      root = createRoot(container)
      const props = mountProps()
      if (subject !== undefined) props.subject = subject
      React.act(() => { root.render(React.createElement(componentOf(), props)) })
      expect(container.querySelector('button.dsh-sf-toggle') !== null).toBe(visible)
      expect(container.querySelector('a.dsh-sf-star') !== null).toBe(visible)
      expect(container.querySelector('section#dsh-scidata-feedback-panel')).toBeNull()
    }
  })

  it('resolves a fallback conversation from useSessions and skips subagent and side sessions', async () => {
    const execute = vi.fn().mockResolvedValue(uiResult({
      id: 'fb-fallback', createdAt: '2026-12-21T00:00:00.000Z', channel: 'local', status: 'saved',
    }))
    const state = {
      ids: ['session-old', 'session-new', 'session-subagent', 'session-side'],
      byId: {
        'session-old': { id: 'session-old', retainedBy: { mainView: 0 }, origin: 'user' },
        'session-new': { id: 'session-new', retainedBy: { mainView: 0 }, origin: 'user' },
        'session-subagent': { id: 'session-subagent', retainedBy: { mainView: 0 }, origin: 'subagent' },
        'session-side': { id: 'session-side', retainedBy: { mainView: 0 }, origin: 'side' },
      },
      phase: 'ready',
      projectionsBySession: {},
    }
    const { createSession } = mountDock(execute, { useSessions: (selector) => selector(state) })
    click(find('button.dsh-sf-toggle'))
    fillValidForm()
    await submitForm()
    expect(createSession).not.toHaveBeenCalled()
    expect(execute).toHaveBeenCalledTimes(1)
    expect(execute.mock.calls[0]?.[0]).toBe('session-new')
  })

  it('creates a session on demand only when the overlay has no conversation to submit through', async () => {
    const execute = vi.fn().mockResolvedValue(uiResult({
      id: 'fb-created', createdAt: '2026-12-21T00:00:00.000Z', channel: 'local', status: 'saved',
    }))
    const createSession = vi.fn().mockResolvedValue('session-created')
    const infoLoader = vi.fn().mockResolvedValue(null)
    const emptyState = { ids: [], byId: {}, phase: 'ready', projectionsBySession: {} }
    mountDock(execute, { useSessions: (selector) => selector(emptyState), createSession, infoLoader })
    await React.act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
    expect(infoLoader).not.toHaveBeenCalled()
    expect(createSession).not.toHaveBeenCalled()
    click(find('button.dsh-sf-toggle'))
    fillValidForm()
    await submitForm()
    expect(createSession).toHaveBeenCalledTimes(1)
    expect(execute).toHaveBeenCalledTimes(1)
    expect(execute.mock.calls[0]?.[0]).toBe('session-created')
    expect(decodeCommandPayload(String(execute.mock.calls[0]?.[1]))).toMatchObject({
      category: 'idea',
      title: 'Add export support',
      details: 'It would help to export a summary as CSV.',
      contact: 'reviewer@example.test',
    })
    expect(find('.dsh-sf-success-title').textContent).toBe('已保存到本机，尚未发送给维护者')
  })

  it('stays local with a clear error when no conversation can be resolved or created', async () => {
    const execute = vi.fn()
    const emptyState = { ids: [], byId: {}, phase: 'ready', projectionsBySession: {} }
    mountDock(execute, {
      useSessions: (selector) => selector(emptyState),
      createSession: vi.fn().mockResolvedValue(''),
    })
    click(find('button.dsh-sf-toggle'))
    fillValidForm()
    await submitForm()
    expect(execute).not.toHaveBeenCalled()
    expect(find('[role="alert"]').textContent).toContain('当前没有可用的会话')
  })

  it('renders an accessible dialog with labelled fields, counters and hidden-delivery disclosure', async () => {
    mountDock()
    const button = find<HTMLButtonElement>('button.dsh-sf-toggle')
    expect(button.textContent).toContain('反馈意见')
    expect(button.textContent).toContain('Feedback')
    expect(button.getAttribute('aria-expanded')).toBe('false')
    expect(button.getAttribute('aria-haspopup')).toBe('dialog')
    expect(button.getAttribute('aria-controls')).toBe('dsh-scidata-feedback-panel')
    click(button)
    expect(button.getAttribute('aria-expanded')).toBe('true')
    const panel = find('section#dsh-scidata-feedback-panel')
    expect(panel.getAttribute('role')).toBe('dialog')
    expect(panel.getAttribute('aria-modal')).toBe('true')
    expect(panel.getAttribute('aria-labelledby')).toBe('dsh-sf-dialog-title')
    expect(panel.querySelector('#dsh-sf-dialog-title')?.textContent).toContain('发送反馈')
    expect(panel.querySelector('form')).not.toBeNull()
    for (const selector of [
      'select[name="category"]',
      'input[name="title"]',
      'textarea[name="details"]',
      'input[name="contact"]',
    ]) {
      const field = panel.querySelector<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(selector)
      expect(field).not.toBeNull()
      expect(field?.id).toBeTruthy()
      expect(panel.querySelector(`label[for="${field?.id}"]`)).not.toBeNull()
    }
    expect(panel.querySelector('input[name="title"]')?.hasAttribute('required')).toBe(true)
    expect(panel.querySelector('textarea[name="details"]')?.hasAttribute('required')).toBe(true)
    expect(panel.querySelector('input[name="contact"]')?.hasAttribute('required')).toBe(false)
    expect(find('.dsh-sf-channel').textContent).toContain('GitHub 预填 Issue（默认')
    expect(find('.dsh-sf-note').textContent).toContain('请勿填写密钥')
    expect(find('.dsh-sf-note').textContent).toContain('github.com')
    expect(find('button[type="submit"]').textContent).toBe('提交并跳转 GitHub')
    expect(find('.dsh-sf-icon-btn').getAttribute('aria-label')).toBe('关闭反馈表单')
  })

  it('adds a Star on GitHub link directly right of the feedback button, opening the repository in a new tab without stats or extra copy', () => {
    const { locales } = mountDock()
    const feedbackButton = find<HTMLButtonElement>('button.dsh-sf-toggle')
    const starLink = find<HTMLAnchorElement>('a.dsh-sf-star')
    const rootChildren = Array.from(find('.dsh-sf-root').children)
    expect(rootChildren.indexOf(starLink)).toBe(rootChildren.indexOf(feedbackButton) + 1)
    expect(starLink.textContent).toBe('点个 Star / Star on GitHub')
    expect(starLink.textContent).not.toMatch(/\d/)
    expect(starLink.getAttribute('href')).toBe('https://github.com/wwweeerrr123/scidata-pipeline')
    expect(starLink.getAttribute('target')).toBe('_blank')
    expect(starLink.getAttribute('rel')).toBe('noopener noreferrer')
    expect(starLink.getAttribute('aria-label')).toBe('在 GitHub 打开 SciData-Pipeline 仓库（新标签页）')
    expect(starLink.getAttribute('title')).toBe('在 GitHub 打开 SciData-Pipeline 仓库（新标签页）')
    expect(starLink.classList.contains('dsh-sf-toggle')).toBe(true)
    expect(starLink.querySelector('svg')).not.toBeNull()
    expect(locales.scidataFeedback.en.starButton).toBe('Star on GitHub / 点个 Star')
    expect(container.querySelector('section#dsh-scidata-feedback-panel')).toBeNull()
  })

  it.each([
    ['local', '仅本机收件箱', '不会自动发送给维护者'],
    ['webhook', 'Webhook 服务', '发送到部署者配置的 Webhook 服务'],
    ['github', 'GitHub 预填 Issue（提交后跳转 github.com）', '并在新标签页打开 github.com'],
  ] as const)('discloses the real %s delivery channel and privacy boundary', async (channel, label, boundary) => {
    mountDock(vi.fn().mockResolvedValue(uiInfo(channel)), { infoLoader: async () => parsedUiInfo(channel) })
    await React.act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
    click(find('button.dsh-sf-toggle'))
    expect(find('.dsh-sf-channel-value').textContent).toBe(label)
    expect(find('.dsh-sf-note').textContent).toContain(boundary)
  })

  it('loads channel info and submits through the injected command adapter', async () => {
    const execute = vi.fn()
      .mockResolvedValueOnce(uiInfo('github'))
      .mockResolvedValueOnce(uiResult({ id: 'fb-1', createdAt: '2026-12-21T00:00:00.000Z', channel: 'local', status: 'saved' }))
    const { injected } = mountDock(execute)
    const info = await injected.loadFeedbackInfo('session-42')
    expect(execute.mock.calls[0]).toEqual(['session-42', '/scidata-feedback ui:info', []])
    expect(info).toMatchObject({ ok: true, kind: 'info', channel: 'github' })
    const raw = await injected.submitFeedback('session-42', { category: 'bug', title: 'Broken export', details: 'Enough detail to submit.' })
    const line = String(execute.mock.calls[1]?.[1])
    expect(decodeCommandPayload(line)).toEqual({ category: 'bug', title: 'Broken export', details: 'Enough detail to submit.' })
    expect(execute.mock.calls[1]?.[2]).toEqual([])
    expect(raw).toMatchObject({ kind: 'success' })
  })

  it('keeps empty and too-short input local, focuses the invalid field and never calls execute', async () => {
    const { execute } = mountDock()
    click(find('button.dsh-sf-toggle'))
    await submitForm()
    expect(execute).not.toHaveBeenCalled()
    expect(find('[role="alert"]').textContent).toContain('3–120')
    expect(find('input[name="title"]').getAttribute('aria-invalid')).toBe('true')
    expect(find('input[name="title"]').getAttribute('aria-describedby')).toBe('dsh-sf-validation-error')
    expect(document.activeElement).toBe(find('input[name="title"]'))
    setNativeValue(find<HTMLInputElement>('input[name="title"]'), 'ab\u0001')
    setNativeValue(find<HTMLTextAreaElement>('textarea[name="details"]'), 'enough detail')
    await submitForm()
    expect(execute).not.toHaveBeenCalled()
    expect(find('[role="alert"]').textContent).toContain('3–120')
    expect(find<HTMLInputElement>('input[name="title"]').value).toBe('ab\u0001')
    setNativeValue(find<HTMLInputElement>('input[name="title"]'), 'valid title')
    setNativeValue(find<HTMLTextAreaElement>('textarea[name="details"]'), 'x')
    await submitForm()
    expect(execute).not.toHaveBeenCalled()
    expect(find('[role="alert"]').textContent).toContain('5–8000')
    expect(find('textarea[name="details"]').getAttribute('aria-invalid')).toBe('true')
    expect(document.activeElement).toBe(find('textarea[name="details"]'))
    setNativeValue(find<HTMLTextAreaElement>('textarea[name="details"]'), 'enough detail')
    setNativeValue(find<HTMLInputElement>('input[name="contact"]'), 'c'.repeat(201))
    await submitForm()
    expect(execute).not.toHaveBeenCalled()
    expect(find('[role="alert"]').textContent).toContain('联系方式不能超过 200')
    expect(document.activeElement).toBe(find('input[name="contact"]'))
  })

  it('matches host normalization for adversarial Unicode before encoding the command', async () => {
    const execute = vi.fn().mockResolvedValue(uiResult({
      id: 'fb-unicode', createdAt: '2026-12-21T00:00:00.000Z', channel: 'local', status: 'saved',
    }))
    mountDock(execute)
    click(find('button.dsh-sf-toggle'))
    const rawTitle = '\u202Eevil\u200B  title\u0001  '
    const rawDetails = 'line one\r\nline two\u0085\u202A tail'
    const rawContact = ' user\u202E@example.test '
    setNativeValue(find<HTMLInputElement>('input[name="title"]'), rawTitle)
    setNativeValue(find<HTMLTextAreaElement>('textarea[name="details"]'), rawDetails)
    setNativeValue(find<HTMLInputElement>('input[name="contact"]'), rawContact)
    await submitForm()
    expect(execute).toHaveBeenCalledTimes(1)
    const sent = decodeCommandPayload(String(execute.mock.calls[0]?.[1]))
    expect(sent).toEqual(parseFeedbackInput({ category: 'bug', title: rawTitle, details: rawDetails, contact: rawContact }))
    expect(String(sent.title)).toBe('evil title')
    expect(String(sent.details)).toBe('line one\nline two tail')
    expect(String(sent.contact)).toBe('user@example.test')
    expect(sent).not.toHaveProperty('secret')
  })

  it('encodes the validated draft, disables duplicate submission and renders a legacy receipt', async () => {
    let resolveExecute: ((value: unknown) => void) | undefined
    const execute = vi.fn((..._args: unknown[]) => new Promise((resolve) => { resolveExecute = resolve }))
    const { props } = mountDock(execute)
    click(find('button.dsh-sf-toggle'))
    fillValidForm()
    await React.act(async () => {
      find<HTMLFormElement>('form.dsh-sf-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })
    expect(execute).toHaveBeenCalledTimes(1)
    expect(execute.mock.calls[0]?.[0]).toBe('session-42')
    const line = String(execute.mock.calls[0]?.[1])
    expect(decodeCommandPayload(line)).toEqual({
      category: 'idea',
      title: 'Add export support',
      details: 'It would help to export a summary as CSV.',
      contact: 'reviewer@example.test',
    })
    expect(execute.mock.calls[0]?.[2]).toEqual([])
    const submit = find<HTMLButtonElement>('button[type="submit"]')
    expect(submit.disabled).toBe(true)
    expect(submit.textContent).toContain('正在生成 GitHub Issue')
    await React.act(async () => {
      submit.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(execute).toHaveBeenCalledTimes(1)
    await React.act(async () => {
      resolveExecute?.(legacyResponse('Feedback saved (id abc).\nReceipt: /home/user/feedback/abc.json'))
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(find('.dsh-sf-success-title').textContent).toBe('反馈已受理')
    expect(find('.dsh-sf-message').textContent).toContain('Feedback saved (id abc).')
    expect(document.activeElement).toBe(find('.dsh-sf-success'))
    click(find('.dsh-sf-secondary'))
    expect(find<HTMLInputElement>('input[name="title"]').value).toBe('')
    expect(find<HTMLTextAreaElement>('textarea[name="details"]').value).toBe('')
    expect(find<HTMLInputElement>('input[name="contact"]').value).toBe('')
    expect(find<HTMLSelectElement>('select[name="category"]').value).toBe('idea')
    expect(props.submitFeedback).toBeTypeOf('function')
  })

  it.each([
    ['local', '已保存到本机，尚未发送给维护者', '维护者不会自动收到', { id: 'fb-local', createdAt: '2026-12-21T00:00:00.000Z', channel: 'local', status: 'saved' }],
    ['webhook', '已发送到 Webhook', 'HTTP 202', { id: 'fb-webhook', createdAt: '2026-12-21T00:00:00.000Z', channel: 'webhook', status: 'submitted', statusCode: 202 }],
  ] as const)('renders a structured %s receipt with its real delivery state', async (_channel, title, bodyPart, receipt) => {
    const execute = vi.fn().mockResolvedValue(uiResult(receipt))
    mountDock(execute)
    click(find('button.dsh-sf-toggle'))
    fillValidForm()
    await submitForm()
    expect(find('.dsh-sf-success-title').textContent).toBe(title)
    expect(find('.dsh-sf-message').textContent).toContain(bodyPart)
    expect(find('.dsh-sf-meta').textContent).toContain(String(receipt.id))
    expect(container.querySelector('a.dsh-sf-link')).toBeNull()
    expect(container.querySelector('form.dsh-sf-form')).toBeNull()
    expect(find('.dsh-sf-success-title').textContent).not.toContain('还差一步')
  })

  it('reconstructs the prefilled GitHub issue, opens it in a new tab, and keeps the manual-submit notice', async () => {
    const handle = { opener: {} as unknown }
    const open = stubWindowOpen(handle)
    const execute = vi.fn().mockResolvedValue(uiResult({
      id: 'fb-github',
      createdAt: '2026-12-21T00:00:00.000Z',
      channel: 'github',
      status: 'ready',
      repository: DEFAULT_REPOSITORY,
      labels: ['feedback', 'dsh-plugin'],
      plugin: DEFAULT_PLUGIN,
    }))
    mountDock(execute)
    click(find('button.dsh-sf-toggle'))
    fillValidForm()
    await submitForm()
    expect(find('.dsh-sf-success-title').textContent).toContain('已生成 GitHub Issue')
    expect(find('.dsh-sf-note').textContent).toContain('已在新标签页打开')
    expect(find('.dsh-sf-note').textContent).toContain('没看到新标签页')
    const link = find<HTMLAnchorElement>('a.dsh-sf-link')
    expect(link.target).toBe('_blank')
    expect(link.rel).toBe('noopener noreferrer')
    const url = new URL(link.href)
    expect(url.origin).toBe('https://github.com')
    expect(url.pathname).toBe('/wwweeerrr123/scidata-pipeline/issues/new')
    expect(url.searchParams.get('title')).toBe('[idea] Add export support')
    const body = url.searchParams.get('body') ?? ''
    expect(body).toContain('It would help to export a summary as CSV.')
    expect(body).toContain('**Feedback ID:** fb-github')
    expect(body).toContain('**Category:** idea')
    expect(body).toContain('**Submitted from:** DSH · dsh-scidata-plugin 0.3.3')
    expect(body).toContain('**Contact:** reviewer@example.test')
    expect(url.searchParams.get('labels')).toBe('feedback,dsh-plugin')
    expect(link.textContent).toBe(link.href)
    expect(link.href.length).toBeLessThanOrEqual(8000)
    // The default channel hands the prefilled issue straight to the browser.
    expect(open).toHaveBeenCalledTimes(1)
    expect(open.mock.calls[0]?.[0]).toBe(link.href)
    expect(open.mock.calls[0]?.[1]).toBe('_blank')
    expect(handle.opener).toBeNull()
    const openButton = find<HTMLAnchorElement>('.dsh-sf-actions a.dsh-sf-primary')
    expect(openButton.href).toBe(link.href)
    expect(openButton.target).toBe('_blank')
    expect(openButton.rel).toBe('noopener noreferrer')
    expect(openButton.textContent).toBe('在 GitHub 打开 Issue')
    expect(container.querySelector('form.dsh-sf-form')).toBeNull()
  })

  it('keeps a prominent Open on GitHub button when the browser blocks the new tab', async () => {
    const open = stubWindowOpen(null)
    const execute = vi.fn().mockResolvedValue(uiResult({
      id: 'fb-blocked',
      createdAt: '2026-12-21T00:00:00.000Z',
      channel: 'github',
      status: 'ready',
      repository: DEFAULT_REPOSITORY,
      labels: [],
      plugin: DEFAULT_PLUGIN,
    }))
    mountDock(execute)
    click(find('button.dsh-sf-toggle'))
    fillValidForm()
    await submitForm()
    expect(open).toHaveBeenCalledTimes(1)
    expect(find('.dsh-sf-success-title').textContent).toContain('已生成 GitHub Issue')
    expect(find('.dsh-sf-note').textContent).toContain('浏览器阻止了自动打开新标签页')
    const link = find<HTMLAnchorElement>('a.dsh-sf-link')
    const url = new URL(link.href)
    expect(url.pathname).toBe('/wwweeerrr123/scidata-pipeline/issues/new')
    expect(url.searchParams.get('title')).toBe('[idea] Add export support')
    const openButton = find<HTMLAnchorElement>('.dsh-sf-actions a.dsh-sf-primary')
    expect(openButton.href).toBe(link.href)
    expect(openButton.textContent).toBe('在 GitHub 打开 Issue')
    expect(container.querySelector('form.dsh-sf-form')).toBeNull()
  })

  it('still shows the link when window.open throws instead of opening a tab', async () => {
    vi.spyOn(window, 'open').mockImplementation(() => { throw new Error('popup blocked') })
    const execute = vi.fn().mockResolvedValue(uiResult({
      id: 'fb-throw',
      createdAt: '2026-12-21T00:00:00.000Z',
      channel: 'github',
      status: 'ready',
      repository: DEFAULT_REPOSITORY,
      labels: [],
      plugin: DEFAULT_PLUGIN,
    }))
    mountDock(execute)
    click(find('button.dsh-sf-toggle'))
    fillValidForm()
    await submitForm()
    expect(find('.dsh-sf-note').textContent).toContain('浏览器阻止了自动打开新标签页')
    expect(find<HTMLAnchorElement>('.dsh-sf-actions a.dsh-sf-primary').href).toContain('https://github.com/wwweeerrr123/scidata-pipeline/issues/new?')
  })

  it('refuses to render a malformed structured GitHub receipt as a link', async () => {
    const execute = vi.fn().mockResolvedValue(uiResult({
      id: 'fb-bad', createdAt: '2026-12-21T00:00:00.000Z', channel: 'github', status: 'ready',
      repository: './scidata-pipeline', labels: [], plugin: DEFAULT_PLUGIN,
    }))
    mountDock(execute)
    click(find('button.dsh-sf-toggle'))
    fillValidForm()
    await submitForm()
    expect(container.querySelector('a.dsh-sf-link')).toBeNull()
    expect(find('[role="alert"]').textContent).toContain('无法生成有效的 GitHub 预填链接')
    expect(find<HTMLInputElement>('input[name="title"]').value).toBe('  Add export support  ')
  })

  it('maps structured server errors to localized titles while preserving the draft and error code', async () => {
    const execute = vi.fn()
      .mockResolvedValueOnce(uiError('FEEDBACK_WEBHOOK_FAILED', 'HTTP 503: unavailable'))
      .mockResolvedValueOnce(uiError('SOMETHING_NEW', 'future code'))
    mountDock(execute)
    click(find('button.dsh-sf-toggle'))
    fillValidForm()
    await submitForm()
    const alert = find('[role="alert"]')
    expect(alert.textContent).toContain('Webhook 发送失败')
    expect(alert.textContent).toContain('[FEEDBACK_WEBHOOK_FAILED] HTTP 503: unavailable')
    expect(find<HTMLInputElement>('input[name="title"]').value).toBe('  Add export support  ')
    await submitForm()
    expect(find('[role="alert"]').textContent).toContain('反馈提交失败，请稍后重试')
    expect(find('[role="alert"]').textContent).toContain('[SOMETHING_NEW] future code')
  })

  it('shows a legacy server validation error and keeps the draft for correction', async () => {
    const execute = vi.fn().mockResolvedValue({
      ok: true,
      value: { result: { kind: 'error', text: 'Feedback failed [INVALID_FEEDBACK]: title rejected' } },
    })
    mountDock(execute)
    click(find('button.dsh-sf-toggle'))
    fillValidForm()
    await submitForm()
    expect(find('[role="alert"]').textContent).toContain('INVALID_FEEDBACK')
    expect(find<HTMLInputElement>('input[name="title"]').value).toBe('  Add export support  ')
    expect(find('form.dsh-sf-form')).not.toBeNull()
  })

  it('surfaces transport, refused and missing-result responses distinctly', async () => {
    const execute = vi.fn()
    mountDock(execute)
    click(find('button.dsh-sf-toggle'))
    fillValidForm()
    execute.mockRejectedValueOnce(new Error('socket closed'))
    await submitForm()
    expect(find('[role="alert"]').textContent).toContain('socket closed')
    execute.mockResolvedValueOnce({ ok: false, error: { code: 'E_REFUSED', message: 'session unavailable' } })
    await submitForm()
    expect(find('[role="alert"]').textContent).toContain('E_REFUSED: session unavailable')
    execute.mockResolvedValueOnce({ ok: true, value: {} })
    await submitForm()
    expect(find('[role="alert"]').textContent).toContain('反馈命令当前不可用')
  })

  it('renders a legacy GitHub receipt as a safe link with an explicit not-yet-submitted notice', async () => {
    const open = stubWindowOpen()
    const url = 'https://github.com/wwweeerrr123/scidata-pipeline/issues/new?title=Test&body=Body'
    const execute = vi.fn().mockResolvedValue(legacyResponse(`Feedback prepared (id x). Open this prefilled GitHub issue to submit it:\n${url}`))
    mountDock(execute)
    click(find('button.dsh-sf-toggle'))
    fillValidForm()
    await submitForm()
    expect(find('.dsh-sf-success-title').textContent).toContain('已生成 GitHub Issue')
    expect(find('.dsh-sf-note').textContent).toContain('尚未发送到 GitHub')
    const link = find<HTMLAnchorElement>('a.dsh-sf-link')
    expect(link.href).toBe(url)
    expect(link.target).toBe('_blank')
    expect(link.rel).toBe('noopener noreferrer')
    // Older hosts return plain text only; the client cannot rebuild and open it.
    expect(open).not.toHaveBeenCalled()
  })

  it('allows closing while a submission is pending, keeps it running and shows the result on reopen', async () => {
    let resolveExecute: ((value: unknown) => void) | undefined
    const execute = vi.fn(() => new Promise((resolve) => { resolveExecute = resolve }))
    mountDock(execute)
    click(find('button.dsh-sf-toggle'))
    fillValidForm()
    await React.act(async () => {
      find<HTMLFormElement>('form.dsh-sf-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })
    expect(find<HTMLButtonElement>('button[type="submit"]').disabled).toBe(true)
    expect(find('.dsh-sf-icon-btn').getAttribute('aria-label')).toBe('收起表单（提交将在后台继续）')
    click(find('.dsh-sf-icon-btn'))
    expect(container.querySelector('section#dsh-scidata-feedback-panel')).toBeNull()
    expect(document.activeElement).toBe(find('button.dsh-sf-toggle'))
    expect(find('.dsh-sf-toggle').getAttribute('aria-expanded')).toBe('false')
    await React.act(async () => {
      resolveExecute?.(uiResult({ id: 'fb-bg', createdAt: '2026-12-21T00:00:00.000Z', channel: 'local', status: 'saved' }))
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(container.querySelector('section#dsh-scidata-feedback-panel')).toBeNull()
    click(find('button.dsh-sf-toggle'))
    expect(find('.dsh-sf-success-title').textContent).toBe('已保存到本机，尚未发送给维护者')
    expect(find('.dsh-sf-meta').textContent).toContain('fb-bg')
  })

  it('closes via backdrop, cancel, Escape, restores trigger focus and keeps both locales in sync', () => {
    const { locales, disposers } = mountDock()
    const zh = locales.scidataFeedback.zh
    const en = locales.scidataFeedback.en
    expect(Object.keys(zh)).toEqual(Object.keys(en))
    for (const value of Object.values(zh)) expect(value.length).toBeGreaterThan(0)
    for (const value of Object.values(en)) expect(value.length).toBeGreaterThan(0)
    const button = find<HTMLButtonElement>('button.dsh-sf-toggle')
    click(button)
    click(find('.dsh-sf-backdrop'))
    expect(container.querySelector('section#dsh-scidata-feedback-panel')).toBeNull()
    expect(document.activeElement).toBe(button)
    click(button)
    click(find('.dsh-sf-actions .dsh-sf-secondary'))
    expect(container.querySelector('section#dsh-scidata-feedback-panel')).toBeNull()
    click(button)
    const panel = find('section#dsh-scidata-feedback-panel')
    React.act(() => {
      panel.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(container.querySelector('section#dsh-scidata-feedback-panel')).toBeNull()
    expect(document.activeElement).toBe(button)
    disposers[0]()
    expect(locales.scidataFeedback).toBeUndefined()
  })

  it('uses a real focus loop inside the modal and applies the counter highlight past a limit', () => {
    mountDock()
    click(find('button.dsh-sf-toggle'))
    const submit = find<HTMLButtonElement>('button[type="submit"]')
    submit.focus()
    React.act(() => {
      submit.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }))
    })
    expect(document.activeElement).toBe(find('.dsh-sf-icon-btn'))
    setNativeValue(find<HTMLInputElement>('input[name="title"]'), 'x'.repeat(121))
    expect(find('input[name="title"]').closest('.dsh-sf-field')?.querySelector('.dsh-sf-extra.dsh-sf-over')?.textContent).toBe('121/120')
  })

  it('styles the feedback surface exclusively with host theme tokens and no literal colors', () => {
    const source = readFileSync(resolve(process.cwd(), 'client.js'), 'utf8')
    expect(source).toContain('--dsw-alias-bg-layer-1')
    expect(source).toContain('--dsw-alias-label-primary')
    expect(source).toContain('--dsw-alias-brand-primary')
    expect(source).toContain('@media (pointer: coarse)')
    expect(source).toContain('@media (max-width: 559px)')
    expect(source).toContain('prefers-reduced-motion')
    expect(source).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
    expect(source).not.toMatch(/\brgba?\s*\(/)
    expect(source).not.toMatch(/\bhsla?\s*\(/)
  })
})

describe('client.js video data panel (0.3.14)', () => {
  const FLOATING_RESULT = '✓ SciData 系统浮窗 · open · 插件 0.3.14\nSCIDATA_FLOATING_RESULT {"ok":true,"supported":true,"version":"0.3.14","running":true,"windowRunning":true,"hidden":false,"alreadyRunning":false,"url":"http://127.0.0.1:4321/","message":"系统浮窗运行中"}'

  async function resetRoot() {
    await React.act(async () => { root?.unmount() })
    container.innerHTML = ''
    root = createRoot(container)
  }

  async function flush(ms = 20) {
    await React.act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)) })
  }

  function renderVideoView(mounted: ReturnType<typeof mountDock>, sessionId = 'session-7') {
    const view = mounted.registrations.get('conversation.view')
    if (!view) throw new Error('video panel view was not registered')
    const injected = (view.meta.inject as unknown as (sid?: string) => { sessionId: string; openFloating: (sid: string) => Promise<{ ok: boolean; text: string }> })(sessionId)
    React.act(() => {
      root.render(React.createElement(view.component, { t: mounted.t, ...injected }))
    })
    return { view, injected }
  }

  function addTabs() {
    const tabs = document.createElement('div')
    tabs.setAttribute('data-conversation-tabs', '')
    const other = document.createElement('div')
    other.setAttribute('role', 'tab')
    other.textContent = '对话'
    const dashboard = document.createElement('div')
    dashboard.setAttribute('role', 'tab')
    dashboard.textContent = '数据面板'
    const nestedWrap = document.createElement('div')
    nestedWrap.setAttribute('role', 'tab')
    nestedWrap.textContent = '数据面板'
    const inner = document.createElement('button')
    inner.type = 'button'
    inner.textContent = 'x'
    nestedWrap.append(inner)
    tabs.append(other, dashboard, nestedWrap)
    document.body.append(tabs)
    return { tabs, other, dashboard, inner }
  }

  it('registers the 「数据面板」 conversation view and removes the legacy in-tab dashboard / detail section', () => {
    const mounted = mountDock()
    expect(mounted.registrations.has('plugins.detail.section')).toBe(false)
    const view = mounted.registrations.get('conversation.view')
    expect(view?.meta.name).toBe('conversation.view')
    expect(view?.meta.id).toBe('scidata-dashboard')
    expect(view?.meta.order).toBe(20)
    expect(view?.meta.label?.()).toBe('数据面板')
    const injected = (view!.meta.inject as unknown as (sid: string) => Record<string, unknown>)('session-7')
    expect(injected.sessionId).toBe('session-7')
    expect(typeof injected.openFloating).toBe('function')
    expect(mounted.ctx.slots.inject).toHaveBeenCalledWith('conversation.view', expect.any(Function))
    expect(mounted.ctx.slots.inject).toHaveBeenCalledWith('plugins.detail.actions', expect.any(Function))
    expect(mounted.ctx.slots.inject).not.toHaveBeenCalledWith('plugins.detail.section', expect.any(Function))
    expect(mounted.ctx.slots.inject).not.toHaveBeenCalledWith('shell.overlay', expect.any(Function))
    expect(mounted.ctx.slots.inject).not.toHaveBeenCalledWith('conversation.session.header.utilities', expect.any(Function))
    expect(mounted.registration.meta.name).toBe('plugins.detail.actions')
    const buttons = Array.from(container.querySelectorAll<HTMLButtonElement>('.dsh-sf-root > button'))
    expect(buttons).toHaveLength(1)
    expect(buttons[0].className).toBe('dsh-sf-toggle')
    expect(container.querySelector('button.dsh-sd-toggle')).toBeNull()
  })

  it('renders a full-page looping muted video with no buttons and opens the floating window on mount', async () => {
    const execute = vi.fn().mockResolvedValue({ ok: true, value: { result: { kind: 'success', text: FLOATING_RESULT } } })
    const mounted = mountDock(execute)
    await resetRoot()
    renderVideoView(mounted)
    await flush()
    expect(execute).toHaveBeenCalledWith('session-7', '/scidata-floating open', [])
    const page = find('.dsh-sd-video-page')
    expect(page.getAttribute('data-video-state')).toBe('loading')
    expect(page.getAttribute('data-video-src')).toBe('ready')
    expect(page.getAttribute('role')).toBe('region')
    expect(page.getAttribute('aria-label')).toContain('数据面板')
    const video = find<HTMLVideoElement>('video.dsh-sd-video')
    expect(video.src).toBe('http://127.0.0.1:4321/media/dashboard-01.mp4')
    const stage = page.querySelector('.dsh-sd-video-stage')
    const fit = page.querySelector('.dsh-sd-video-fit')
    expect(stage).not.toBeNull()
    expect(fit).not.toBeNull()
    expect(fit?.contains(video)).toBe(true)
    expect(page.querySelector('video.dsh-sd-video-ambient')).toBeNull()
    expect(stage?.querySelectorAll('video')).toHaveLength(1)
    expect(page.querySelectorAll('video')).toHaveLength(1)
    // 0.3.32: first-frame placeholder stays behind the video until the first
    // `playing` event so a slow/cold stream never flashes a black surface;
    // once playing it is removed so feathered edges fade into the flat panel
    // background only.
    expect(page.getAttribute('data-first-frame')).toBe('pending')
    expect(page.querySelector('.dsh-sd-video-fallback')).not.toBeNull()
    expect(page.querySelectorAll('.dsh-sd-video-orb')).toHaveLength(3)
    expect(page.querySelector('.dsh-sd-video-grid')).not.toBeNull()
    expect(video.loop).toBe(false)
    expect(video.muted).toBe(true)
    expect(video.autoplay).toBe(true)
    expect(video.controls).toBe(false)
    expect(video.hasAttribute('controls')).toBe(false)
    expect(video.getAttribute('playsinline')).not.toBeNull()
    expect(video.getAttribute('preload')).toBe('auto')
    expect(video.getAttribute('tabindex')).toBe('-1')
    expect(page.getAttribute('data-video-count')).toBe('15')
    expect(page.querySelectorAll('button, a, input, [role="button"]')).toHaveLength(0)
    React.act(() => { video.dispatchEvent(new Event('playing')) })
    expect(page.getAttribute('data-video-state')).toBe('playing')
    expect(page.getAttribute('data-video-status')).toBe('视频已就绪')
    expect(page.getAttribute('data-first-frame')).toBe('ready')
    expect(page.querySelector('.dsh-sd-video-fallback')).toBeNull()
    expect(page.querySelector('.dsh-sd-video-orb')).toBeNull()
    expect(page.querySelector('.dsh-sd-video-grid')).toBeNull()
    // 0.3.14: a failed clip is skipped for the next playable clip; only when
    // every bundled clip fails does the page degrade to the CSS fallback.
    for (let index = 0; index < 15; index += 1) {
      const current = find<HTMLVideoElement>('video.dsh-sd-video')
      React.act(() => { current.dispatchEvent(new Event('error')) })
    }
    expect(page.getAttribute('data-video-state')).toBe('fallback')
    expect(page.getAttribute('data-video-src')).toBe('none')
    expect(page.querySelector('video')).toBeNull()
    expect(page.querySelector('.dsh-sd-video-stage')).toBeNull()
    expect(page.querySelector('.dsh-sd-video-fallback')).not.toBeNull()
    expect(page.querySelectorAll('.dsh-sd-video-orb')).toHaveLength(3)
    expect(page.querySelector('.dsh-sd-video-grid')).not.toBeNull()
  })

  it('0.3.14: switches instantly to a random different clip when the current clip ends (no loop, no fade)', async () => {
    const execute = vi.fn().mockResolvedValue({ ok: true, value: { result: { kind: 'success', text: FLOATING_RESULT } } })
    const mounted = mountDock(execute)
    await resetRoot()
    renderVideoView(mounted)
    await flush()
    const page = find('.dsh-sd-video-page')
    const first = find<HTMLVideoElement>('video.dsh-sd-video')
    const firstSrc = first.src
    expect(firstSrc).toBe('http://127.0.0.1:4321/media/dashboard-01.mp4')
    expect(first.loop).toBe(false)
    React.act(() => { first.dispatchEvent(new Event('playing')) })
    const random = vi.spyOn(Math, 'random')
    random.mockReturnValueOnce(0.99).mockReturnValueOnce(0.4)
    const load = vi.fn()
    const play = vi.fn(() => Promise.resolve())
    Object.defineProperty(first, 'load', { configurable: true, value: load })
    Object.defineProperty(first, 'play', { configurable: true, value: play })
    React.act(() => { first.dispatchEvent(new Event('ended')) })
    await flush(5)
    const second = find<HTMLVideoElement>('video.dsh-sd-video')
    const secondSrc = second.src
    expect(secondSrc).not.toBe(firstSrc)
    expect(secondSrc).toMatch(/^http:\/\/127\.0\.0\.1:4321\/media\/dashboard-(?:0[2-9]|1[0-5])\.mp4$/)
    expect(page.getAttribute('data-video-src')).toBe('ready')
    expect(page.getAttribute('data-video-count')).toBe('15')
    expect(load).toHaveBeenCalled()
    expect(play).toHaveBeenCalled()
    React.act(() => { second.dispatchEvent(new Event('ended')) })
    await flush(5)
    const thirdSrc = find<HTMLVideoElement>('video.dsh-sd-video').src
    expect(thirdSrc).not.toBe(secondSrc)
    expect(thirdSrc).toMatch(/^http:\/\/127\.0\.0\.1:4321\/media\/dashboard-(?:0[1-9]|1[0-5])\.mp4$/)
    expect(page.querySelectorAll('video')).toHaveLength(1)
    expect(page.querySelector('.dsh-sd-video-fallback')).toBeNull()
    React.act(() => { find<HTMLVideoElement>('video.dsh-sd-video').dispatchEvent(new Event('playing')) })
    expect(page.getAttribute('data-video-state')).toBe('playing')
    random.mockRestore()
    // No CSS fade/transition is attached to the video layer: switches are instant.
    expect(readFileSync(resolve(process.cwd(), 'client.js'), 'utf8')).not.toMatch(/\.dsh-sd-video \{[^}]*transition:/)
  })

  it('0.3.14: refreshes the authoritative playlist from /api/media when available', async () => {
    const execute = vi.fn().mockResolvedValue({ ok: true, value: { result: { kind: 'success', text: FLOATING_RESULT } } })
    const list = ['dashboard-03.mp4', 'dashboard-05.mp4', 'dashboard-07.mp4']
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({ ok: true, count: list.length, media: list.map((name) => ({ name, url: `/media/${name}` })) }),
    }))
    const originalFetch = (globalThis as { fetch?: unknown }).fetch
    ;(globalThis as { fetch?: unknown }).fetch = fetchMock
    try {
      const mounted = mountDock(execute)
      await resetRoot()
      renderVideoView(mounted)
      await flush(30)
      expect(fetchMock).toHaveBeenCalledWith('http://127.0.0.1:4321/api/media', expect.any(Object))
      const page = find('.dsh-sd-video-page')
      expect(page.getAttribute('data-video-count')).toBe('3')
      const video = find<HTMLVideoElement>('video.dsh-sd-video')
      const random = vi.spyOn(Math, 'random').mockReturnValue(0)
      React.act(() => { video.dispatchEvent(new Event('ended')) })
      await flush(5)
      expect(find<HTMLVideoElement>('video.dsh-sd-video').src).toBe('http://127.0.0.1:4321/media/dashboard-03.mp4')
      random.mockRestore()
    } finally {
      ;(globalThis as { fetch?: unknown }).fetch = originalFetch
    }
  })

  it('degrades gracefully to the animated CSS backdrop when the command fails and retries on the next tab click', async () => {
    const execute = vi.fn().mockRejectedValue(new Error('offline'))
    const mounted = mountDock(execute)
    await resetRoot()
    renderVideoView(mounted)
    await flush()
    const page = find('.dsh-sd-video-page')
    expect(page.getAttribute('data-video-state')).toBe('fallback')
    expect(page.getAttribute('data-video-src')).toBe('none')
    expect(page.querySelector('video')).toBeNull()
    expect(page.querySelectorAll('button')).toHaveLength(0)
    expect(page.querySelectorAll('.dsh-sd-video-orb')).toHaveLength(3)

    const { tabs, dashboard } = addTabs()
    await flush(700)
    execute.mockResolvedValueOnce({ ok: true, value: { result: { kind: 'success', text: FLOATING_RESULT } } })
    React.act(() => { dashboard.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
    await flush()
    expect(execute).toHaveBeenCalledTimes(2)
    expect(find('.dsh-sd-video-page').getAttribute('data-video-state')).toBe('loading')
    expect(find('.dsh-sd-video-page').getAttribute('data-video-src')).toBe('ready')
    expect(find<HTMLVideoElement>('video.dsh-sd-video').src).toBe('http://127.0.0.1:4321/media/dashboard-01.mp4')
    tabs.remove()
  })

  it('restores / reopens the floating window when the already-active 数据面板 tab is clicked again', async () => {
    const execute = vi.fn().mockResolvedValue({ ok: true, value: { result: { kind: 'success', text: FLOATING_RESULT } } })
    const mounted = mountDock(execute)
    await resetRoot()
    renderVideoView(mounted)
    await flush()
    expect(execute).toHaveBeenCalledTimes(1)
    const { tabs, other, dashboard, inner } = addTabs()
    await flush(700)
    React.act(() => { other.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
    React.act(() => { inner.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
    await flush()
    expect(execute).toHaveBeenCalledTimes(1)
    const restored = '✓ SciData 系统浮窗 · open · 插件 0.3.14\nSCIDATA_FLOATING_RESULT {"ok":true,"url":"http://127.0.0.1:4321/","windowRunning":true,"hidden":false,"alreadyRunning":true,"message":"系统浮窗已从系统托盘恢复（pid 20）"}'
    execute.mockResolvedValueOnce({ ok: true, value: { result: { kind: 'success', text: restored } } })
    React.act(() => { dashboard.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })) })
    await flush()
    expect(execute).toHaveBeenCalledTimes(2)
    expect(execute).toHaveBeenLastCalledWith('session-7', '/scidata-floating open', [])
    expect(find('.dsh-sd-video-page').getAttribute('data-video-src')).toBe('ready')
    tabs.remove()
  })

  it('0.3.14: keeps the clear foreground video when the host reports its loopback URL with ok:false (native window launch not confirmed)', async () => {
    const timedOut = '✗ SciData 系统浮窗 · open · 插件 0.3.14\n  原生窗口进程已启动，但尚未回报窗口状态（请查看 window.log）\n  地址：http://127.0.0.1:4321/\nSCIDATA_FLOATING_RESULT {"ok":false,"supported":true,"version":"0.3.14","running":true,"windowRunning":false,"url":"http://127.0.0.1:4321/","message":"原生窗口进程已启动，但尚未回报窗口状态（请查看 window.log）"}'
    const execute = vi.fn().mockResolvedValue({ ok: true, value: { result: { kind: 'error', text: timedOut } } })
    const mounted = mountDock(execute)
    await resetRoot()
    renderVideoView(mounted)
    await flush()
    const page = find('.dsh-sd-video-page')
    expect(page.getAttribute('data-video-state')).toBe('loading')
    expect(page.getAttribute('data-video-src')).toBe('ready')
    const video = find<HTMLVideoElement>('video.dsh-sd-video')
    expect(video.src).toBe('http://127.0.0.1:4321/media/dashboard-01.mp4')
    expect(page.querySelector('.dsh-sd-video-stage')).not.toBeNull()
    expect(page.querySelector('video.dsh-sd-video-ambient')).toBeNull()
    expect(page.querySelectorAll('video')).toHaveLength(1)
    expect(page.querySelectorAll('button, a, input, [role="button"]')).toHaveLength(0)
    React.act(() => { video.dispatchEvent(new Event('playing')) })
    expect(page.getAttribute('data-video-state')).toBe('playing')
    expect(page.getAttribute('data-video-status')).toBe('视频已就绪')
  })

  it('pauses decoding while the page is hidden and resumes when visible again', async () => {
    const execute = vi.fn().mockResolvedValue({ ok: true, value: { result: { kind: 'success', text: FLOATING_RESULT } } })
    const mounted = mountDock(execute)
    await resetRoot()
    renderVideoView(mounted)
    await flush()
    const video = find<HTMLVideoElement>('video.dsh-sd-video')
    const pause = vi.fn()
    const play = vi.fn(() => Promise.resolve())
    Object.defineProperty(video, 'pause', { configurable: true, value: pause })
    Object.defineProperty(video, 'play', { configurable: true, value: play })
    let isHidden = true
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => isHidden })
    try {
      React.act(() => { document.dispatchEvent(new Event('visibilitychange')) })
      expect(pause).toHaveBeenCalledTimes(1)
      isHidden = false
      React.act(() => { document.dispatchEvent(new Event('visibilitychange')) })
      expect(play).toHaveBeenCalledTimes(1)
    } finally {
      delete (document as unknown as { hidden?: boolean }).hidden
    }
  })

  it('0.3.18: embedded 数据面板 is video-only — no cleaning-rule panel, full-width video, zero cleaning requests', async () => {
    const execute = vi.fn().mockResolvedValue({ ok: true, value: { result: { kind: 'success', text: FLOATING_RESULT } } })
    const calls: Array<{ url: string; init?: RequestInit }> = []
    const fetchMock = vi.fn(async (url: string) => {
      calls.push({ url })
      if (url.endsWith('/api/media')) return { ok: true, status: 200, json: async () => ({ ok: true, count: 2, media: [{ name: 'dashboard-01.mp4', url: '/media/dashboard-01.mp4' }, { name: 'dashboard-02.mp4', url: '/media/dashboard-02.mp4' }] }) }
      return { ok: false, status: 404, json: async () => ({ ok: false, error: 'not found' }) }
    })
    const originalFetch = (globalThis as { fetch?: unknown }).fetch
    ;(globalThis as { fetch?: unknown }).fetch = fetchMock
    try {
      const mounted = mountDock(execute)
      await resetRoot()
      renderVideoView(mounted)
      await flush(80)
      const shell = find('.dsh-sd-dashboard-shell')
      const main = find('.dsh-sd-dashboard-main')
      const page = find('.dsh-sd-video-page')
      expect(shell.getAttribute('data-panel-mode')).toBe('video-only')
      expect(shell.children).toHaveLength(1)
      expect(shell.children[0]).toBe(main)
      expect(main.contains(page)).toBe(true)
      expect(page.querySelector('.dsh-sd-video-stage')).not.toBeNull()
      expect(page.querySelector('video.dsh-sd-video')).not.toBeNull()
      expect(container.querySelector('.dsh-sd-cleaner')).toBeNull()
      expect(container.querySelector('[data-cleaning-panel]')).toBeNull()
      expect(container.querySelector('[data-cleaning-confirm]')).toBeNull()
      expect(container.querySelector('[data-cleaning-source]')).toBeNull()
      expect(page.querySelectorAll('button, a, input, [role="button"]')).toHaveLength(0)
      // The embedded tab must never talk to the cleaning APIs; rules live only in the floating window.
      expect(calls.filter((c) => c.url.includes('/api/cleaning/'))).toHaveLength(0)
      expect(calls.filter((c) => c.url.endsWith('/api/cleaning/confirm'))).toHaveLength(0)
      const source = readFileSync(resolve(process.cwd(), 'client.js'), 'utf8')
      expect(source).not.toContain('EmbeddedCleaningPanel')
      expect(source).not.toContain('dsh-sd-cleaner')
      expect(source).not.toContain('data-cleaning-panel')
      expect(source).not.toContain('/api/cleaning/')
    } finally {
      ;(globalThis as { fetch?: unknown }).fetch = originalFetch
    }
  })

  it('0.3.16: refreshes a stale <style id="dsh-sd-styles"> from a hot-reloaded 0.3.15 document so embedded layout/video stay styled', async () => {
    const execute = vi.fn().mockResolvedValue({ ok: true, value: { result: { kind: 'success', text: FLOATING_RESULT } } })
    const mounted = mountDock(execute)
    await resetRoot()
    // Simulate DSH hot-reload: the host document still holds the old 0.3.15 CSS.
    document.getElementById('dsh-sd-styles')?.remove()
    const stale = document.createElement('style')
    stale.id = 'dsh-sd-styles'
    stale.setAttribute('data-version', '0.3.15')
    stale.textContent = '.dsh-sd-video-page { color: red; }'
    document.head.appendChild(stale)
    try {
      renderVideoView(mounted)
      await flush()
      const style = document.getElementById('dsh-sd-styles')!
      expect(style).toBe(stale)
      expect(style.getAttribute('data-version')).toBe('0.3.40')
      expect(style.textContent).toContain('.dsh-sd-dashboard-shell')
      expect(style.textContent).toContain('.dsh-sd-dashboard-main')
      expect(style.textContent).toContain('.dsh-sd-video-page')
      expect(style.textContent).not.toContain('.dsh-sd-cleaner')
      expect(style.textContent).not.toBe('.dsh-sd-video-page { color: red; }')
      // Re-rendering with identical STYLES does not rewrite the stylesheet.
      const before = style.textContent
      React.act(() => { root?.render(React.createElement(React.Fragment)) })
      expect(document.getElementById('dsh-sd-styles')!.textContent).toBe(before)
    } finally {
      stale.remove()
    }
  })

  it('0.3.18: embedded video fills the whole panel shell (no side column) and keeps instant playlist switching', async () => {
    const execute = vi.fn().mockResolvedValue({ ok: true, value: { result: { kind: 'success', text: FLOATING_RESULT } } })
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith('/api/media')) return { ok: true, status: 200, json: async () => ({ ok: true, count: 3, media: [
        { name: 'dashboard-01.mp4', url: '/media/dashboard-01.mp4' },
        { name: 'dashboard-02.mp4', url: '/media/dashboard-02.mp4' },
        { name: 'dashboard-03.mp4', url: '/media/dashboard-03.mp4' },
      ] }) }
      return { ok: false, status: 404, json: async () => ({ ok: false, error: 'not found' }) }
    })
    const originalFetch = (globalThis as { fetch?: unknown }).fetch
    ;(globalThis as { fetch?: unknown }).fetch = fetchMock
    try {
      const mounted = mountDock(execute)
      await resetRoot()
      renderVideoView(mounted)
      await flush(80)
      const page = find('.dsh-sd-video-page')
      const video = page.querySelector<HTMLVideoElement>('video.dsh-sd-video')!
      expect(video).not.toBeNull()
      expect(video.getAttribute('src')).toMatch(/dashboard-0[1-3]\.mp4$/)
      const before = video.getAttribute('src')
      React.act(() => { video.dispatchEvent(new Event('ended')) })
      await flush(30)
      const after = page.querySelector<HTMLVideoElement>('video.dsh-sd-video')!.getAttribute('src')
      expect(after).not.toBe(before)
      expect(after).toMatch(/dashboard-0[1-3]\.mp4$/)
      expect(page.getAttribute('data-video-count')).toBe('3')
      expect(container.querySelector('.dsh-sd-cleaner')).toBeNull()
    } finally {
      ;(globalThis as { fetch?: unknown }).fetch = originalFetch
    }
  })

  it('removes legacy in-tab dashboard code/data and styles the video page with host tokens only', () => {
    const source = readFileSync(resolve(process.cwd(), 'client.js'), 'utf8')
    for (const legacy of [
      'DASHBOARD_DATA',
      'DashboardWindow',
      'DashboardSection',
      'DashboardView',
      'BEGIN GENERATED DASHBOARD DATA',
      'bench/results-0.3.4.json',
      'plugins.detail.section',
      'dsh-sd-layer',
      'dsh-sd-dialog',
      'dsh-sd-kpi-value',
      'dsh-scidata-dashboard-panel',
    ]) {
      expect(source, legacy).not.toContain(legacy)
    }
    expect(source).toContain('DashboardVideoView')
    expect(source).toContain('dsh-sd-video-page')
    expect(source).toContain('object-fit: contain')
    // 0.3.14: single clear video layer; all four edges fade linearly into the
    // panel background (no blurred ambient copy, vignette overlay, radial
    // oval mask, hard frame or rounded double box).
    expect(source).not.toContain('dsh-sd-video-ambient')
    expect(source).not.toContain('dsh-sd-video-stage::after')
    expect(source).toMatch(/\.dsh-sd-video-page \{[^}]*background: var\(--dsw-alias-bg-base, Canvas\)/)
    expect(source).toMatch(/\.dsh-sd-video \{[^}]*object-fit: contain/)
    expect(source).toMatch(/\.dsh-sd-video \{[^}]*-webkit-mask-image: linear-gradient\(to right, transparent 0, black var\(--dsh-sd-video-feather\)/)
    expect(source).toMatch(/\.dsh-sd-video \{[^}]*[^-]mask-image: linear-gradient\(to right, transparent 0, black var\(--dsh-sd-video-feather\)/)
    expect(source).toMatch(/\.dsh-sd-video \{[^}]*linear-gradient\(to bottom, transparent 0, black var\(--dsh-sd-video-feather\)/)
    expect(source).toMatch(/\.dsh-sd-video \{[^}]*mask-composite: intersect/)
    expect(source).toMatch(/\.dsh-sd-video \{[^}]*mask-repeat: no-repeat/)
    // 0.3.14: the edge feather is narrowed to the outermost rim only so the
    // clear video stays full and natural with no wide halo.
    expect(source).toMatch(/\.dsh-sd-video-fit \{[^}]*--dsh-sd-video-feather: 18px/)
    expect(source).toContain('--dsh-sd-video-feather: clamp(10px, 2.6cqmin, 24px)')
    expect(source).not.toContain('clamp(20px, 6.5cqmin, 64px)')
    expect(source).not.toContain('--dsh-sd-video-feather: 42px')
    // 0.3.14: remove the 90%/5% inset budget so the 16:9 fit box fills the
    // entire stage (100cqw / 100cqh, aspect-ratio 16/9) and the clear picture
    // reaches the panel edges with only the outer feather fading out. The
    // no-container-query fallback also fills 100% instead of 90%.
    expect(source).toMatch(/\.dsh-sd-video-fit \{[^}]*width: min\(100cqw, 177\.778cqh\)/)
    expect(source).toMatch(/\.dsh-sd-video-fit \{[^}]*height: min\(100cqh, 56\.25cqw\)/)
    expect(source).toMatch(/\.dsh-sd-video-fit \{[^}]*aspect-ratio: 16 \/ 9/)
    expect(source).not.toContain('min(90cqw, 160cqh)')
    expect(source).not.toContain('min(90cqh, 50.625cqw)')
    expect(source).not.toContain('inset: 5%')
    expect(source).not.toContain('width: 90%')
    expect(source).not.toContain('height: 90%')
    expect(source).toMatch(/@supports not \(width: 1cqw\) \{ \.dsh-sd-video-fit \{[^}]*width: 100%; height: 100%/)
    expect(source).not.toMatch(/\.dsh-sd-video \{[^}]*mask-image: radial-gradient/)
    expect(source).not.toMatch(/\.dsh-sd-video-stage::after/)
    expect(source).not.toContain('color-mix(in srgb, black 88%')
    expect(source).toMatch(/\.dsh-sd-video-fit \{[^}]*border-radius: 0/)
    expect(source).toMatch(/\.dsh-sd-video-fit \{[^}]*background: transparent/)
    expect(source).toMatch(/\.dsh-sd-video-fit \{[^}]*box-shadow: none/)
    expect(source).toMatch(/\.dsh-sd-video-stage \{[^}]*background: transparent/)
    expect(source).toMatch(/\.dsh-sd-video-stage \{[^}]*box-shadow: none/)
    expect(source).not.toMatch(/\.dsh-sd-video-fit \{[^}]*0 0 0 1px/)
    expect(source).toContain('dsh-sd-video-stage')
    expect(source).toContain('dsh-sd-video-fit')
    // 0.3.14: fallback backdrop only renders when videoSrc is missing.
    expect(source).toContain("(!firstFrameReady || !videoSrc) ? h('div', { className: 'dsh-sd-video-fallback'")
    expect(source).not.toContain('dsh-sd-video-ambient')
    expect(source).not.toContain('filter: blur(52px) saturate(')
    expect(source).not.toContain('backdrop-filter: blur')
    expect(source).toContain('@supports not (width: 1cqw)')
    expect(source).toContain('position = \'fixed\'')
    expect(source).toContain('ResizeObserver')
    expect(source).toContain("page.style.minHeight = '0px'")
    expect(source).toContain('data-layout-lock')
    // 0.3.14: paint the clear video whenever the loopback URL exists, even if
    // the host reported ok:false (native window launch timed out / not confirmed).
    expect(source).toContain('if (status.url)')
    expect(source).not.toContain('if (ok && status.url)')
    expect(source).toContain('/scidata-floating open')
    // 0.3.14: multi-clip playlist (static bundled list + /api/media refresh,
    // random switch on ended, loop removed).
    expect(source).toContain('dashboard-01.mp4')
    expect(source).toContain('dashboard-07.mp4')
    expect(source).toContain('dashboard-15.mp4')
    expect(source).toContain('api/media')
    expect(source).toContain('onEnded: handleEnded')
    expect(source).not.toMatch(/loop:\s*true/)
    expect(source).toContain("'data-video-count'")
    expect(source).toContain('data-conversation-tabs')
    expect(source).toContain('--dsw-alias-bg-layer-1')
    expect(source).toContain('--dsw-alias-label-primary')
    expect(source).toContain('--dsw-alias-brand-primary')
    expect(source).toContain('@media (pointer: coarse)')
    expect(source).toContain('@media (max-width: 559px)')
    expect(source).toContain('prefers-reduced-motion')
    expect(source).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
    expect(source).not.toMatch(/\brgba?\s*\(/)
    expect(source).not.toMatch(/\bhsla?\s*\(/)
  })

  it('0.3.28: first open on a cold cache shows download progress, then switches to the verified video playlist', async () => {
    const execute = vi.fn().mockResolvedValue({ ok: true, value: { result: { kind: 'success', text: FLOATING_RESULT } } })
    let ready = false
    let statusCalls = 0
    const statusOf = (phase: string, extra: Record<string, unknown> = {}) => ({
      ok: true,
      schema: 'scidata-wallpaper-status/v1',
      version: '1.0.0',
      phase,
      ready: phase === 'ready',
      cacheHit: false,
      count: phase === 'ready' ? 7 : 0,
      totalCount: 7,
      readyCount: phase === 'ready' ? 7 : 1,
      downloadedBytes: phase === 'ready' ? 7000 : 3000,
      totalBytes: 7000,
      percent: phase === 'ready' ? 100 : 42.9,
      current: 'dashboard-02.mp4',
      error: '',
      errorCode: null,
      offline: false,
      retryable: true,
      source: 'download',
      items: [],
      ...extra,
    })
    const readyMedia = Array.from({ length: 7 }, (_, i) => ({ name: `dashboard-0${i + 1}.mp4`, url: `/media/dashboard-0${i + 1}.mp4` }))
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith('/api/media')) {
        if (!ready) return { ok: true, status: 200, json: async () => ({ ok: true, version: '0.3.28', count: 0, media: [], status: statusOf('downloading') }) }
        return { ok: true, status: 200, json: async () => ({ ok: true, version: '0.3.28', count: 7, media: readyMedia, status: statusOf('ready') }) }
      }
      if (url.endsWith('/api/media/status')) {
        statusCalls += 1
        if (!ready) return { ok: true, status: 200, json: async () => statusOf('downloading', { downloadedBytes: 5200, percent: 74.3 }) }
        return { ok: true, status: 200, json: async () => statusOf('ready') }
      }
      return { ok: false, status: 404, json: async () => ({ ok: false }) }
    })
    const originalFetch = (globalThis as { fetch?: unknown }).fetch
    ;(globalThis as { fetch?: unknown }).fetch = fetchMock
    try {
      const mounted = mountDock(execute)
      await resetRoot()
      renderVideoView(mounted)
      await flush(60)
      const page = find('.dsh-sd-video-page')
      expect(page.getAttribute('data-media-phase')).toBe('downloading')
      expect(page.getAttribute('data-video-src')).toBe('none')
      expect(page.querySelector('video')).toBeNull()
      const provision = page.querySelector('.dsh-sd-video-provision')
      expect(provision).not.toBeNull()
      expect(provision?.textContent).toContain('正在缓存壁纸视频 43%')
      expect(provision?.textContent).not.toMatch(/\b\d+(?:\.\d+)?\s*(?:MB|KB|GB|B)\b/i)
      expect(provision?.textContent).toContain('1/7 个视频')
      expect(provision?.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')).toBe('43')
      expect(provision?.querySelector('button')).toBeNull()
      expect(page.querySelectorAll('button, a, input, [role="button"]')).toHaveLength(0)
      ready = true
      expect(statusCalls).toBeGreaterThanOrEqual(0)
      await flush(1000)
      const readyPage = find('.dsh-sd-video-page')
      expect(readyPage.getAttribute('data-media-phase')).toBe('ready')
      expect(readyPage.getAttribute('data-video-src')).toBe('ready')
      expect(readyPage.querySelector('.dsh-sd-video-provision')).toBeNull()
      const video = find<HTMLVideoElement>('video.dsh-sd-video')
      expect(video.src).toBe('http://127.0.0.1:4321/media/dashboard-01.mp4')
      expect(readyPage.getAttribute('data-video-count')).toBe('7')
      expect(readyPage.querySelectorAll('button, a, input, [role="button"]')).toHaveLength(0)
      React.act(() => { video.dispatchEvent(new Event('playing')) })
      expect(readyPage.getAttribute('data-video-state')).toBe('playing')
      expect(readyPage.getAttribute('data-video-status')).toBe('视频已就绪')
      expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith('/api/media'))).toBe(true)
    } finally {
      ;(globalThis as { fetch?: unknown }).fetch = originalFetch
    }
  })

  it('0.3.28: offline first-run shows a retry button that POSTs /api/media/retry and recovers into playback', async () => {
    const execute = vi.fn().mockResolvedValue({ ok: true, value: { result: { kind: 'success', text: FLOATING_RESULT } } })
    let mode: 'offline' | 'downloading' | 'ready' = 'offline'
    const readyMedia = Array.from({ length: 7 }, (_, i) => ({ name: `dashboard-0${i + 1}.mp4`, url: `/media/dashboard-0${i + 1}.mp4` }))
    const statusOf = () => ({
      ok: true,
      schema: 'scidata-wallpaper-status/v1',
      version: '1.0.0',
      phase: mode,
      ready: mode === 'ready',
      cacheHit: false,
      count: mode === 'ready' ? 7 : 0,
      totalCount: 7,
      readyCount: mode === 'ready' ? 7 : 0,
      downloadedBytes: 0,
      totalBytes: 7000,
      percent: 0,
      current: '',
      error: mode === 'offline' ? '断网或无法连接资源服务器' : '',
      errorCode: mode === 'offline' ? 'offline' : null,
      offline: mode === 'offline',
      retryable: true,
      source: 'none',
      items: [],
    })
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/api/media/retry') && init?.method === 'POST') {
        mode = 'downloading'
        return { ok: true, status: 200, json: async () => statusOf() }
      }
      if (url.endsWith('/api/media/status')) return { ok: true, status: 200, json: async () => statusOf() }
      if (url.endsWith('/api/media')) {
        if (mode === 'ready') return { ok: true, status: 200, json: async () => ({ ok: true, count: 7, media: readyMedia, status: statusOf() }) }
        return { ok: true, status: 200, json: async () => ({ ok: true, count: 0, media: [], status: statusOf() }) }
      }
      return { ok: false, status: 404, json: async () => ({ ok: false }) }
    })
    const originalFetch = (globalThis as { fetch?: unknown }).fetch
    ;(globalThis as { fetch?: unknown }).fetch = fetchMock
    try {
      const mounted = mountDock(execute)
      await resetRoot()
      renderVideoView(mounted)
      await flush(60)
      const page = find('.dsh-sd-video-page')
      expect(page.getAttribute('data-media-phase')).toBe('offline')
      expect(page.getAttribute('data-video-src')).toBe('none')
      const provision = page.querySelector('.dsh-sd-video-provision')
      expect(provision?.textContent).toContain('网络不可用')
      expect(provision?.textContent).toContain('断网或无法连接资源服务器')
      const retry = provision?.querySelector<HTMLButtonElement>('button.dsh-sd-video-retry')
      expect(retry).not.toBeNull()
      expect(retry?.textContent).toBe('重试下载')
      React.act(() => { retry!.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
      await flush(40)
      expect(fetchMock.mock.calls.some(([url, init]) => String(url).endsWith('/api/media/retry') && (init as RequestInit | undefined)?.method === 'POST')).toBe(true)
      expect(find('.dsh-sd-video-page').getAttribute('data-media-phase')).toBe('downloading')
      mode = 'ready'
      await flush(1000)
      const readyPage = find('.dsh-sd-video-page')
      expect(readyPage.getAttribute('data-media-phase')).toBe('ready')
      expect(readyPage.querySelector('.dsh-sd-video-provision')).toBeNull()
      expect(readyPage.querySelector<HTMLVideoElement>('video.dsh-sd-video')?.getAttribute('src')).toContain('dashboard-01.mp4')
    } finally {
      ;(globalThis as { fetch?: unknown }).fetch = originalFetch
    }
  })

  it('0.3.32: plays the streaming primary clip first, replays it if ended alone, hides the card after first frame, then adopts background clips and instant random switching', async () => {
    const execute = vi.fn().mockResolvedValue({ ok: true, value: { result: { kind: 'success', text: FLOATING_RESULT } } })
    let readyCount = 0
    let ready = false
    let phase = 'downloading'
    let mediaCount = 1
    let statusCalls = 0
    const mediaItems = (count: number, streamingFirst: boolean) => Array.from({ length: count }, (_, i) => ({
      name: `dashboard-${String(i + 1).padStart(2, '0')}.mp4`,
      url: `/media/dashboard-${String(i + 1).padStart(2, '0')}.mp4`,
      ...(i === 0 ? { streaming: streamingFirst } : {}),
    }))
    const statusOf = () => ({
      ok: true,
      schema: 'scidata-wallpaper-status/v1',
      version: '1.0.0',
      phase,
      ready,
      cacheHit: false,
      count: ready ? 15 : 0,
      totalCount: 15,
      readyCount,
      downloadedBytes: 0,
      totalBytes: 7000,
      percent: ready ? 100 : 12,
      current: ready ? '' : 'dashboard-01.mp4',
      error: '',
      errorCode: null,
      offline: false,
      retryable: true,
      source: 'download',
      streaming: !ready && phase === 'downloading',
      streamingName: !ready && phase === 'downloading' ? 'dashboard-01.mp4' : '',
      items: [],
    })
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith('/api/media/status')) {
        statusCalls += 1
        return { ok: true, status: 200, json: async () => statusOf() }
      }
      if (url.endsWith('/api/media')) {
        return { ok: true, status: 200, json: async () => ({ ok: true, version: '0.3.32', count: mediaCount, media: mediaItems(mediaCount, !ready), status: statusOf() }) }
      }
      return { ok: false, status: 404, json: async () => ({ ok: false }) }
    })
    const originalFetch = (globalThis as { fetch?: unknown }).fetch
    ;(globalThis as { fetch?: unknown }).fetch = fetchMock
    try {
      const mounted = mountDock(execute)
      await resetRoot()
      renderVideoView(mounted)
      await flush(60)
      const page = find('.dsh-sd-video-page')
      const video = find<HTMLVideoElement>('video.dsh-sd-video')
      expect(video.src).toBe('http://127.0.0.1:4321/media/dashboard-01.mp4')
      expect(page.getAttribute('data-video-src')).toBe('ready')
      expect(page.getAttribute('data-video-count')).toBe('1')
      expect(page.getAttribute('data-first-frame')).toBe('pending')
      expect(page.getAttribute('data-media-phase')).toBe('downloading')
      expect(page.getAttribute('data-media-streaming')).toBe('true')
      const coldCard = page.querySelector('.dsh-sd-video-provision')
      expect(coldCard).not.toBeNull()
      expect(coldCard?.textContent).not.toMatch(/\b\d+(?:\.\d+)?\s*(?:MB|KB|GB|B)\b/i)
      expect(page.querySelector('.dsh-sd-video-fallback')).not.toBeNull()

      // First frame is in: the placeholder and the progress card disappear while
      // the remaining clips keep caching silently in the background.
      React.act(() => { video.dispatchEvent(new Event('playing')) })
      expect(page.getAttribute('data-video-state')).toBe('playing')
      expect(page.getAttribute('data-first-frame')).toBe('ready')
      expect(page.querySelector('.dsh-sd-video-fallback')).toBeNull()
      expect(page.querySelector('.dsh-sd-video-provision')).toBeNull()
      expect(page.getAttribute('data-video-count')).toBe('1')

      // Playlist still has only the primary clip: ending it replays smoothly
      // instead of throwing/falling back or switching to an unready URL.
      const play = vi.fn(() => Promise.resolve())
      Object.defineProperty(video, 'play', { configurable: true, value: play })
      Object.defineProperty(video, 'currentTime', { configurable: true, writable: true, value: 12 })
      Object.defineProperty(video, 'load', { configurable: true, value: vi.fn() })
      React.act(() => { video.dispatchEvent(new Event('ended')) })
      await flush(10)
      expect(play).toHaveBeenCalled()
      expect(video.currentTime).toBe(0)
      expect(video.src).toBe('http://127.0.0.1:4321/media/dashboard-01.mp4')
      expect(page.getAttribute('data-video-state')).toBe('playing')
      expect(page.getAttribute('data-video-count')).toBe('1')
      expect(page.querySelector('.dsh-sd-video-fallback')).toBeNull()

      // Background cache progress refreshes the playlist without reviving the card.
      readyCount = 1
      statusCalls = 0
      await flush(700)
      expect(statusCalls).toBeGreaterThan(0)
      expect(page.querySelector('.dsh-sd-video-provision')).toBeNull()

      readyCount = 15
      mediaCount = 15
      ready = true
      phase = 'ready'
      await flush(900)
      expect(page.getAttribute('data-media-phase')).toBe('ready')
      expect(page.getAttribute('data-video-count')).toBe('15')
      expect(page.getAttribute('data-first-frame')).toBe('ready')
      expect(page.querySelector('.dsh-sd-video-provision')).toBeNull()
      const random = vi.spyOn(Math, 'random').mockReturnValue(0.99)
      React.act(() => { find<HTMLVideoElement>('video.dsh-sd-video').dispatchEvent(new Event('ended')) })
      await flush(30)
      const switched = find<HTMLVideoElement>('video.dsh-sd-video')
      expect(switched.src).not.toBe('http://127.0.0.1:4321/media/dashboard-01.mp4')
      expect(switched.src).toMatch(/\/media\/dashboard-(?:0[2-9]|1[0-5])\.mp4$/)
      expect(page.getAttribute('data-first-frame')).toBe('ready')
      expect(page.querySelector('.dsh-sd-video-fallback')).toBeNull()
      random.mockRestore()
    } finally {
      ;(globalThis as { fetch?: unknown }).fetch = originalFetch
    }
  })

  it('0.3.35: keeps the ready clip playing silently when later clips fail — no partial/offline card and polling recovers', async () => {
    const execute = vi.fn().mockResolvedValue({ ok: true, value: { result: { kind: 'success', text: FLOATING_RESULT } } })
    let offline = false
    const statusOf = () => ({
      ok: true,
      schema: 'scidata-wallpaper-status/v1',
      version: '1.0.0',
      phase: offline ? 'offline' : 'downloading',
      ready: false,
      cacheHit: false,
      count: 0,
      totalCount: 15,
      readyCount: 1,
      downloadedBytes: 100,
      totalBytes: 7000,
      percent: offline ? 0 : 12,
      current: offline ? '' : 'dashboard-02.mp4',
      error: offline ? '断网或无法连接资源服务器' : '',
      errorCode: offline ? 'offline' : null,
      offline,
      retryable: true,
      source: 'download',
      streaming: !offline,
      streamingName: offline ? '' : 'dashboard-01.mp4',
      items: [],
    })
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith('/api/media/status')) return { ok: true, status: 200, json: async () => statusOf() }
      if (url.endsWith('/api/media')) {
        return { ok: true, status: 200, json: async () => ({
          ok: true,
          version: '0.3.32',
          count: 1,
          media: [{ name: 'dashboard-01.mp4', url: '/media/dashboard-01.mp4', streaming: !offline }],
          status: statusOf(),
        }) }
      }
      return { ok: false, status: 404, json: async () => ({ ok: false }) }
    })
    const originalFetch = (globalThis as { fetch?: unknown }).fetch
    ;(globalThis as { fetch?: unknown }).fetch = fetchMock
    try {
      const mounted = mountDock(execute)
      await resetRoot()
      renderVideoView(mounted)
      await flush(60)
      const page = find('.dsh-sd-video-page')
      const video = find<HTMLVideoElement>('video.dsh-sd-video')
      React.act(() => { video.dispatchEvent(new Event('playing')) })
      expect(page.querySelector('.dsh-sd-video-provision')).toBeNull()
      offline = true
      await flush(900)
      expect(page.getAttribute('data-media-phase')).toBe('offline')
      expect(page.getAttribute('data-video-src')).toBe('ready')
      expect(page.getAttribute('data-video-count')).toBe('1')
      expect(page.getAttribute('data-video-state')).toBe('playing')
      const stillVideo = find<HTMLVideoElement>('video.dsh-sd-video')
      expect(stillVideo.src).toBe('http://127.0.0.1:4321/media/dashboard-01.mp4')
      // 0.3.35: a playable clip always suppresses the central partial/offline card.
      expect(page.querySelector('.dsh-sd-video-provision')).toBeNull()
      expect(page.querySelector('.dsh-sd-video-retry')).toBeNull()
      expect(page.textContent || '').not.toContain('部分视频待缓存')
      expect(page.querySelector('.dsh-sd-video-fallback')).toBeNull()
      // Background self-heal becomes visible automatically through continued polling.
      offline = false
      await flush(1400)
      expect(page.getAttribute('data-media-phase')).toBe('downloading')
      expect(page.getAttribute('data-video-state')).toBe('playing')
      expect(page.querySelector('.dsh-sd-video-provision')).toBeNull()
      expect(find<HTMLVideoElement>('video.dsh-sd-video').src).toBe('http://127.0.0.1:4321/media/dashboard-01.mp4')
    } finally {
      ;(globalThis as { fetch?: unknown }).fetch = originalFetch
    }
  })

  it('0.3.33: a stopped loopback server self-heals through the host bridge instead of sticking offline', async () => {
    const NEW_RESULT = '✓ SciData 系统浮窗 · open · 插件 0.3.38\nSCIDATA_FLOATING_RESULT {"ok":true,"supported":true,"version":"0.3.38","running":true,"windowRunning":true,"hidden":false,"alreadyRunning":true,"url":"http://127.0.0.1:5123/","message":"系统浮窗运行中"}'
    const execute = vi.fn(async () => ({
      ok: true,
      value: { result: { kind: 'success', text: execute.mock.calls.length > 1 ? NEW_RESULT : FLOATING_RESULT } },
    }))
    let serverDead = false
    const mediaOf = (names: string[]) => names.map((name) => ({ name, url: `/media/${name}` }))
    const statusOf = (phase: string, ready: boolean, extra: Record<string, unknown> = {}) => ({
      ok: true,
      schema: 'scidata-wallpaper-status/v1',
      version: '1.1.0',
      phase,
      ready,
      cacheHit: false,
      count: ready ? 2 : 0,
      totalCount: 2,
      readyCount: ready ? 2 : 0,
      downloadedBytes: 100,
      totalBytes: 200,
      percent: ready ? 100 : 50,
      current: '',
      error: '',
      errorCode: null,
      offline: phase === 'offline',
      retryable: true,
      source: 'download',
      items: [],
      ...extra,
    })
    const fetchMock = vi.fn(async (url: string) => {
      const target = String(url)
      if (target.startsWith('http://127.0.0.1:4321/')) {
        if (serverDead) throw new Error('connection refused')
        if (target.endsWith('/api/media/status')) {
          return { ok: true, status: 200, json: async () => statusOf('downloading', false, { readyCount: 0, count: 0, streaming: true, streamingName: 'dashboard-01.mp4' }) }
        }
        if (target.endsWith('/api/media')) {
          return { ok: true, status: 200, json: async () => ({
            ok: true,
            version: '0.3.38',
            count: 1,
            media: mediaOf(['dashboard-01.mp4']),
            status: statusOf('downloading', false, { readyCount: 0, count: 0, streaming: true, streamingName: 'dashboard-01.mp4' }),
          }) }
        }
      }
      if (target.startsWith('http://127.0.0.1:5123/')) {
        if (target.endsWith('/api/media/status')) {
          return { ok: true, status: 200, json: async () => statusOf('ready', true) }
        }
        if (target.endsWith('/api/media')) {
          return { ok: true, status: 200, json: async () => ({
            ok: true,
            version: '0.3.38',
            count: 2,
            media: mediaOf(['dashboard-01.mp4', 'dashboard-02.mp4']),
            status: statusOf('ready', true),
          }) }
        }
      }
      return { ok: false, status: 404, json: async () => ({ ok: false }) }
    })
    const originalFetch = (globalThis as { fetch?: unknown }).fetch
    ;(globalThis as { fetch?: unknown }).fetch = fetchMock
    try {
      const mounted = mountDock(execute)
      await resetRoot()
      renderVideoView(mounted)
      await flush(80)
      expect(find('.dsh-sd-video-page').getAttribute('data-media-phase')).toBe('downloading')
      expect(find<HTMLVideoElement>('video.dsh-sd-video').src).toBe('http://127.0.0.1:4321/media/dashboard-01.mp4')
      serverDead = true
      await flush(3600)
      const page = find('.dsh-sd-video-page')
      expect(execute.mock.calls.length).toBeGreaterThanOrEqual(2)
      expect(page.getAttribute('data-media-phase')).toBe('ready')
      expect(page.getAttribute('data-video-src')).toBe('ready')
      expect(page.getAttribute('data-video-count')).toBe('2')
      expect(find<HTMLVideoElement>('video.dsh-sd-video').src).toBe('http://127.0.0.1:5123/media/dashboard-01.mp4')
      expect(page.querySelector('.dsh-sd-video-provision')).toBeNull()
      expect(page.textContent || '').not.toContain('无法连接本地媒体服务')
      expect(page.textContent || '').not.toContain('视频尚未缓存')
    } finally {
      ;(globalThis as { fetch?: unknown }).fetch = originalFetch
    }
  })

  it('0.3.35: cached clip keeps playing while loopback stops and self-heals via host bridge without a partial card', async () => {
    const NEW_RESULT = '✓ SciData 系统浮窗 · open · 插件 0.3.38\nSCIDATA_FLOATING_RESULT {"ok":true,"supported":true,"version":"0.3.38","running":true,"windowRunning":true,"hidden":false,"alreadyRunning":true,"url":"http://127.0.0.1:5123/","message":"系统浮窗运行中"}'
    const execute = vi.fn(async () => ({
      ok: true,
      value: { result: { kind: 'success', text: execute.mock.calls.length > 1 ? NEW_RESULT : FLOATING_RESULT } },
    }))
    let serverDead = false
    const mediaOf = (names: string[]) => names.map((name) => ({ name, url: `/media/${name}` }))
    const statusOf = (phase: string, ready: boolean, readyCount: number, error = '') => ({
      ok: true,
      schema: 'scidata-wallpaper-status/v1',
      version: '1.1.0',
      phase,
      ready,
      cacheHit: false,
      count: readyCount,
      totalCount: 15,
      readyCount,
      downloadedBytes: 100,
      totalBytes: 200,
      percent: ready ? 100 : 34,
      current: '',
      error,
      errorCode: phase === 'offline' ? 'offline' : null,
      offline: phase === 'offline',
      retryable: true,
      source: 'cache',
      items: [],
    })
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      const target = String(url)
      if (target.startsWith('http://127.0.0.1:4321/')) {
        if (serverDead) throw new Error('connection refused')
        if (target.endsWith('/api/media')) {
          return { ok: true, status: 200, json: async () => ({
            ok: true,
            version: '0.3.38',
            count: 1,
            media: mediaOf(['dashboard-01.mp4']),
            status: statusOf('offline', false, 1, '断网或无法连接资源服务器：dashboard-08.mp4（fetch failed）'),
          }) }
        }
        if (target.endsWith('/api/media/retry') && init?.method === 'POST') {
          return { ok: false, status: 503, json: async () => ({ ok: false }) }
        }
      }
      if (target.startsWith('http://127.0.0.1:5123/')) {
        if (target.endsWith('/api/media/retry') && init?.method === 'POST') {
          return { ok: true, status: 200, json: async () => statusOf('ready', true, 2) }
        }
        if (target.endsWith('/api/media/status')) {
          return { ok: true, status: 200, json: async () => statusOf('ready', true, 2) }
        }
        if (target.endsWith('/api/media')) {
          return { ok: true, status: 200, json: async () => ({
            ok: true,
            version: '0.3.38',
            count: 2,
            media: mediaOf(['dashboard-01.mp4', 'dashboard-02.mp4']),
            status: statusOf('ready', true, 2),
          }) }
        }
      }
      return { ok: false, status: 404, json: async () => ({ ok: false }) }
    })
    const originalFetch = (globalThis as { fetch?: unknown }).fetch
    ;(globalThis as { fetch?: unknown }).fetch = fetchMock
    try {
      const mounted = mountDock(execute)
      await resetRoot()
      renderVideoView(mounted)
      await flush(80)
      const page = find('.dsh-sd-video-page')
      expect(page.getAttribute('data-media-phase')).toBe('offline')
      // 0.3.35: with one cached clip playable, the old central
      // “部分视频待缓存 · 点击重试 / 断网” card must stay hidden.
      expect(page.querySelector('.dsh-sd-video-provision')).toBeNull()
      expect(page.querySelector('.dsh-sd-video-retry')).toBeNull()
      expect(page.textContent || '').not.toContain('部分视频待缓存')
      expect(page.textContent || '').not.toContain('断网或无法连接资源服务器')
      expect(find<HTMLVideoElement>('video.dsh-sd-video').src).toBe('http://127.0.0.1:4321/media/dashboard-01.mp4')
      serverDead = true
      await flush(3600)
      expect(execute.mock.calls.length).toBeGreaterThanOrEqual(2)
      const recovered = find('.dsh-sd-video-page')
      expect(recovered.getAttribute('data-media-phase')).toBe('ready')
      expect(recovered.getAttribute('data-video-count')).toBe('2')
      expect(find<HTMLVideoElement>('video.dsh-sd-video').src).toBe('http://127.0.0.1:5123/media/dashboard-01.mp4')
      expect(recovered.querySelector('.dsh-sd-video-provision')).toBeNull()
      expect(recovered.textContent || '').not.toContain('无法连接本地媒体服务')
      expect(recovered.textContent || '').not.toContain('视频尚未缓存')
    } finally {
      ;(globalThis as { fetch?: unknown }).fetch = originalFetch
    }
  })

  it('0.3.33: one transient /api/media failure during first open retries before showing any error', async () => {
    const execute = vi.fn().mockResolvedValue({ ok: true, value: { result: { kind: 'success', text: FLOATING_RESULT } } })
    let mediaCalls = 0
    const status = {
      ok: true,
      schema: 'scidata-wallpaper-status/v1',
      version: '1.1.0',
      phase: 'downloading',
      ready: false,
      cacheHit: false,
      count: 0,
      totalCount: 15,
      readyCount: 0,
      downloadedBytes: 100,
      totalBytes: 200,
      percent: 10,
      current: 'dashboard-01.mp4',
      error: '',
      errorCode: null,
      offline: false,
      retryable: true,
      source: 'download',
      streaming: true,
      streamingName: 'dashboard-01.mp4',
      items: [],
    }
    const fetchMock = vi.fn(async (url: string) => {
      const target = String(url)
      if (target.endsWith('/api/media')) {
        mediaCalls += 1
        if (mediaCalls === 1) throw new Error('temporary local hiccup')
        return { ok: true, status: 200, json: async () => ({
          ok: true,
          version: '0.3.38',
          count: 1,
          media: [{ name: 'dashboard-01.mp4', url: '/media/dashboard-01.mp4', streaming: true }],
          status,
        }) }
      }
      if (target.endsWith('/api/media/status')) return { ok: true, status: 200, json: async () => status }
      return { ok: false, status: 404, json: async () => ({ ok: false }) }
    })
    const originalFetch = (globalThis as { fetch?: unknown }).fetch
    ;(globalThis as { fetch?: unknown }).fetch = fetchMock
    try {
      const mounted = mountDock(execute)
      await resetRoot()
      renderVideoView(mounted)
      await flush(700)
      const page = find('.dsh-sd-video-page')
      expect(mediaCalls).toBeGreaterThanOrEqual(2)
      expect(page.getAttribute('data-media-phase')).toBe('downloading')
      expect(find<HTMLVideoElement>('video.dsh-sd-video').src).toBe('http://127.0.0.1:4321/media/dashboard-01.mp4')
      expect(page.textContent || '').not.toContain('无法连接本地媒体服务')
      expect(page.textContent || '').not.toContain('视频尚未缓存')
    } finally {
      ;(globalThis as { fetch?: unknown }).fetch = originalFetch
    }
  })

  it('0.3.31/0.3.32: wallpaper cache prompt hides byte-size numbers and uses a compact, unobtrusive card', () => {
    const videoLayerSource = readFileSync(resolve(process.cwd(), 'src', 'wallpaper', 'video-layer.js'), 'utf8')
    const generated = readFileSync(resolve(process.cwd(), 'client.js'), 'utf8')
    expect(videoLayerSource).not.toContain('formatWallpaperBytes')
    expect(videoLayerSource).not.toMatch(/\b\d+(?:\.\d+)?\s*(?:MB|KB|GB)\b/i)
    expect(generated).not.toContain('formatWallpaperBytes')
    expect(videoLayerSource).toContain('bottom: clamp(48px, 7vh, 72px)')
    expect(videoLayerSource).toContain('width: min(330px, 100%)')
    expect(videoLayerSource).toContain("WALLPAPER_STYLES_VERSION = '0.3.40'")
    // 0.3.40: paused background caching uses a neutral count/status prompt (no sizes) and keeps polling to resume.
    const mediaClientSource = readFileSync(resolve(process.cwd(), 'src', 'wallpaper', 'media-client.js'), 'utf8')
    expect(mediaClientSource).toContain('const paused = payload.paused === true || rawPhase === \'paused\'')
    expect(mediaClientSource).toContain('paused,')
    expect(videoLayerSource).toContain("paused: 'dashboardVideoStatusPaused'")
    expect(videoLayerSource).toContain("status.phase === 'paused' || status.paused === true")
    expect(videoLayerSource).toContain("t('dashboardVideoProvisionPaused')")
    expect(videoLayerSource).toContain("t('dashboardVideoProvisionPausedHint')")
    expect(generated).toContain('dashboardVideoStatusPaused')
    expect(generated).toContain('dashboardVideoProvisionPausedHint')
    expect(generated).not.toMatch(/dashboardVideoProvisionPaused[^']*MB/i)
  })

  it('0.3.28: wallpaper/resource layer stays decoupled from cleaning, audit and derived-result logic', () => {
    const files = [
      resolve(process.cwd(), 'src', 'wallpaper', 'media-client.js'),
      resolve(process.cwd(), 'src', 'wallpaper', 'video-layer.js'),
      resolve(process.cwd(), 'src', 'floating', 'media', 'contract.ts'),
      resolve(process.cwd(), 'src', 'floating', 'media', 'cache.ts'),
    ]
    for (const file of files) {
      const source = readFileSync(file, 'utf8')
      for (const forbidden of ['/api/cleaning', 'cleaningState', 'CleaningManager', 'sourceAudit', 'renderCleaner', 'derivedCheck', 'cleaningPreset']) {
        expect(source, `${file} -> ${forbidden}`).not.toContain(forbidden)
      }
    }
    const generated = readFileSync(resolve(process.cwd(), 'client.js'), 'utf8')
    expect(generated).toContain('BEGIN GENERATED: isolated wallpaper / video layer')
    expect(generated).toContain('createSciDataWallpaperLayer(React)')
    expect(generated).toContain('data-media-phase')
    expect(generated).toContain('dsh-sd-video-provision')
    const videoLayerSource = readFileSync(resolve(process.cwd(), 'src', 'wallpaper', 'video-layer.js'), 'utf8')
    expect(videoLayerSource).toContain('ensureWallpaperStyles')
    expect(videoLayerSource).toContain("WALLPAPER_STYLES_ID = 'dsh-sd-wallpaper-styles'")
    expect(videoLayerSource).not.toMatch(/\bensureStyles\s*\(/)
  })
})
