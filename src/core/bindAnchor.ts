import type { HintContext, HintEngine, HintState } from './types.js'

export type BindAnchorOptions<Id extends string> = {
  /** Called with the hint's state now and whenever it changes. */
  onChange(state: HintState<Id>): void
  /** Same as the React `autoSeen` option. Default true. */
  autoSeen?: boolean | 'visible'
}

/**
 * Vanilla binding for non-React apps: registers `element` as an anchor for
 * `id`, sets `data-hint`, reports state changes and marks the hint seen.
 * Returns a cleanup function.
 */
export function bindAnchor<Id extends string, Ctx extends HintContext>(
  engine: HintEngine<Id, Ctx>,
  element: Element,
  id: Id,
  options: BindAnchorOptions<Id>,
): () => void {
  const autoSeen = options.autoSeen ?? true
  element.setAttribute('data-hint', id)
  const unregister = engine.register(id, element, { autoSeen })
  let visible = false
  let io: IntersectionObserver | undefined
  if (autoSeen === 'visible' && typeof IntersectionObserver !== 'undefined') {
    io = new IntersectionObserver(
      (entries) => {
        visible = entries.some((e) => e.isIntersecting && e.intersectionRatio >= 0.5)
        check()
      },
      { threshold: 0.5 },
    )
    io.observe(element)
  }
  let last: HintState<Id> | undefined
  function check() {
    const state = engine.getState(id)
    if (state !== last) {
      last = state
      options.onChange(state)
    }
    if (state.isActive && (autoSeen === true || (autoSeen === 'visible' && visible))) engine.markSeen(id)
  }
  const unsubscribe = engine.subscribe(check)
  check()
  return () => {
    unsubscribe()
    io?.disconnect()
    unregister()
  }
}
