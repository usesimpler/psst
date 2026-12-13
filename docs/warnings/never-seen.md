# Warning: `never-seen`

A hint has been active for 5s, `autoSeen` is `false`, and `markSeen()` was never called. Without `firstSeenAt`, `retireAfterMs` never starts.

## How to fix

Call `markSeen()` when the hint is actually shown, or use `autoSeen: true` / `'visible'`.

Warnings are emitted only when `dev` is true, through `onWarning` (default `console.warn`). `createTestEngine` throws them as errors.
