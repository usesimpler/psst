import type { HintRecord, HintReason, HintState, HintStatus, NormalizedDefinition, Records } from './types.js'

/** Docs are markdown in the repo (no docs site). */
export const DOCS_BASE = 'https://github.com/usesimpler/psst/blob/main/docs'
export const reasonDocsUrl = (code: string) => `${DOCS_BASE}/reasons/${code}.md`
export const warningDocsUrl = (code: string) => `${DOCS_BASE}/warnings/${code}.md`

const fmt = (ms: number) => new Date(ms).toISOString()

/** Human-readable message for a reason. Wording is not API. */
export function reasonMessage(reason: HintReason, status: HintStatus): string {
  switch (reason.code) {
    case 'loading':
      return 'Waiting for stored hint state to load.'
    case 'load-failed':
      return 'Stored hint state failed to load, so hints are suppressed for this session.'
    case 'engaged':
      return `The user used this feature at ${fmt(reason.at)}.`
    case 'dismissed':
      return `The user dismissed this hint at ${fmt(reason.at)}.`
    case 'not-released':
      return `Not released until ${fmt(reason.releasedAt)}.`
    case 'expired':
      return `Expired at ${fmt(reason.expiresAt)}.`
    case 'not-in-audience':
      return 'The audience rule returned false for the current context.'
    case 'prerequisite':
      return `Waiting for prerequisite hint "${reason.hint}" to be dismissed or engaged.`
    case 'snoozed':
      return `Snoozed until ${fmt(reason.until)}.`
    case 'retired':
      return `Retired at ${fmt(reason.at)} (retireAfterMs elapsed since first seen).`
    case 'no-anchor':
      return 'Eligible, but no anchor for this hint is mounted.'
    case 'slot-taken':
      return `Waiting for a free slot; showing: ${reason.by.join(', ')}.`
    case 'session-limit':
      return `The session limit of ${reason.limit} hint(s) has been reached.`
    case 'cooldown':
      return `Cooling down after another hint was resolved; can show at ${fmt(reason.until)}.`
    case 'forced':
      return status === 'active' ? 'Force-shown by a devtools or URL override.' : 'Hidden by a devtools or URL override.'
    case 'showing':
      return 'Showing now.'
  }
}

export function isResolved(record: HintRecord | undefined): boolean {
  return record?.dismissedAt !== undefined || record?.engagedAt !== undefined
}

export type BaseEvaluation<Id extends string> = { status: HintStatus; reason: HintReason<Id> }

/**
 * Rules 3–11 of §5 as a pure function of (definition, record, context, now).
 * Loading and load failure (rules 1–2) are handled by the engine.
 */
export function evaluateRules<Ctx, Id extends string>(
  def: NormalizedDefinition<Ctx, Id>,
  records: Records,
  ctx: Ctx,
  now: number,
  audience: (def: NormalizedDefinition<Ctx, Id>, ctx: Ctx) => boolean = (d, c) => (d.audience ? d.audience(c) : true),
): BaseEvaluation<Id> {
  const r = records[def.id] ?? {}
  if (r.engagedAt !== undefined) return { status: 'engaged', reason: { code: 'engaged', at: r.engagedAt } }
  if (r.dismissedAt !== undefined) return { status: 'dismissed', reason: { code: 'dismissed', at: r.dismissedAt } }
  if (def.releasedAt !== undefined && now < def.releasedAt)
    return { status: 'ineligible', reason: { code: 'not-released', releasedAt: def.releasedAt } }
  if (def.expiresAt !== undefined && now >= def.expiresAt)
    return { status: 'ineligible', reason: { code: 'expired', expiresAt: def.expiresAt } }
  if (!audience(def, ctx)) return { status: 'ineligible', reason: { code: 'not-in-audience' } }
  for (const req of def.requires) {
    if (!isResolved(records[req])) return { status: 'ineligible', reason: { code: 'prerequisite', hint: req } }
  }
  if (r.snoozedUntil !== undefined && now < r.snoozedUntil)
    return { status: 'snoozed', reason: { code: 'snoozed', until: r.snoozedUntil } }
  if (def.retireAfterMs !== undefined && r.firstSeenAt !== undefined && now >= r.firstSeenAt + def.retireAfterMs)
    return { status: 'retired', reason: { code: 'retired', at: r.firstSeenAt + def.retireAfterMs } }
  return { status: 'eligible', reason: { code: 'no-anchor' } }
}

/** Times at which this hint's rule outcome could change (strictly after now). */
export function upcomingTimes(def: NormalizedDefinition, record: HintRecord | undefined, now: number): number[] {
  const out: number[] = []
  const add = (t: number | undefined) => {
    if (t !== undefined && t > now) out.push(t)
  }
  add(def.releasedAt)
  add(def.expiresAt)
  add(record?.snoozedUntil)
  if (def.retireAfterMs !== undefined && record?.firstSeenAt !== undefined) add(record.firstSeenAt + def.retireAfterMs)
  return out
}

function reasonsEqual(a: HintReason, b: HintReason): boolean {
  if (a.code !== b.code) return false
  const ak = Object.keys(a) as (keyof HintReason)[]
  for (const k of ak) {
    const av = (a as any)[k]
    const bv = (b as any)[k]
    if (Array.isArray(av)) {
      if (!Array.isArray(bv) || av.length !== bv.length || av.some((x, i) => x !== bv[i])) return false
    } else if (av !== bv) return false
  }
  return true
}

/** Build a HintState, reusing `prev` when nothing changed (snapshot stability). */
export function makeState<Id extends string>(
  id: Id,
  status: HintStatus,
  reason: HintReason<Id>,
  prev: HintState<Id> | undefined,
): HintState<Id> {
  if (prev && prev.status === status && reasonsEqual(prev.reason, reason)) return prev
  return { id, status, isActive: status === 'active', reason, message: reasonMessage(reason, status) }
}
