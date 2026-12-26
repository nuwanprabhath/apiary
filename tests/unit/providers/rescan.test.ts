import { describe, expect, it, vi } from 'vitest'
import { rescanProviders } from '../../../src/main/app/autoImport'

describe('the periodic rescan', () => {
  it('does not wait for a provider that is slow to list, and shows what it lists later', async () => {
    let answer = (_added: boolean): void => {}
    const refresh = vi.fn(() => Promise.resolve())
    const changed = vi.fn()
    rescanProviders({ refresh, changed, discover: () => new Promise((resolve) => { answer = resolve }) })
    await vi.waitFor(() => { expect(changed).toHaveBeenCalledTimes(1) })
    expect(refresh).toHaveBeenCalledTimes(1)
    answer(true)
    await vi.waitFor(() => { expect(changed).toHaveBeenCalledTimes(2) })
  })

  it('goes on when the other providers cannot be read', async () => {
    const changed = vi.fn()
    rescanProviders({ refresh: () => Promise.resolve(), changed, discover: () => Promise.reject(new Error('disk full')) })
    await vi.waitFor(() => { expect(changed).toHaveBeenCalledTimes(1) })
  })
})
