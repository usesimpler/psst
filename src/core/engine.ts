import { mergeRecords, recordsToEvents, type HintEvent, type Records } from '../protocol/index.js'
import { localStorageAdapter } from './adapters.js'
import { normalizeDefinitions } from './define.js'
import { detectDev, isBrowser, realClock } from './env.js'
import { evaluateRules, makeState, upcomingTimes, warningDocsUrl, type BaseEvaluation } from './status.js'
import type {
  Clock,
  DevtoolsOverrides,
  EngineEvent,
  HintContext,
  HintDefinition,
  HintDevtools,
  HintEngine,
  HintReason,
  HintState,
  HintStorage,
  HintWarning,
  HintWarningCode,
  NormalizedDefinition,
  Policy,
  RegisterOptions,
  Snapshot,
  TimerHandle,
} from './types.js'

export type CreateHintEngineOptions<Id extends string, Ctx extends HintContext> = {
  hints: Record<Id, HintDefinition<Ctx, Id>>
  /** Default: `localStorageAdapter({ key: 'psst' })`, with a `default-storage` warning. */
  storage?: HintStorage
  context?: Ctx
  policy?: Partial<Policy>
  clock?: Partial<Clock>
  /** Default 5000. */
  loadTimeoutMs?: number
  /** Default 'suppress'. */
  onLoadError?: 'suppress' | 'empty'
  /** Default: detected from NODE_ENV / import.meta.env.DEV. */
  dev?: boolean
  /** Default: same as `dev`. */
  urlOverrides?: boolean
  /** Default: console.warn in dev. */
  onWarning?: (warning: HintWarning) => void
  /** Treat this as a server render: never load storage, nothing activates. Default: no `window`. */
  server?: boolean
}

export const DEFAULT_POLICY: Policy = {
  maxConcurrent: 1,
  maxPerSession: Infinity,
  cooldownMs: 0,
  unmountGraceMs: 500,
}

const MAX_TIMER_MS = 2_147_483_647
const EVENT_LOG_LIMIT = 200
let warnedDefaultStorageInProd = false

type AnchorEntry = {
  count: number
  elements: Map<Element, number>
  unmountedAt?: number
  /** Registrations that declared `autoSeen: false`. */
  manualSeen: number
  /** Registrations that came from a framework binding (enables DOM warnings). */
  fromBinding: number
}

type LoadState = 'loading' | 'loaded' | 'failed'

/** Parse `?hints=` directives (§18). Exported for tests. */
export function parseUrlOverrides(search: string): {
  forced: string[]
  hidden: string[]
  off: boolean
  sandbox: boolean
  timeOffsetMs: number
} {
  const out = { forced: [] as string[], hidden: [] as string[], off: false, sandbox: false, timeOffsetMs: 0 }
  const params = new URLSearchParams(search)
  const directives = params.getAll('hints').flatMap((v) => v.split(/[;|]/))
  for (const raw of directives) {
    const d = raw.trim()
    if (!d) continue
    if (d === 'off') out.off = true
    else if (d === 'fresh') out.sandbox = true
    else if (d.startsWith('force:')) out.forced.push(...d.slice(6).split(',').filter(Boolean))
    else if (d.startsWith('hide:')) out.hidden.push(...d.slice(5).split(',').filter(Boolean))
    else if (d.startsWith('time:')) {
      const ms = parseDuration(d.slice(5))
      if (ms !== undefined) out.timeOffsetMs += ms
    }
  }
  return out
}

/** Parse '+3d', '-2h', '1w' into ms. */
export function parseDuration(value: string): number | undefined {
  const m = /^([+-]?)(\d+(?:\.\d+)?)([hdw])$/.exec(value.trim())
  if (!m) return undefined
  const unit = { h: 3_600_000, d: 86_400_000, w: 604_800_000 }[m[3] as 'h' | 'd' | 'w']
  return (m[1] === '-' ? -1 : 1) * Number(m[2]) * unit
}

export function createHintEngine<Id extends string, Ctx extends HintContext = HintContext>(
  options: CreateHintEngineOptions<Id, Ctx>,
): HintEngine<Id, Ctx> {
  const dev = options.dev ?? detectDev()
  const server = options.server ?? !isBrowser()
  const clock: Clock = { ...realClock, ...options.clock }
  const policy: Policy = { ...DEFAULT_POLICY, ...options.policy }
  const loadTimeoutMs = options.loadTimeoutMs ?? 5000
  const onLoadError = options.onLoadError ?? 'suppress'
  const defs = normalizeDefinitions<Ctx, Id>(options.hints)
  const defById = new Map<string, NormalizedDefinition<Ctx, Id>>(defs.map((d) => [d.id, d]))
  const ids = defs.map((d) => d.id)

  // --- warnings ------------------------------------------------------------
  const warnings: HintWarning[] = []
  const warned = new Set<string>()
  const onWarning =
    options.onWarning ??
    ((w: HintWarning) => {
      console.warn(`[psst] ${w.message}\n  → ${w.docsUrl}`)
    })
  function warn(code: HintWarningCode, message: string, hint?: string) {
    if (!dev) return
    const key = `${code}:${hint ?? ''}`
    if (warned.has(key)) return
    warned.add(key)
    const w: HintWarning = { code, hint, message, docsUrl: warningDocsUrl(code) }
    warnings.push(w)
    notifyDevtools()
    onWarning(w)
  }

  // --- state ---------------------------------------------------------------
  let storage = options.storage
  let usingDefaultStorage = false
  if (!storage) {
    storage = localStorageAdapter({ key: 'psst' })
    usingDefaultStorage = true
  }
  const store: HintStorage = storage

  let storedRecords: Records = Object.create(null)
  let sandboxRecords: Records = Object.create(null)
  let loadState: LoadState = 'loading'
  let ctx: Ctx = { ...(options.context ?? ({} as Ctx)) }
  const anchors = new Map<Id, AnchorEntry>()
  const active = new Set<Id>()
  const activatedThisSession = new Set<Id>()
  let lastResolutionAt: number | undefined
  const forced = new Set<Id>()
  const hidden = new Set<Id>()
  let off = false
  let sandbox = false
  let timeOffsetMs = 0
  let destroyed = false

  const listeners = new Set<() => void>()
  const eventListeners = new Set<(e: EngineEvent) => void>()
  const devtoolsListeners = new Set<() => void>()
  const eventLog: { at: number; event: EngineEvent }[] = []

  const unknownStates = new Map<string, HintState<Id>>()
  let snapshot: Snapshot<Id> = {
    ready: false,
    hints: Object.fromEntries(
      ids.map((id) => [id, makeState(id, 'pending', { code: 'loading' }, undefined)]),
    ) as Record<Id, HintState<Id>>,
  }

  let timer: TimerHandle | undefined
  const devTimers = new Set<TimerHandle>()

  const now = () => clock.now() + timeOffsetMs
  const records = () => (sandbox ? sandboxRecords : storedRecords)
  const localOnly = () => sandbox || timeOffsetMs !== 0

  // --- dev checks at creation ---------------------------------------------
  if (dev) {
    const wall = Date.now()
    for (const d of defs) {
      if (d.expiresAt === undefined && d.retireAfterMs === undefined && !d.permanent) {
        warn(
          'no-end-date',
          `Hint "${d.id}" has no expiresAt or retireAfterMs and isn't marked permanent, so it will never be cleaned up.`,
          d.id,
        )
      }
      if (d.expiresAt !== undefined && wall - d.expiresAt > 30 * 86_400_000) {
        const days = Math.floor((wall - d.expiresAt) / 86_400_000)
        warn('expired-in-code', `Hint "${d.id}" expired ${days} days ago and can be deleted.`, d.id)
      }
    }
  }
  if (usingDefaultStorage) {
    const message =
      'No storage configured: hint state is kept in localStorage, so dismissals will not follow users across devices. Pass `storage: httpAdapter(...)` for production.'
    if (dev) warn('default-storage', message)
    else if (!server && !warnedDefaultStorageInProd) {
      warnedDefaultStorageInProd = true
      console.warn(`[psst] ${message}\n  → ${warningDocsUrl('default-storage')}`)
    }
  }

  // --- URL overrides ------------------------------------------------------
  if ((options.urlOverrides ?? dev) && !server && typeof location !== 'undefined') {
    const o = parseUrlOverrides(location.search)
    for (const id of o.forced) if (defById.has(id)) forced.add(id as Id)
    for (const id of o.hidden) if (defById.has(id)) hidden.add(id as Id)
    off = o.off
    sandbox = o.sandbox
    timeOffsetMs = o.timeOffsetMs
  }

  // --- helpers -------------------------------------------------------------
  function checkKnown(id: string, where: string): id is Id {
    if (defById.has(id)) return true
    warn('unknown-hint', `${where} was called with unknown hint id "${id}".`, id)
    return false
  }

  function emit(event: EngineEvent) {
    eventLog.push({ at: now(), event })
    if (eventLog.length > EVENT_LOG_LIMIT) eventLog.shift()
    for (const l of [...eventListeners]) {
      try {
        l(event)
      } catch (e) {
        console.error('[psst] event listener threw', e)
      }
    }
    notifyDevtools()
  }

  function notifyDevtools() {
    for (const l of [...devtoolsListeners]) l()
  }

  const contextReadsWarned = new Set<string>()
  function runAudience(def: NormalizedDefinition<Ctx, Id>, c: Ctx): boolean {
    if (!def.audience) return true
    if (!dev) return def.audience(c)
    const proxy = new Proxy(c as object, {
      get(target, key, receiver) {
        if (typeof key === 'string' && !(key in target) && !contextReadsWarned.has(`${def.id}:${key}`)) {
          contextReadsWarned.add(`${def.id}:${key}`)
          warn(
            'context-not-set',
            `The audience rule for "${def.id}" reads context.${key}, which was never set. Pass it via \`context\` or setContext().`,
            def.id,
          )
        }
        return Reflect.get(target, key, receiver)
      },
    }) as Ctx
    return def.audience(proxy)
  }

  // --- recomputation ------------------------------------------------------
  let computing = false
  let dirty = false
  let pendingActivations: Id[] = []

  function recompute() {
    if (destroyed) return
    if (computing) {
      dirty = true
      return
    }
    computing = true
    try {
      do {
        dirty = false
        computeOnce()
      } while (dirty)
    } finally {
      computing = false
    }
  }

  function computeOnce() {
    const t = now()
    const recs = records()
    const base = new Map<Id, BaseEvaluation<Id>>()
    let nextWake = Infinity
    const wakeAt = (time: number) => {
      if (time > t && time < nextWake) nextWake = time
    }

    for (const def of defs) {
      let ev: BaseEvaluation<Id>
      if (loadState === 'loading' || server) ev = { status: 'pending', reason: { code: 'loading' } }
      else if (loadState === 'failed') ev = { status: 'ineligible', reason: { code: 'load-failed' } }
      else {
        ev = evaluateRules(def, recs, ctx, t, runAudience)
        for (const time of upcomingTimes(def, recs[def.id], t)) wakeAt(time)
      }
      base.set(def.id, ev)
    }

    const overridden = (id: Id) => off || hidden.has(id) || forced.has(id)
    const entryOf = (id: Id) => anchors.get(id)
    const mounted = (id: Id) => (entryOf(id)?.count ?? 0) > 0
    const inGrace = (id: Id) => {
      const e = entryOf(id)
      if (!e || e.count > 0 || e.unmountedAt === undefined) return false
      return t - e.unmountedAt < policy.unmountGraceMs
    }

    // 1. Stickiness: keep what's showing.
    for (const id of [...active]) {
      const keep = base.get(id)!.status === 'eligible' && !overridden(id) && (mounted(id) || inGrace(id))
      if (!keep) active.delete(id)
      else if (!mounted(id)) wakeAt(entryOf(id)!.unmountedAt! + policy.unmountGraceMs)
    }

    // 2. Fill open slots by priority.
    const queued = new Map<Id, HintReason<Id>>()
    const candidates = defs
      .filter((d) => base.get(d.id)!.status === 'eligible' && mounted(d.id) && !active.has(d.id) && !overridden(d.id))
      .sort((a, b) => b.priority - a.priority || a.index - b.index)
    for (const c of candidates) {
      if (active.size >= policy.maxConcurrent) {
        queued.set(c.id, { code: 'slot-taken', by: [...active] })
      } else if (!activatedThisSession.has(c.id) && activatedThisSession.size >= policy.maxPerSession) {
        queued.set(c.id, { code: 'session-limit', limit: policy.maxPerSession })
      } else if (lastResolutionAt !== undefined && t < lastResolutionAt + policy.cooldownMs) {
        const until = lastResolutionAt + policy.cooldownMs
        queued.set(c.id, { code: 'cooldown', until })
        wakeAt(until)
      } else {
        active.add(c.id)
        activatedThisSession.add(c.id)
        pendingActivations.push(c.id)
      }
    }

    // 3. Build states.
    const prev = snapshot.hints
    const nextHints = {} as Record<Id, HintState<Id>>
    let changed = snapshot.ready !== (loadState !== 'loading')
    for (const def of defs) {
      const id = def.id
      const b = base.get(id)!
      let state: HintState<Id>
      if (forced.has(id) && !server) state = makeState(id, 'active', { code: 'forced' }, prev[id])
      else if ((off || hidden.has(id)) && !server) state = makeState(id, 'ineligible', { code: 'forced' }, prev[id])
      else if (active.has(id)) state = makeState(id, 'active', { code: 'showing' }, prev[id])
      else if (queued.has(id)) state = makeState(id, 'queued', queued.get(id)!, prev[id])
      else if (b.status === 'eligible') state = makeState(id, 'eligible', { code: 'no-anchor' }, prev[id])
      else state = makeState(id, b.status, b.reason, prev[id])
      if (state !== prev[id]) changed = true
      nextHints[id] = state
    }

    schedule(nextWake)

    if (changed) {
      snapshot = { ready: loadState !== 'loading', hints: nextHints }
      for (const l of [...listeners]) l()
    }

    const activations = pendingActivations
    pendingActivations = []
    for (const id of activations) {
      emit({ hint: id, type: 'activated', at: t })
      if (dev) startActivationChecks(id)
    }
  }

  function schedule(at: number) {
    if (timer !== undefined) {
      clock.clearTimeout(timer)
      timer = undefined
    }
    if (!Number.isFinite(at) || destroyed) return
    const delay = Math.min(MAX_TIMER_MS, Math.max(0, at - now()))
    timer = clock.setTimeout(() => {
      timer = undefined
      recompute()
    }, delay)
  }

  // --- development checks on activation ------------------------------------
  function devTimer(ms: number, fn: () => void) {
    const h = clock.setTimeout(() => {
      devTimers.delete(h)
      if (!destroyed) fn()
    }, ms)
    devTimers.add(h)
  }

  function startActivationChecks(id: Id) {
    const entry = anchors.get(id)
    if (!entry) return
    if (entry.manualSeen > 0) {
      devTimer(5000, () => {
        if (active.has(id) && records()[id]?.firstSeenAt === undefined) {
          warn(
            'never-seen',
            `Hint "${id}" has been active for 5s with autoSeen: false, but markSeen() was never called.`,
            id,
          )
        }
      })
    }
    if (entry.fromBinding > 0 && typeof document !== 'undefined') {
      devTimer(1000, () => {
        if (!active.has(id)) return
        const selector = `[data-hint="${typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(id) : id}"]`
        if (!document.querySelector(selector)) {
          warn(
            'active-without-render',
            `Hint "${id}" is active but no element with data-hint="${id}" is in the document. Does the UI check isActive (and use anchorProps())?`,
            id,
          )
        }
      })
      const elements = [...entry.elements.keys()]
      if (elements.length && typeof IntersectionObserver !== 'undefined') {
        let seen = false
        const io = new IntersectionObserver((entries) => {
          if (entries.some((e) => e.isIntersecting)) {
            seen = true
            io.disconnect()
          }
        })
        for (const el of elements) io.observe(el)
        devTimer(10_000, () => {
          io.disconnect()
          if (active.has(id) && !seen) {
            warn(
              'anchor-not-visible',
              `Hint "${id}" has been active for 10s but its anchor has never been in the viewport. Is it below the fold or inside a closed container?`,
              id,
            )
          }
        })
      }
    }
  }

  // --- writes --------------------------------------------------------------
  function apply(event: HintEvent) {
    const partial = Object.create(null) as Records
    const t = event.type
    partial[event.hint] =
      t === 'seen'
        ? { firstSeenAt: event.at }
        : t === 'dismissed'
          ? { dismissedAt: event.at }
          : t === 'engaged'
            ? { engagedAt: event.at }
            : { snoozedUntil: event.until }
    if (sandbox) sandboxRecords = mergeRecords(sandboxRecords, partial)
    else storedRecords = mergeRecords(storedRecords, partial)
    recompute()
    emit(event)
    if (!localOnly()) {
      store.write([event]).catch((error: unknown) => {
        emit({ type: 'storage-error', error, issues: (error as { issues?: [] })?.issues })
      })
    }
  }

  // --- loading -------------------------------------------------------------
  let resolveReady!: () => void
  const ready = new Promise<void>((r) => (resolveReady = r))
  let unsubscribeStorage: (() => void) | undefined

  function finishLoad(loaded: Records | null, error?: unknown) {
    if (loadState !== 'loading' || destroyed) return
    if (loaded) {
      storedRecords = mergeRecords(loaded, storedRecords) // keep actions taken while loading
      loadState = 'loaded'
    } else {
      loadState = onLoadError === 'empty' ? 'loaded' : 'failed'
      emit({ type: 'storage-error', error, issues: (error as { issues?: [] })?.issues })
    }
    recompute()
    resolveReady()
  }

  if (server) {
    resolveReady()
  } else {
    if (store.subscribe) {
      unsubscribeStorage = store.subscribe((incoming) => {
        storedRecords = mergeRecords(storedRecords, incoming)
        recompute()
      })
    }
    const sync = store.loadSync?.()
    if (sync) finishLoad(sync)
    else {
      const timeout = clock.setTimeout(
        () => finishLoad(null, new Error(`[psst] storage did not load within ${loadTimeoutMs}ms`)),
        loadTimeoutMs,
      )
      let promise: Promise<Records>
      try {
        promise = store.load()
      } catch (e) {
        promise = Promise.reject(e)
      }
      promise.then(
        (r) => {
          clock.clearTimeout(timeout)
          finishLoad(r)
        },
        (e) => {
          clock.clearTimeout(timeout)
          finishLoad(null, e)
        },
      )
    }
  }

  // --- devtools API --------------------------------------------------------
  function explain(id: Id) {
    return {
      state: engine.getState(id),
      definition: (options.hints as Record<string, HintDefinition>)[id],
      record: { ...records()[id] },
      anchors: [...(anchors.get(id)?.elements.keys() ?? [])],
    }
  }
  const overridesChanged = () => {
    recompute()
    notifyDevtools()
  }
  const devtools: HintDevtools<Id> = dev
    ? {
        enabled: true,
        force(id) {
          if (!checkKnown(id, 'devtools.force')) return
          hidden.delete(id)
          forced.add(id)
          overridesChanged()
        },
        hide(id) {
          if (!checkKnown(id, 'devtools.hide')) return
          forced.delete(id)
          hidden.add(id)
          overridesChanged()
        },
        unforce(id) {
          if (id === undefined) {
            forced.clear()
            hidden.clear()
          } else {
            forced.delete(id)
            hidden.delete(id)
          }
          overridesChanged()
        },
        suppressAll(enabled) {
          off = enabled
          overridesChanged()
        },
        sandbox(enabled) {
          if (enabled && !sandbox) sandboxRecords = Object.create(null)
          sandbox = enabled
          active.clear()
          overridesChanged()
        },
        setTimeOffset(ms) {
          timeOffsetMs = ms
          overridesChanged()
        },
        getOverrides: (): DevtoolsOverrides<Id> => ({
          forced: [...forced],
          hidden: [...hidden],
          off,
          sandbox,
          timeOffsetMs,
        }),
        explain,
        warnings: () => [...warnings],
        events: () => [...eventLog],
        subscribe(l) {
          devtoolsListeners.add(l)
          return () => devtoolsListeners.delete(l)
        },
      }
    : {
        enabled: false,
        force() {},
        hide() {},
        unforce() {},
        suppressAll() {},
        sandbox() {},
        setTimeOffset() {},
        getOverrides: () => ({ forced: [], hidden: [], off: false, sandbox: false, timeOffsetMs: 0 }),
        explain,
        warnings: () => [],
        events: () => [],
        subscribe: () => () => {},
      }

  // --- public API ------------------------------------------------------------
  const engine: HintEngine<Id, Ctx> = {
    ready,
    dev,
    policy,
    definitions: defs,
    devtools,

    destroy() {
      destroyed = true
      if (timer !== undefined) clock.clearTimeout(timer)
      for (const h of devTimers) clock.clearTimeout(h)
      devTimers.clear()
      unsubscribeStorage?.()
      listeners.clear()
      eventListeners.clear()
      devtoolsListeners.clear()
      resolveReady()
    },

    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    getSnapshot: () => snapshot,
    getState(id) {
      const s = snapshot.hints[id]
      if (s) return s
      checkKnown(id, 'getState')
      let u = unknownStates.get(id)
      if (!u) {
        u = { id, status: 'ineligible', isActive: false, reason: { code: 'not-in-audience' }, message: `Unknown hint "${id}".` }
        unknownStates.set(id, u)
      }
      return u
    },

    markSeen(id) {
      if (!checkKnown(id, 'markSeen')) return
      if (forced.has(id) && !snapshotIsEligible(id)) return // never write for a forced-only showing
      if (records()[id]?.firstSeenAt !== undefined) return
      apply({ hint: id, type: 'seen', at: now() })
    },
    dismiss(id) {
      if (!checkKnown(id, 'dismiss')) return
      if (forced.has(id)) {
        // Dismissing a force-shown hint only clears the override; it never writes.
        forced.delete(id)
        overridesChanged()
        return
      }
      if (records()[id]?.dismissedAt !== undefined) return
      if (active.has(id)) lastResolutionAt = now()
      apply({ hint: id, type: 'dismissed', at: now() })
    },
    engage(id) {
      if (!checkKnown(id, 'engage')) return
      if (forced.delete(id)) notifyDevtools()
      if (records()[id]?.engagedAt !== undefined) {
        recompute()
        return
      }
      if (active.has(id)) lastResolutionAt = now()
      apply({ hint: id, type: 'engaged', at: now() })
    },
    snooze(id, durationMs) {
      if (!checkKnown(id, 'snooze')) return
      if (forced.has(id)) {
        forced.delete(id)
        overridesChanged()
        return
      }
      const t = now()
      apply({ hint: id, type: 'snoozed', at: t, until: t + Math.max(0, durationMs) })
    },

    setContext(update) {
      let changed = false
      for (const k of Object.keys(update) as (keyof Ctx)[]) {
        if (!Object.is(ctx[k], update[k])) changed = true
      }
      if (!changed) return
      ctx = { ...ctx, ...update }
      recompute()
    },

    async setScope(scope) {
      if (!store.setScope) throw new Error('[psst] this storage adapter does not support setScope')
      const carried = recordsToEvents(storedRecords, now())
      await store.setScope(scope)
      if (carried.length) await store.write(carried)
      const loaded = await store.load()
      storedRecords = mergeRecords(loaded, storedRecords)
      recompute()
    },

    on(listener) {
      eventListeners.add(listener)
      return () => {
        eventListeners.delete(listener)
      }
    },

    register(id, element, opts?: RegisterOptions) {
      if (!checkKnown(id, 'register')) return () => {}
      let entry = anchors.get(id)
      if (!entry) {
        entry = { count: 0, elements: new Map(), manualSeen: 0, fromBinding: 0 }
        anchors.set(id, entry)
      }
      const e = entry
      e.count++
      e.unmountedAt = undefined
      if (opts) e.fromBinding++
      if (opts?.autoSeen === false) e.manualSeen++
      if (element) {
        e.elements.set(element, (e.elements.get(element) ?? 0) + 1)
        if (e.elements.size > 1) {
          warn(
            'duplicate-anchor',
            `Hint "${id}" has ${e.elements.size} anchor elements mounted at once, so it may render twice.`,
            id,
          )
        }
      }
      recompute()
      let done = false
      return () => {
        if (done) return
        done = true
        e.count--
        if (opts) e.fromBinding--
        if (opts?.autoSeen === false) e.manualSeen--
        if (element) {
          const n = (e.elements.get(element) ?? 1) - 1
          if (n <= 0) e.elements.delete(element)
          else e.elements.set(element, n)
        }
        if (e.count === 0) e.unmountedAt = now()
        recompute()
      }
    },
  }

  function snapshotIsEligible(id: Id) {
    return active.has(id)
  }

  recompute()
  return engine
}
