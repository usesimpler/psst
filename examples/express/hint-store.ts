import { DatabaseSync } from 'node:sqlite'
import type { HintRecord } from '@usesimpler/psst/protocol'

/** What the router needs from persistence. Implement it over any database. */
export interface HintStore {
  /** All records for one scope. Epoch ms; omit unset fields. */
  load(scope: string): Promise<Record<string, HintRecord>>
  /** Merge one collapsed record with the min/max rules. */
  apply(scope: string, hint: string, record: HintRecord): Promise<void>
}

/**
 * SQLite store using Node's built-in `node:sqlite` (Node ≥ 22.5).
 * For PostgreSQL, use the upsert in docs/protocol.md with the same interface.
 */
export function sqliteHintStore(options: { file?: string; nullSafe?: boolean } = {}): HintStore & {
  reset(scope: string): void
} {
  const db = new DatabaseSync(options.file ?? ':memory:')
  db.exec(`
    create table if not exists feature_hint_state (
      scope_key     text    not null,
      hint          text    not null,
      first_seen_at integer,             -- epoch ms (SQLite has no timestamptz)
      dismissed_at  integer,
      engaged_at    integer,
      snoozed_until integer,
      updated_at    integer not null,    -- diagnostics only; never sent to clients
      primary key (scope_key, hint)
    )`)

  // SQLite's two-argument min()/max() return NULL if either argument is NULL,
  // which would discard the first write to each column, so use the NULL-safe
  // form. `nullSafe: false` reproduces the bug (the tests use it to check verify).
  const col = (fn: 'min' | 'max', c: string) =>
    options.nullSafe === false
      ? `${fn}(s.${c}, excluded.${c})`
      : `${fn}(coalesce(s.${c}, excluded.${c}), coalesce(excluded.${c}, s.${c}))`

  const upsert = db.prepare(`
    insert into feature_hint_state as s
      (scope_key, hint, first_seen_at, dismissed_at, engaged_at, snoozed_until, updated_at)
    values (?, ?, ?, ?, ?, ?, ?)
    on conflict (scope_key, hint) do update set
      first_seen_at = ${col('min', 'first_seen_at')},
      dismissed_at  = ${col('max', 'dismissed_at')},
      engaged_at    = ${col('max', 'engaged_at')},
      snoozed_until = ${col('max', 'snoozed_until')},
      updated_at    = excluded.updated_at`)

  const select = db.prepare(
    'select hint, first_seen_at, dismissed_at, engaged_at, snoozed_until from feature_hint_state where scope_key = ?',
  )

  return {
    async load(scope) {
      const records: Record<string, HintRecord> = Object.create(null)
      for (const row of select.all(scope) as Record<string, number | string | null>[]) {
        const r: HintRecord = {}
        if (row.first_seen_at != null) r.firstSeenAt = Number(row.first_seen_at)
        if (row.dismissed_at != null) r.dismissedAt = Number(row.dismissed_at)
        if (row.engaged_at != null) r.engagedAt = Number(row.engaged_at)
        if (row.snoozed_until != null) r.snoozedUntil = Number(row.snoozed_until)
        records[row.hint as string] = r
      }
      return records
    },
    async apply(scope, hint, r) {
      upsert.run(scope, hint, r.firstSeenAt ?? null, r.dismissedAt ?? null, r.engagedAt ?? null, r.snoozedUntil ?? null, Date.now())
    },
    reset(scope) {
      db.prepare('delete from feature_hint_state where scope_key = ?').run(scope)
    },
  }
}
