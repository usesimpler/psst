# Testing

## Unit tests

```ts
import { createTestEngine } from '@usesimpler/psst/testing'
import { hints } from '../src/hints'

const { engine, clock, storage } = createTestEngine({
  hints,
  now: '2026-12-01',                                     // default 2030-01-01
  seed: { 'bulk-export': { dismissedAt: 1 } },
  context: { plan: 'pro' },
})

engine.register('saved-views')
expect(engine.getState('saved-views').status).toBe('active')

engine.snooze('saved-views', 86_400_000)
clock.advance(86_400_000)                                // runs due timers in order
expect(engine.getState('saved-views').status).toBe('active')

expect(storage.records['saved-views']).toMatchObject({ snoozedUntil: expect.any(Number) })
```

`createTestEngine` gives you:

- memory storage (`storage.records`, `storage.writes`)
- a manual clock (`advance`, `set`): no global fake timers needed
- an engine that is already hydrated
- development warnings thrown as errors, so mistakes fail tests. Pass `onWarning` to collect them instead.

Set `now` to a date inside your hints' `releasedAt`/`expiresAt` window, or every hint will report `not-released` or `expired`.

## React tests

```tsx
import { render, screen } from '@testing-library/react'
import { createTestEngine } from '@usesimpler/psst/testing'
import { HintProvider } from '../src/hints'

const { engine } = createTestEngine({ hints, now: '2026-12-01' })
render(<HintProvider engine={engine}><Toolbar /></HintProvider>)
expect(screen.getByRole('dialog')).toBeInTheDocument()
```

Hooks read the nearest `HintProvider`, so components under test use the test engine instead of your app's.

## Storybook

Until the Storybook addon ships, wrap stories in `HintProvider` with a `createTestEngine` engine, and use `engine.devtools.force(id)` to show a specific hint.

## End-to-end tests

Use URL overrides and `data-hint` attributes:

```ts
await page.goto('/reports?hints=fresh&hints=force:saved-views')
await expect(page.locator('[data-hint="saved-views"]')).toBeVisible()
```

URL overrides are on in development by default; pass `urlOverrides: true` to enable them in other builds.

## Custom storage adapters

```ts
import { describe, it } from 'vitest'
import { runAdapterConformance } from '@usesimpler/psst/testing'

runAdapterConformance('graphqlAdapter', () => graphqlAdapter({ client: freshClient() }), { describe, it })
```

Each call to the factory must return an adapter over an empty store. The suite checks empty loads, persistence, min/max merging for each field, out-of-order writes and idempotent retries. `describe`/`it` can be omitted when your test runner provides globals.
