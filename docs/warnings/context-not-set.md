# Warning: `context-not-set`

An `audience` function read a context key that was never set, so it probably evaluated against `undefined`.

## How to fix

Pass the key in `context`, or call `setContext` / `useHintContext` before the hint is evaluated.

Warnings are emitted only when `dev` is true, through `onWarning` (default `console.warn`). `createTestEngine` throws them as errors.
