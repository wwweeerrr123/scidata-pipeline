import { describe, expect, it } from 'vitest'
import {
  CORE_ERROR_CODES,
  CodedError,
  errorCodeOf,
  errorMessage,
  errorStatusOf,
  isCodedError,
  toErrorEnvelope,
} from '../src/core/errors.ts'
import {
  defineConfigSection,
  readEnvFlag,
  readEnvList,
  splitListInput,
} from '../src/core/config.ts'
import { AsyncLifecycleScope, SyncLifecycleScope } from '../src/core/lifecycle.ts'
import { ScidataToolError } from '../src/scidata/config.ts'
import { FeedbackError } from '../src/feedback/model.ts'
import { CleaningError } from '../src/floating/cleaning.ts'

describe('core error contract', () => {
  it('keeps stable codes/status for CodedError and all domain errors', () => {
    const base = new CodedError('E_CUSTOM', 'boom', { statusCode: 409, cause: new Error('root') })
    expect(base).toBeInstanceOf(Error)
    expect(base.code).toBe('E_CUSTOM')
    expect(base.statusCode).toBe(409)
    expect(base.cause).toBeInstanceOf(Error)

    const feedback = new FeedbackError('INVALID_FEEDBACK_PAYLOAD', 'slow down', { statusCode: 429 })
    expect(feedback).toBeInstanceOf(CodedError)
    expect(feedback.name).toBe('FeedbackError')
    expect(feedback.code).toBe('INVALID_FEEDBACK_PAYLOAD')
    expect(feedback.statusCode).toBe(429)
    expect(errorStatusOf(feedback)).toBe(429)

    const cleaning = new CleaningError(400, 'INVALID_JSON', '请求体不是有效 JSON')
    expect(cleaning).toBeInstanceOf(CodedError)
    expect(cleaning.name).toBe('CleaningError')
    expect(cleaning.status).toBe(400)
    expect(cleaning.statusCode).toBe(400)
    expect(errorCodeOf(cleaning)).toBe('INVALID_JSON')
    expect(errorStatusOf(cleaning)).toBe(400)

    const scidata = new ScidataToolError('INVALID_CONFIG', 'bad config')
    expect(scidata).toBeInstanceOf(CodedError)
    expect(scidata.name).toBe('ScidataToolError')
    expect(errorCodeOf(scidata)).toBe('INVALID_CONFIG')
  })

  it('normalizes unknown errors and clamps HTTP status through shared helpers', () => {
    expect(isCodedError(new Error('plain'))).toBe(false)
    expect(isCodedError('text')).toBe(false)
    expect(isCodedError({ code: 'X' })).toBe(false)
    expect(errorMessage('plain text')).toBe('plain text')
    expect(errorCodeOf(new Error('plain'), 'FALLBACK')).toBe('FALLBACK')
    expect(errorStatusOf(new Error('plain'))).toBe(500)
    expect(errorStatusOf({ status: 418 })).toBe(418)
    expect(errorStatusOf({ statusCode: 999 })).toBe(599)
    expect(errorStatusOf({ status: 100 })).toBe(400)
    expect(toErrorEnvelope(new CodedError('E_X', 'nope'), 'FALLBACK')).toEqual({
      ok: false,
      code: 'E_X',
      error: 'nope',
    })
    expect(toErrorEnvelope(new Error('hidden'), 'E_INTERNAL')).toEqual({
      ok: false,
      code: 'E_INTERNAL',
      error: 'hidden',
    })
    expect(CORE_ERROR_CODES.INVALID_JSON).toBe('INVALID_JSON')
  })
})

describe('core config primitives', () => {
  it('splits env lists and reads the first non-empty variable in priority order', () => {
    expect(splitListInput(undefined)).toEqual([])
    expect(splitListInput('  ')).toEqual([])
    expect(splitListInput('a, b;c\n d')).toEqual(['a', 'b', 'c', 'd'])
    expect(readEnvList({ A: '', B: ' https://x.test/a , https://y.test ' }, ['A', 'B'])).toEqual([
      'https://x.test/a',
      'https://y.test',
    ])
    expect(readEnvList({}, ['A'])).toEqual([])
  })

  it('parses boolean env flags with explicit fallback semantics', () => {
    expect(readEnvFlag({}, 'FLAG')).toBe(true)
    expect(readEnvFlag({ FLAG: '' }, 'FLAG', false)).toBe(false)
    expect(readEnvFlag({ FLAG: 'on' }, 'FLAG', false)).toBe(true)
    expect(readEnvFlag({ FLAG: 'YES' }, 'FLAG', false)).toBe(true)
    expect(readEnvFlag({ FLAG: '0' }, 'FLAG')).toBe(false)
    expect(readEnvFlag({ FLAG: 'off' }, 'FLAG')).toBe(false)
    expect(readEnvFlag({ FLAG: 'maybe' }, 'FLAG', false)).toBe(false)
  })

  it('defines a named config section descriptor unchanged', () => {
    const section = defineConfigSection({
      keys: ['foo'],
      parse(source) {
        return typeof source.foo === 'string'
          ? { ok: true, value: { foo: source.foo } }
          : { ok: false, issues: ['foo must be a string'] }
      },
    })
    expect(section.keys).toEqual(['foo'])
    expect(section.parse({ foo: 'bar' })).toEqual({ ok: true, value: { foo: 'bar' } })
    expect(section.parse({ foo: 1 })).toEqual({ ok: false, issues: ['foo must be a string'] })
  })
})

describe('core lifecycle scopes', () => {
  it('SyncLifecycleScope disposes in reverse order, is idempotent and still runs every disposer', () => {
    const calls: string[] = []
    const scope = new SyncLifecycleScope()
    scope.add('first', () => calls.push('first'))
    const remove = scope.add('removed', () => calls.push('removed'))
    remove()
    remove() // idempotent disposer removal
    scope.add('second', () => {
      calls.push('second')
      throw new Error('second failed')
    })
    scope.add('third', () => calls.push('third'))
    expect(scope.size).toBe(3)
    expect(() => scope.dispose()).toThrow('second failed')
    expect(calls).toEqual(['third', 'second', 'first'])
    expect(scope.isDisposed).toBe(true)
    expect(scope.dispose()).toBeUndefined()
    expect(() => scope.add('late', () => {})).toThrow(/already disposed/)
  })

  it('AsyncLifecycleScope shares concurrent dispose, reverses order and aggregates failures', async () => {
    const calls: string[] = []
    const scope = new AsyncLifecycleScope()
    scope.add('a', async () => { calls.push('a') })
    scope.add('b', async () => {
      calls.push('b')
      throw new Error('b failed')
    })
    scope.add('c', async () => {
      calls.push('c')
      throw new Error('c failed')
    })
    const first = scope.dispose()
    const second = scope.dispose()
    const results = await Promise.allSettled([first, second])
    expect(results.every((result) => result.status === 'rejected' && result.reason instanceof AggregateError)).toBe(true)
    expect(calls).toEqual(['c', 'b', 'a'])
    expect(scope.isDisposed).toBe(true)
    expect(() => scope.add('late', () => {})).toThrow(/already disposed/)
    await expect(scope.dispose()).rejects.toBeInstanceOf(AggregateError)
    expect(calls).toEqual(['c', 'b', 'a'])
  })

  it('AsyncLifecycleScope rethrows a single failure and supports registered removal', async () => {
    const scope = new AsyncLifecycleScope()
    const remove = scope.add('gone', () => { throw new Error('should not run') })
    remove()
    scope.add('only', async () => { throw new Error('single') })
    await expect(scope.dispose()).rejects.toThrow('single')
  })
})
