import type { HintEvent, HintRecord, Issue, Records } from '../protocol/index.js'

export type { HintEvent, HintRecord, Issue, Records }
export type { HintEventType } from '../protocol/index.js'

/** Epoch ms, ISO 8601 string, or Date. */
export type DateInput = number | string | Date

export type HintContext = Record<string, unknown>

export type HintDefinition<Ctx = any, Id extends string = string> = {
  /** What the hint announces; shown in devtools and audit. */
  description?: string
  /** Team or person to ask; shown in devtools and audit. */
  owner?: string
  /** Higher wins in arbitration. Default 0. */
  priority?: number
  /** Hint is ineligible before this. */
  releasedAt?: DateInput
  /** Hint is ineligible from this time on. */
  expiresAt?: DateInput
  audience?: (ctx: Ctx) => boolean
  /** Other hint ids in the same definitions; must be resolved first. */
  requires?: Id[]
  /** Passive hints: retire this long after first seen. */
  retireAfterMs?: number
  /** Opts out of the `no-end-date` warning. */
  permanent?: true
}

/** A definition after `defineHints` has parsed its dates. */
export type NormalizedDefinition<Ctx = any, Id extends string = string> = Omit<
  HintDefinition<Ctx, Id>,
  'releasedAt' | 'expiresAt'
> & {
  id: Id
  index: number
  priority: number
  requires: Id[]
  releasedAt?: number
  expiresAt?: number
}

export type HintStatus =
  | 'pending'
  | 'dismissed'
  | 'engaged'
  | 'ineligible'
  | 'snoozed'
  | 'retired'
  | 'eligible'
  | 'queued'
  | 'active'

export type HintReason<Id extends string = string> =
  | { code: 'loading' }
  | { code: 'load-failed' }
  | { code: 'engaged'; at: number }
  | { code: 'dismissed'; at: number }
  | { code: 'not-released'; releasedAt: number }
  | { code: 'expired'; expiresAt: number }
  | { code: 'not-in-audience' }
  | { code: 'prerequisite'; hint: Id }
  | { code: 'snoozed'; until: number }
  | { code: 'retired'; at: number }
  | { code: 'no-anchor' }
  | { code: 'slot-taken'; by: Id[] }
  | { code: 'session-limit'; limit: number }
  | { code: 'cooldown'; until: number }
  | { code: 'forced' }
  | { code: 'showing' }

export type HintReasonCode = HintReason['code']

export type HintState<Id extends string = string> = {
  id: Id
  status: HintStatus
  isActive: boolean
  /** Typed and stable: safe to branch on. */
  reason: HintReason<Id>
  /** Human-readable; wording may change between releases. */
  message: string
}

export type Snapshot<Id extends string = string> = {
  ready: boolean
  hints: Record<Id, HintState<Id>>
}

export type EngineEvent =
  | HintEvent
  | { hint: string; type: 'activated'; at: number }
  | { type: 'storage-error'; error: unknown; issues?: Issue[] }

export type Policy = {
  /** Default 1. */
  maxConcurrent: number
  /** Distinct hints activated per session. Default Infinity. */
  maxPerSession: number
  /** Gap after a hint resolves before another activates. Default 0. */
  cooldownMs: number
  /** Keep an active hint through brief unmounts. Default 500. */
  unmountGraceMs: number
}

export type TimerHandle = unknown

export type Clock = {
  now(): number
  setTimeout(fn: () => void, ms: number): TimerHandle
  clearTimeout(handle: TimerHandle): void
}

export interface HintStorage {
  load(): Promise<Records>
  write(events: HintEvent[]): Promise<void>
  subscribe?(listener: (records: Records) => void): () => void
  /**
   * Optional: return records synchronously when they are already available
   * (bootstrap payload, localStorage, memory), so hints hydrate on first render.
   * Return undefined to fall back to `load()`.
   */
  loadSync?(): Records | undefined
  /** Optional (§16): switch to a new scope. The engine merges current records into it. */
  setScope?(scope: string): void | Promise<void>
}

export type HintWarningCode =
  | 'no-end-date'
  | 'default-storage'
  | 'unknown-hint'
  | 'duplicate-anchor'
  | 'never-seen'
  | 'anchor-not-visible'
  | 'active-without-render'
  | 'context-not-set'
  | 'expired-in-code'

export type HintWarning = { code: HintWarningCode | (string & {}); hint?: string; message: string; docsUrl: string }

export type RegisterOptions = {
  /** Informs development warnings (`never-seen`). Set by framework bindings. */
  autoSeen?: boolean | 'visible'
}

export interface HintDevtools<Id extends string = string> {
  readonly enabled: boolean
  force(id: Id): void
  /** Force-hide a hint for this session. */
  hide(id: Id): void
  /** Clear a force/hide override for one hint, or all. */
  unforce(id?: Id): void
  /** Suppress (true) or restore (false) every hint, like `?hints=off`. */
  suppressAll(enabled: boolean): void
  sandbox(enabled: boolean): void
  setTimeOffset(ms: number): void
  getOverrides(): DevtoolsOverrides<Id>
  explain(id: Id): {
    state: HintState<Id>
    definition: HintDefinition
    record: HintRecord
    anchors: Element[]
  }
  /** Development warnings emitted so far. */
  warnings(): HintWarning[]
  /** Engine events seen since creation (most recent last, capped). */
  events(): { at: number; event: EngineEvent }[]
  /** Notified when overrides, warnings or the event log change. */
  subscribe(listener: () => void): () => void
}

export type DevtoolsOverrides<Id extends string = string> = {
  forced: Id[]
  hidden: Id[]
  off: boolean
  sandbox: boolean
  timeOffsetMs: number
}

export interface HintEngine<Id extends string = string, Ctx extends HintContext = HintContext> {
  readonly ready: Promise<void>
  destroy(): void

  subscribe(listener: () => void): () => void
  getSnapshot(): Snapshot<Id>
  getState(id: Id): HintState<Id>

  markSeen(id: Id): void
  dismiss(id: Id): void
  engage(id: Id): void
  snooze(id: Id, durationMs: number): void

  setContext(update: Partial<Ctx>): void
  /** §16: merge current records into a new scope and reload. Requires adapter support. */
  setScope(scope: string): Promise<void>

  on(listener: (event: EngineEvent) => void): () => void

  register(id: Id, element?: Element | null, options?: RegisterOptions): () => void

  readonly devtools: HintDevtools<Id>
  /** The parsed definitions, in definition order. */
  readonly definitions: ReadonlyArray<NormalizedDefinition<Ctx, Id>>
  readonly policy: Readonly<Policy>
  readonly dev: boolean
}
