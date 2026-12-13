# Warning: `expired-in-code`

A hint expired more than 30 days ago and is still defined.

## How to fix

Delete the definition and its anchors. Run `psst audit --fail-on expired:30d` in CI.

Warnings are emitted only when `dev` is true, through `onWarning` (default `console.warn`). `createTestEngine` throws them as errors.
