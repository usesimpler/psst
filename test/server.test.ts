// @vitest-environment node
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createApp } from '../examples/express/server.ts'
import { runVerify, formatVerify } from '../src/cli/verify.js'
import { createHintEngine, defineHints, httpAdapter } from '../src/index.js'
import { runAdapterConformance } from '../src/testing/index.js'
import { describe as d, it as i } from 'vitest'

function listen(server: Server) {
  return new Promise<string>((r) =>
    server.listening ? r(url(server)) : server.once('listening', () => r(url(server))),
  )
}
const url = (server: Server) => `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/hints`

let good: Server, buggy: Server
let goodUrl: string, buggyUrl: string
beforeAll(async () => {
  good = createApp().listen(0)
  buggy = createApp({ nullSafe: false }).listen(0)
  goodUrl = await listen(good)
  buggyUrl = await listen(buggy)
})
afterAll(() => {
  good.close()
  buggy.close()
})

describe('Express recipe: verify', () => {
  it('passes against the reference server', async () => {
    const results = await runVerify({ endpoint: goodUrl, scopeReset: `${goodUrl}/__reset` })
    expect(results.filter((r) => !r.ok)).toEqual([])
    expect(results.length).toBeGreaterThanOrEqual(10)
  })

  it('returns 400 with issues for malformed JSON', async () => {
    const res = await fetch(`${goodUrl}/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{oops' })
    expect(res.status).toBe(400)
    expect((await res.json()).issues[0].message).toMatch(/valid JSON/)
  })

  it('catches the non-NULL-safe SQL bug with a diagnosis', async () => {
    const results = await runVerify({ endpoint: buggyUrl })
    const first = results.find((r) => r.name.startsWith('first write'))!
    expect(first.ok).toBe(false)
    expect(first.detail?.diagnosis).toMatch(/coalesce/)
    expect(formatVerify(results)).toMatch(/✗ first write/)
  })
})

let scopeN = 0
runAdapterConformance(
  'httpAdapter + reference server',
  () => httpAdapter({ endpoint: goodUrl, headers: { 'x-user': `conf-${++scopeN}-${Date.now()}` }, queueStorage: null }),
  { describe: d, it: i },
)

describe('httpAdapter end to end', () => {
  it('cross-device: a dismissal on one device is loaded on another', async () => {
    const hints = defineHints()({ 'bulk-export': { expiresAt: '2099-01-01' } })
    const headers = { 'x-user': `e2e-${Date.now()}` }
    const deviceA = createHintEngine({ hints, storage: httpAdapter({ endpoint: goodUrl, headers, queueStorage: null }), server: false, dev: false })
    await deviceA.ready
    deviceA.register('bulk-export')
    expect(deviceA.getState('bulk-export').status).toBe('active')
    deviceA.dismiss('bulk-export')
    await new Promise((r) => setTimeout(r, 100))

    const deviceB = createHintEngine({ hints, storage: httpAdapter({ endpoint: goodUrl, headers, queueStorage: null }), server: false, dev: false })
    deviceB.register('bulk-export')
    expect(deviceB.getState('bulk-export').status).toBe('pending') // hydration gate: never flashes
    await deviceB.ready
    expect(deviceB.getState('bulk-export').status).toBe('dismissed')
  })
})
