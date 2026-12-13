# `prerequisite`

**Status:** `ineligible`

A hint listed in `requires` hasn't been resolved (dismissed or engaged) yet. `reason.hint` names it.

## Common causes

- The prerequisite hint hasn't been shown or acted on.
- The prerequisite is expired or never anchored, so this hint can never show (`psst audit` reports it as unreachable).

## What to do

- Resolve the prerequisite first, or remove it from `requires`.

See also: [Why didn't my hint show?](../troubleshooting.md)
