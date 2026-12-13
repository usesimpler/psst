# `loading`

**Status:** `pending`

Stored hint state hasn't loaded yet. Nothing activates until it does (the hydration gate), so a hint dismissed on another device never flashes up.

## Common causes

- Storage is slow or the GET request is still in flight.
- You're rendering on the server: the engine never loads storage there.

## What to do

- Pass `initialRecords` to `httpAdapter` from a payload you already load (e.g. `/me`) so state is available on first render.
- If it never resolves, check the network tab for `GET {endpoint}`; after `loadTimeoutMs` (5000ms) the engine gives up (see `load-failed`).

See also: [Why didn't my hint show?](../troubleshooting.md)
