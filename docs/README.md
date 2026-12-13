# psst documentation

- [Quick start](../README.md#quick-start): a working hint with no backend
- [Persistence and backends](backends.md): `httpAdapter`, the Express recipe, `verify`
- [HTTP protocol](protocol.md): endpoints, validation, merge rules, SQL
- [UI recipes](ui-recipes.md): Radix, shadcn/ui, Floating UI, Headless UI, Mantine, badges
- [Testing](testing.md): `createTestEngine`, React tests, adapter conformance
- [Hint hygiene](hygiene.md): good definitions, end dates, owners, `audit` in CI
- [Why didn't my hint show?](troubleshooting.md)

## Reason codes

Every hint status has a reason. `reason.code` is stable API; messages are not.

| Code | Status |
|---|---|
| [`loading`](reasons/loading.md) | `pending` |
| [`load-failed`](reasons/load-failed.md) | `ineligible` |
| [`engaged`](reasons/engaged.md) | `engaged` |
| [`dismissed`](reasons/dismissed.md) | `dismissed` |
| [`not-released`](reasons/not-released.md) | `ineligible` |
| [`expired`](reasons/expired.md) | `ineligible` |
| [`not-in-audience`](reasons/not-in-audience.md) | `ineligible` |
| [`prerequisite`](reasons/prerequisite.md) | `ineligible` |
| [`snoozed`](reasons/snoozed.md) | `snoozed` |
| [`retired`](reasons/retired.md) | `retired` |
| [`no-anchor`](reasons/no-anchor.md) | `eligible` |
| [`slot-taken`](reasons/slot-taken.md) | `queued` |
| [`session-limit`](reasons/session-limit.md) | `queued` |
| [`cooldown`](reasons/cooldown.md) | `queued` |
| [`forced`](reasons/forced.md) | `active` / `ineligible` |
| [`showing`](reasons/showing.md) | `active` |

## Warning codes

[`no-end-date`](warnings/no-end-date.md) ·
[`default-storage`](warnings/default-storage.md) ·
[`unknown-hint`](warnings/unknown-hint.md) ·
[`duplicate-anchor`](warnings/duplicate-anchor.md) ·
[`never-seen`](warnings/never-seen.md) ·
[`anchor-not-visible`](warnings/anchor-not-visible.md) ·
[`active-without-render`](warnings/active-without-render.md) ·
[`context-not-set`](warnings/context-not-set.md) ·
[`expired-in-code`](warnings/expired-in-code.md)
