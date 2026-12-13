/**
 * Runnable Express backend for psst.
 *
 *   node examples/express/server.ts            # Node ≥ 23.6 runs TypeScript directly
 *   npx @usesimpler/psst verify http://localhost:3030/api/hints
 */
import express from 'express'
import { sqliteHintStore } from './hint-store.ts'
import { hintsRouter } from './hints-router.ts'

export function createApp(options: { nullSafe?: boolean; file?: string } = {}) {
  const store = sqliteHintStore(options)
  const app = express()

  // DEMO ONLY: stands in for your auth middleware. In a real app, use the
  // signed-in user from the session (e.g. req.user.id), never a header the
  // client controls.
  const demoScope = (req: express.Request) => `user:${req.get('x-user') ?? 'demo'}`

  app.use(
    '/api/hints',
    hintsRouter({
      store,
      getScope: demoScope,
      onDropped: (dropped) => console.warn('hint events dropped', dropped),
    }),
  )

  // Test-only: lets `psst verify --scope-reset` start from a clean scope. Don't ship this.
  app.post('/api/hints/__reset', (req, res) => {
    store.reset(demoScope(req))
    res.status(204).end()
  })

  return app
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const port = Number(process.env.PORT ?? 3030)
  createApp({ file: process.env.DB ?? ':memory:' }).listen(port, () =>
    console.log(`psst Express backend on http://localhost:${port}/api/hints`),
  )
}
