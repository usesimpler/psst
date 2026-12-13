# Warning: `anchor-not-visible`

A hint has been active for 10s while its anchor has never been in the viewport.

## How to fix

The anchor may be below the fold or inside a closed menu. Mount the anchor only when it's visible, or use `autoSeen: 'visible'`.

Warnings are emitted only when `dev` is true, through `onWarning` (default `console.warn`). `createTestEngine` throws them as errors.
