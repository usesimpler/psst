# Warning: `default-storage`

No `storage` was passed, so state is kept in `localStorage`. Dismissals won't follow users across devices. Also logged once in production.

## How to fix

Pass `storage: httpAdapter({ endpoint })` and implement the [protocol](../protocol.md).

Warnings are emitted only when `dev` is true, through `onWarning` (default `console.warn`). `createTestEngine` throws them as errors.
