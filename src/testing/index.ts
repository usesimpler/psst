import { memoryAdapter, type MemoryAdapter } from '../core/adapters.js'
import { parseDate } from '../core/define.js'
import { createHintEngine } from '../core/engine.js'
import type {
  Clock,
  DateInput,
  HintContext,
  HintDefinition,
  HintEngine,
  HintStorage,
  HintWarning,
  Policy,
  Records,
  TimerHandle,
} from '../core/types.js'

// ---------------------------------------------------------------------------
// Manual clock
// ---------------------------------------------------------------------------

export type ManualClock = Clock & {
  /** Move time forward, running due timers in order. */
  advance(ms: number): void
  /** Jump to an absolute time, running due timers in order. */
  set(time: DateInput): void
  /** Number of pending timers. */
  readonly pending: number
}

export function createManualClock(start: DateInput = Date.UTC(2030, 0, 1)): ManualClock {
  let time = parseDate(start, 'createManualClock start')
  let seq = 0
  const timers = new Map<number, { at: number; seq: number; fn: () => void }>()

  function runUntil(target: number) {
    for (;;) {
      let next: [number, { at: number; seq: number; fn: () => void }] | undefined
      for (const entry of timers) {
        if (entry[1].at > target) continue
        if (!next || entry[1].at < next[1].at || (entry[1].at === next[1].at && entry[1].seq < next[1].seq)) next = entry
      }
      if (!next) break
      timers.delete(next[0])
      time = Math.max(time, next[1].at)
      next[1].fn()
    }
    time = Math.max(time, target)
  }

  return {
    now: () => time,
    setTimeout(fn, ms) {
      const id = ++seq
      timers.set(id, { at: time + Math.max(0, ms), seq: id, fn })
      return id
    },
    clearTimeout(handle: TimerHandle) {
      timers.delete(handle as number)
    },
    advance(ms) {
      runUntil(time + ms)
    },
    set(t) {
      const target = parseDate(t, 'clock.set')
      if (target < time) {
        time = target
        return
      }
      runUntil(target)
    },
    get pending() {
      return timers.size
    },
  }
}

// ---------------------------------------------------------------------------
// Test engine
// ---------------------------------------------------------------------------

export type CreateTestEngineOptions<Id extends string, Ctx extends HintContext> = {
  hints: Record<Id, HintDefinition<Ctx, Id>>
  /** Initial stored state. */
  seed?: Records
  /** Starting time. Default 2030-01-01T00:00:00Z. */
  now?: DateInput
  context?: Ctx
  policy?: Partial<Policy>
  /** Default: throw warnings as errors, so tests fail on mistakes. */
  onWarning?: (warning: HintWarning) => void
}

export class HintWarningError extends Error {
  constructor(readonly warning: HintWarning) {
    super(`[psst ${warning.code}] ${warning.message}`)
    this.name = 'HintWarningError'
  }
}

/**
 * One-line test setup: memory storage, manual clock, already hydrated,
 * development warnings thrown as errors.
 */
export function createTestEngine<Id extends string, Ctx extends HintContext = HintContext>(
  options: CreateTestEngineOptions<Id, Ctx>,
): { engine: HintEngine<Id, Ctx>; clock: ManualClock; storage: MemoryAdapter } {
  const clock = createManualClock(options.now ?? Date.UTC(2030, 0, 1))
  const storage = memoryAdapter({ seed: options.seed })
  const engine = createHintEngine<Id, Ctx>({
    hints: options.hints,
    storage,
    clock,
    context: options.context,
    policy: options.policy,
    dev: true,
    server: false,
    urlOverrides: false,
    onWarning:
      options.onWarning ??
      ((w) => {
        throw new HintWarningError(w)
      }),
  })
  return { engine, clock, storage }
}

// ---------------------------------------------------------------------------
// Adapter conformance
// ---------------------------------------------------------------------------

type TestFns = {
  describe: (name: string, fn: () => void) => void
  it: (name: string, fn: () => Promise<void> | void) => void
}

function assertEqual(actual: unknown, expected: unknown, message: string) {
  const a = JSON.stringify(actual)
  const e = JSON.stringify(expected)
  if (a !== e) throw new Error(`${message}\n  expected: ${e}\n  received: ${a}`)
}

/** Each conformance check, runnable without a test framework. */
export const adapterConformanceChecks: { name: string; run: (make: () => HintStorage) => Promise<void> }[] = [
  {
    name: 'loads empty records from a fresh store',
    async run(make) {
      const a = make()
      const r = await a.load()
      assertEqual(Object.keys(r).length, 0, 'fresh store should be empty')
    },
  },
  {
    name: 'persists each event type',
    async run(make) {
      const a = make()
      await a.write([
        { hint: 'a', type: 'seen', at: 100 },
        { hint: 'a', type: 'dismissed', at: 200 },
        { hint: 'b', type: 'engaged', at: 300 },
        { hint: 'c', type: 'snoozed', at: 400, until: 5000 },
      ])
      const r = await a.load()
      assertEqual({ ...r.a }, { firstSeenAt: 100, dismissedAt: 200 }, 'record a')
      assertEqual({ ...r.b }, { engagedAt: 300 }, 'record b')
      assertEqual({ ...r.c }, { snoozedUntil: 5000 }, 'record c')
    },
  },
  {
    name: 'firstSeenAt merges with min',
    async run(make) {
      const a = make()
      await a.write([{ hint: 'x', type: 'seen', at: 500 }])
      await a.write([{ hint: 'x', type: 'seen', at: 300 }])
      await a.write([{ hint: 'x', type: 'seen', at: 900 }])
      assertEqual((await a.load()).x?.firstSeenAt, 300, 'firstSeenAt should be the minimum')
    },
  },
  ...(['dismissed', 'engaged'] as const).map((type) => ({
    name: `${type}At merges with max`,
    async run(make: () => HintStorage) {
      const a = make()
      await a.write([{ hint: 'x', type, at: 500 }])
      await a.write([{ hint: 'x', type, at: 900 }])
      await a.write([{ hint: 'x', type, at: 300 }])
      assertEqual((await a.load()).x?.[`${type}At`], 900, `${type}At should be the maximum`)
    },
  })),
  {
    name: 'snoozedUntil merges with max',
    async run(make) {
      const a = make()
      await a.write([{ hint: 'x', type: 'snoozed', at: 1, until: 5000 }])
      await a.write([{ hint: 'x', type: 'snoozed', at: 2, until: 3000 }])
      assertEqual((await a.load()).x?.snoozedUntil, 5000, 'snoozedUntil should be the maximum')
    },
  },
  {
    name: 'out-of-order events in one batch merge correctly',
    async run(make) {
      const a = make()
      await a.write([
        { hint: 'x', type: 'dismissed', at: 900 },
        { hint: 'x', type: 'seen', at: 800 },
        { hint: 'x', type: 'dismissed', at: 100 },
        { hint: 'x', type: 'seen', at: 200 },
      ])
      assertEqual({ ...(await a.load()).x }, { firstSeenAt: 200, dismissedAt: 900 }, 'merged record')
    },
  },
  {
    name: 'retried writes are idempotent',
    async run(make) {
      const a = make()
      const batch = [
        { hint: 'x', type: 'seen' as const, at: 100 },
        { hint: 'x', type: 'dismissed' as const, at: 200 },
      ]
      await a.write(batch)
      await a.write(batch)
      await a.write(batch)
      assertEqual({ ...(await a.load()).x }, { firstSeenAt: 100, dismissedAt: 200 }, 'record after retries')
    },
  },
  {
    name: 'a late write never un-resolves a hint',
    async run(make) {
      const a = make()
      await a.write([{ hint: 'x', type: 'dismissed', at: 200 }])
      await a.write([{ hint: 'x', type: 'seen', at: 50 }])
      const r = (await a.load()).x
      assertEqual(r?.dismissedAt, 200, 'dismissedAt kept')
    },
  },
]

/**
 * Register conformance tests for a storage adapter. `makeAdapter` must
 * return an adapter over a fresh, empty store each time.
 *
 * Uses global `describe`/`it` (Vitest with globals, Jest, Mocha) unless you
 * pass them explicitly.
 */
export function runAdapterConformance(name: string, makeAdapter: () => HintStorage, fns?: TestFns): void {
  const g = globalThis as Partial<TestFns>
  const describe = fns?.describe ?? g.describe
  const it = fns?.it ?? g.it
  if (!describe || !it) {
    throw new Error(
      '[psst] runAdapterConformance needs describe/it. Enable test globals or pass them: runAdapterConformance(name, make, { describe, it })',
    )
  }
  describe(`${name} conforms to HintStorage`, () => {
    for (const check of adapterConformanceChecks) it(check.name, () => check.run(makeAdapter))
  })
}
