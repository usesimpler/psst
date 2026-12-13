# `expired`

**Status:** `ineligible`

The current time is at or after the definition's `expiresAt`.

## Common causes

- The hint's campaign is over.

## What to do

- Delete the definition and its anchors; `psst audit` lists expired hints.
- Extend `expiresAt` if the hint should keep showing.

See also: [Why didn't my hint show?](../troubleshooting.md)
