import { describe, expect, it, vi } from 'vitest'
import { httpAdapter, HintStorageError, localStorageAdapter, memoryAdapter } from '../src/index.js'
import { runAdapterConformance } from '../src/testing/index.js'
import { describe as d, it as i } from 'vitest'

runAdapterConformance('memoryAdapter', () => memoryAdapter(), { describe: d, it: i })
let n = 0
runAdapterConformance('localStorageAdapter', () => localStorageAdapter({ key: `conf-${++n}` }), { describe: d, it: i })

class MemStorage implements Storage {
  m = new Map<string, string>()
  get length() { return this.m.size }
  clear() { this.m.clear() }
  getItem(k: string) { return this.m.get(k) ?? null }
  key(i: number) { return [...this.m.keys()][i] ?? null }
  removeItem(k: string) { this.m.delete(k) }
  setItem(k: string, v: string) { this.m.set(k, v) }
}

const res = (status: number, body?: unknown) =>
  new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

describe('httpAdapter delivery', () => {
  it('sends resolutions immediately with keepalive, batches seen', async () => {
    vi.useFakeTimers()
    const fetch = vi.fn(async () => res(204))
    const a = httpAdapter({ endpoint: '/api/hints/', fetch, queueStorage: null, batchMs: 3000 })
    await a.write([{ hint: 'x', type: 'seen', at: 1 }])
    expect(fetch).not.toHaveBeenCalled()
    await a.write([{ hint: 'x', type: 'dismissed', at: 2 }])
    expect(fetch).toHaveBeenCalledTimes(1)
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('/api/hints/events')
    expect(init.keepalive).toBe(true)
    expect(JSON.parse(init.body as string).events).toHaveLength(2) // the seen event rides along
    expect(a.pending).toHaveLength(0)
    vi.useRealTimers()
  })

  it('drops the batch on 4xx and reports issues', async () => {
    const fetch = vi.fn(async () => res(400, { issues: [{ path: 'events', message: 'bad' }] }))
    const a = httpAdapter({ endpoint: '/h', fetch, queueStorage: null })
    const err = await a.write([{ hint: 'x', type: 'dismissed', at: 2 }]).catch((e) => e)
    expect(err).toBeInstanceOf(HintStorageError)
    expect(err.issues).toEqual([{ path: 'events', message: 'bad' }])
    expect(a.pending).toHaveLength(0)
  })

  it('keeps events on 5xx and retries with backoff', async () => {
    vi.useFakeTimers()
    let fail = true
    const fetch = vi.fn(async () => (fail ? res(503) : res(204)))
    const a = httpAdapter({ endpoint: '/h', fetch, queueStorage: null })
    await a.write([{ hint: 'x', type: 'dismissed', at: 2 }])
    expect(a.pending).toHaveLength(1)
    fail = false
    await vi.advanceTimersByTimeAsync(1000)
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(a.pending).toHaveLength(0)
    vi.useRealTimers()
  })

  it('persists the pending queue per scope and resends on next start', async () => {
    const storage = new MemStorage()
    const down = vi.fn(async () => { throw new TypeError('offline') })
    const a = httpAdapter({ endpoint: '/h', fetch: down, queueStorage: storage, scope: 'user:1' })
    await a.write([{ hint: 'x', type: 'dismissed', at: 2 }])
    a.destroy()
    expect(storage.getItem('psst:queue:user:1')).toContain('dismissed')

    const up = vi.fn(async (url: string) => (url.endsWith('/events') ? res(204) : res(200, { records: {} })))
    const b = httpAdapter({ endpoint: '/h', fetch: up as unknown as typeof fetch, queueStorage: storage, scope: 'user:1' })
    const records = await b.load()
    expect(records.x).toEqual({ dismissedAt: 2 }) // pending events still count locally
    await vi.waitFor(() => expect(b.pending).toHaveLength(0))
    expect(storage.getItem('psst:queue:user:1')).toBeNull()

    const other = httpAdapter({ endpoint: '/h', fetch: up as unknown as typeof fetch, queueStorage: storage, scope: 'user:2' })
    expect(other.pending).toHaveLength(0) // never sent under the wrong user
  })

  it('uses initialRecords synchronously without a request', () => {
    const fetch = vi.fn()
    const a = httpAdapter({ endpoint: '/h', fetch, initialRecords: { x: { dismissedAt: 5 } }, queueStorage: null })
    expect(a.loadSync?.()?.x).toEqual({ dismissedAt: 5 })
    expect(fetch).not.toHaveBeenCalled()
  })
})
