# Hint hygiene

Hint definitions rot: months later nobody knows whether a hint can be deleted. psst makes cleanup part of the workflow.

## Writing good definitions

```ts
'bulk-export': {
  description: 'Export many rows at once',   // shown in devtools and audit
  owner: 'data-team',                         // who to ask
  releasedAt: '2026-12-01',
  expiresAt: '2027-03-01',                     // every hint should end
},
'new-badge': { owner: 'growth', retireAfterMs: 14 * DAY },   // passive hints retire after first seen
'help-menu': { owner: 'support', permanent: true },          // rare: opt out explicitly
```

- **Always set an end.** `expiresAt` for popovers, `retireAfterMs` for badges and dots, or `permanent: true` if it really should live forever. Otherwise you'll get the [`no-end-date`](warnings/no-end-date.md) warning.
- **Use literal dates** (ISO strings or top-level constants). `audit` reads definitions without running your code, so computed dates show up as unresolved.
- **Set an owner** so findings can be routed to the right team.
- **Call `engage()` wherever the feature is used**, not only from the hint, so users who already found the feature aren't told about it.

## `psst audit`

`audit` parses your source with `@babel/parser`, an optional peer dependency. Install it as a dev dependency first:

```bash
npm i -D @babel/parser
npx @usesimpler/psst audit --definitions src/hints.ts --src src
```

| Finding | Meaning |
|---|---|
| Expired | Past `expiresAt`. Safe to delete. |
| Orphaned | Defined but never anchored in the source. Safe to delete, or a bug. |
| Dangling | Anchored (`useHint`, `data-hint`, `bindAnchor`) but not defined. |
| Unreachable | `requires` an expired or orphaned hint, so it can never show. |
| No end date | No `expiresAt` or `retireAfterMs`, and not `permanent`. |
| Unowned | No `owner` (only with `--require-owner`). |
| Unresolved anchor | An anchor with a dynamic id (e.g. a template string) that can't be traced. |

Findings are grouped by owner.

## In CI

```yaml
- run: npx @usesimpler/psst audit --fail-on expired:30d,orphaned,dangling,unreachable
```

`--fail-on` takes finding kinds; `expired:30d` fails only on hints expired at least 30 days ago, giving teams a grace period. `--json` gives machine-readable output. In development, the [`expired-in-code`](warnings/expired-in-code.md) warning nudges the same way.

## Deleting a hint

1. Remove the definition and its anchors (`useHint`, `data-hint`, `bindAnchor`).
2. Leave the stored rows. Rows for deleted hints are harmless and can be pruned whenever you like:

```sql
delete from feature_hint_state where hint = 'bulk-export';
```
