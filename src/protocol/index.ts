/**
 * @usesimpler/psst/protocol
 *
 * Server-side toolkit for implementing the psst HTTP protocol (spec §11–§12):
 * types, validators, merge helpers and JSON Schema. Zero dependencies.
 */

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type HintEventType = 'seen' | 'dismissed' | 'engaged' | 'snoozed'

export type HintEvent =
  | { hint: string; type: 'seen'; at: number }
  | { hint: string; type: 'dismissed'; at: number }
  | { hint: string; type: 'engaged'; at: number }
  | { hint: string; type: 'snoozed'; at: number; until: number }

export type HintRecord = {
  /** Earliest time any device showed the hint. Merges with min. */
  firstSeenAt?: number
  /** Merges with max. */
  dismissedAt?: number
  /** Merges with max. */
  engagedAt?: number
  /** Merges with max. */
  snoozedUntil?: number
}

export type Records = Record<string, HintRecord>

export type LoadResponse = { records: Record<string, HintRecord> }
export type EventsRequest = { events: HintEvent[] }
export type Issue = { path: string; message: string }

export const HINT_EVENT_TYPES: readonly HintEventType[] = ['seen', 'dismissed', 'engaged', 'snoozed']
export const DEFAULT_MAX_EVENTS = 100
export const MAX_HINT_ID_LENGTH = 128
const FORBIDDEN_IDS = new Set(['__proto__', 'constructor', 'prototype'])

// ---------------------------------------------------------------------------
// Merge rules (§4)
// ---------------------------------------------------------------------------

export const MERGE_RULES = {
  firstSeenAt: 'min',
  dismissedAt: 'max',
  engagedAt: 'max',
  snoozedUntil: 'max',
} as const satisfies Record<keyof HintRecord, 'min' | 'max'>

export const RECORD_FIELDS = Object.keys(MERGE_RULES) as (keyof HintRecord)[]

/** Which record field each event type writes, and which event property supplies the value. */
export const EVENT_FIELDS = {
  seen: { field: 'firstSeenAt', from: 'at' },
  dismissed: { field: 'dismissedAt', from: 'at' },
  engaged: { field: 'engagedAt', from: 'at' },
  snoozed: { field: 'snoozedUntil', from: 'until' },
} as const satisfies Record<HintEventType, { field: keyof HintRecord; from: 'at' | 'until' }>

function mergeField(rule: 'min' | 'max', a: number | undefined, b: number | undefined): number | undefined {
  if (a === undefined) return b
  if (b === undefined) return a
  return rule === 'min' ? Math.min(a, b) : Math.max(a, b)
}

/** Merge two records with the min/max rules. Commutative, associative and idempotent. Unset fields are omitted. */
export function mergeRecord(a: HintRecord, b: HintRecord): HintRecord {
  const out: HintRecord = {}
  for (const field of RECORD_FIELDS) {
    const v = mergeField(MERGE_RULES[field], a[field], b[field])
    if (v !== undefined) out[field] = v
  }
  return out
}

/** True if both records hold the same facts. */
export function recordsEqual(a: HintRecord | undefined, b: HintRecord | undefined): boolean {
  for (const field of RECORD_FIELDS) if (a?.[field] !== b?.[field]) return false
  return true
}

/** Convert a single event into the partial record it contributes. */
export function eventToRecord(event: HintEvent): HintRecord {
  const { field, from } = EVENT_FIELDS[event.type]
  return { [field]: (event as Record<string, unknown>)[from] as number }
}

/**
 * Collapse a batch of events into at most one merged record per hint, so a
 * handler does one upsert per hint instead of one per event. The result has a
 * null prototype.
 */
export function collapseEvents(events: HintEvent[]): Record<string, HintRecord> {
  const out: Record<string, HintRecord> = Object.create(null)
  for (const event of events) {
    const prev = out[event.hint]
    const next = eventToRecord(event)
    out[event.hint] = prev ? mergeRecord(prev, next) : next
  }
  return out
}

/** Merge a whole set of records into another, returning a new null-prototype object. */
export function mergeRecords(a: Records, b: Records): Records {
  const out: Records = Object.create(null)
  for (const id of Object.keys(a)) out[id] = a[id]
  for (const id of Object.keys(b)) out[id] = out[id] ? mergeRecord(out[id], b[id]) : mergeRecord({}, b[id])
  return out
}

/** Turn records back into the events that would produce them (used for re-sending and scope merges). */
export function recordsToEvents(records: Records, now: number = Date.now()): HintEvent[] {
  const events: HintEvent[] = []
  for (const hint of Object.keys(records)) {
    const r = records[hint]
    if (r.firstSeenAt !== undefined) events.push({ hint, type: 'seen', at: r.firstSeenAt })
    if (r.dismissedAt !== undefined) events.push({ hint, type: 'dismissed', at: r.dismissedAt })
    if (r.engagedAt !== undefined) events.push({ hint, type: 'engaged', at: r.engagedAt })
    if (r.snoozedUntil !== undefined)
      events.push({ hint, type: 'snoozed', at: now, until: r.snoozedUntil })
  }
  return events
}

// ---------------------------------------------------------------------------
// Validation (§11)
// ---------------------------------------------------------------------------

export function isValidHintId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= MAX_HINT_ID_LENGTH &&
    !FORBIDDEN_IDS.has(value)
  )
}

function isTimestamp(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Validate one event. Returns the rebuilt event, or the issues found. */
export function parseEvent(input: unknown, path = ''): { ok: true; value: HintEvent } | { ok: false; issues: Issue[] } {
  const p = (key: string) => (path ? `${path}.${key}` : key)
  if (!isPlainObject(input)) return { ok: false, issues: [{ path: path || '(root)', message: 'event must be an object' }] }
  const issues: Issue[] = []
  const { hint, type, at, until } = input
  if (!isValidHintId(hint)) {
    issues.push({
      path: p('hint'),
      message:
        typeof hint === 'string' && FORBIDDEN_IDS.has(hint)
          ? `"${hint}" is not allowed as a hint id`
          : `hint must be a non-empty string of at most ${MAX_HINT_ID_LENGTH} characters`,
    })
  }
  if (typeof type !== 'string' || !(HINT_EVENT_TYPES as readonly string[]).includes(type)) {
    issues.push({ path: p('type'), message: `type must be one of ${HINT_EVENT_TYPES.join(', ')}` })
  }
  if (!isTimestamp(at)) issues.push({ path: p('at'), message: 'at must be a positive safe integer (epoch ms)' })
  if (type === 'snoozed' && !isTimestamp(until)) {
    issues.push({ path: p('until'), message: 'until must be a positive safe integer (epoch ms)' })
  }
  if (issues.length) return { ok: false, issues }
  // Rebuild: never pass input objects through.
  const value: HintEvent =
    type === 'snoozed'
      ? { hint: hint as string, type, at: at as number, until: until as number }
      : { hint: hint as string, type: type as 'seen' | 'dismissed' | 'engaged', at: at as number }
  return { ok: true, value }
}

export type ParseEventsResult =
  | { ok: true; value: EventsRequest; dropped: (Issue & { index: number })[] }
  | { ok: false; issues: Issue[] }

/**
 * Validate a `POST {endpoint}/events` body. Never throws.
 *
 * Lenient by default: invalid events are dropped and reported in `dropped`
 * while valid events still apply. With `strict: true`, any invalid event
 * rejects the whole request.
 */
export function parseEventsRequest(
  body: unknown,
  options: { maxEvents?: number; strict?: boolean } = {},
): ParseEventsResult {
  const maxEvents = options.maxEvents ?? DEFAULT_MAX_EVENTS
  if (!isPlainObject(body)) return { ok: false, issues: [{ path: '(root)', message: 'body must be a JSON object' }] }
  const raw = body.events
  if (!Array.isArray(raw)) return { ok: false, issues: [{ path: 'events', message: 'events must be an array' }] }
  if (raw.length > maxEvents) {
    return { ok: false, issues: [{ path: 'events', message: `at most ${maxEvents} events per request (got ${raw.length})` }] }
  }
  const events: HintEvent[] = []
  const dropped: (Issue & { index: number })[] = []
  for (let index = 0; index < raw.length; index++) {
    const parsed = parseEvent(raw[index], `events[${index}]`)
    if (parsed.ok) events.push(parsed.value)
    else for (const issue of parsed.issues) dropped.push({ ...issue, index })
  }
  if (options.strict && dropped.length) {
    return { ok: false, issues: dropped.map(({ path, message }) => ({ path, message })) }
  }
  return { ok: true, value: { events }, dropped }
}

/** Validate a `GET {endpoint}` response body (used by the client adapter). */
export function parseLoadResponse(
  body: unknown,
): { ok: true; value: LoadResponse; issues: Issue[] } | { ok: false; issues: Issue[] } {
  if (!isPlainObject(body) || !isPlainObject(body.records)) {
    return { ok: false, issues: [{ path: 'records', message: 'records must be an object' }] }
  }
  const records: Records = Object.create(null)
  const issues: Issue[] = []
  for (const hint of Object.keys(body.records)) {
    if (!isValidHintId(hint)) {
      issues.push({ path: `records.${hint}`, message: 'invalid hint id' })
      continue
    }
    const r = (body.records as Record<string, unknown>)[hint]
    if (!isPlainObject(r)) {
      issues.push({ path: `records.${hint}`, message: 'record must be an object' })
      continue
    }
    const rec: HintRecord = {}
    for (const field of RECORD_FIELDS) {
      const v = r[field]
      if (v === undefined) continue
      if (isTimestamp(v)) rec[field] = v
      else issues.push({ path: `records.${hint}.${field}`, message: `${field} must be epoch ms or omitted` })
    }
    records[hint] = rec
  }
  // Bad ids and fields are skipped; valid facts are kept. `issues` is informative only.
  return { ok: true, value: { records }, issues }
}

// ---------------------------------------------------------------------------
// Standard Schema v1
// ---------------------------------------------------------------------------

/** The Standard Schema v1 interface (https://standardschema.dev), inlined to avoid a dependency. */
export interface StandardSchemaV1<Input = unknown, Output = Input> {
  readonly '~standard': {
    readonly version: 1
    readonly vendor: string
    readonly validate: (
      value: unknown,
    ) =>
      | { readonly value: Output; readonly issues?: undefined }
      | { readonly issues: ReadonlyArray<{ readonly message: string; readonly path?: ReadonlyArray<PropertyKey> }> }
    readonly types?: { readonly input: Input; readonly output: Output }
  }
}

function toPath(path: string): PropertyKey[] {
  if (path === '(root)') return []
  const out: PropertyKey[] = []
  for (const part of path.split('.')) {
    const m = /^([^[]+)\[(\d+)\]$/.exec(part)
    if (m) out.push(m[1], Number(m[2]))
    else out.push(part)
  }
  return out
}

function makeSchema(strict: boolean): StandardSchemaV1<unknown, EventsRequest> {
  return {
    '~standard': {
      version: 1,
      vendor: 'psst',
      validate(value) {
        const parsed = parseEventsRequest(value, { strict })
        if (parsed.ok) return { value: parsed.value }
        return { issues: parsed.issues.map((i) => ({ message: i.message, path: toPath(i.path) })) }
      },
    },
  }
}

/** Lenient: invalid events are dropped silently (use `parseEventsRequest` to see what was dropped). */
export const EventsRequestSchema: StandardSchemaV1<unknown, EventsRequest> = makeSchema(false)
/** Strict: any invalid event rejects the request. */
export const StrictEventsRequestSchema: StandardSchemaV1<unknown, EventsRequest> = makeSchema(true)

// ---------------------------------------------------------------------------
// JSON Schema (draft 2020-12)
// ---------------------------------------------------------------------------

const timestamp = { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER }
const hintId = {
  type: 'string',
  minLength: 1,
  maxLength: MAX_HINT_ID_LENGTH,
  not: { enum: ['__proto__', 'constructor', 'prototype'] },
}

export const jsonSchema: { eventsRequest: object; loadResponse: object } = {
  eventsRequest: {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    $id: 'urn:usesimpler:psst:events-request',
    title: 'psst events request',
    type: 'object',
    required: ['events'],
    properties: {
      events: {
        type: 'array',
        maxItems: DEFAULT_MAX_EVENTS,
        items: {
          type: 'object',
          required: ['hint', 'type', 'at'],
          properties: {
            hint: hintId,
            type: { enum: [...HINT_EVENT_TYPES] },
            at: timestamp,
            until: timestamp,
          },
          if: { properties: { type: { const: 'snoozed' } } },
          then: { required: ['until'] },
        },
      },
    },
  },
  loadResponse: {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    $id: 'urn:usesimpler:psst:load-response',
    title: 'psst load response',
    type: 'object',
    required: ['records'],
    properties: {
      records: {
        type: 'object',
        propertyNames: hintId,
        additionalProperties: {
          type: 'object',
          additionalProperties: false,
          properties: {
            firstSeenAt: timestamp,
            dismissedAt: timestamp,
            engagedAt: timestamp,
            snoozedUntil: timestamp,
          },
        },
      },
    },
  },
}
