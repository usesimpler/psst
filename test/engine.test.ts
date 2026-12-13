import { describe, expect, it, vi } from 'vitest'
import { createHintEngine, defineHints, memoryAdapter, parseUrlOverrides, type HintStorage, type Records } from '../src/index.js'
import { createManualClock, createTestEngine } from '../src/testing/index.js'

const DAY = 86_400_000
const T0 = Date.UTC(2030, 0, 1)
const END = '2031-01-01'

const hints = defineHints<{ plan: 'free' | 'pro' }>()({
  low: { priority: 1, expiresAt: END },
  high: { priority: 10, expiresAt: END },
  pro: { audience: (c) => c.plan === 'pro', expiresAt: END },
  next: { requires: ['low'], expiresAt: END },
})

function setup(opts: Partial<Parameters<typeof createTestEngine>[0]> = {}) {
  return createTestEngine({ hints, context: { plan: 'free' }, ...opts } as Parameters<typeof createTestEngine<'low' | 'high' | 'pro' | 'next', { plan: 'free' | 'pro' }>>[0])
}

describe('status derivation', () => {
  it('is hydrated immediately in tests', () => {
    const { engine } = setup()
    expect(engine.getSnapshot().ready).toBe(true)
    expect(engine.getState('low')).toMatchObject({ status: 'eligible', reason: { code: 'no-anchor' } })
  })

  it('follows the rule order', () => {
    const { engine } = setup({
      seed: { low: { dismissedAt: 5, engagedAt: 3 } },
    })
    expect(engine.getState('low').reason).toEqual({ code: 'engaged', at: 3 }) // engaged beats dismissed
    expect(engine.getState('pro').reason.code).toBe('not-in-audience')
    expect(engine.getState('next').status).toBe('eligible') // prerequisite resolved
    engine.setContext({ plan: 'pro' })
    expect(engine.getState('pro').status).toBe('eligible')
  })

  it('reports release, expiry, prerequisites, snooze and retirement', () => {
    const defs = defineHints()({
      later: { releasedAt: T0 + DAY, expiresAt: T0 + 2 * DAY },
      gone: { expiresAt: T0 - DAY },
      a: { expiresAt: END },
      b: { requires: ['a'], expiresAt: END },
      badge: { retireAfterMs: DAY },
    })
    const { engine, clock } = createTestEngine({
      hints: defs,
      now: T0,
      seed: { a: { snoozedUntil: T0 + 1000 }, badge: { firstSeenAt: T0 - 2 * DAY } },
    })
    expect(engine.getState('later').reason).toEqual({ code: 'not-released', releasedAt: T0 + DAY })
    expect(engine.getState('gone').reason.code).toBe('expired')
    expect(engine.getState('b').reason).toEqual({ code: 'prerequisite', hint: 'a' })
    expect(engine.getState('a')).toMatchObject({ status: 'snoozed', reason: { until: T0 + 1000 } })
    expect(engine.getState('badge')).toMatchObject({ status: 'retired', reason: { at: T0 - DAY } })
    // The single timer re-evaluates exactly when snooze ends and release happens.
    clock.advance(1000)
    expect(engine.getState('a').status).toBe('eligible')
    clock.advance(DAY)
    expect(engine.getState('later').status).toBe('eligible')
    clock.advance(DAY)
    expect(engine.getState('later').reason.code).toBe('expired')
  })
})

describe('arbitration', () => {
  it('activates only mounted hints, one at a time by default', () => {
    const { engine } = setup()
    engine.register('low')
    expect(engine.getState('low').status).toBe('active')
    engine.register('high')
    // No flicker: the higher-priority hint waits.
    expect(engine.getState('low').status).toBe('active')
    expect(engine.getState('high')).toMatchObject({ status: 'queued', reason: { code: 'slot-taken', by: ['low'] } })
  })

  it('chooses by priority at hydration', async () => {
    let resolve!: (r: Records) => void
    const storage: HintStorage = { load: () => new Promise((r) => (resolve = r)), write: async () => {} }
    const engine = createHintEngine({ hints, storage, context: { plan: 'free' }, dev: false, server: false, clock: createManualClock() })
    engine.register('low')
    engine.register('high')
    expect(engine.getState('low').status).toBe('pending')
    resolve({})
    await engine.ready
    expect(engine.getState('high').status).toBe('active')
    expect(engine.getState('low').status).toBe('queued')
  })

  it('frees the slot on dismiss, with cooldown', () => {
    const { engine, clock } = setup({ policy: { cooldownMs: 1000 } })
    engine.register('low')
    engine.register('high')
    engine.dismiss('low')
    expect(engine.getState('low').status).toBe('dismissed')
    expect(engine.getState('high')).toMatchObject({ status: 'queued', reason: { code: 'cooldown', until: T0 + 1000 } })
    clock.advance(1000)
    expect(engine.getState('high').status).toBe('active')
  })

  it('enforces maxPerSession', () => {
    const { engine } = setup({ policy: { maxPerSession: 1 } })
    engine.register('low')
    engine.dismiss('low')
    engine.register('high')
    expect(engine.getState('high').reason).toEqual({ code: 'session-limit', limit: 1 })
  })

  it('keeps an active hint through brief unmounts', () => {
    const { engine, clock } = setup()
    const unregister = engine.register('low')
    engine.register('high')
    unregister()
    expect(engine.getState('low').status).toBe('active')
    clock.advance(200)
    engine.register('low') // remounted within grace
    clock.advance(1000)
    expect(engine.getState('low').status).toBe('active')
  })

  it('releases the slot after the grace period', () => {
    const { engine, clock } = setup()
    const unregister = engine.register('low')
    engine.register('high')
    unregister()
    clock.advance(499)
    expect(engine.getState('low').status).toBe('active')
    clock.advance(1)
    expect(engine.getState('low').reason.code).toBe('no-anchor')
    expect(engine.getState('high').status).toBe('active')
  })

  it('emits activated once per activation', () => {
    const { engine } = setup()
    const events: string[] = []
    engine.on((e) => events.push(e.type))
    engine.register('low')
    engine.register('low')
    expect(events).toEqual(['activated'])
  })
})

describe('actions and persistence', () => {
  it('updates synchronously and persists', async () => {
    const { engine, storage } = setup()
    const listener = vi.fn()
    engine.subscribe(listener)
    engine.register('low')
    engine.markSeen('low')
    engine.markSeen('low') // no-op
    engine.dismiss('low')
    engine.dismiss('low') // no-op
    expect(engine.getState('low').status).toBe('dismissed')
    expect(listener).toHaveBeenCalled()
    await Promise.resolve()
    expect({ ...storage.records.low }).toEqual({ firstSeenAt: T0, dismissedAt: T0 })
    expect(storage.writes.length).toBe(2)
  })

  it('snooze uses absolute until', () => {
    const { engine, clock } = setup()
    engine.register('low')
    engine.snooze('low', 5000)
    expect(engine.getState('low').reason).toEqual({ code: 'snoozed', until: T0 + 5000 })
    clock.advance(5000)
    expect(engine.getState('low').status).toBe('active')
  })

  it('keeps HintState identity when unchanged', () => {
    const { engine } = setup()
    const before = engine.getSnapshot()
    const lowBefore = engine.getState('low')
    engine.register('high')
    const after = engine.getSnapshot()
    expect(after).not.toBe(before)
    expect(engine.getState('low')).toBe(lowBefore)
    engine.setContext({ plan: 'free' }) // no change
    expect(engine.getSnapshot()).toBe(after)
  })

  it('merges records pushed by storage subscriptions', () => {
    let push!: (r: Records) => void
    const base = memoryAdapter()
    const storage: HintStorage = { ...base, loadSync: base.loadSync, subscribe: (l) => ((push = l), () => {}) }
    const engine = createHintEngine({ hints, storage, context: { plan: 'free' }, dev: false, server: false })
    engine.register('low')
    expect(engine.getState('low').status).toBe('active')
    push({ low: { dismissedAt: 1 } })
    expect(engine.getState('low').status).toBe('dismissed')
  })
})

describe('loading', () => {
  const never: HintStorage = { load: () => new Promise(() => {}), write: async () => {} }

  it('suppresses everything on timeout by default', () => {
    const clock = createManualClock()
    const engine = createHintEngine({ hints, storage: never, clock, dev: false, server: false, loadTimeoutMs: 100 })
    const errors: unknown[] = []
    engine.on((e) => e.type === 'storage-error' && errors.push(e))
    engine.register('low')
    expect(engine.getState('low').status).toBe('pending')
    clock.advance(100)
    expect(engine.getState('low')).toMatchObject({ status: 'ineligible', reason: { code: 'load-failed' } })
    expect(errors.length).toBe(1)
  })

  it("proceeds empty with onLoadError: 'empty'", async () => {
    const storage: HintStorage = { load: async () => Promise.reject(new Error('boom')), write: async () => {} }
    const engine = createHintEngine({ hints, storage, dev: false, server: false, onLoadError: 'empty', context: { plan: 'free' } })
    await engine.ready
    engine.register('low')
    expect(engine.getState('low').status).toBe('active')
  })

  it('never loads on the server', async () => {
    const load = vi.fn(async () => ({}))
    const engine = createHintEngine({ hints, storage: { load, write: async () => {} }, server: true, dev: false })
    await engine.ready
    engine.register('low')
    expect(load).not.toHaveBeenCalled()
    expect(engine.getState('low').status).toBe('pending')
  })
})

describe('warnings', () => {
  it('createTestEngine throws warnings', () => {
    expect(() => createTestEngine({ hints: defineHints()({ forever: {} }) })).toThrow(/no-end-date/)
  })

  it('warns on unknown ids, duplicate anchors and unset context', () => {
    const warnings: string[] = []
    const { engine } = createTestEngine({
      hints: defineHints<{ role?: string }>()({
        a: { expiresAt: END, audience: (c) => c.role === 'admin' },
        b: { expiresAt: END },
      }),
      onWarning: (w) => warnings.push(w.code),
    })
    ;(engine.register as (id: string) => void)('nope')
    const div1 = document.createElement('div')
    const div2 = document.createElement('div')
    engine.register('b', div1)
    engine.register('b', div2)
    expect(warnings).toEqual(expect.arrayContaining(['unknown-hint', 'duplicate-anchor', 'context-not-set']))
  })

  it('warns when a manual-seen hint is never marked seen', () => {
    const warnings: string[] = []
    const { engine, clock } = setup({ onWarning: (w) => warnings.push(w.code) })
    engine.register('low', null, { autoSeen: false })
    clock.advance(5000)
    expect(warnings).toContain('never-seen')
  })
})

describe('devtools and overrides', () => {
  it('force, hide and sandbox never write', async () => {
    const { engine, storage } = setup({ seed: { low: { dismissedAt: 1 } } })
    engine.devtools.force('low')
    expect(engine.getState('low')).toMatchObject({ status: 'active', reason: { code: 'forced' } })
    engine.dismiss('low') // clears the override only
    expect(engine.getState('low').status).toBe('dismissed')

    engine.devtools.sandbox(true)
    expect(engine.getState('low').status).toBe('eligible')
    engine.register('low')
    engine.dismiss('low')
    expect(engine.getState('low').status).toBe('dismissed')
    await Promise.resolve()
    expect(storage.writes.length).toBe(0)
    engine.devtools.sandbox(false)
    expect(engine.getState('low').reason).toEqual({ code: 'dismissed', at: 1 })
  })

  it('time travel offsets the clock', () => {
    const { engine } = setup()
    engine.devtools.setTimeOffset(400 * DAY)
    expect(engine.getState('low').reason.code).toBe('expired')
  })

  it('explain returns definition, record and anchors', () => {
    const { engine } = setup({ seed: { low: { firstSeenAt: 3 } } })
    const el = document.createElement('button')
    engine.register('low', el)
    const ex = engine.devtools.explain('low')
    expect(ex.record).toEqual({ firstSeenAt: 3 })
    expect(ex.anchors).toEqual([el])
    expect(ex.definition.priority).toBe(1)
  })

  it('parses URL overrides', () => {
    expect(parseUrlOverrides('?hints=force:a,b&hints=fresh&hints=time:+3d')).toEqual({
      forced: ['a', 'b'],
      hidden: [],
      off: false,
      sandbox: true,
      timeOffsetMs: 3 * DAY,
    })
    expect(parseUrlOverrides('?hints=off').off).toBe(true)
  })
})

describe('setScope', () => {
  it('carries records into the new scope and reloads', async () => {
    const stores: Record<string, ReturnType<typeof memoryAdapter>> = { anon: memoryAdapter(), user: memoryAdapter({ seed: { high: { dismissedAt: 9 } } }) }
    let scope = 'anon'
    const storage: HintStorage = {
      load: () => stores[scope].load(),
      loadSync: () => stores[scope].loadSync!(),
      write: (e) => stores[scope].write(e),
      setScope: (s) => void (scope = s),
    }
    const engine = createHintEngine({ hints, storage, dev: false, server: false, context: { plan: 'free' } })
    engine.dismiss('low')
    await engine.setScope('user')
    expect(stores.user.records.low?.dismissedAt).toBeDefined()
    expect(engine.getState('high').status).toBe('dismissed')
  })
})
