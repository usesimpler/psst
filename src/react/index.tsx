import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type FC,
  type ReactNode,
  type RefCallback,
} from 'react'
import { makeState } from '../core/status.js'
import type { HintContext, HintEngine, HintState, Snapshot } from '../core/types.js'

export type UseHintOptions = {
  /**
   * - `true` (default): mark seen when the hint becomes active.
   * - `'visible'`: mark seen when active and the anchor is ≥50% in the viewport. Requires `anchorProps()`.
   * - `false`: call `markSeen()` yourself.
   */
  autoSeen?: boolean | 'visible'
}

export type UseHintResult<Id extends string> = HintState<Id> & {
  markSeen(): void
  dismiss(): void
  engage(): void
  snooze(durationMs: number): void
  /** Spread on the anchor element: passes it to the engine and sets `data-hint`. */
  anchorProps(): { ref: RefCallback<Element>; 'data-hint': Id }
  /** Spread on a Radix/shadcn/Ark-style popover root. Closing it dismisses the hint. */
  popoverProps(): { open: boolean; onOpenChange(open: boolean): void }
}

// One context shared by every set of hooks, so a provider can swap in any engine.
const EngineContext = createContext<HintEngine<any, any> | null>(null)

const pendingStates = new Map<string, HintState<any>>()
function serverState<Id extends string>(id: Id): HintState<Id> {
  let s = pendingStates.get(id)
  if (!s) pendingStates.set(id, (s = makeState(id, 'pending', { code: 'loading' }, undefined)))
  return s as HintState<Id>
}

export function HintProvider<Id extends string, Ctx extends HintContext>(props: {
  engine: HintEngine<Id, Ctx>
  children?: ReactNode
}) {
  return <EngineContext.Provider value={props.engine}>{props.children}</EngineContext.Provider>
}

/**
 * Create type-safe hooks bound to an engine. Hooks read the nearest
 * `HintProvider` when one exists (tests, Storybook) and fall back to the
 * bound engine otherwise, so apps don't need a provider.
 */
export function createHintHooks<Id extends string, Ctx extends HintContext>(engine: HintEngine<Id, Ctx>) {
  function useEngine(): HintEngine<Id, Ctx> {
    return (useContext(EngineContext) as HintEngine<Id, Ctx> | null) ?? engine
  }

  function useHint(id: Id, options: UseHintOptions = {}): UseHintResult<Id> {
    const e = useEngine()
    const autoSeen = options.autoSeen ?? true
    const state = useSyncExternalStore(
      e.subscribe,
      () => e.getState(id),
      () => serverState(id),
    )
    const [element, setElement] = useState<Element | null>(null)
    const usedAnchorProps = useRef(false)

    // Register the anchor for the component's lifetime. When anchorProps() is
    // used, wait for the element so it's passed to the engine.
    useEffect(() => {
      if (usedAnchorProps.current && !element) return
      return e.register(id, element, { autoSeen })
    }, [e, id, element, autoSeen])

    // autoSeen: true
    useEffect(() => {
      if (autoSeen === true && state.isActive) e.markSeen(id)
    }, [e, id, autoSeen, state.isActive])

    // autoSeen: 'visible'
    useEffect(() => {
      if (autoSeen !== 'visible' || !state.isActive || !element) return
      if (typeof IntersectionObserver === 'undefined') {
        e.markSeen(id)
        return
      }
      const io = new IntersectionObserver(
        (entries) => {
          if (entries.some((en) => en.isIntersecting && en.intersectionRatio >= 0.5)) {
            e.markSeen(id)
            io.disconnect()
          }
        },
        { threshold: 0.5 },
      )
      io.observe(element)
      return () => io.disconnect()
    }, [e, id, autoSeen, state.isActive, element])

    const ref = useCallback<RefCallback<Element>>((node) => setElement(node), [])
    const markSeen = useCallback(() => e.markSeen(id), [e, id])
    const dismiss = useCallback(() => e.dismiss(id), [e, id])
    const engage = useCallback(() => e.engage(id), [e, id])
    const snooze = useCallback((ms: number) => e.snooze(id, ms), [e, id])
    const isActive = state.isActive

    return useMemo(
      () => ({
        ...state,
        markSeen,
        dismiss,
        engage,
        snooze,
        anchorProps: () => {
          usedAnchorProps.current = true
          return { ref, 'data-hint': id }
        },
        popoverProps: () => ({
          open: isActive,
          onOpenChange: (open: boolean) => {
            if (!open && isActive) dismiss()
          },
        }),
      }),
      [state, markSeen, dismiss, engage, snooze, ref, id, isActive],
    )
  }

  function useHintSnapshot(): Snapshot<Id> {
    const e = useEngine()
    return useSyncExternalStore(e.subscribe, e.getSnapshot, e.getSnapshot)
  }

  /** Keep engine context in sync with render values. Calls `setContext` when values change. */
  function useHintContext(update: Partial<Ctx>): void {
    const e = useEngine()
    const key = JSON.stringify(update, (_k, v) => (typeof v === 'function' ? String(v) : v))
    const latest = useRef(update)
    latest.current = update
    useEffect(() => {
      e.setContext(latest.current)
    }, [e, key])
  }

  return {
    HintProvider: HintProvider as FC<{ engine: HintEngine<Id, Ctx>; children?: ReactNode }>,
    useHint,
    useHintSnapshot,
    useHintContext,
  }
}

export type { HintState, Snapshot } from '../core/types.js'
