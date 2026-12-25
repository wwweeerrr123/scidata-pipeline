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

describe('client.js data dashboard', () => {
  async function resetRoot() {
    await React.act(async () => { root?.unmount() })
    container.innerHTML = ''
    root = createRoot(container)
  }

  function renderViewDashboard(mounted: ReturnType<typeof mountDock>) {
    const view = mounted.registrations.get('conversation.view')
    if (!view) throw new Error('dashboard view was not registered')
    React.act(() => {
      root.render(React.createElement(React.Fragment, null,
        React.createElement('button', { id: 'host-dashboard-tab', type: 'button', autoFocus: true }, '数据面板'),
        React.createElement(view.component, { t: mounted.t })
      ))
    })
    return find<HTMLButtonElement>('#host-dashboard-tab')
  }

  function pointer(type: string, x: number, y: number, extra: Record<string, unknown> = {}) {
    return new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, ...extra })
  }

  it('registers the native conversation view tab, keeps feedback alone next to the switch, and removes cross-root overlay/header actions', () => {
    const mounted = mountDock()
    const section = mounted.registrations.get('plugins.detail.section')
    expect(section?.meta.name).toBe('plugins.detail.section')
    expect(section?.meta.id).toBe('scidata-dashboard')
    expect(section?.meta.order).toBe(10)
    const view = mounted.registrations.get('conversation.view')
    expect(view?.meta.id).toBe('scidata-dashboard')
    expect(view?.meta.order).toBe(20)
    expect(view?.meta.label?.()).toBe('数据面板')
    expect(mounted.registrations.has('shell.overlay')).toBe(false)
    expect(mounted.ctx.slots.inject).toHaveBeenCalledWith('plugins.detail.section', expect.any(Function))
    expect(mounted.ctx.slots.inject).toHaveBeenCalledWith('plugins.detail.actions', expect.any(Function))
    expect(mounted.ctx.slots.inject).toHaveBeenCalledWith('conversation.view', expect.any(Function))
    expect(mounted.ctx.slots.inject).not.toHaveBeenCalledWith('conversation.session.header.utilities', expect.any(Function))
    expect(mounted.ctx.slots.inject).not.toHaveBeenCalledWith('shell.overlay', expect.any(Function))
    expect(mounted.registration.meta.name).toBe('plugins.detail.actions')
    const buttons = Array.from(container.querySelectorAll<HTMLButtonElement>('.dsh-sf-root > button'))
    expect(buttons).toHaveLength(1)
    expect(buttons[0].className).toBe('dsh-sf-toggle')
    expect(container.querySelector('button.dsh-sd-toggle')).toBeNull()
  })

function liveAuditSnapshot(overrides: Record<string, unknown> = {}) {
    const base = {
      schema: 'scidata-audit/v1',
      readonly: true,
      available: true,
      generatedAt: '2026-12-24T06:30:00Z',
      tool: 'scidata-pipeline',
      version: '1.0.4',
      rows: 40,
      checkedAt: '2026-12-24T06:30:05.000Z',
      cleaning: {
        rowsIn: 40, rowsOut: 40, rowsDropped: 0, missingCells: 2, missingRate: 0.05, retainedRatio: 1,
        filled: 2, clipped: 1, fillStrategy: 'median', outlierMethod: 'iqr',
        fill: { value: 2, cost_ms: 0 },
        clip: { value: { clipped: 1, low: 10, high: 20, method: 'iqr' }, cost_ms: { clipped: 0, low: 1, high: 2, method: 'iqr' } },
      },
      columns: [
        { name: 'value', type: 'numeric', count: 40, missingRatio: 0.05, psi: 0, ks: 0, js: 0, status: 'ok', reasons: [], filled: 2, clipped: 1 },
        { name: 'cost_ms', type: 'numeric', count: 40, missingRatio: 0, psi: 0, ks: 0, js: 0, status: 'ok', reasons: [], filled: 0, clipped: 0 },
      ],
      gates: { schema: 'OK', quality: 'OK', drift: 'OK', overall: 'PASS' },
      drift: { checked: 2, passed: 2, warned: 0, failed: 0, maxPsi: 0 },
      fingerprint: 'sha256:feedfacefeedfacefeedfacefeedfacefeedfacefeedfacefeedfacefeedface',
      input: { name: 'live.csv', sha256: 'sha256:input', bytes: 512 },
      contract: { sha256: 'sha256:contract' },
      runtime: { python: '3.12.14', pandas: '2.3.3', platform: 'Windows' },
      git: { commit: 'abc123', dirty: false },
      summary: {
        samples: 40, primaryMetric: 'value', mean: 12.5, std: 1.25,
        metrics: { value: { count: 40, mean: 12.5, std: 1.25, min: 10, max: 20 }, cost_ms: { count: 40, mean: 5, std: 0.5, min: 4, max: 6 } },
        groups: { idColumns: ['sim_id', 'step'], unique: { unique_sim_id: 8 } },
        cost: { count: 40, mean: 5, p50: 5, max: 6, total: 200 },
      },
    }
    return { ...base, ...overrides }
  }

  it('opens from the native tab row straight into the full live audit window, under the 0.3.0 DOM budget, and restores focus', async () => {
    const mounted = mountDock()
    await resetRoot()
    const entry = renderViewDashboard(mounted)
    const dialog = find<HTMLElement>('section#dsh-scidata-dashboard-panel')
    expect(container.querySelector('.dsh-sd-view-launch')).toBeNull()
    expect(container.querySelector('button.dsh-sd-view-reopen')).toBeNull()
    expect(dialog.getAttribute('role')).toBe('dialog')
    expect(dialog.getAttribute('aria-modal')).toBe('false')
    expect(dialog.className).toContain('mode-float')
    expect(document.activeElement).toBe(dialog)
    expect(find('#dsh-sd-title').textContent).toContain('实时数据审计总览')
    expect(dialog.querySelectorAll('.dsh-sd-kpi')).toHaveLength(5)
    expect(dialog.querySelectorAll('.dsh-sd-card')).toHaveLength(7)
    expect(dialog.querySelectorAll('.dsh-sd-card.is-expanded')).toHaveLength(4)
    expect(dialog.querySelectorAll('.dsh-sd-card.is-compact')).toHaveLength(3)
    expect(dialog.querySelectorAll('*').length + 1).toBeLessThan(335)
    expect(dialog.querySelector('.dsh-sd-livebar')).not.toBeNull()
    const firstScreen = dialog.querySelector('.dsh-sd-content')!.textContent || ''
    expect(firstScreen).toContain('只读')
    expect(firstScreen).toContain('3.33%')
    expect(firstScreen).toContain('保留')
    expect(firstScreen).toContain('30 / 30')
    expect(firstScreen).not.toContain('58.1%')
    expect(dialog.querySelector('[data-card="overview"]')!.querySelector('.dsh-sd-timeline')).not.toBeNull()
    expect(dialog.querySelector('[data-card="overview"]')!.querySelectorAll('.dsh-sd-stage')).toHaveLength(5)
    expect(dialog.querySelector('[data-card="overview"]')!.querySelectorAll('.dsh-sd-segbar').length).toBeGreaterThanOrEqual(4)
    expect(dialog.querySelector('[data-card="columns"]')!.querySelectorAll('.dsh-sd-driftrow')).toHaveLength(4)
    expect(dialog.querySelector('[data-card="summary"]')!.textContent).toContain('unique_sim_id')
    expect(dialog.querySelectorAll('.dsh-sd-fp')).toHaveLength(3)
    expect(dialog.querySelector('[data-card="benchmark"]')!.textContent).toContain('synthetic/offline')
    expect(dialog.querySelectorAll('.dsh-sd-filter')).toHaveLength(5)
    expect(dialog.querySelectorAll('.dsh-sd-resize')).toHaveLength(8)
    for (const cardId of ['benchmark', 'perf', 'audit']) {
      click(find(`button[data-card-toggle="${cardId}"]`))
    }
    expect(dialog.querySelectorAll('.dsh-sd-card.is-expanded')).toHaveLength(7)
    const benchmarkCard = dialog.querySelector('[data-card="benchmark"]')!
    expect(benchmarkCard.textContent).toContain('58.1%')
    expect(benchmarkCard.textContent).toContain('0.938')
    expect(benchmarkCard.textContent).toContain('离线合成基准')
    expect(benchmarkCard.querySelectorAll('.dsh-sd-table tbody tr')).toHaveLength(4)
    expect(dialog.querySelectorAll('.dsh-sd-audit-row').length).toBeGreaterThanOrEqual(9)
    expect(dialog.querySelectorAll('.dsh-sd-copy')).toHaveLength(3)
    expect(dialog.querySelector('[data-card="audit"]')!.textContent).toContain('demo-audit.json')
    expect(dialog.textContent).toContain('results-0.3.0.json')
    click(find('button.dsh-sd-close'))
    expect(container.querySelector('section#dsh-scidata-dashboard-panel')).toBeNull()
    const reopen = find<HTMLButtonElement>('button.dsh-sd-reopen')
    expect(reopen.getAttribute('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(entry)
    click(reopen)
    React.act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(container.querySelector('section#dsh-scidata-dashboard-panel')).toBeNull()
    const reopenAgain = find<HTMLButtonElement>('button.dsh-sd-reopen')
    expect(document.activeElement).toBe(reopenAgain)
    click(reopenAgain)
    click(find('button.dsh-sd-close'))
    expect(mounted.locales.scidataFeedback.zh.dashboardEntry).toBe('数据面板')
    expect(mounted.locales.scidataFeedback.en.dashboardEntry).toBe('Dashboard')
  })

  it('shows the detail summary only for its own subject and locally opens the same shared window component', async () => {
    const mounted = mountDock()
    const section = mounted.registrations.get('plugins.detail.section')
    if (!section) throw new Error('dashboard section was not registered')
    await resetRoot()
    React.act(() => {
      root.render(React.createElement(section.component, {
        t: mounted.t,
        subject: { kind: 'bundle', pkg: { name: 'another-plugin' } },
      }))
    })
    expect(container.querySelector('.dsh-sd-section')).toBeNull()
    await React.act(async () => { root.unmount() })
    container.innerHTML = ''
    root = createRoot(container)
    React.act(() => {
      root.render(React.createElement(section.component, { t: mounted.t }))
    })
    const openButton = find<HTMLButtonElement>('button.dsh-sd-open')
    expect(container.querySelectorAll('.dsh-sd-mini')).toHaveLength(4)
    expect(find('.dsh-sd-section').textContent).toContain('0.3.4')
    expect(find('.dsh-sd-section').textContent).toContain('1.0.4')
    expect(container.querySelector('section#dsh-scidata-dashboard-panel')).toBeNull()
    click(openButton)
    expect(find('section#dsh-scidata-dashboard-panel').className).toContain('mode-float')
    expect(openButton.getAttribute('aria-expanded')).toBe('true')
    click(find('button.dsh-sd-close'))
    expect(container.querySelector('section#dsh-scidata-dashboard-panel')).toBeNull()
    expect(document.activeElement).toBe(openButton)
  })

  it('filters cards via toolbar chips, KPI shortcuts and arrow keys without losing the read-only audit cards', async () => {
    const mounted = mountDock()
    await resetRoot()
    renderViewDashboard(mounted)
    const dialog = find<HTMLElement>('section#dsh-scidata-dashboard-panel')
    const auditFilter = find<HTMLButtonElement>('button.dsh-sd-filter[data-filter="audit"]')
    expect(auditFilter.getAttribute('aria-pressed')).toBe('false')
    click(auditFilter)
    expect(auditFilter.getAttribute('aria-pressed')).toBe('true')
    expect(dialog.querySelectorAll('.dsh-sd-card')).toHaveLength(3)
    expect(dialog.querySelector('[data-card="overview"]')).not.toBeNull()
    expect(dialog.querySelector('[data-card="columns"]')).not.toBeNull()
    expect(dialog.querySelector('[data-card="summary"]')).not.toBeNull()
    const kpiMissing = find<HTMLButtonElement>('.dsh-sd-kpi-missing')
    expect(kpiMissing.getAttribute('aria-pressed')).toBe('true')
    click(kpiMissing)
    expect(dialog.querySelectorAll('.dsh-sd-card')).toHaveLength(7)
    expect(kpiMissing.getAttribute('aria-pressed')).toBe('false')
    const allFilter = find<HTMLButtonElement>('button.dsh-sd-filter[data-filter="all"]')
    allFilter.focus()
    React.act(() => {
      allFilter.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }))
    })
    expect(document.activeElement).toBe(find('button.dsh-sd-filter[data-filter="audit"]'))
    expect(find('button.dsh-sd-filter[data-filter="audit"]').getAttribute('aria-pressed')).toBe('true')
    expect(dialog.querySelectorAll('.dsh-sd-card')).toHaveLength(3)
    click(find('button.dsh-sd-filter[data-filter="benchmark"]'))
    expect(dialog.querySelectorAll('.dsh-sd-card')).toHaveLength(1)
    expect(dialog.querySelector('[data-card="benchmark"]')!.className).toContain('is-expanded')
    expect(dialog.querySelector('[data-card="overview"]')).toBeNull()
    click(find('button.dsh-sd-filter[data-filter="repro"]'))
    expect(dialog.querySelector('[data-card="fingerprint"]')).not.toBeNull()
    expect(dialog.querySelector('[data-card="audit"]')).not.toBeNull()
    click(find('button.dsh-sd-filter[data-filter="perf"]'))
    expect(dialog.querySelectorAll('.dsh-sd-card')).toHaveLength(1)
    expect(dialog.querySelector('[data-card="perf"]')!.className).toContain('is-expanded')
    click(find('.dsh-sd-kpi-fingerprint'))
    expect(find('button.dsh-sd-filter[data-filter="repro"]').getAttribute('aria-pressed')).toBe('true')
    click(find('button.dsh-sd-close'))
  })

  it('drags, snaps to dock edges, docks via controls, resizes and restores via dock buttons', async () => {
    const mounted = mountDock()
    await resetRoot()
    renderViewDashboard(mounted)
    const dialog = find<HTMLElement>('section#dsh-scidata-dashboard-panel')
    const dragBar = find('.dsh-sd-drag')
    const startLeft = parseInt(dialog.style.left, 10)
    const startTop = parseInt(dialog.style.top, 10)
    const startWidth = parseInt(dialog.style.width, 10)
    const startHeight = parseInt(dialog.style.height, 10)
    React.act(() => { dragBar.dispatchEvent(pointer('pointerdown', 200, 80)) })
    React.act(() => { window.dispatchEvent(pointer('pointermove', 220, 100)) })
    expect(dialog.className).toContain('is-dragging')
    expect(parseInt(dialog.style.left, 10)).toBe(startLeft + 20)
    expect(parseInt(dialog.style.top, 10)).toBe(startTop + 20)
    React.act(() => { window.dispatchEvent(pointer('pointermove', 12, 100)) })
    expect(find('.dsh-sd-dock-hint').className).toContain('is-left')
    React.act(() => { window.dispatchEvent(pointer('pointerup', 12, 100)) })
    expect(dialog.className).toContain('mode-left')
    expect(container.querySelector('.dsh-sd-dock-hint')).toBeNull()
    click(find('button.dsh-sd-dockbtn[aria-label="浮窗"]'))
    expect(dialog.className).toContain('mode-float')
    click(find('button.dsh-sd-dockbtn[aria-label="右侧停靠"]'))
    expect(dialog.className).toContain('mode-right')
    click(find('button.dsh-sd-dockbtn[aria-label="底部停靠"]'))
    expect(dialog.className).toContain('mode-bottom')
    click(find('button.dsh-sd-dockbtn[aria-label="浮窗"]'))
    expect(dialog.className).toContain('mode-float')
    const handle = find('.dsh-sd-resize.is-se')
    React.act(() => { handle.dispatchEvent(pointer('pointerdown', 500, 400)) })
    React.act(() => { window.dispatchEvent(pointer('pointermove', 580, 460)) })
    React.act(() => { window.dispatchEvent(pointer('pointerup', 580, 460)) })
    expect(parseInt(dialog.style.width, 10)).toBe(Math.min(startWidth + 80, window.innerWidth - 8 - parseInt(dialog.style.left, 10)))
    expect(parseInt(dialog.style.height, 10)).toBe(Math.min(startHeight + 60, window.innerHeight - 8 - parseInt(dialog.style.top, 10)))
    expect(handle).not.toBeNull()
  })

  it('maximizes and restores via button, double click and keyboard, collapses, zooms and persists preferences', async () => {
    const mounted = mountDock()
    await resetRoot()
    renderViewDashboard(mounted)
    let dialog = find<HTMLElement>('section#dsh-scidata-dashboard-panel')
    const maxButton = () => find<HTMLButtonElement>('button.dsh-sd-winbtn[aria-label="最大化"]')
    click(maxButton())
    expect(dialog.className).toContain('mode-max')
    click(find('button.dsh-sd-winbtn[aria-label="还原"]'))
    expect(dialog.className).toContain('mode-float')
    React.act(() => { find('.dsh-sd-drag').dispatchEvent(new MouseEvent('dblclick', { bubbles: true })) })
    expect(dialog.className).toContain('mode-max')
    React.act(() => { dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'm', altKey: true, bubbles: true, cancelable: true })) })
    expect(dialog.className).toContain('mode-float')
    click(find('button.dsh-sd-winbtn[aria-label="折叠"]'))
    expect(dialog.className).toContain('is-collapsed')
    expect(dialog.querySelector('.dsh-sd-body')).toBeNull()
    expect(dialog.querySelector('.dsh-sd-toolbar')).toBeNull()
    click(find('button.dsh-sd-winbtn[aria-label="展开"]'))
    expect(dialog.querySelector('.dsh-sd-body')).not.toBeNull()
    click(find('button[aria-label="放大面板内容"]'))
    expect(find('button.dsh-sd-zoom-value').textContent).toBe('110%')
    click(find('button.dsh-sd-zoom-value'))
    expect(find('button.dsh-sd-zoom-value').textContent).toBe('100%')
    expect((dialog.querySelector('.dsh-sd-content') as HTMLElement).style.zoom).toBe('1')
    click(find('button.dsh-sd-filter[data-filter="audit"]'))
    click(find('button[aria-label="放大面板内容"]'))
    click(find('button.dsh-sd-close'))
    const saved = JSON.parse(window.localStorage.getItem('dsh.scidata.dashboard.v1') || '{}')
    expect(saved.filter).toBe('audit')
    expect(saved.zoom).toBe(1.1)
    await resetRoot()
    renderViewDashboard(mounted)
    dialog = find<HTMLElement>('section#dsh-scidata-dashboard-panel')
    expect(find('button.dsh-sd-zoom-value').textContent).toBe('110%')
    expect(find('button.dsh-sd-filter[data-filter="audit"]').getAttribute('aria-pressed')).toBe('true')
    expect(dialog.querySelectorAll('.dsh-sd-card')).toHaveLength(3)
    click(find('button.dsh-sd-close'))
  })

  it('shows tooltips, traps Tab focus, copies fingerprints and supports keyboard zoom/collapse shortcuts', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    const mounted = mountDock()
    await resetRoot()
    renderViewDashboard(mounted)
    const dialog = find<HTMLElement>('section#dsh-scidata-dashboard-panel')
    click(find('button.dsh-sd-filter[data-filter="repro"]'))
    const auditToggle = find<HTMLButtonElement>('button[data-card-toggle="audit"]')
    expect(auditToggle.getAttribute('aria-expanded')).toBe('false')
    click(auditToggle)
    expect(find('button[data-card-toggle="audit"]').getAttribute('aria-expanded')).toBe('true')
    const copyButton = find<HTMLButtonElement>('button.dsh-sd-copy')
    React.act(() => {
      copyButton.dispatchEvent(new MouseEvent('pointerover', { bubbles: true, clientX: 100, clientY: 100 }))
    })
    const tooltip = find('.dsh-sd-tooltip')
    expect(tooltip.getAttribute('role')).toBe('tooltip')
    expect(tooltip.textContent?.length).toBeGreaterThan(8)
    React.act(() => {
      copyButton.dispatchEvent(new MouseEvent('pointerout', { bubbles: true }))
    })
    expect(container.querySelector('.dsh-sd-tooltip')).toBeNull()
    await React.act(async () => {
      copyButton.click()
      await Promise.resolve()
    })
    expect(writeText).toHaveBeenCalledTimes(1)
    expect(find('button.dsh-sd-copy').textContent).toBe('已复制')
    const firstFocusable = dialog.querySelector<HTMLButtonElement>('.dsh-sd-zoom button')!
    const focusable = Array.from(dialog.querySelectorAll<HTMLElement>('button:not([disabled]), [tabindex="0"]'))
    const lastFocusable = focusable[focusable.length - 1]
    expect(lastFocusable.getAttribute('tabindex')).toBe('0')
    lastFocusable.focus()
    React.act(() => {
      lastFocusable.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }))
    })
    expect(document.activeElement).toBe(firstFocusable)
    expect(firstFocusable.getAttribute('aria-label')).toBe('缩小面板内容')
    React.act(() => {
      dialog.dispatchEvent(new KeyboardEvent('keydown', { key: '+', altKey: true, bubbles: true, cancelable: true }))
    })
    expect(find('button.dsh-sd-zoom-value').textContent).toBe('110%')
    React.act(() => {
      dialog.dispatchEvent(new KeyboardEvent('keydown', { key: '0', altKey: true, bubbles: true, cancelable: true }))
    })
    expect(find('button.dsh-sd-zoom-value').textContent).toBe('100%')
    React.act(() => {
      dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', altKey: true, bubbles: true, cancelable: true }))
    })
    expect(dialog.className).toContain('is-collapsed')
    React.act(() => {
      dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', altKey: true, bubbles: true, cancelable: true }))
    })
    expect(dialog.className).not.toContain('is-collapsed')
    click(find('button.dsh-sd-close'))
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true })
  })

  it('forces a full-screen layout on narrow mobile viewports without resize handles', async () => {
    const originalWidth = window.innerWidth
    const originalHeight = window.innerHeight
    Object.defineProperty(window, 'innerWidth', { value: 390, configurable: true })
    Object.defineProperty(window, 'innerHeight', { value: 844, configurable: true })
    try {
      const mounted = mountDock()
      await resetRoot()
      const entry = renderViewDashboard(mounted)
      const dialog = find<HTMLElement>('section#dsh-scidata-dashboard-panel')
      expect(dialog.className).toContain('mode-max')
      expect(dialog.style.left).toBe('')
      expect(dialog.querySelectorAll('.dsh-sd-resize')).toHaveLength(0)
      expect(dialog.querySelector('button.dsh-sd-winbtn[aria-label="最大化"]')).toBeNull()
      expect(dialog.querySelectorAll('.dsh-sd-card')).toHaveLength(7)
      click(find('button.dsh-sd-close'))
      expect(document.activeElement).toBe(entry)
    } finally {
      Object.defineProperty(window, 'innerWidth', { value: originalWidth, configurable: true })
      Object.defineProperty(window, 'innerHeight', { value: originalHeight, configurable: true })
    }
  })

  it('paints the embedded live snapshot without any session, keeps refresh disabled and opens no command', async () => {
    const execute = vi.fn()
    const mounted = mountDock(execute)
    await resetRoot()
    renderViewDashboard(mounted)
    await React.act(async () => { await new Promise((resolve) => setTimeout(resolve, 320)) })
    const dialog = find<HTMLElement>('section#dsh-scidata-dashboard-panel')
    const pill = dialog.querySelector('.dsh-sd-live-pill')!
    expect(pill.getAttribute('data-live-status')).toBe('snapshot')
    expect(pill.textContent).toContain('快照')
    expect(dialog.querySelector('.dsh-sd-kpi-rows .dsh-sd-kpi-value')!.textContent).toBe('30 / 30')
    expect((find('button[data-refresh="live"]') as HTMLButtonElement).disabled).toBe(true)
    expect(execute).not.toHaveBeenCalled()
    click(find('button.dsh-sd-close'))
  })

  it('registers conversation.view with a session-scoped inject and refreshes the live audit via the read-only command', async () => {
    const snapshot = liveAuditSnapshot()
    const execute = vi.fn().mockResolvedValue({ ok: true, value: { result: { kind: 'success', text: JSON.stringify(snapshot) } } })
    const mounted = mountDock(execute)
    const view = mounted.registrations.get('conversation.view')!
    expect(view.meta.inject.length).toBe(1)
    const injected = (view.meta.inject as unknown as (sessionId?: string) => { sessionId: string; loadLiveAudit: (sessionId: string) => Promise<unknown> })('session-42')
    expect(injected.sessionId).toBe('session-42')
    expect(typeof injected.loadLiveAudit).toBe('function')
    await resetRoot()
    React.act(() => {
      root.render(React.createElement(view.component, { t: mounted.t, ...injected }))
    })
    const dialog = find<HTMLElement>('section#dsh-scidata-dashboard-panel')
    expect(dialog.querySelector('.dsh-sd-kpi-rows .dsh-sd-kpi-value')!.textContent).toBe('30 / 30')
    expect((find('button[data-refresh="live"]') as HTMLButtonElement).disabled).toBe(false)
    await React.act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 320))
    })
    expect(execute).toHaveBeenCalledWith('session-42', '/scidata-audit snapshot', [])
    const pill = dialog.querySelector('.dsh-sd-live-pill')!
    expect(pill.getAttribute('data-live-status')).toBe('live')
    expect(pill.className).toContain('is-live')
    expect(pill.textContent).toContain('实时')
    expect(dialog.querySelector('.dsh-sd-kpi-rows .dsh-sd-kpi-value')!.textContent).toBe('40 / 40')
    expect(dialog.querySelector('.dsh-sd-kpi-missing .dsh-sd-kpi-value')!.textContent).toBe('5.00%')
    expect(dialog.querySelector('.dsh-sd-kpi-fingerprint .dsh-sd-kpi-value')!.textContent).toBe('feedface')
    expect(dialog.querySelector('[data-card="summary"]')!.textContent).toContain('unique_sim_id ×8')
    const callsAfterMerge = execute.mock.calls.length
    // throttled: a second focus within the 2500 ms window does not re-query
    await React.act(async () => {
      window.dispatchEvent(new Event('focus'))
      await new Promise((resolve) => setTimeout(resolve, 320))
    })
    expect(execute).toHaveBeenCalledTimes(callsAfterMerge)
    // force refresh button bypasses the throttle
    await React.act(async () => {
      find<HTMLButtonElement>('button[data-refresh="live"]').click()
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    expect(execute).toHaveBeenCalledTimes(callsAfterMerge + 1)
    // hidden document: scheduled refresh is skipped
    const visibility = Object.getOwnPropertyDescriptor(Document.prototype, 'visibilityState')
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })
    try {
      await React.act(async () => {
        document.dispatchEvent(new Event('visibilitychange'))
        await new Promise((resolve) => setTimeout(resolve, 320))
      })
      expect(execute).toHaveBeenCalledTimes(callsAfterMerge + 1)
    } finally {
      if (visibility) Object.defineProperty(document, 'visibilityState', visibility)
      else Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
    }
    // collapsed window pauses the listener too
    await React.act(async () => { await new Promise((resolve) => setTimeout(resolve, 2600)) })
    click(find('button.dsh-sd-winbtn[aria-label="折叠"]'))
    const callsBeforeCollapsed = execute.mock.calls.length
    await React.act(async () => {
      window.dispatchEvent(new Event('focus'))
      await new Promise((resolve) => setTimeout(resolve, 320))
    })
    expect(execute).toHaveBeenCalledTimes(callsBeforeCollapsed)
    click(find('button.dsh-sd-winbtn[aria-label="展开"]'))
    click(find('button.dsh-sd-close'))
  }, 15000)

  it('links the in-tab dashboard to the system-level floating window via /scidata-floating open', async () => {
    const execute = vi.fn().mockResolvedValue({ ok: true, value: { result: { kind: 'success', text: '✓ SciData 系统浮窗 · open · 插件 0.3.4' } } })
    const mounted = mountDock(execute)
    const view = mounted.registrations.get('conversation.view')!
    const injected = (view.meta.inject as unknown as (sessionId?: string) => {
      sessionId: string
      loadLiveAudit: (sessionId: string) => Promise<unknown>
      openFloating: (sessionId: string) => Promise<{ ok: boolean; text: string }>
    })('session-9')
    expect(typeof injected.openFloating).toBe('function')
    // Unattached view (no session) keeps its DOM budget: the bridge button is session-scoped.
    await resetRoot()
    React.act(() => {
      root.render(React.createElement(view.component, { t: mounted.t }))
    })
    expect(container.querySelector('button[data-act="system-float"]')).toBeNull()

    await resetRoot()
    React.act(() => {
      root.render(React.createElement(view.component, { t: mounted.t, ...injected }))
    })
    const button = find<HTMLButtonElement>('button[data-act="system-float"]')
    expect(button.getAttribute('aria-label')).toBe('系统浮窗')
    expect(button.getAttribute('data-tip')).toContain('/scidata-floating open')
    await React.act(async () => {
      click(button)
      await new Promise((resolve) => setTimeout(resolve, 25))
    })
    expect(execute).toHaveBeenCalledWith('session-9', '/scidata-floating open', [])
    const note = find('.dsh-sd-float-note')
    expect(note.getAttribute('role')).toBe('status')
    expect(note.textContent).toContain('系统浮窗已就绪')
    expect(note.className).toContain('is-ok')

    // Host-side failure (e.g. WebView2 missing) is surfaced without leaving the panel.
    execute.mockResolvedValueOnce({ ok: true, value: { result: { kind: 'error', text: 'native window unavailable' } } })
    await React.act(async () => {
      click(button)
      await new Promise((resolve) => setTimeout(resolve, 25))
    })
    const failed = find('.dsh-sd-float-note')
    expect(failed.className).toContain('is-fail')
    expect(failed.textContent).toContain('native window unavailable')
    click(find('button.dsh-sd-close'))
  }, 15000)

  it('keeps the embedded snapshot and reports refresh errors when the live audit command fails', async () => {
    const execute = vi.fn().mockRejectedValue(new Error('offline'))
    const mounted = mountDock(execute)
    const view = mounted.registrations.get('conversation.view')!
    const injected = (view.meta.inject as unknown as (sessionId?: string) => { sessionId: string; loadLiveAudit: (sessionId: string) => Promise<unknown> })('session-7')
    await resetRoot()
    React.act(() => {
      root.render(React.createElement(view.component, { t: mounted.t, ...injected }))
    })
    await React.act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 320))
    })
    const dialog = find<HTMLElement>('section#dsh-scidata-dashboard-panel')
    expect(execute).toHaveBeenCalledWith('session-7', '/scidata-audit snapshot', [])
    const pill = dialog.querySelector('.dsh-sd-live-pill')!
    expect(pill.getAttribute('data-live-status')).toBe('snapshot')
    expect(pill.textContent).toContain('刷新不可用')
    expect(dialog.querySelector('.dsh-sd-kpi-rows .dsh-sd-kpi-value')!.textContent).toBe('30 / 30')
    expect(dialog.querySelector('.dsh-sd-kpi-missing .dsh-sd-kpi-value')!.textContent).toBe('3.33%')
    click(find('button.dsh-sd-close'))
  }, 15000)

  it('embeds synced live audit and benchmark data and styles the dashboard exclusively with host theme tokens', () => {
    const source = readFileSync(resolve(process.cwd(), 'client.js'), 'utf8')
    expect(source).toContain('BEGIN GENERATED DASHBOARD DATA')
    expect(source).toContain('bench/results-0.3.4.json')
    expect(source).toContain('bench/quality/results-0.3.0.json')
    expect(source).toContain('bench/quality/demo-audit.json')
    expect(source).toContain('--dsw-alias-state-success-primary')
    expect(source).toContain('@media (max-width: 720px)')
    expect(source).toContain('@media (pointer: coarse)')
    expect(source).toContain('@container')
    expect(source).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
    expect(source).not.toMatch(/\brgba?\s*\(/)
    expect(source).not.toMatch(/\bhsla?\s*\(/)
  })
})
