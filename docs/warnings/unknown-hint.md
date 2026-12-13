# Warning: `unknown-hint`

`register`, `useHint` or an action was called with an id that isn't in the definitions. Only reachable through untyped or dynamic code.

## How to fix

Fix the id, or add the definition. `psst audit` lists dangling anchors.

Warnings are emitted only when `dev` is true, through `onWarning` (default `console.warn`). `createTestEngine` throws them as errors.
