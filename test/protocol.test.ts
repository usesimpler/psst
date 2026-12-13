import { describe, expect, it } from 'vitest'
import {
  collapseEvents,
  EventsRequestSchema,
  mergeRecord,
  parseEventsRequest,
  StrictEventsRequestSchema,
  type HintRecord,
} from '../src/protocol/index.js'

describe('mergeRecord', () => {
  const samples: HintRecord[] = [
    {},
    { firstSeenAt: 5 },
    { firstSeenAt: 3, dismissedAt: 10 },
    { engagedAt: 7, snoozedUntil: 100 },
    { firstSeenAt: 9, dismissedAt: 2, engagedAt: 1, snoozedUntil: 50 },
  ]
  it('is commutative, associative and idempotent', () => {
    for (const a of samples)
      for (const b of samples) {
        expect(mergeRecord(a, b)).toEqual(mergeRecord(b, a))
        expect(mergeRecord(a, a)).toEqual(mergeRecord(a, {}))
        for (const c of samples) expect(mergeRecord(mergeRecord(a, b), c)).toEqual(mergeRecord(a, mergeRecord(b, c)))
      }
  })
  it('uses min for firstSeenAt and max for the rest', () => {
    expect(mergeRecord({ firstSeenAt: 5, dismissedAt: 5 }, { firstSeenAt: 3, dismissedAt: 3 })).toEqual({
      firstSeenAt: 3,
      dismissedAt: 5,
    })
  })
  it('omits unset fields', () => {
    expect(Object.keys(mergeRecord({}, { engagedAt: 1 }))).toEqual(['engagedAt'])
  })
})

describe('collapseEvents', () => {
  it('collapses to one record per hint with a null prototype', () => {
    const out = collapseEvents([
      { hint: 'a', type: 'seen', at: 5 },
      { hint: 'a', type: 'seen', at: 2 },
      { hint: 'a', type: 'snoozed', at: 1, until: 99 },
      { hint: 'b', type: 'dismissed', at: 4 },
    ])
    expect(Object.getPrototypeOf(out)).toBe(null)
    expect({ ...out }).toEqual({ a: { firstSeenAt: 2, snoozedUntil: 99 }, b: { dismissedAt: 4 } })
  })
})

describe('parseEventsRequest', () => {
  it('rejects non-objects, missing arrays and oversize batches', () => {
    expect(parseEventsRequest(null).ok).toBe(false)
    expect(parseEventsRequest([]).ok).toBe(false)
    expect(parseEventsRequest({ events: 'x' }).ok).toBe(false)
    expect(parseEventsRequest({ events: Array(101).fill({ hint: 'a', type: 'seen', at: 1 }) }).ok).toBe(false)
    expect(parseEventsRequest({ events: Array(5).fill({ hint: 'a', type: 'seen', at: 1 }) }, { maxEvents: 4 }).ok).toBe(
      false,
    )
  })

  it('drops invalid events and keeps valid ones', () => {
    const r = parseEventsRequest({
      events: [
        { hint: 'ok', type: 'seen', at: 1, extra: 'stripped' },
        { hint: '__proto__', type: 'seen', at: 1 },
        { hint: 'constructor', type: 'seen', at: 1 },
        { hint: '', type: 'seen', at: 1 },
        { hint: 'x'.repeat(129), type: 'seen', at: 1 },
        { hint: 'a', type: 'exploded', at: 1 },
        { hint: 'a', type: 'seen', at: 1.5 },
        { hint: 'a', type: 'seen', at: -1 },
        { hint: 'a', type: 'snoozed', at: 1 },
        { hint: 'b', type: 'snoozed', at: 1, until: 10 },
      ],
    })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.value.events).toEqual([
      { hint: 'ok', type: 'seen', at: 1 },
      { hint: 'b', type: 'snoozed', at: 1, until: 10 },
    ])
    expect(new Set(r.dropped.map((d) => d.index))).toEqual(new Set([1, 2, 3, 4, 5, 6, 7, 8]))
    expect(r.dropped.find((d) => d.index === 8)?.path).toBe('events[8].until')
  })

  it('strict mode rejects the request on any invalid event', () => {
    const r = parseEventsRequest({ events: [{ hint: 'a', type: 'seen', at: 1 }, { hint: 'a' }] }, { strict: true })
    expect(r.ok).toBe(false)
  })

  it('never throws on hostile input', () => {
    const hostile = [undefined, 1, 'x', { events: [null, 1, [], { hint: {} }] }, Object.create(null)]
    for (const h of hostile) expect(() => parseEventsRequest(h)).not.toThrow()
  })
})

describe('Standard Schema', () => {
  it('validates through ~standard', () => {
    const good = EventsRequestSchema['~standard'].validate({ events: [{ hint: 'a', type: 'seen', at: 1 }, { bad: 1 }] })
    expect('value' in good && good.value).toEqual({ events: [{ hint: 'a', type: 'seen', at: 1 }] })
    const bad = StrictEventsRequestSchema['~standard'].validate({ events: [{ hint: 'a', type: 'nope', at: 1 }] })
    expect(bad.issues?.[0].path).toEqual(['events', 0, 'type'])
  })
})
