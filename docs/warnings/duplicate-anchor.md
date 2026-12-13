# Warning: `duplicate-anchor`

Two anchor elements for the same hint are mounted at once, so the hint may render twice.

## How to fix

Render the hint from a single anchor, or make sure only one instance of the component is mounted.

Warnings are emitted only when `dev` is true, through `onWarning` (default `console.warn`). `createTestEngine` throws them as errors.
