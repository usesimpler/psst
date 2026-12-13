# `no-anchor`

**Status:** `eligible`

The hint could show, but no anchor for it is mounted.

## Common causes

- The component calling `useHint(id)` isn't rendered on this screen.
- The anchor unmounted.

## What to do

- Render the component with `useHint`, or call `engine.register(id, element)`.
- Hover the hint in devtools to see where its anchors are.

See also: [Why didn't my hint show?](../troubleshooting.md)
