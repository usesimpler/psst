# `not-in-audience`

**Status:** `ineligible`

The definition's `audience(ctx)` returned false.

## Common causes

- The context doesn't match (wrong plan, role or flag).
- A context key was never set (see the `context-not-set` warning).

## What to do

- Check the current context, and call `setContext` / `useHintContext` when it changes.

See also: [Why didn't my hint show?](../troubleshooting.md)
