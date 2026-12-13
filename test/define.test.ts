import { describe, expect, it } from 'vitest'
import { defineHints } from '../src/index.js'

describe('defineHints', () => {
  it('parses ISO dates and keeps literal ids', () => {
    const hints = defineHints<{ plan: string }>()({
      a: { expiresAt: '2027-03-01', audience: (ctx) => ctx.plan === 'pro' },
      b: { requires: ['a'], permanent: true },
    })
    expect(Object.keys(hints)).toEqual(['a', 'b'])
    expect(() =>
      // @ts-expect-error unknown prerequisite id is a type error
      defineHints()({ c: { requires: ['nope'], permanent: true } }),
    ).toThrow(/unknown hint "nope"/)
  })

  it('throws on invalid dates, naming the hint and field', () => {
    expect(() => defineHints()({ x: { expiresAt: 'not a date' } })).toThrow(/hint "x" expiresAt/)
  })

  it('throws when expiresAt is before releasedAt', () => {
    expect(() => defineHints()({ x: { releasedAt: '2027-01-01', expiresAt: '2026-01-01' } })).toThrow(/after releasedAt/)
  })

  it('throws on requires cycles, naming the cycle', () => {
    expect(() =>
      defineHints()({ a: { requires: ['b'], permanent: true }, b: { requires: ['a'], permanent: true } }),
    ).toThrow('a → b → a')
  })
})
