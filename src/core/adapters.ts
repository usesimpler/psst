import {
  collapseEvents,
  mergeRecords,
  parseLoadResponse,
  type HintEvent,
  type Issue,
  type Records,
} from '../protocol/index.js'
import { safeLocalStorage } from './env.js'
import type { HintStorage } from './types.js'

const nullRecords = (): Records => Object.create(null)

function readJson(storage: Storage, key: string): Records {
  try {
    const raw = storage.getItem(key)
    if (!raw) return nullRecords()
    const parsed = parseLoadResponse({ records: JSON.parse(raw) })
    return parsed.ok ? parsed.value.records : nullRecords()
  } catch {
    return nullRecords()
  }
}

// ---------------------------------------------------------------------------
// memoryAdapter
// ---------------------------------------------------------------------------

export interface MemoryAdapter extends HintStorage {
  /** Current stored records. */
  readonly records: Records
  /** Every batch passed to `write`, in order. */
  readonly writes: HintEvent[][]
}

/** In-memory storage for unit tests. Deterministic and inspectable. */
export function memoryAdapter(options: { seed?: Records } = {}): MemoryAdapter {
  let records = mergeRecords(nullRecords(), options.seed ?? {})
  const writes: HintEvent[][] = []
  return {
    get records() {
      return records
    },
    writes,
    async load() {
      return mergeRecords(nullRecords(), records)
    },
    loadSync() {
      return mergeRecords(nullRecords(), records)
    },
    async write(events) {
      writes.push(events)
      records = mergeRecords(records, collapseEvents(events))
    },
  }
}

// ---------------------------------------------------------------------------
// localStorageAdapter
// ---------------------------------------------------------------------------

/**
 * Per-browser storage for local development, demos and Storybook. State does
 * not follow users across devices. Read-merge-write on each write; cross-tab
 * sync via the `storage` event.
 */
export function localStorageAdapter(options: { key: string; storage?: Storage }): HintStorage {
  const getStorage = () => options.storage ?? safeLocalStorage()
  let fallback = nullRecords() // used when localStorage is unavailable (private mode, SSR)
  const loadSync = () => {
    const s = getStorage()
    return s ? readJson(s, options.key) : mergeRecords(nullRecords(), fallback)
  }
  return {
    load: async () => loadSync(),
    loadSync,
    async write(events) {
      const s = getStorage()
      if (!s) {
        fallback = mergeRecords(fallback, collapseEvents(events))
        return
      }
      const merged = mergeRecords(readJson(s, options.key), collapseEvents(events))
      s.setItem(options.key, JSON.stringify(merged))
    },
    subscribe(listener) {
      if (typeof window === 'undefined') return () => {}
      const onStorage = (e: StorageEvent) => {
        if (e.key !== options.key || !e.newValue) return
        const s = getStorage()
        if (s && e.storageArea && e.storageArea !== s) return
        try {
          const parsed = parseLoadResponse({ records: JSON.parse(e.newValue) })
          if (parsed.ok) listener(parsed.value.records)
        } catch {
          /* ignore corrupt values */
        }
      }
      window.addEventListener('storage', onStorage)
      return () => window.removeEventListener('storage', onStorage)
    },
  }
}

// ---------------------------------------------------------------------------
// httpAdapter
// ---------------------------------------------------------------------------

/** Rejected writes (4xx) and failed loads reject with this error. */
export class HintStorageError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly issues?: Issue[],
  ) {
    super(message)
    this.name = 'HintStorageError'
  }
}

export type HttpAdapterOptions = {
  /** Base endpoint, e.g. '/api/hints'. GET loads; POST {endpoint}/events writes. */
  endpoint: string
  /** Bootstrap payload (§14): records already loaded with the page. Skips the GET. */
  initialRecords?: Records
  headers?: Record<string, string> | (() => Record<string, string>)
  fetch?: typeof fetch
  /**
   * Key for the pending queue and cross-tab channel. Use something that
   * identifies the user (e.g. their id) so queued events are never sent under
   * the wrong user. Defaults to the endpoint.
   */
  scope?: string
  /** How often batched `seen` events are sent. Default 3000ms. */
  batchMs?: number
  /** Max retry delay. Default 60000ms. */
  maxBackoffMs?: number
  /** Persisted-queue storage. Default: localStorage when available. */
  queueStorage?: Storage | null
  /** Notified when a batch is rejected (4xx) by the server outside a `write` call (e.g. during retries). */
  onError?: (error: HintStorageError) => void
}

export interface HttpAdapter extends HintStorage {
  /** Send any queued events now. */
  flush(options?: { keepalive?: boolean }): Promise<void>
  /** Events not yet acknowledged by the server. */
  readonly pending: readonly HintEvent[]
  setScope(scope: string): void
  destroy(): void
}

const IMMEDIATE = new Set<HintEvent['type']>(['dismissed', 'engaged', 'snoozed'])

/**
 * Production storage speaking the psst HTTP protocol (§11), with delivery and
 * retry rules from §15 and cross-tab sync from §16.
 */
export function httpAdapter(options: HttpAdapterOptions): HttpAdapter {
  const base = options.endpoint.replace(/\/+$/, '')
  const doFetch = (...args: Parameters<typeof fetch>) => (options.fetch ?? fetch)(...args)
  const batchMs = options.batchMs ?? 3000
  const maxBackoff = options.maxBackoffMs ?? 60_000
  const queueStorage = options.queueStorage === undefined ? safeLocalStorage() : options.queueStorage ?? undefined
  let scope = options.scope ?? base
  let initial: Records | undefined = options.initialRecords

  let queue: HintEvent[] = []
  let batchTimer: ReturnType<typeof setTimeout> | undefined
  let retryTimer: ReturnType<typeof setTimeout> | undefined
  let attempt = 0
  let inflight: Promise<void> | null = null
  let channel: BroadcastChannel | undefined
  const listeners = new Set<(r: Records) => void>()
  let destroyed = false

  const queueKey = () => `psst:queue:${scope}`
  const headers = (): Record<string, string> => ({
    'content-type': 'application/json',
    ...(typeof options.headers === 'function' ? options.headers() : options.headers),
  })

  const persistQueue = () => {
    if (!queueStorage) return
    try {
      if (queue.length) queueStorage.setItem(queueKey(), JSON.stringify(queue))
      else queueStorage.removeItem(queueKey())
    } catch {
      /* quota or disabled storage: the in-memory queue still works */
    }
  }

  const restoreQueue = () => {
    if (!queueStorage) return
    try {
      const raw = queueStorage.getItem(queueKey())
      if (!raw) return
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed)) queue = [...parsed, ...queue]
    } catch {
      /* ignore */
    }
  }
  restoreQueue()

  const openChannel = () => {
    channel?.close()
    channel = undefined
    if (typeof BroadcastChannel === 'undefined') return
    channel = new BroadcastChannel(`psst:${scope}`)
    channel.onmessage = (e: MessageEvent) => {
      const parsed = parseLoadResponse({ records: e.data })
      if (parsed.ok) for (const l of listeners) l(parsed.value.records)
    }
  }

  const scheduleRetry = () => {
    if (retryTimer || destroyed) return
    const delay = Math.min(maxBackoff, 1000 * 2 ** attempt)
    const jittered = delay / 2 + Math.random() * (delay / 2)
    attempt++
    retryTimer = setTimeout(() => {
      retryTimer = undefined
      void flush().catch(() => {})
    }, jittered)
  }

  async function send(batch: HintEvent[], keepalive: boolean): Promise<void> {
    // Chunk to the protocol's default max (100 events per request).
    for (let i = 0; i < batch.length; i += 100) {
      const chunk = batch.slice(i, i + 100)
      let res: Response
      try {
        res = await doFetch(`${base}/events`, {
          method: 'POST',
          headers: headers(),
          body: JSON.stringify({ events: chunk }),
          keepalive,
          credentials: 'same-origin',
        })
      } catch (error) {
        throw Object.assign(new HintStorageError('network error sending hint events'), { cause: error, retry: true })
      }
      if (res.ok) {
        // Remove the acknowledged chunk from the queue.
        const sent = new Set(chunk)
        queue = queue.filter((e) => !sent.has(e))
        persistQueue()
        continue
      }
      if (res.status >= 400 && res.status < 500) {
        // §15: drop the batch; retrying would fail forever and block later writes.
        const dropped = new Set(batch.slice(i))
        queue = queue.filter((e) => !dropped.has(e))
        persistQueue()
        let issues: Issue[] | undefined
        try {
          const body = await res.json()
          if (Array.isArray(body?.issues)) issues = body.issues
        } catch {
          /* no body */
        }
        throw new HintStorageError(`hint events rejected (${res.status})`, res.status, issues)
      }
      throw Object.assign(new HintStorageError(`hint events failed (${res.status})`, res.status), { retry: true })
    }
  }

  async function flush(opts: { keepalive?: boolean } = {}): Promise<void> {
    if (batchTimer) {
      clearTimeout(batchTimer)
      batchTimer = undefined
    }
    if (inflight) {
      await inflight.catch(() => {})
      if (!queue.length) return
    }
    if (!queue.length) return
    const batch = [...queue]
    inflight = send(batch, opts.keepalive ?? true)
    try {
      await inflight
      attempt = 0
    } catch (error) {
      if ((error as { retry?: boolean }).retry) {
        scheduleRetry()
        return // kept in queue; not a caller-visible failure
      }
      throw error
    } finally {
      inflight = null
    }
  }

  function loadSync(): Records | undefined {
    if (!initial) return undefined
    const parsed = parseLoadResponse({ records: initial })
    initial = undefined // later loads (e.g. after setScope) go to the server
    return withPending(parsed.ok ? parsed.value.records : nullRecords())
  }

  /** Events not yet acknowledged still count locally, and are resent now. */
  function withPending(records: Records): Records {
    if (!queue.length) return records
    const merged = mergeRecords(records, collapseEvents(queue))
    void flush().catch((e) => options.onError?.(e))
    return merged
  }

  const onPageHide = () => {
    void flush({ keepalive: true }).catch((e) => options.onError?.(e))
  }
  if (typeof window !== 'undefined') window.addEventListener('pagehide', onPageHide)

  return {
    get pending() {
      return queue
    },
    loadSync,
    async load() {
      const sync = loadSync()
      if (sync) return sync
      const res = await doFetch(base, { method: 'GET', headers: headers(), credentials: 'same-origin' })
      if (!res.ok) throw new HintStorageError(`failed to load hint state (${res.status})`, res.status)
      const parsed = parseLoadResponse(await res.json())
      if (!parsed.ok) throw new HintStorageError('invalid hint state response', res.status, parsed.issues)
      return withPending(parsed.value.records)
    },
    async write(events) {
      if (!events.length) return
      queue.push(...events)
      persistQueue()
      channel?.postMessage(collapseEvents(events))
      if (events.some((e) => IMMEDIATE.has(e.type))) return flush({ keepalive: true })
      if (!batchTimer) {
        batchTimer = setTimeout(() => {
          batchTimer = undefined
          void flush().catch((e) => options.onError?.(e))
        }, batchMs)
      }
    },
    subscribe(listener) {
      if (!channel) openChannel()
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    setScope(next) {
      // Unsent events move with the user to the new scope (anonymous → authenticated merge).
      try {
        queueStorage?.removeItem(queueKey())
      } catch {
        /* ignore */
      }
      scope = next
      restoreQueue()
      persistQueue()
      if (channel) openChannel()
    },
    flush,
    destroy() {
      destroyed = true
      if (batchTimer) clearTimeout(batchTimer)
      if (retryTimer) clearTimeout(retryTimer)
      channel?.close()
      if (typeof window !== 'undefined') window.removeEventListener('pagehide', onPageHide)
    },
  }
}
