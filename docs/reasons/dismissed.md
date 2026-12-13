# `dismissed`

**Status:** `dismissed`

The user dismissed the hint. Dismissals are monotonic: a late or replayed write can never un-dismiss.

## Common causes

- The user clicked "Got it", pressed Escape, or the popover closed (`popoverProps().onOpenChange(false)`).

## What to do

- Working as intended. Use the "fresh user" sandbox or `?hints=fresh` to preview it again without touching real data.

See also: [Why didn't my hint show?](../troubleshooting.md)
