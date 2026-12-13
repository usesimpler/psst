import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { createHintEngine, defineHints, memoryAdapter } from '../src/index.js'
import { createHintHooks, HintProvider } from '../src/react/index.js'
import { createTestEngine } from '../src/testing/index.js'

afterEach(cleanup)

const hints = defineHints<{ plan: string }>()({
  'bulk-export': { priority: 10, expiresAt: '2031-01-01' },
  'saved-views': { requires: ['bulk-export'], expiresAt: '2031-01-01' },
})

const appEngine = createHintEngine({ hints, storage: memoryAdapter(), dev: false, server: false })
const { useHint, useHintSnapshot, useHintContext } = createHintHooks(appEngine)

function Toolbar() {
  const hint = useHint('bulk-export')
  const pop = hint.popoverProps()
  return (
    <div>
      <button {...hint.anchorProps()} onClick={() => hint.engage()}>
        Export
      </button>
      {pop.open && (
        <div role="dialog">
          Export many rows <button onClick={() => pop.onOpenChange(false)}>Got it</button>
        </div>
      )}
    </div>
  )
}

describe('React bindings', () => {
  it('shows, marks seen and dismisses via popoverProps', async () => {
    const { engine, storage } = createTestEngine({ hints })
    render(
      <HintProvider engine={engine}>
        <Toolbar />
      </HintProvider>,
    )
    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(screen.getByText('Export').getAttribute('data-hint')).toBe('bulk-export')
    expect(storage.records['bulk-export']?.firstSeenAt).toBeDefined()
    expect(engine.devtools.explain('bulk-export').anchors.length).toBe(1)
    fireEvent.click(screen.getByText('Got it'))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(engine.getState('bulk-export').status).toBe('dismissed')
  })

  it('reads seeded state', () => {
    const { engine } = createTestEngine({ hints, seed: { 'bulk-export': { dismissedAt: 1 } } })
    render(
      <HintProvider engine={engine}>
        <Toolbar />
      </HintProvider>,
    )
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('falls back to the bound engine without a provider', () => {
    render(<Toolbar />)
    expect(screen.getByRole('dialog')).toBeTruthy()
    act(() => appEngine.engage('bulk-export'))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('useHintSnapshot and useHintContext', () => {
    const { engine } = createTestEngine({ hints, context: { plan: 'free' } })
    let ready = false
    function Probe({ plan }: { plan: string }) {
      useHintContext({ plan })
      ready = useHintSnapshot().ready
      return null
    }
    const { rerender } = render(
      <HintProvider engine={engine}>
        <Probe plan="free" />
      </HintProvider>,
    )
    rerender(
      <HintProvider engine={engine}>
        <Probe plan="pro" />
      </HintProvider>,
    )
    expect(ready).toBe(true)
    expect(engine.devtools.explain('bulk-export').state.status).toBe('eligible')
  })
})
