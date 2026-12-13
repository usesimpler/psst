import type { HintEvent, HintRecord } from '../protocol/index.js'

export type VerifyOptions = {
  endpoint: string
  headers?: Record<string, string>
  /** POSTed to before checks to reset the test scope. */
  scopeReset?: string
  fetch?: typeof fetch
}

export type CheckResult = {
  name: string
  ok: boolean
  /** Present on failure. */
  detail?: {
    request?: { method: string; url: string; body?: unknown }
    response?: { status: number; body: unknown }
    expected?: string
    diagnosis?: string
  }
}

const NULL_SAFE_SQL = `MySQL's GREATEST/LEAST and SQLite's two-argument max()/min() return NULL when
any argument is NULL, which discards the first write to each column. Use the NULL-safe form:

  dismissed_at = greatest(coalesce(s.dismissed_at, excluded.dismissed_at),
                          coalesce(excluded.dismissed_at, s.dismissed_at))

(and the same for first_seen_at with least(), engaged_at and snoozed_until with greatest()).
See https://github.com/usesimpler/psst/blob/main/docs/protocol.md#mysql-and-sqlite`

class CheckFailure extends Error {
  constructor(
    message: string,
    readonly detail: CheckResult['detail'],
  ) {
    super(message)
  }
}

export async function runVerify(options: VerifyOptions): Promise<CheckResult[]> {
  const base = options.endpoint.replace(/\/+$/, '')
  const doFetch = options.fetch ?? fetch
  const headers = { 'content-type': 'application/json', ...options.headers }
  const run = `v${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
  const id = (name: string) => `psst-verify-${run}-${name}`
  // Use real-looking epoch ms values in the past.
  const T = Date.UTC(2026, 0, 1)

  let last: CheckResult['detail'] = {}

  async function post(body: unknown, raw = false) {
    const url = `${base}/events`
    const res = await doFetch(url, { method: 'POST', headers, body: raw ? (body as string) : JSON.stringify(body) })
    let resBody: unknown = null
    const text = await res.text()
    try {
      resBody = text ? JSON.parse(text) : null
    } catch {
      resBody = text
    }
    last = { request: { method: 'POST', url, body }, response: { status: res.status, body: resBody } }
    return { status: res.status, body: resBody }
  }

  async function load(): Promise<Record<string, HintRecord>> {
    const res = await doFetch(base, { method: 'GET', headers })
    const text = await res.text()
    let body: any
    try {
      body = JSON.parse(text)
    } catch {
      body = text
    }
    last = { ...last, response: { status: res.status, body } }
    if (res.status !== 200) throw new CheckFailure(`GET returned ${res.status}`, { ...last, expected: '200' })
    if (!body || typeof body !== 'object' || typeof body.records !== 'object' || body.records === null) {
      throw new CheckFailure('GET body has no records object', { ...last, expected: '{ "records": { ... } }' })
    }
    return body.records
  }

  async function write(events: HintEvent[]) {
    const r = await post({ events })
    if (r.status < 200 || r.status >= 300) {
      throw new CheckFailure(`POST /events returned ${r.status}`, { ...last, expected: '204' })
    }
  }

  function expectEqual(actual: unknown, expected: unknown, what: string, diagnosis?: string) {
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      throw new CheckFailure(`${what}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`, {
        ...last,
        expected: `${what} = ${JSON.stringify(expected)}`,
        diagnosis,
      })
    }
  }

  const checks: [string, () => Promise<void>][] = [
    [
      'first write to an empty column is stored',
      async () => {
        const h = id('first')
        await write([{ hint: h, type: 'seen', at: T }])
        await write([{ hint: h, type: 'dismissed', at: T + 1 }])
        await write([{ hint: h, type: 'engaged', at: T + 2 }])
        await write([{ hint: h, type: 'snoozed', at: T + 3, until: T + 4 }])
        const r = (await load())[h]
        expectEqual(
          r,
          { firstSeenAt: T, dismissedAt: T + 1, engagedAt: T + 2, snoozedUntil: T + 4 },
          `records["${h}"]`,
          r && Object.keys(r).length < 4 ? NULL_SAFE_SQL : undefined,
        )
      },
    ],
    [
      'firstSeenAt merges with min',
      async () => {
        const h = id('min')
        await write([{ hint: h, type: 'seen', at: T + 500 }])
        await write([{ hint: h, type: 'seen', at: T + 100 }])
        await write([{ hint: h, type: 'seen', at: T + 900 }])
        expectEqual((await load())[h]?.firstSeenAt, T + 100, 'firstSeenAt', 'firstSeenAt must use least()/min, not overwrite.')
      },
    ],
    ...(['dismissed', 'engaged'] as const).map(
      (type): [string, () => Promise<void>] => [
        `${type}At merges with max`,
        async () => {
          const h = id(type)
          await write([{ hint: h, type, at: T + 500 }])
          await write([{ hint: h, type, at: T + 900 }])
          await write([{ hint: h, type, at: T + 100 }])
          expectEqual((await load())[h]?.[`${type}At`], T + 900, `${type}At`, `${type}_at must use greatest()/max, not overwrite.`)
        },
      ],
    ),
    [
      'snoozedUntil merges with max',
      async () => {
        const h = id('snooze')
        await write([{ hint: h, type: 'snoozed', at: T, until: T + 5000 }])
        await write([{ hint: h, type: 'snoozed', at: T + 1, until: T + 3000 }])
        expectEqual((await load())[h]?.snoozedUntil, T + 5000, 'snoozedUntil', 'snoozed_until must use greatest()/max.')
      },
    ],
    [
      'out-of-order events in one request',
      async () => {
        const h = id('order')
        await write([
          { hint: h, type: 'dismissed', at: T + 900 },
          { hint: h, type: 'seen', at: T + 800 },
          { hint: h, type: 'dismissed', at: T + 100 },
          { hint: h, type: 'seen', at: T + 200 },
        ])
        expectEqual(
          (await load())[h],
          { firstSeenAt: T + 200, dismissedAt: T + 900 },
          `records["${h}"]`,
          'Collapse the batch with collapseEvents() or apply each event with the merge rules; last-write-wins is wrong.',
        )
      },
    ],
    [
      'repeated requests are idempotent',
      async () => {
        const h = id('repeat')
        const batch: HintEvent[] = [
          { hint: h, type: 'seen', at: T + 10 },
          { hint: h, type: 'dismissed', at: T + 20 },
        ]
        await write(batch)
        await write(batch)
        expectEqual((await load())[h], { firstSeenAt: T + 10, dismissedAt: T + 20 }, `records["${h}"]`)
      },
    ],
    [
      'unknown hint ids are accepted',
      async () => {
        const h = id('unknown-' + Math.random().toString(36).slice(2))
        await write([{ hint: h, type: 'dismissed', at: T }])
        expectEqual(
          (await load())[h]?.dismissedAt,
          T,
          'dismissedAt',
          'The server must not validate hint ids against a list; adding a hint must not need a backend deploy.',
        )
      },
    ],
    [
      'invalid events are dropped while valid events apply',
      async () => {
        const h = id('lenient')
        const r = await post({
          events: [
            { hint: h, type: 'dismissed', at: T },
            { hint: h, type: 'future-event-type', at: T },
            { hint: h, type: 'seen', at: 'yesterday' },
          ],
        })
        if (r.status < 200 || r.status >= 300) {
          throw new CheckFailure(`expected 2xx, got ${r.status}`, {
            ...last,
            expected: '204, with invalid events dropped',
            diagnosis: 'Validation must be lenient per event (version skew). Use parseEventsRequest() without strict.',
          })
        }
        expectEqual((await load())[h], { dismissedAt: T }, `records["${h}"]`)
      },
    ],
    [
      'malformed requests return 400 with issues',
      async () => {
        const cases: [string, unknown, boolean][] = [
          ['non-JSON body', '{not json', true],
          ['body not an object', [1, 2], false],
          ['events missing', { nope: [] }, false],
          ['events not an array', { events: 'x' }, false],
          ['more than 100 events', { events: Array.from({ length: 101 }, () => ({ hint: id('big'), type: 'seen', at: T })) }, false],
        ]
        for (const [label, body, raw] of cases) {
          const r = await post(body, raw)
          if (r.status !== 400 || !Array.isArray((r.body as { issues?: unknown })?.issues)) {
            throw new CheckFailure(`${label}: expected 400 with issues, got ${r.status}`, {
              ...last,
              expected: '400 { "issues": [...] }',
            })
          }
        }
      },
    ],
    [
      'prototype-pollution ids are rejected',
      async () => {
        const h = id('proto')
        const r = await post({
          events: [
            { hint: '__proto__', type: 'dismissed', at: T },
            { hint: 'constructor', type: 'dismissed', at: T },
            { hint: 'prototype', type: 'dismissed', at: T },
            { hint: h, type: 'dismissed', at: T },
          ],
        })
        if (r.status >= 500) throw new CheckFailure(`server error ${r.status}`, { ...last, expected: '204' })
        const records = await load()
        for (const bad of ['__proto__', 'constructor', 'prototype']) {
          if (Object.prototype.hasOwnProperty.call(records, bad)) {
            throw new CheckFailure(`records contains "${bad}"`, {
              ...last,
              expected: `no "${bad}" record`,
              diagnosis: 'Reject these ids (parseEventsRequest does) and build objects with Object.create(null).',
            })
          }
        }
      },
    ],
    [
      'GET omits unset fields and returns epoch milliseconds',
      async () => {
        const h = id('shape')
        await write([{ hint: h, type: 'seen', at: T + 123 }])
        const r = (await load())[h] as Record<string, unknown> | undefined
        if (!r) throw new CheckFailure('record missing', { ...last, expected: `records["${h}"]` })
        for (const [k, v] of Object.entries(r)) {
          if (v === null) {
            throw new CheckFailure(`${k} is null`, { ...last, expected: 'unset fields omitted, never null', diagnosis: 'Omit null columns when serializing.' })
          }
          if (typeof v !== 'number' || !Number.isSafeInteger(v)) {
            throw new CheckFailure(`${k} is ${JSON.stringify(v)}`, {
              ...last,
              expected: 'epoch milliseconds (integer)',
              diagnosis: typeof v === 'string' ? 'Convert timestamps to epoch ms, e.g. Math.round(date.getTime()).' : undefined,
            })
          }
        }
        expectEqual(r.firstSeenAt, T + 123, 'firstSeenAt', 'Timestamps must round-trip with millisecond precision.')
        expectEqual(Object.keys(r), ['firstSeenAt'], 'fields present')
      },
    ],
  ]

  if (options.scopeReset) await doFetch(options.scopeReset, { method: 'POST', headers })

  const results: CheckResult[] = []
  for (const [name, fn] of checks) {
    last = {}
    try {
      await fn()
      results.push({ name, ok: true })
    } catch (e) {
      if (e instanceof CheckFailure) results.push({ name, ok: false, detail: { ...e.detail, expected: e.detail?.expected ?? e.message } })
      else results.push({ name, ok: false, detail: { ...last, expected: String((e as Error)?.message ?? e) } })
    }
  }
  return results
}

export function formatVerify(results: CheckResult[]): string {
  const lines: string[] = []
  for (const r of results) {
    lines.push(`${r.ok ? '  ✓' : '  ✗'} ${r.name}`)
    if (!r.ok && r.detail) {
      const d = r.detail
      if (d.request) lines.push(`      request:  ${d.request.method} ${d.request.url}${d.request.body !== undefined ? ' ' + truncate(JSON.stringify(d.request.body)) : ''}`)
      if (d.response) lines.push(`      response: ${d.response.status} ${truncate(JSON.stringify(d.response.body))}`)
      if (d.expected) lines.push(`      expected: ${d.expected}`)
      if (d.diagnosis) lines.push('', ...d.diagnosis.split('\n').map((l) => `      ${l}`), '')
    }
  }
  const failed = results.filter((r) => !r.ok).length
  lines.push('', failed ? `${failed} of ${results.length} checks failed` : `All ${results.length} checks passed`)
  return lines.join('\n')
}

const truncate = (s: string | undefined, n = 300) => (s && s.length > n ? s.slice(0, n) + '…' : s ?? '')
