import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { createHintEngine, defineHints, memoryAdapter } from '../src/index.js'
import { HintDevtools } from '../src/devtools/index.js'
import { createTestEngine } from '../src/testing/index.js'

afterEach(cleanup)
const hints = defineHints()({ a: { expiresAt: '2031-01-01', owner: 'data-team' }, b: { expiresAt: '2031-01-01' } })

describe('HintDevtools', () => {
  it('renders nothing when dev is false', () => {
    const engine = createHintEngine({ hints, storage: memoryAdapter(), dev: false, server: false })
    const { container } = render(<HintDevtools engine={engine} />)
    expect(container.innerHTML).toBe('')
  })

  it('lists hints and force-shows one', async () => {
    const { engine } = createTestEngine({ hints })
    render(<HintDevtools engine={engine} initialOpen />)
    await screen.findByRole('dialog')
    expect(screen.getByText(/owner: data-team/)).toBeTruthy()
    fireEvent.click(screen.getAllByText('show')[1])
    expect(engine.getState('b')).toMatchObject({ status: 'active', reason: { code: 'forced' } })
    expect(screen.getByText('forced').getAttribute('href')).toMatch(/reasons\/forced\.md$/)
  })
})
