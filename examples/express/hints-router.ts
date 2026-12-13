import express, { type ErrorRequestHandler, type Request, type Router } from 'express'
import { collapseEvents, parseEventsRequest } from '@usesimpler/psst/protocol'
import type { HintStore } from './hint-store.ts'

export type HintsRouterOptions = {
  store: HintStore
  /**
   * Derive the scope from the authenticated session. NEVER read it from the
   * request body, query or a client-controlled header. Return null when
   * there's no session.
   */
  getScope(req: Request): string | null | Promise<string | null>
  /** Called with events that failed validation and were dropped. */
  onDropped?(dropped: unknown[], req: Request): void
}

/**
 * Implements the psst HTTP protocol:
 *
 *   GET  /         → 200 { records }
 *   POST /events   → 204 | 400 { issues }
 *
 * Mount it wherever your httpAdapter endpoint points:
 *   app.use('/api/hints', hintsRouter({ store, getScope }))
 */
export function hintsRouter({ store, getScope, onDropped }: HintsRouterOptions): Router {
  const router = express.Router()

  router.get('/', async (req, res, next) => {
    try {
      const scope = await getScope(req)
      if (!scope) return void res.status(401).json({ error: 'unauthenticated' })
      res.set('cache-control', 'no-store').json({ records: await store.load(scope) })
    } catch (error) {
      next(error)
    }
  })

  router.post('/events', express.json({ limit: '64kb' }), async (req, res, next) => {
    try {
      const scope = await getScope(req)
      if (!scope) return void res.status(401).json({ error: 'unauthenticated' })

      // express.json() leaves req.body undefined when there's no JSON body.
      const parsed = parseEventsRequest(req.body)
      if (!parsed.ok) return void res.status(400).json({ issues: parsed.issues })
      if (parsed.dropped.length) onDropped?.(parsed.dropped, req)

      // One upsert per hint, not per event.
      for (const [hint, record] of Object.entries(collapseEvents(parsed.value.events))) {
        await store.apply(scope, hint, record)
      }
      res.status(204).end()
    } catch (error) {
      next(error)
    }
  })

  // Malformed JSON → 400 with issues (the protocol's shape), not Express's HTML error page.
  const jsonErrors: ErrorRequestHandler = (error, _req, res, next) => {
    if (error?.type === 'entity.parse.failed') {
      return void res.status(400).json({ issues: [{ path: '(root)', message: 'body must be valid JSON' }] })
    }
    if (error?.type === 'entity.too.large') {
      return void res.status(400).json({ issues: [{ path: '(root)', message: 'body too large' }] })
    }
    next(error)
  }
  router.use(jsonErrors)

  return router
}
