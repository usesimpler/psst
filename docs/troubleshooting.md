# Why didn't my hint show?

Open devtools (`<HintDevtools engine={psst} />`) and find the hint. Its **reason code** tells you exactly why. Or call `engine.devtools.explain('my-hint')`.

| Status | Reason | Go to |
|---|---|---|
| `pending` | `loading` | Storage hasn't loaded. [loading](reasons/loading.md) |
| `ineligible` | `load-failed` | Storage failed; everything is suppressed. [load-failed](reasons/load-failed.md) |
| `engaged` / `dismissed` | | The user already resolved it. Preview with `?hints=fresh`. [dismissed](reasons/dismissed.md) |
| `ineligible` | `not-released`, `expired` | Check `releasedAt` / `expiresAt`. Try `?hints=time:+3d`. |
| `ineligible` | `not-in-audience` | `audience(ctx)` returned false. [not-in-audience](reasons/not-in-audience.md) |
| `ineligible` | `prerequisite` | A `requires` hint isn't resolved. [prerequisite](reasons/prerequisite.md) |
| `snoozed` / `retired` | | Time-based; see [snoozed](reasons/snoozed.md), [retired](reasons/retired.md) |
| `eligible` | `no-anchor` | Nothing on screen calls `useHint(id)`. [no-anchor](reasons/no-anchor.md) |
| `queued` | `slot-taken`, `session-limit`, `cooldown` | Arbitration. [slot-taken](reasons/slot-taken.md) |
| `active` | `showing` | The engine says it's showing. If you can't see it, your UI isn't rendering on `isActive`; check the `active-without-render` warning. |
