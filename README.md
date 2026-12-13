# psst

A polite tap on the shoulder for new features.

`@usesimpler/psst` is a headless library that decides **which** new-feature hint (popover, tooltip, badge) to show, **when**, and **why**, and remembers what each user did with it across devices. It renders nothing; your UI draws the hints.

- **Headless**: state and decisions only.
- **Arbitration**: priority, no flicker, session limits and cooldowns.
- **Cross-device memory** with order-independent min/max merging. No migrations when rules change.
- **Backend-agnostic**: a small HTTP protocol plus `psst verify` to check your server.
- **Debuggable**: every status comes with a typed reason code.
- **Zero runtime dependencies** in the core.

## Documentation

Docs live in [`docs/`](docs/README.md): backends, protocol, UI recipes, testing, hint hygiene, troubleshooting, and a page for every reason and warning code.

## Quick start

```bash
npm i @usesimpler/psst
```

```ts
// src/hints.ts
import { defineHints, createHintEngine } from '@usesimpler/psst'
import { createHintHooks } from '@usesimpler/psst/react'

export const hints = defineHints<{ plan: 'free' | 'pro' }>()({
  'bulk-export': { description: 'Export many rows at once', owner: 'data-team', expiresAt: '2027-03-01' },
})

export const psst = createHintEngine({ hints })
export const { useHint, useHintContext, HintProvider } = createHintHooks(psst)
```

```tsx
const hint = useHint('bulk-export')

return (
  <Popover {...hint.popoverProps()}>
    <PopoverTrigger asChild>
      <Button {...hint.anchorProps()} onClick={() => { hint.engage(); exportRows() }}>Export</Button>
    </PopoverTrigger>
    <PopoverContent>Export many rows at once.</PopoverContent>
  </Popover>
)
```

That's it. Without `storage`, state lives in `localStorage` (and you'll get a `default-storage` warning reminding you that it won't follow users across devices).

## Persistence

```ts
import { createHintEngine, httpAdapter } from '@usesimpler/psst'

const psst = createHintEngine({
  hints,
  storage: httpAdapter({
    endpoint: '/api/hints',
    scope: currentUser.id,                 // keys the offline queue and cross-tab channel
    initialRecords: bootstrap.hintRecords, // optional: hydrate on first render with no extra request
  }),
})
```

On the server, start from the [Express recipe](docs/backends.md#express), or implement the [protocol](docs/protocol.md) in any backend (`@usesimpler/psst/protocol` has the validator and merge helpers). Then check it:

```bash
npx @usesimpler/psst verify http://localhost:3000/api/hints --header "Cookie: session=…"
```

Delivery: dismissals, engagements and snoozes are sent immediately with `keepalive`; `seen` is batched. Unsent events persist per scope and are resent on the next start. 4xx drops the batch (and emits `storage-error`); 5xx and network errors retry with backoff.

## Definitions

```ts
type HintDefinition = {
  description?: string
  owner?: string
  priority?: number              // higher wins when filling a free slot; default 0
  releasedAt?: DateInput         // epoch ms, ISO string or Date
  expiresAt?: DateInput
  audience?: (ctx) => boolean
  requires?: HintId[]            // must be dismissed or engaged first
  retireAfterMs?: number         // passive hints: retire this long after first seen
  permanent?: true               // opts out of the no-end-date warning
}
```

## Statuses and reasons

`useHint(id)` and `engine.getState(id)` return `{ status, isActive, reason, message }`. `reason.code` is stable API; `message` is not. See [Why didn't my hint show?](docs/troubleshooting.md) and the page for each [reason code](docs/reasons).

## Policy

```ts
createHintEngine({ hints, policy: { maxConcurrent: 1, maxPerSession: 3, cooldownMs: 60_000, unmountGraceMs: 500 } })
```

## Devtools and overrides

```tsx
import { HintDevtools } from '@usesimpler/psst/devtools'
<HintDevtools engine={psst} />   // renders nothing when dev is false
```

URL overrides (development by default; `urlOverrides: true` to enable elsewhere). They never write to storage:

| | |
|---|---|
| `?hints=force:bulk-export,saved-views` | force-show |
| `?hints=hide:bulk-export` | force-hide |
| `?hints=fresh` | fresh-user sandbox |
| `?hints=time:+3d` | clock offset (`h`, `d`, `w`) |
| `?hints=off` | suppress all |

Combine with repeated params: `?hints=fresh&hints=time:+1w`.

## Testing

```ts
import { createTestEngine } from '@usesimpler/psst/testing'

const { engine, clock, storage } = createTestEngine({ hints, seed: { 'bulk-export': { dismissedAt: 1 } } })
render(<HintProvider engine={engine}><Toolbar /></HintProvider>)
clock.advance(86_400_000)
```

`createTestEngine` uses memory storage and a manual clock, is hydrated immediately, and throws development warnings as errors. Custom adapters: `runAdapterConformance('my adapter', () => makeAdapter())`.

## Hint hygiene

```bash
npm i -D @babel/parser   # optional peer dependency, needed only by audit
npx @usesimpler/psst audit --definitions src/hints.ts --src src --fail-on expired:30d,orphaned
```

Reports expired, orphaned, dangling and unreachable hints, hints with no end date, and (with `--require-owner`) unowned hints, grouped by owner. Definitions are read statically, so dates should be literals (ISO strings or top-level constants).

## Non-React apps

```ts
import { bindAnchor } from '@usesimpler/psst'
const cleanup = bindAnchor(psst, button, 'bulk-export', { onChange: (s) => (tip.hidden = !s.isActive) })
```

## Entry points

| | |
|---|---|
| `@usesimpler/psst` | `defineHints`, `createHintEngine`, adapters, `bindAnchor`, types |
| `@usesimpler/psst/react` | `createHintHooks`, `HintProvider` |
| `@usesimpler/psst/devtools` | `HintDevtools` |
| `@usesimpler/psst/protocol` | server types, validators, merge helpers, JSON Schema |
| `@usesimpler/psst/testing` | `createManualClock`, `createTestEngine`, `runAdapterConformance` |
| `psst` (bin) | `verify`, `audit` |
