# `slot-taken`

**Status:** `queued`

All `maxConcurrent` slots are taken by the hints in `reason.by`. Active hints are never displaced by higher-priority ones (no flicker); this one shows when a slot frees up.

## Common causes

- Another hint is showing.

## What to do

- Resolve the active hint, raise `policy.maxConcurrent`, or adjust priorities (priority only applies when filling a free slot).

See also: [Why didn't my hint show?](../troubleshooting.md)
