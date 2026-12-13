# Persistence and backends

The default `localStorage` storage is per browser. In production, use `httpAdapter` so a hint dismissed on one device stays dismissed everywhere.

```ts
import { createHintEngine, httpAdapter } from '@usesimpler/psst'

export const psst = createHintEngine({
  hints,
  storage: httpAdapter({
    endpoint: '/api/hints',
    scope: currentUser.id,                 // keys the offline queue and cross-tab channel
    initialRecords: bootstrap.hintRecords, // optional: skip the GET and hydrate on first render
  }),
})
```

Your server implements two endpoints ([protocol](protocol.md)). psst doesn't ship a handler or touch your database.

## Express

A complete, tested recipe lives in [`examples/express/`](../examples/express/). Copy the two files you need:

- [`hints-router.ts`](../examples/express/hints-router.ts): the protocol endpoints as an Express router
- [`hint-store.ts`](../examples/express/hint-store.ts): the `HintStore` interface and a SQLite implementation

Mount the router at the path your `httpAdapter` endpoint points to, and give it your auth:

```ts
import express from 'express'
import { hintsRouter } from './hints-router'
import { sqliteHintStore } from './hint-store'

const app = express()

app.use(
  '/api/hints',
  requireAuth,                                    // your session middleware
  hintsRouter({
    store: sqliteHintStore({ file: 'hints.db' }),
    getScope: (req) => (req.user ? `user:${req.user.id}` : null),   // from the session, never the request
    onDropped: (dropped) => logger.warn({ dropped }, 'hint events dropped'),
  }),
)
```

The router:

- `GET /api/hints` → `200 { records }` for the signed-in scope (`401` with no session)
- `POST /api/hints/events` → validates with `parseEventsRequest`, collapses events to one upsert per hint, returns `204`
- returns `400 { issues }` for malformed JSON, too-large bodies and invalid requests (not Express's HTML error page)
- drops invalid events individually and keeps the valid ones (for version skew), reporting them to `onDropped`

### Using PostgreSQL (or anything else)

The router only needs a `HintStore`:

```ts
interface HintStore {
  load(scope: string): Promise<Record<string, HintRecord>>              // epoch ms, unset fields omitted
  apply(scope: string, hint: string, record: HintRecord): Promise<void> // merge with min/max
}
```

Implement `apply` with the upsert in [protocol.md](protocol.md#postgresql), and `load` with the select there, converting `timestamptz` to epoch milliseconds (`date.getTime()`) and leaving out null columns. On MySQL or SQLite, use the [NULL-safe form](protocol.md#mysql-and-sqlite).

### Try it

```bash
node examples/express/server.ts      # Node ≥ 23.6 runs TypeScript directly
npx @usesimpler/psst verify http://localhost:3030/api/hints
```

The test suite runs `verify` against this app on every run. The demo server reads the scope from an `x-user` header and has a `__reset` route for `verify --scope-reset`. Both are for local testing only; don't ship them.

## Other languages

Any backend works, in any language. Implement the [protocol](protocol.md), use the SQL there (NULL-safe form for MySQL and SQLite), and run `verify` against it:

```bash
npx @usesimpler/psst verify https://staging.example.com/api/hints \
  --header "Cookie: session=…" --json
```

`verify` writes to the scope it's authenticated as, so use a test user. It exits non-zero on any failure, so it can run in CI.

## Anonymous to signed in

If hints show before login, call `await psst.setScope(newUserId)` after login. Records from the anonymous session are sent to the new scope, then state reloads. Switching between two signed-in users needs a new engine instance.

## Load failures

If the GET fails or takes longer than `loadTimeoutMs` (5000ms), every hint is suppressed for the session (`load-failed`) and a `storage-error` event is emitted. Use `onLoadError: 'empty'` only if re-showing dismissed hints is acceptable.
