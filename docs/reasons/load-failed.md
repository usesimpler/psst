# `load-failed`

**Status:** `ineligible`

Storage failed to load or timed out and `onLoadError` is `'suppress'` (the default), so every hint is suppressed for this session. Showing nothing is safer than re-showing dismissed hints.

## Common causes

- The GET endpoint returned an error or invalid JSON.
- The request took longer than `loadTimeoutMs`.

## What to do

- Look for a `storage-error` event in the devtools event log.
- Fix the endpoint, or raise `loadTimeoutMs`.
- Use `onLoadError: 'empty'` only if re-showing hints is acceptable.

See also: [Why didn't my hint show?](../troubleshooting.md)
