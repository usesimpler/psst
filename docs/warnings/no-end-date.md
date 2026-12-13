# Warning: `no-end-date`

A hint has no `expiresAt`, no `retireAfterMs`, and isn't marked `permanent`. Hints without an end date rot: months later nobody knows whether they can be deleted.

## How to fix

Add `expiresAt` (popovers), `retireAfterMs` (badges and dots), or `permanent: true` if it really should live forever.

Warnings are emitted only when `dev` is true, through `onWarning` (default `console.warn`). `createTestEngine` throws them as errors.
