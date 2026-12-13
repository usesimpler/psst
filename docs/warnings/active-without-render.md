# Warning: `active-without-render`

A hint is active but no element with its `data-hint` attribute is in the document. The UI likely ignores `isActive`, or doesn't spread `anchorProps()`.

## How to fix

Spread `anchorProps()` on the anchor and render the hint when `isActive` is true.

Warnings are emitted only when `dev` is true, through `onWarning` (default `console.warn`). `createTestEngine` throws them as errors.
