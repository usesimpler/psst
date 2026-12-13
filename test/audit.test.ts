// @vitest-environment node
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { failingFindings, formatAudit, parseFailOn, runAudit } from '../src/cli/audit.js'

const cwd = fileURLToPath(new URL('./fixtures/app', import.meta.url))

describe('audit', () => {
  it('reports expired, orphaned, dangling, unreachable, no-end-date and unresolved anchors', async () => {
    const report = await runAudit({ cwd, definitions: 'src/hints.ts', src: 'src', now: Date.UTC(2026, 11, 13), requireOwner: true })
    const by = (kind: string) => report.findings.filter((f) => f.kind === kind).map((f) => f.hint ?? f.location)
    expect(by('expired')).toEqual(['old-thing'])
    expect(by('orphaned')).toEqual(['never-anchored'])
    expect(by('dangling')).toEqual(['typo-hint']) // form.register('email') is not reported
    expect(by('unreachable')).toEqual(['needs-old'])
    expect(by('no-end-date')).toEqual(['forever']) // badge uses retireAfterMs
    expect(by('unowned')).toEqual(['forever', 'badge'])
    expect(by('unresolved-anchor')).toEqual(['src/Toolbar.tsx:5'])
    expect(report.definitions.find((d) => d.id === 'bulk-export')?.releasedAt).toBe(Date.parse('2026-06-01'))

    const fail = failingFindings(report, parseFailOn('expired:30d,orphaned'))
    expect(fail.map((f) => f.hint)).toEqual(['old-thing', 'never-anchored'])
    expect(failingFindings(report, parseFailOn('expired:400d'))).toEqual([])
    const text = formatAudit(report, fail)
    expect(text).toMatch(/^growth$/m)
    expect(text).toMatch(/^data-team$/m)
  })
})
