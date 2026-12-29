import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type {
  CommandDefinition,
  CommandInvocation,
  CommandResult,
} from '@deepseek-ai/dsh-commands'
import {
  ToolArgsError,
  validateJsonSchemaValue,
  valueSchemaSpecToJsonSchema,
  type ToolDefinition,
  type ToolRunContext,
} from '@deepseek-ai/dsh-tools'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_FEEDBACK_CHANNEL,
  DEFAULT_FEEDBACK_DIRECTORY,
  DEFAULT_FEEDBACK_REPOSITORY,
  DEFAULT_FEEDBACK_TIMEOUT_MS,
  FEEDBACK_LIMITS,
  FeedbackError,
  FeedbackService,
  buildGithubIssueUrl,
  decodeFeedbackPayload,
  encodeFeedbackPayload,
  formatFeedbackReceipt,
  parseFeedbackConfig,
  parseFeedbackInput,
  resolveFeedbackConfig,
  type FeedbackConfig,
  type FeedbackInput,
  type GithubFeedbackReceipt,
  type LocalFeedbackReceipt,
} from '../src/feedback/service.ts'
import {
  FEEDBACK_UI_SCHEMA,
  createFeedbackCommand,
  createFeedbackTool,
  feedbackOutputSchema,
  formatCommandFeedbackReceipt,
  formatFeedbackOutput,
} from '../src/feedback/tools.ts'
import { createScidataBundle, parseScidataPluginConfig } from '../src/plugin.ts'

const validInput: FeedbackInput = {
  category: 'bug',
  title: 'Feedback button should work',
  details: 'I clicked the button and would like to send this detailed report.',
  contact: 'tester@example.test',
}

const fixedNow = (): Date => new Date('2026-12-21T12:00:00.000Z')
const fixedId = (): string => '11111111-1111-4111-8111-111111111111'

function runContext(signal?: AbortSignal): ToolRunContext {
  return { signal: signal ?? new AbortController().signal } as unknown as ToolRunContext
}

function invocation(rawInput: string, signal?: AbortSignal): CommandInvocation {
  return {
    commandId: 'cmd-1',
    agent: {} as CommandInvocation['agent'],
    rawInput,
    attachments: [],
    signal: signal ?? new AbortController().signal,
  } as unknown as CommandInvocation
}

let baseDir: string
let inboxDir: string

beforeEach(async () => {
  baseDir = await mkdtemp(join(tmpdir(), 'scidata-feedback-test-'))
  inboxDir = join(baseDir, 'inbox')
})

afterEach(async () => {
  await rm(baseDir, { recursive: true, force: true })
})

describe('feedback configuration', () => {
  it('parses defaults and a fully populated valid configuration', () => {
    expect(parseFeedbackConfig(undefined)).toEqual({ ok: true, value: {} })
    expect(parseFeedbackConfig({})).toEqual({ ok: true, value: {} })

    const result = parseFeedbackConfig({
      channel: 'webhook',
      directory: '~/inbox',
      endpoint: 'https://hooks.example.test/feedback',
      tokenEnv: 'SCIDATA_FEEDBACK_TOKEN',
      repository: 'owner/repo',
      labels: ['feedback', ' dsh ', 'bug'],
      timeoutMs: 5000,
    })
    expect(result).toEqual({
      ok: true,
      value: {
        channel: 'webhook',
        directory: '~/inbox',
        endpoint: 'https://hooks.example.test/feedback',
        tokenEnv: 'SCIDATA_FEEDBACK_TOKEN',
        repository: 'owner/repo',
        labels: ['feedback', 'dsh', 'bug'],
        timeoutMs: 5000,
      },
    })
  })

  it.each([
    ['null', null],
    ['array', []],
    ['unknown key', { unknown: true }],
    ['bad channel', { channel: 'email' }],
    ['non-string channel', { channel: 1 }],
    ['blank directory', { directory: '   ' }],
    ['non-string directory', { directory: 123 }],
    ['bad endpoint scheme', { endpoint: 'ftp://hooks.example.test/x' }],
    ['malformed endpoint', { endpoint: 'not a url' }],
    ['endpoint credentials', { endpoint: 'https://user:secret@hooks.example.test/x' }],
    ['bad token env', { tokenEnv: '1BAD-NAME' }],
    ['bad repository shape', { repository: 'owner/repo/extra' }],
    ['repository traversal', { repository: '../evil' }],
    ['repository leading single-dot segment', { repository: './repo' }],
    ['repository trailing single-dot segment', { repository: 'owner/.' }],
    ['repository owner with underscore', { repository: 'bad_owner/repo' }],
    ['non-array labels', { labels: 'bug' }],
    ['too many labels', { labels: Array.from({ length: 11 }, () => 'x') }],
    ['non-string label', { labels: [1] }],
    ['comma in label', { labels: ['ok', 'bad,label'] }],
    ['empty label', { labels: ['  '] }],
    ['too-long label', { labels: ['x'.repeat(51)] }],
    ['too-small timeout', { timeoutMs: 50 }],
    ['too-large timeout', { timeoutMs: 60_001 }],
    ['fractional timeout', { timeoutMs: 100.5 }],
    ['string timeout', { timeoutMs: '1000' }],
  ])('rejects invalid feedback config: %s', (_name, value) => {
    const result = parseFeedbackConfig(value)
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.issues.length).toBeGreaterThan(0)
      expect(result.issues.every(issue => typeof issue === 'string' && issue.length > 0)).toBe(true)
    }
  })

  it('resolves defaults, ~ expansion, and a relative directory', () => {
    const home = join(baseDir, 'home')
    const resolved = resolveFeedbackConfig({}, {}, home)
    expect(resolved.channel).toBe(DEFAULT_FEEDBACK_CHANNEL)
    expect(resolved.channel).toBe('github')
    expect(resolved.repository).toBe(DEFAULT_FEEDBACK_REPOSITORY)
    expect(resolved.repository).toBe('wwweeerrr123/scidata-pipeline')
    expect(resolved.labels).toEqual([])
    expect(resolved.timeoutMs).toBe(DEFAULT_FEEDBACK_TIMEOUT_MS)
    expect(resolved.directory).toBe(resolve(home, DEFAULT_FEEDBACK_DIRECTORY.slice(2)))
    expect(resolveFeedbackConfig({ directory: '~/custom-inbox' }, {}, home).directory).toBe(resolve(home, 'custom-inbox'))
    expect(resolveFeedbackConfig({ directory: 'relative/inbox' }, {}, home).directory).toBe(resolve(process.cwd(), 'relative/inbox'))
  })

  it('requires webhook endpoint and token environment only for webhook delivery', () => {
    expect(() => resolveFeedbackConfig({ channel: 'webhook' }, {}, baseDir)).toThrow(FeedbackError)
    expect(() => resolveFeedbackConfig({ channel: 'webhook' }, {}, baseDir)).toThrow(/feedback\.endpoint is required/)
    const endpoint: FeedbackConfig = { channel: 'webhook', endpoint: 'https://hooks.example.test/x', tokenEnv: 'TOKEN' }
    expect(() => resolveFeedbackConfig(endpoint, {}, baseDir)).toThrow(/"TOKEN" is not set/)
    expect(resolveFeedbackConfig(endpoint, { TOKEN: 'secret' }, baseDir).channel).toBe('webhook')
    expect(() => new FeedbackService({ channel: 'webhook' }, { env: {}, homeDir: baseDir })).toThrow(FeedbackError)
    expect(resolveFeedbackConfig({ channel: 'github' }, {}, baseDir).channel).toBe('github')
    expect(resolveFeedbackConfig({ channel: 'local', tokenEnv: 'MISSING' }, {}, baseDir).tokenEnv).toBe('MISSING')
  })
})

describe('feedback input validation and wire payloads', () => {
  it('normalizes title, details, and contact while preserving details line breaks', () => {
    const parsed = parseFeedbackInput({
      category: 'idea',
      title: '  A\u200B title\twith   spaces\nand controls\u0000  ',
      details: '  First line\r\nSecond\tline\u0000 with NUL\rThird  ',
      contact: '  user\u200B@example.test  ',
    })
    expect(parsed).toEqual({
      category: 'idea',
      title: 'A title with spaces and controls',
      details: 'First line\nSecond\tline with NUL\nThird',
      contact: 'user@example.test',
    })
  })

  it('strips C1 controls and bidi/zero-width formatting from every field', () => {
    const parsed = parseFeedbackInput({
      category: 'bug',
      title: '\u202Etitle\u2066 \u200B',
      details: 'first\u0085second\u202A line\u2067\uFEFF',
      contact: 'a\u202Eb\u0080c',
    })
    expect(parsed).toEqual({
      category: 'bug',
      title: 'title',
      details: 'firstsecond line',
      contact: 'ab c',
    })
    expect(parsed.details).not.toMatch(/[\u0080-\u009F\u202A-\u202E\u2066-\u2069]/)
  })

  it('omits blank optional contact and accepts other valid categories', () => {
    for (const category of ['bug', 'idea', 'question', 'other'] as const) {
      const parsed = parseFeedbackInput({ category, title: 'Valid title', details: 'Valid details', contact: '  \u200B ' })
      expect(parsed).toEqual({ category, title: 'Valid title', details: 'Valid details' })
    }
  })

  it.each([
    ['non-object', 'text'],
    ['array', []],
    ['unknown key', { ...validInput, priority: 'high' }],
    ['unknown category', { ...validInput, category: 'feature' }],
    ['non-string title', { ...validInput, title: 123 }],
    ['non-string details', { ...validInput, details: null }],
    ['non-string contact', { ...validInput, contact: 42 }],
    ['short title', { ...validInput, title: '  a ' }],
    ['long title', { ...validInput, title: 'x'.repeat(121) }],
    ['short details', { ...validInput, details: 'tiny' }],
    ['long details', { ...validInput, details: 'x'.repeat(8001) }],
    ['long contact', { ...validInput, contact: 'x'.repeat(201) }],
  ])('rejects invalid feedback input: %s', (_name, value) => {
    expect(() => parseFeedbackInput(value)).toThrow(FeedbackError)
    try {
      parseFeedbackInput(value)
    } catch (error) {
      expect(error).toMatchObject({ code: 'INVALID_FEEDBACK', name: 'FeedbackError' })
    }
  })

  it('encodes a single-token b64url payload and decodes Unicode losslessly', () => {
    const input: FeedbackInput = {
      category: 'question',
      title: '中文标题 🧪 with emoji',
      details: '第一行\n第二行 — details with "quotes" & <tags>\n' + 'x'.repeat(500),
      contact: '用户@example.test',
    }
    const encoded = encodeFeedbackPayload(input)
    expect(encoded).toMatch(/^b64:[A-Za-z0-9_-]+$/)
    expect(encoded).not.toMatch(/\s/)
    expect(decodeFeedbackPayload(encoded)).toEqual(input)
    expect(decodeFeedbackPayload(JSON.stringify(input))).toEqual(input)
    expect(decodeFeedbackPayload(`  ${encoded}  `)).toEqual(input)
  })

  it('rejects malformed, oversized, or invalid feedback payloads', () => {
    const invalidPayloads = [
      '',
      '   ',
      'not-a-payload',
      'b64:',
      'b64:not valid!',
      'b64:####',
      'b64:' + Buffer.from('not json', 'utf8').toString('base64url'),
      'b64:' + Buffer.from(JSON.stringify({ ...validInput, category: 'bad' }), 'utf8').toString('base64url'),
      JSON.stringify({ ...validInput, extra: true }),
      JSON.stringify(validInput) + ' trailing',
    ]
    for (const raw of invalidPayloads) {
      expect(() => decodeFeedbackPayload(raw)).toThrow(FeedbackError)
    }
    const oversized = { ...validInput, details: 'x'.repeat(FEEDBACK_LIMITS.payloadBytesMax) }
    expect(() => encodeFeedbackPayload(oversized)).toThrow(FeedbackError)
    expect(() => decodeFeedbackPayload(encodeFeedbackPayload(oversized).slice(0, 64))).toThrow(FeedbackError)
    expect(() => decodeFeedbackPayload('b64:' + 'A'.repeat(50_000))).toThrow(FeedbackError)
  })
})

describe('local feedback inbox', () => {
  it('writes a real JSON record with a receipt and plugin version metadata', async () => {
    const service = new FeedbackService(
      { channel: 'local', directory: inboxDir },
      { env: {}, now: fixedNow, idFactory: fixedId, homeDir: baseDir },
    )
    const receipt = await service.submit(validInput)
    expect(receipt).toMatchObject({
      ok: true,
      id: fixedId(),
      createdAt: '2026-12-21T12:00:00.000Z',
      channel: 'local',
      status: 'saved',
      path: join(inboxDir, '2026-12-21T12-00-00-000Z-11111111-1111-4111-8111-111111111111.json'),
    })
    expect(receipt.message).toBe(formatFeedbackReceipt(receipt))
    if (receipt.channel !== 'local') throw new Error('expected local receipt')
    const local = receipt as LocalFeedbackReceipt
    expect(receipt.message).toContain(local.path)
    expect(receipt.message).not.toContain(validInput.details)

    const saved = JSON.parse(await readFile(local.path, 'utf8'))
    expect(saved).toEqual({
      id: fixedId(),
      createdAt: '2026-12-21T12:00:00.000Z',
      ...validInput,
      plugin: { name: 'dsh-scidata-plugin', version: '0.3.27' },
    })
  })

  it('never overwrites an existing feedback record and returns a structured storage error', async () => {
    const service = new FeedbackService(
      { channel: 'local', directory: inboxDir },
      { env: {}, now: fixedNow, idFactory: fixedId, homeDir: baseDir },
    )
    const first = await service.submit(validInput)
    if (first.channel !== 'local') throw new Error('expected local receipt')
    const firstLocal = first as LocalFeedbackReceipt
    await expect(service.submit({ ...validInput, title: 'Another valid title' })).rejects.toMatchObject({
      name: 'FeedbackError',
      code: 'FEEDBACK_STORAGE_FAILED',
      message: expect.stringContaining('could not save feedback'),
    })
    expect(JSON.parse(await readFile(firstLocal.path, 'utf8')).title).toBe(validInput.title)
  })

  it('reports an unusable feedback directory as FEEDBACK_STORAGE_FAILED', async () => {
    const blocker = join(baseDir, 'not-a-directory')
    await writeFile(blocker, 'file')
    const service = new FeedbackService(
      { channel: 'local', directory: blocker },
      { env: {}, homeDir: baseDir },
    )
    await expect(service.submit(validInput)).rejects.toMatchObject({
      name: 'FeedbackError',
      code: 'FEEDBACK_STORAGE_FAILED',
    })
  })

  it('keeps local delivery independent of global fetch availability', async () => {
    vi.stubGlobal('fetch', undefined)
    try {
      const service = new FeedbackService(
        { channel: 'local', directory: inboxDir },
        { env: {}, now: fixedNow, idFactory: fixedId, homeDir: baseDir },
      )
      const receipt = await service.submit(validInput)
      expect(receipt).toMatchObject({ ok: true, channel: 'local', status: 'saved' })
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe('webhook feedback delivery', () => {
  function hangingFetch() {
    return vi.fn((_input: string | URL | Request, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      const signal = init?.signal
      const abort = (): void => reject(Object.assign(new Error('request aborted'), { name: 'AbortError' }))
      if (signal?.aborted) abort()
      else signal?.addEventListener('abort', abort, { once: true })
    }))
  }

  function slowErrorBodyFetch() {
    return vi.fn((_input: string | URL | Request, init?: RequestInit) => {
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('partial error body'))
          const signal = init?.signal
          const abort = (): void => controller.error(Object.assign(new Error('response body aborted'), { name: 'AbortError' }))
          if (signal?.aborted) abort()
          else signal?.addEventListener('abort', abort, { once: true })
        },
      })
      return Promise.resolve(new Response(body, { status: 500, statusText: 'Server Error' }))
    })
  }

  it('POSTs the validated submission with bounded headers and returns a submitted receipt', async () => {
    const responseBody = JSON.stringify({ accepted: true })
    const fetchMock = vi.fn(async () => new Response(responseBody, { status: 201, statusText: 'Created' }))
    const service = new FeedbackService(
      {
        channel: 'webhook',
        endpoint: 'https://hooks.example.test/feedback',
        tokenEnv: 'SCIDATA_FEEDBACK_TOKEN',
        timeoutMs: 2000,
      },
      { env: { SCIDATA_FEEDBACK_TOKEN: 'top-secret-token' }, fetch: fetchMock as unknown as typeof fetch, now: fixedNow, idFactory: fixedId, homeDir: baseDir },
    )
    const receipt = await service.submit(validInput)
    expect(receipt).toMatchObject({
      ok: true,
      id: fixedId(),
      createdAt: '2026-12-21T12:00:00.000Z',
      channel: 'webhook',
      status: 'submitted',
      statusCode: 201,
    })
    expect(receipt.message).toContain('HTTP 201')
    expect(receipt.message).not.toContain(validInput.details)
    expect(JSON.stringify(receipt)).not.toContain('top-secret-token')

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [endpoint, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(endpoint).toBe('https://hooks.example.test/feedback')
    expect(init.method).toBe('POST')
    expect(init.redirect).toBe('error')
    expect(init.signal).toBeInstanceOf(AbortSignal)
    expect(init.headers).toMatchObject({
      Accept: 'application/json',
      'Content-Type': 'application/json; charset=utf-8',
      'User-Agent': 'dsh-scidata-plugin/0.3.27',
      Authorization: 'Bearer top-secret-token',
    })
    expect(JSON.parse(String(init.body))).toEqual({
      id: fixedId(),
      createdAt: '2026-12-21T12:00:00.000Z',
      ...validInput,
      plugin: { name: 'dsh-scidata-plugin', version: '0.3.27' },
    })
  })

  it('omits Authorization when tokenEnv is not configured and accepts an empty 204 response', async () => {
    const fetchMock = vi.fn(async (_input: string | URL | Request, _init?: RequestInit) => new Response(null, { status: 204 }))
    const service = new FeedbackService(
      { channel: 'webhook', endpoint: 'https://hooks.example.test/feedback' },
      { env: {}, fetch: fetchMock as unknown as typeof fetch, homeDir: baseDir },
    )
    const receipt = await service.submit(validInput)
    expect(receipt).toMatchObject({ channel: 'webhook', status: 'submitted', statusCode: 204 })
    const init = fetchMock.mock.calls[0]![1] as RequestInit
    expect(init.headers).not.toHaveProperty('Authorization')
  })

  it('surfaces non-2xx responses with status code and a bounded body excerpt', async () => {
    const response = new Response('x'.repeat(10_000), { status: 502, statusText: 'Bad Gateway' })
    const service = new FeedbackService(
      { channel: 'webhook', endpoint: 'https://hooks.example.test/feedback' },
      { env: {}, fetch: vi.fn(async () => response) as unknown as typeof fetch, homeDir: baseDir },
    )
    let caught: unknown
    try {
      await service.submit(validInput)
    } catch (error) {
      caught = error
    }
    expect(caught).toBeInstanceOf(FeedbackError)
    const error = caught as FeedbackError
    expect(error.code).toBe('FEEDBACK_WEBHOOK_FAILED')
    expect(error.statusCode).toBe(502)
    expect(error.message).toContain('HTTP 502 Bad Gateway')
    expect(error.message.length).toBeLessThan(650)
    expect(error.message).not.toContain('x'.repeat(600))
    expect(error.message).not.toContain('top-secret-token')
  })

  it('maps network failures to FeedbackError while preserving the cause', async () => {
    const networkError = new TypeError('fetch failed: connect ECONNREFUSED 127.0.0.1:9')
    const service = new FeedbackService(
      { channel: 'webhook', endpoint: 'https://hooks.example.test/feedback' },
      { env: {}, fetch: vi.fn(async () => { throw networkError }) as unknown as typeof fetch, homeDir: baseDir },
    )
    let caught: unknown
    try {
      await service.submit(validInput)
    } catch (error) {
      caught = error
    }
    expect(caught).toBeInstanceOf(FeedbackError)
    const error = caught as FeedbackError
    expect(error).toMatchObject({ code: 'FEEDBACK_WEBHOOK_FAILED', statusCode: undefined })
    expect(error.message).toContain('could not reach feedback webhook')
    expect(error.message).toContain('ECONNREFUSED')
    expect(error.cause).toBe(networkError)
  })

  it('maps an unexpected AbortError without an external abort to an ordinary webhook failure', async () => {
    const service = new FeedbackService(
      { channel: 'webhook', endpoint: 'https://hooks.example.test/feedback' },
      {
        env: {},
        fetch: vi.fn(async () => { throw Object.assign(new Error('socket aborted'), { name: 'AbortError' }) }) as unknown as typeof fetch,
        homeDir: baseDir,
      },
    )
    await expect(service.submit(validInput)).rejects.toMatchObject({
      name: 'FeedbackError',
      code: 'FEEDBACK_WEBHOOK_FAILED',
      message: expect.stringContaining('aborted unexpectedly'),
    })
  })

  it('kills the webhook request with structured FEEDBACK_TIMEOUT after timeoutMs', async () => {
    const fetchMock = hangingFetch()
    const service = new FeedbackService(
      { channel: 'webhook', endpoint: 'https://hooks.example.test/feedback', timeoutMs: 100 },
      { env: {}, fetch: fetchMock as unknown as typeof fetch, homeDir: baseDir },
    )
    const started = Date.now()
    await expect(service.submit(validInput)).rejects.toMatchObject({
      name: 'FeedbackError',
      code: 'FEEDBACK_TIMEOUT',
      message: expect.stringContaining('100 ms'),
    })
    expect(Date.now() - started).toBeGreaterThanOrEqual(80)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const init = fetchMock.mock.calls[0]![1] as RequestInit
    expect(init.signal?.aborted).toBe(true)
  })

  it('maps a timeout during error-body reading to FEEDBACK_TIMEOUT rather than an HTTP failure', async () => {
    const fetchMock = slowErrorBodyFetch()
    const service = new FeedbackService(
      { channel: 'webhook', endpoint: 'https://hooks.example.test/feedback', timeoutMs: 100 },
      { env: {}, fetch: fetchMock as unknown as typeof fetch, homeDir: baseDir },
    )
    await expect(service.submit(validInput)).rejects.toMatchObject({
      name: 'FeedbackError',
      code: 'FEEDBACK_TIMEOUT',
      statusCode: undefined,
    })
  })

  it('propagates an external abort during error-body reading as AbortError', async () => {
    const fetchMock = slowErrorBodyFetch()
    const service = new FeedbackService(
      { channel: 'webhook', endpoint: 'https://hooks.example.test/feedback', timeoutMs: 5000 },
      { env: {}, fetch: fetchMock as unknown as typeof fetch, homeDir: baseDir },
    )
    const controller = new AbortController()
    const pending = service.submit(validInput, { signal: controller.signal })
    await new Promise(resolve => setTimeout(resolve, 20))
    controller.abort()
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('propagates an external abort as AbortError, not a wrapped webhook failure', async () => {
    const fetchMock = hangingFetch()
    const service = new FeedbackService(
      { channel: 'webhook', endpoint: 'https://hooks.example.test/feedback', timeoutMs: 5000 },
      { env: {}, fetch: fetchMock as unknown as typeof fetch, homeDir: baseDir },
    )
    const controller = new AbortController()
    const pending = service.submit(validInput, { signal: controller.signal })
    controller.abort()
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('honors an already-aborted signal before validating or calling fetch', async () => {
    const fetchMock = vi.fn()
    const service = new FeedbackService(
      { channel: 'webhook', endpoint: 'https://hooks.example.test/feedback' },
      { env: {}, fetch: fetchMock as unknown as typeof fetch, homeDir: baseDir },
    )
    const controller = new AbortController()
    controller.abort()
    await expect(service.submit({ ...validInput, title: 'x' }, { signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' })
    expect(fetchMock).not.toHaveBeenCalled()
    expect(service.activeRequestCount).toBe(0)
  })

  it.each(['secret\nX-Evil: 1', 'secret\tvalue', 'secret value', 'sécret'])('rejects an unsafe Authorization token without echoing it (%j)', async (token) => {
    const fetchMock = vi.fn()
    const service = new FeedbackService(
      { channel: 'webhook', endpoint: 'https://hooks.example.test/feedback', tokenEnv: 'SCIDATA_FEEDBACK_TOKEN' },
      { env: { SCIDATA_FEEDBACK_TOKEN: token }, fetch: fetchMock as unknown as typeof fetch, homeDir: baseDir },
    )
    const error = await service.submit(validInput).catch((reason: unknown) => reason)
    expect(error).toBeInstanceOf(FeedbackError)
    expect(error).toMatchObject({ code: 'FEEDBACK_AUTH_INVALID' })
    expect((error as Error).message).not.toContain(token)
    expect(JSON.stringify(error)).not.toContain(token)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(service.activeRequestCount).toBe(0)
  })

  it('redacts the configured token from HTTP failures, status text, and encoded response bodies', async () => {
    const token = 'top-secret/token'
    const fetchMock = vi.fn(async () => new Response(
      `server echoed Bearer ${token} and ${encodeURIComponent(token)}`,
      { status: 500, statusText: `bad ${token}` },
    ))
    const service = new FeedbackService(
      { channel: 'webhook', endpoint: 'https://hooks.example.test/feedback', tokenEnv: 'SCIDATA_FEEDBACK_TOKEN' },
      { env: { SCIDATA_FEEDBACK_TOKEN: token }, fetch: fetchMock as unknown as typeof fetch, homeDir: baseDir },
    )
    const error = await service.submit(validInput).catch((reason: unknown) => reason) as FeedbackError
    expect(error).toBeInstanceOf(FeedbackError)
    expect(error.code).toBe('FEEDBACK_WEBHOOK_FAILED')
    expect(error.statusCode).toBe(500)
    expect(error.message).toContain('[redacted]')
    expect(error.message).not.toContain(token)
    expect(error.message).not.toContain(encodeURIComponent(token))
    expect(error.cause).toBeUndefined()
  })

  it('redacts the configured token from transport errors and omits the unsafe cause', async () => {
    const token = 'top-secret-token'
    const fetchMock = vi.fn(async () => {
      throw new TypeError(`fetch failed while sending Authorization: Bearer ${token}`)
    })
    const service = new FeedbackService(
      { channel: 'webhook', endpoint: 'https://hooks.example.test/feedback', tokenEnv: 'SCIDATA_FEEDBACK_TOKEN' },
      { env: { SCIDATA_FEEDBACK_TOKEN: token }, fetch: fetchMock as unknown as typeof fetch, homeDir: baseDir },
    )
    const error = await service.submit(validInput).catch((reason: unknown) => reason) as FeedbackError
    expect(error).toBeInstanceOf(FeedbackError)
    expect(error.code).toBe('FEEDBACK_WEBHOOK_FAILED')
    expect(error.message).toContain('[redacted]')
    expect(error.message).not.toContain(token)
    expect(error.cause).toBeUndefined()
  })

  it('aborts in-flight requests on dispose and refuses further submissions', async () => {
    const fetchMock = hangingFetch()
    const service = new FeedbackService(
      { channel: 'webhook', endpoint: 'https://hooks.example.test/feedback', timeoutMs: 5000 },
      { env: {}, fetch: fetchMock as unknown as typeof fetch, homeDir: baseDir },
    )
    const pending = service.submit(validInput)
    await vi.waitFor(() => expect(service.activeRequestCount).toBe(1))
    service.dispose()
    expect(service.activeRequestCount).toBe(0)
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    const init = fetchMock.mock.calls[0]?.[1] as RequestInit
    expect(init.signal?.aborted).toBe(true)
    await expect(service.submit(validInput)).rejects.toMatchObject({ name: 'AbortError' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})

describe('prefilled GitHub issue channel', () => {
  it('is the default channel and needs no token, network, or inbox write', async () => {
    vi.stubGlobal('fetch', undefined)
    try {
      const service = new FeedbackService({}, { env: {}, now: fixedNow, idFactory: fixedId, homeDir: baseDir })
      expect(service.config.channel).toBe('github')
      expect(service.config.repository).toBe('wwweeerrr123/scidata-pipeline')
      const receipt = await service.submit(validInput)
      expect(receipt).toMatchObject({ ok: true, channel: 'github', status: 'ready', id: fixedId() })
      if (receipt.channel !== 'github') throw new Error('expected github receipt')
      const url = new URL((receipt as GithubFeedbackReceipt).url)
      expect(`${url.origin}${url.pathname}`).toBe('https://github.com/wwweeerrr123/scidata-pipeline/issues/new')
      expect(url.searchParams.get('title')).toBe('[bug] Feedback button should work')
      const body = url.searchParams.get('body') ?? ''
      expect(body).toContain(validInput.details)
      expect(body).toContain('**Category:** bug')
      expect(body).toContain('**Submitted from:** DSH · dsh-scidata-plugin 0.3.27')
      await expect(stat(inboxDir)).rejects.toMatchObject({ code: 'ENOENT' })
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('returns a real ready receipt whose URL carries title, body, labels, and version metadata', async () => {
    const service = new FeedbackService(
      { channel: 'github', repository: 'wwweeerrr123/scidata-pipeline', labels: ['feedback', 'dsh'] },
      { env: {}, now: fixedNow, idFactory: fixedId, homeDir: baseDir },
    )
    const receipt = await service.submit(validInput)
    expect(receipt).toMatchObject({ ok: true, channel: 'github', status: 'ready', id: fixedId() })
    if (receipt.channel !== 'github') throw new Error('expected github receipt')
    const github = receipt as GithubFeedbackReceipt
    const url = new URL(github.url)
    expect(`${url.origin}${url.pathname}`).toBe('https://github.com/wwweeerrr123/scidata-pipeline/issues/new')
    expect(url.searchParams.get('title')).toBe('[bug] Feedback button should work')
    expect(url.searchParams.get('labels')).toBe('feedback,dsh')
    const body = url.searchParams.get('body') ?? ''
    expect(body).toContain(validInput.details)
    expect(body).toContain(`**Feedback ID:** ${fixedId()}`)
    expect(body).toContain('**Category:** bug')
    expect(body).toContain('**Submitted from:** DSH · dsh-scidata-plugin 0.3.27')
    expect(body).toContain('**Created:** 2026-12-21T12:00:00.000Z')
    expect(body).toContain(`**Contact:** ${validInput.contact}`)
    expect(receipt.message).toContain(github.url)
    expect(receipt.message).toBe(formatFeedbackReceipt(receipt))

    const anonymous = await service.submit({ ...validInput, contact: undefined })
    if (anonymous.channel !== 'github') throw new Error('expected github receipt')
    expect(new URL((anonymous as GithubFeedbackReceipt).url).searchParams.get('body')).not.toContain('**Contact:**')
  })

  it('reports FEEDBACK_URL_TOO_LONG instead of returning a truncated or broken issue link', async () => {
    const service = new FeedbackService(
      { channel: 'github' },
      { env: {}, now: fixedNow, idFactory: fixedId, homeDir: baseDir },
    )
    const huge: FeedbackInput = { category: 'other', title: 'Long report', details: '超'.repeat(3000) }
    await expect(service.submit(huge)).rejects.toMatchObject({
      name: 'FeedbackError',
      code: 'FEEDBACK_URL_TOO_LONG',
    })
  })

  it('rejects a repository that was not validated when buildGithubIssueUrl is used directly', () => {
    expect(() => buildGithubIssueUrl(
      {
        id: fixedId(),
        createdAt: fixedNow().toISOString(),
        ...validInput,
        plugin: { name: 'dsh-scidata-plugin', version: '0.3.27' },
      },
      { repository: 'only-owner', labels: [] },
    )).toThrow()
  })

  it('rejects dot-dot repository segments in direct buildGithubIssueUrl calls', () => {
    expect(() => buildGithubIssueUrl(
      {
        id: fixedId(),
        createdAt: fixedNow().toISOString(),
        ...validInput,
        plugin: { name: 'dsh-scidata-plugin', version: '0.3.27' },
      },
      { repository: 'owner/..', labels: [] },
    )).toThrow(FeedbackError)
  })

  it.each(['./repo', 'owner/.', '.', 'bad_owner/repo'])('rejects repository %j before URL normalization can alter it', (repository) => {
    expect(parseFeedbackConfig({ repository }).ok).toBe(false)
    expect(() => buildGithubIssueUrl(
      {
        id: fixedId(),
        createdAt: fixedNow().toISOString(),
        ...validInput,
        plugin: { name: 'dsh-scidata-plugin', version: '0.3.27' },
      },
      { repository, labels: [] },
    )).toThrow(FeedbackError)
  })
})

describe('feedback receipts and rendering', () => {
  it('formats local and webhook receipts without leaking report bodies and github receipts as URLs', () => {
    const base = {
      ok: true as const,
      id: fixedId(),
      createdAt: fixedNow().toISOString(),
      message: '',
    }
    const local = { ...base, channel: 'local' as const, status: 'saved' as const, path: join(inboxDir, 'x.json') }
    const webhook = { ...base, channel: 'webhook' as const, status: 'submitted' as const, statusCode: 202 }
    const github = { ...base, channel: 'github' as const, status: 'ready' as const, url: 'https://github.com/wwweeerrr123/scidata-pipeline/issues/new?title=x' }
    expect(formatFeedbackReceipt(local)).toContain('saved')
    expect(formatFeedbackReceipt(local)).toContain(local.path)
    expect(formatFeedbackReceipt(webhook)).toContain('HTTP 202')
    expect(formatFeedbackReceipt(github)).toContain(github.url)
    expect(formatFeedbackReceipt(local)).not.toContain(validInput.details)
    expect(formatFeedbackReceipt(webhook)).not.toContain(validInput.details)
  })

  it('formats tool output for success and structured failure', () => {
    const output = {
      ok: true,
      id: fixedId(),
      createdAt: fixedNow().toISOString(),
      channel: 'webhook' as const,
      status: 'submitted' as const,
      message: 'delivered',
      path: null,
      url: null,
      statusCode: 200,
      error: null,
    }
    expect(formatFeedbackOutput(output)).toContain('Scidata feedback: OK (submitted)')
    expect(formatFeedbackOutput(output)).toContain('statusCode: 200')
    expect(formatFeedbackOutput({
      ...output,
      ok: false,
      status: 'failed',
      statusCode: 502,
      error: { code: 'FEEDBACK_WEBHOOK_FAILED', message: 'bad gateway' },
    })).toContain('error: FEEDBACK_WEBHOOK_FAILED: bad gateway')
  })
})

describe('scidata_feedback tool and /scidata-feedback command', () => {
  const outputJsonSchema = valueSchemaSpecToJsonSchema(feedbackOutputSchema)

  function localService(overrides: FeedbackConfig = {}): FeedbackService {
    return new FeedbackService(
      { channel: 'local', directory: inboxDir, ...overrides },
      { env: {}, now: fixedNow, idFactory: fixedId, homeDir: baseDir },
    )
  }

  function toolNamed(tool: ToolDefinition): ToolDefinition {
    return tool
  }

  it('declares ParameterSchemaSpec parameters and rejects missing, wrong-typed, or unknown arguments via defineTool', async () => {
    const tool = toolNamed(createFeedbackTool(localService()))
    expect(tool.parameters).toMatchObject({
      type: 'object',
      required: ['category', 'title', 'details'],
      properties: {
        category: { type: 'string', enum: ['bug', 'idea', 'question', 'other'] },
        title: { type: 'string' },
        details: { type: 'string' },
        contact: { type: 'string' },
      },
    })
    await expect(tool.execute({ category: 'bug', title: 'Valid title' }, runContext())).rejects.toBeInstanceOf(ToolArgsError)
    await expect(tool.execute({ category: 'review', title: 'Valid title', details: 'Valid details' }, runContext())).rejects.toBeInstanceOf(ToolArgsError)
    await expect(tool.execute({ category: 'bug', title: 7, details: 'Valid details' }, runContext())).rejects.toBeInstanceOf(ToolArgsError)
    // ParameterSchemaSpec's implicit root object is open, so the service's strict
    // input parser is the second line of defense for unexpected extra fields.
    await expect(tool.execute({ category: 'bug', title: 'Valid title', details: 'Valid details', extra: true }, runContext())).resolves.toMatchObject({
      ok: false,
      error: { code: 'INVALID_FEEDBACK' },
    })
  })

  it('returns a schema-valid local output and renders one text block', async () => {
    const tool = toolNamed(createFeedbackTool(localService()))
    const value = await tool.execute(validInput, runContext()) as Record<string, unknown>
    expect(validateJsonSchemaValue(outputJsonSchema, value)).toEqual([])
    expect(value).toMatchObject({
      ok: true,
      id: fixedId(),
      createdAt: '2026-12-21T12:00:00.000Z',
      channel: 'local',
      status: 'saved',
      path: join(inboxDir, '2026-12-21T12-00-00-000Z-11111111-1111-4111-8111-111111111111.json'),
      url: null,
      statusCode: null,
      error: null,
    })
    expect(await readFile(String(value.path), 'utf8')).toContain('"version": "0.3.27"')
    const content = tool.output.render(validInput, value as never)
    expect(content).toHaveLength(1)
    expect(content[0]).toMatchObject({ type: 'text' })
    if (content[0]?.type === 'text') expect(content[0].text).toContain('Scidata feedback: OK (saved)')
  })

  it('maps validation and webhook failures to schema-valid ok:false output without hiding codes/status', async () => {
    const local = createFeedbackTool(localService())
    const invalid = await local.execute({ category: 'bug', title: 'x', details: 'Valid details' }, runContext()) as Record<string, unknown>
    expect(validateJsonSchemaValue(outputJsonSchema, invalid)).toEqual([])
    expect(invalid).toMatchObject({
      ok: false,
      status: 'failed',
      channel: 'local',
      error: { code: 'INVALID_FEEDBACK' },
      path: null,
      url: null,
      statusCode: null,
    })
    expect(formatFeedbackOutput(invalid as never)).toContain('Scidata feedback: FAILED')

    const webhookService = new FeedbackService(
      { channel: 'webhook', endpoint: 'https://hooks.example.test/cf', timeoutMs: 2000 },
      {
        env: {},
        fetch: vi.fn(async () => new Response('nope', { status: 503, statusText: 'Unavailable' })) as unknown as typeof fetch,
        homeDir: baseDir,
      },
    )
    const webhookTool = createFeedbackTool(webhookService)
    const failed = await webhookTool.execute(validInput, runContext()) as Record<string, unknown>
    expect(validateJsonSchemaValue(outputJsonSchema, failed)).toEqual([])
    expect(failed).toMatchObject({
      ok: false,
      status: 'failed',
      channel: 'webhook',
      statusCode: 503,
      error: { code: 'FEEDBACK_WEBHOOK_FAILED' },
    })
  })

  it('propagates AbortError from the tool signal instead of disguising it as feedback output', async () => {
    const fetchMock = vi.fn()
    const service = new FeedbackService(
      { channel: 'webhook', endpoint: 'https://hooks.example.test/cf' },
      { env: {}, fetch: fetchMock as unknown as typeof fetch, homeDir: baseDir },
    )
    const tool = createFeedbackTool(service)
    const controller = new AbortController()
    controller.abort()
    await expect(tool.execute(validInput, runContext(controller.signal))).rejects.toMatchObject({ name: 'AbortError' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('creates a privacy-preserving /scidata-feedback command that really submits and returns a receipt', async () => {
    const service = localService()
    const command: CommandDefinition = createFeedbackCommand(service)
    expect(command).toMatchObject({
      name: 'scidata-feedback',
      recordInput: false,
    })
    expect(command.input?.hint).toContain('b64:')
    expect(command.name).toMatch(/^[a-z][a-z0-9_-]*$/)

    const payload = encodeFeedbackPayload(validInput)
    const result = await command.handler(invocation(payload)) as CommandResult
    expect(result.kind).toBe('success')
    if (result.kind === 'success') {
      expect(result.text).toContain('Feedback saved')
      expect(result.text).toContain(fixedId())
      expect(result.text).not.toContain(validInput.details)
    }
    const files = await readFile(join(inboxDir, '2026-12-21T12-00-00-000Z-11111111-1111-4111-8111-111111111111.json'), 'utf8')
    expect(JSON.parse(files).title).toBe(validInput.title)

    const invalid = await command.handler(invocation('not-valid-payload')) as CommandResult
    expect(invalid.kind).toBe('error')
    if (invalid.kind === 'error') {
      expect(invalid.text).toContain('INVALID_FEEDBACK_PAYLOAD')
      expect(invalid.text).not.toContain(validInput.details)
    }
  })

  it('keeps GitHub feedback bodies out of command result text and exposes only structured UI receipts', async () => {
    const labels = ['feedback', 'dsh-plugin']
    const service = new FeedbackService(
      { channel: 'github', repository: 'wwweeerrr123/scidata-pipeline', labels },
      { env: {}, now: fixedNow, idFactory: fixedId, homeDir: baseDir },
    )
    const command = createFeedbackCommand(service)
    const payload = encodeFeedbackPayload(validInput)
    const legacy = await command.handler(invocation(payload)) as CommandResult
    expect(legacy.kind).toBe('success')
    if (legacy.kind === 'success') {
      expect(legacy.text).toContain('Feedback prepared')
      expect(legacy.text).toContain(fixedId())
      for (const privateValue of [validInput.title, validInput.details, validInput.contact!, 'https://github.com', '[bug]']) {
        expect(legacy.text).not.toContain(privateValue)
      }
    }

    const info = await command.handler(invocation('ui:info')) as CommandResult
    expect(info.kind).toBe('success')
    if (info.kind === 'success') {
      expect(JSON.parse(info.text ?? '')).toEqual({
        schema: FEEDBACK_UI_SCHEMA,
        ok: true,
        kind: 'info',
        channel: 'github',
        repository: 'wwweeerrr123/scidata-pipeline',
        labels,
        plugin: { name: 'dsh-scidata-plugin', version: '0.3.27' },
      })
    }

    const structured = await command.handler(invocation(`ui:${payload}`)) as CommandResult
    expect(structured.kind).toBe('success')
    if (structured.kind === 'success') {
      const envelope = JSON.parse(structured.text ?? '')
      expect(envelope).toEqual({
        schema: FEEDBACK_UI_SCHEMA,
        ok: true,
        kind: 'result',
        result: {
          id: fixedId(),
          createdAt: '2026-12-21T12:00:00.000Z',
          channel: 'github',
          status: 'ready',
          repository: 'wwweeerrr123/scidata-pipeline',
          labels,
          plugin: { name: 'dsh-scidata-plugin', version: '0.3.27' },
        },
      })
      for (const privateValue of [validInput.title, validInput.details, validInput.contact!, 'https://github.com', '[bug]']) {
        expect(structured.text).not.toContain(privateValue)
      }
    }
  })

  it('returns a schema-valid structured UI error envelope without echoing submitted content', async () => {
    const command = createFeedbackCommand(localService())
    const payload = encodeFeedbackPayload({ ...validInput, title: 'x' })
    const result = await command.handler(invocation(`ui:${payload}`)) as CommandResult
    expect(result.kind).toBe('error')
    if (result.kind === 'error') {
      expect(JSON.parse(result.text)).toEqual({
        schema: FEEDBACK_UI_SCHEMA,
        ok: false,
        error: { code: 'INVALID_FEEDBACK', message: expect.any(String), statusCode: null },
      })
      expect(result.text).not.toContain(validInput.details)
    }
    expect(formatCommandFeedbackReceipt({
      ok: true,
      id: fixedId(),
      createdAt: fixedNow().toISOString(),
      channel: 'github',
      status: 'ready',
      url: `https://github.com/wwweeerrr123/scidata-pipeline/issues/new?body=${encodeURIComponent(validInput.details)}`,
      message: 'prefilled',
    })).not.toContain(validInput.details)
  })

  it('propagates AbortError from the command signal', async () => {
    const service = localService()
    const command = createFeedbackCommand(service)
    const controller = new AbortController()
    controller.abort()
    await expect(command.handler(invocation(encodeFeedbackPayload(validInput), controller.signal))).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('wires feedback config through the plugin config and Scidata bundle', async () => {
    const config = { feedback: { channel: 'local', directory: inboxDir, timeoutMs: 2000 } }
    const parsed = parseScidataPluginConfig(config)
    expect(parsed.ok).toBe(true)
    const invalid = parseScidataPluginConfig({ feedback: { channel: 'bad' } })
    expect(invalid.ok).toBe(false)

    const bundle = createScidataBundle({
      feedback: { channel: 'local', directory: inboxDir },
      env: {},
      projectRoot: baseDir,
      // The feedback tool never touches the Python runner; a real runner is harmless.
      runner: {
        run: vi.fn(async () => { throw new Error('unexpected runner use') }),
        dispose: vi.fn(),
        activeCount: 0,
      } as never,
    })
    expect(bundle.tools.map(tool => tool.name)).toEqual([
      'scidata_demo',
      'scidata_run',
      'scidata_validate',
      'scidata_feedback',
    ])
    expect(bundle.feedback.config).toMatchObject({ channel: 'local', directory: inboxDir })
    const feedbackTool = bundle.tools.find(tool => tool.name === 'scidata_feedback')!
    const value = await feedbackTool.execute(validInput, runContext()) as Record<string, unknown>
    expect(value).toMatchObject({ ok: true, channel: 'local', status: 'saved' })
    expect(validateJsonSchemaValue(outputJsonSchema, value)).toEqual([])
    const disposeFeedback = vi.spyOn(bundle.feedback, 'dispose')
    const disposeRunner = vi.spyOn(bundle.runner, 'dispose')
    bundle.dispose()
    expect(disposeFeedback).toHaveBeenCalledTimes(1)
    expect(disposeRunner).toHaveBeenCalledTimes(1)
  })
})
