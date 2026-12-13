import { defineHints } from '@usesimpler/psst'

const DAY = 86_400_000
const RELEASED = '2026-06-01'

export const hints = defineHints<{ plan: string }>()({
  'old-thing': { owner: 'growth', expiresAt: '2026-01-01' },
  'needs-old': { owner: 'growth', requires: ['old-thing'], expiresAt: '2027-06-01' },
  'bulk-export': { owner: 'data-team', releasedAt: RELEASED, expiresAt: '2027-03-01' },
  'never-anchored': { owner: 'data-team', expiresAt: '2027-03-01' },
  'forever': {},
  'badge': { retireAfterMs: 14 * DAY },
})
