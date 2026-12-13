# HTTP protocol

The protocol is the integration contract. Implement it in any backend, then run:

```
npx @usesimpler/psst verify https://staging.example.com/api/hints --header "Cookie: session=…"
```

## Endpoints

```
GET  {endpoint}
  → 200 { "records": { "<hint>": { "firstSeenAt"?, "dismissedAt"?, "engagedAt"?, "snoozedUntil"? } } }

POST {endpoint}/events
  ← { "events": HintEvent[] }
  → 204                       valid events applied
  → 400 { "issues": Issue[] } malformed request; nothing applied
```

Timestamps are epoch milliseconds. Unset fields are omitted, never `null`.

**Events are merged, not logged.** Store one record per (scope, hint), not one row per event.

| Event | Field | Merge |
|---|---|---|
| `{ hint, type: 'seen', at }` | `firstSeenAt` | min |
| `{ hint, type: 'dismissed', at }` | `dismissedAt` | max |
| `{ hint, type: 'engaged', at }` | `engagedAt` | max |
| `{ hint, type: 'snoozed', at, until }` | `snoozedUntil` ← `until` | max |

## Server responsibilities

1. **Derive the scope from the authenticated session. Never accept it from the request.**
2. Validate with `parseEventsRequest` (or the rules below).
3. Apply events with the merge rules: `collapseEvents` gives one record per hint.
4. Accept unknown hint ids.

## Validation

Rejected (400, nothing applied): body not a JSON object; `events` missing or not an array; more than 100 events.

Dropped individually (others still apply): `hint` not a non-empty string ≤128 chars, or `__proto__`/`constructor`/`prototype`; unknown `type`; `at` not a positive safe integer; `snoozed` without a valid `until`.

Examples:

```jsonc
// 204: the unknown type is dropped, the dismissal applies
{ "events": [ { "hint": "a", "type": "dismissed", "at": 1765584000000 },
              { "hint": "a", "type": "future-type", "at": 1765584000000 } ] }

// 400 { "issues": [{ "path": "events", "message": "events must be an array" }] }
{ "events": "nope" }
```

JSON Schema (draft 2020-12) is exported as `jsonSchema.eventsRequest` and `jsonSchema.loadResponse` from `@usesimpler/psst/protocol`.

## PostgreSQL

```sql
create table feature_hint_state (
  scope_key text not null, hint text not null,
  first_seen_at timestamptz, dismissed_at timestamptz,
  engaged_at timestamptz, snoozed_until timestamptz,
  updated_at timestamptz not null default now(),
  primary key (scope_key, hint)
);

insert into feature_hint_state as s
  (scope_key, hint, first_seen_at, dismissed_at, engaged_at, snoozed_until)
values ($1, $2, $3, $4, $5, $6)
on conflict (scope_key, hint) do update set
  first_seen_at = least(s.first_seen_at,    excluded.first_seen_at),
  dismissed_at  = greatest(s.dismissed_at,  excluded.dismissed_at),
  engaged_at    = greatest(s.engaged_at,    excluded.engaged_at),
  snoozed_until = greatest(s.snoozed_until, excluded.snoozed_until),
  updated_at    = now();
```

## MySQL and SQLite

`GREATEST`/`LEAST` (MySQL) and two-argument `max()`/`min()` (SQLite) return NULL if any argument is NULL, which silently discards the first write to each column. Use the NULL-safe form:

```sql
dismissed_at = greatest(coalesce(s.dismissed_at, excluded.dismissed_at),
                        coalesce(excluded.dismissed_at, s.dismissed_at))
```

`verify` checks this specifically. See the [Express recipe](backends.md#express) for a complete, tested backend.
