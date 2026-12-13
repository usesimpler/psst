import { lazy, Suspense } from 'react'
import type { HintEngine } from '../core/types.js'

const Panel = lazy(() => import('./panel.js'))

export type HintDevtoolsProps = {
  engine: HintEngine<any, any>
  /** Start expanded. Default false. */
  initialOpen?: boolean
  position?: 'bottom-right' | 'bottom-left' | 'top-right' | 'top-left'
}

/**
 * Floating devtools panel. Renders nothing when the engine's `dev` is false.
 * The panel itself is lazy-loaded.
 */
export function HintDevtools(props: HintDevtoolsProps) {
  if (!props.engine.dev) return null
  return (
    <Suspense fallback={null}>
      <Panel {...props} />
    </Suspense>
  )
}

export default HintDevtools
