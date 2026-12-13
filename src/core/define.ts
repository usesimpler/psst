import type { DateInput, HintContext, HintDefinition, NormalizedDefinition } from './types.js'

const DEFS = Symbol.for('psst.definitions')

/** Parse a DateInput to epoch ms. Throws on invalid input. */
export function parseDate(value: DateInput, label = 'date'): number {
  let ms: number
  if (typeof value === 'number') ms = value
  else if (value instanceof Date) ms = value.getTime()
  else if (typeof value === 'string') ms = Date.parse(value)
  else ms = NaN
  if (!Number.isFinite(ms)) throw new Error(`[psst] ${label}: invalid date ${JSON.stringify(String(value))}`)
  return ms
}

export type DefinedHints<Ctx, Id extends string> = Record<Id, HintDefinition<Ctx, Id>> & {
  readonly [DEFS]?: NormalizedDefinition<Ctx, Id>[]
}

/**
 * Declare hint definitions. The curried form binds the context type so
 * `audience` is typed without annotations:
 *
 *     const hints = defineHints<AppContext>()({ 'bulk-export': { ... } })
 *
 * Dates are parsed once, here; invalid dates, `expiresAt <= releasedAt`
 * and `requires` cycles throw immediately.
 */
export function defineHints<Ctx extends HintContext = HintContext>() {
  return <const Id extends string>(
    hints: { [K in Id]: HintDefinition<Ctx, NoInfer<Id>> },
  ): DefinedHints<Ctx, Id> => {
    const normalized = normalizeDefinitions<Ctx, Id>(hints as Record<Id, HintDefinition<Ctx, Id>>)
    Object.defineProperty(hints, DEFS, { value: normalized, enumerable: false })
    return hints as DefinedHints<Ctx, Id>
  }
}

/** Normalize definitions (cached if they came from `defineHints`). */
export function normalizeDefinitions<Ctx, Id extends string>(
  hints: Record<Id, HintDefinition<Ctx, Id>>,
): NormalizedDefinition<Ctx, Id>[] {
  const cached = (hints as DefinedHints<Ctx, Id>)[DEFS]
  if (cached) return cached
  const ids = Object.keys(hints) as Id[]
  const known = new Set<string>(ids)
  const out = ids.map((id, index): NormalizedDefinition<Ctx, Id> => {
    const def = hints[id]
    const releasedAt = def.releasedAt !== undefined ? parseDate(def.releasedAt, `hint "${id}" releasedAt`) : undefined
    const expiresAt = def.expiresAt !== undefined ? parseDate(def.expiresAt, `hint "${id}" expiresAt`) : undefined
    if (releasedAt !== undefined && expiresAt !== undefined && expiresAt <= releasedAt) {
      throw new Error(`[psst] hint "${id}": expiresAt must be after releasedAt`)
    }
    if (def.retireAfterMs !== undefined && !(def.retireAfterMs > 0)) {
      throw new Error(`[psst] hint "${id}": retireAfterMs must be a positive number`)
    }
    const requires = (def.requires ?? []) as Id[]
    for (const r of requires) {
      // Only reachable through untyped code; the type checker catches the rest.
      if (!known.has(r)) throw new Error(`[psst] hint "${id}" requires unknown hint "${r}"`)
    }
    return { ...def, id, index, priority: def.priority ?? 0, requires, releasedAt, expiresAt }
  })
  const cycle = findCycle(out)
  if (cycle) throw new Error(`[psst] requires forms a cycle: ${cycle.join(' → ')}`)
  return out
}

function findCycle(defs: { id: string; requires: string[] }[]): string[] | null {
  const byId = new Map(defs.map((d) => [d.id, d]))
  const state = new Map<string, 1 | 2>() // 1 = visiting, 2 = done
  const stack: string[] = []
  const visit = (id: string): string[] | null => {
    if (state.get(id) === 2) return null
    if (state.get(id) === 1) return [...stack.slice(stack.indexOf(id)), id]
    state.set(id, 1)
    stack.push(id)
    for (const r of byId.get(id)?.requires ?? []) {
      const c = visit(r)
      if (c) return c
    }
    stack.pop()
    state.set(id, 2)
    return null
  }
  for (const d of defs) {
    const c = visit(d.id)
    if (c) return c
  }
  return null
}
