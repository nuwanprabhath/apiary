import { describe, expect, it, vi } from 'vitest'
import { firstScan } from '../../../src/main/app/firstScan'

function world(quitDuring: 'refresh' | 'import' | null) {
  let quitting = false
  const service = {
    refresh: vi.fn(async () => { quitting ||= quitDuring === 'refresh' }),
    importAllDiscovered: vi.fn(async () => { quitting ||= quitDuring === 'import'; return 0 }),
  }
  return { service, isQuitting: () => quitting }
}

describe('the first scan at startup', () => {
  it('stops startup when a quit arrived while it ran, importing nothing', async () => {
    const w = world('refresh')
    expect(await firstScan({ ...w, autoImportAll: true })).toBe(false)
    expect(w.service.importAllDiscovered).not.toHaveBeenCalled()
  })

  it('stops startup when a quit arrived during the import', async () => {
    expect(await firstScan({ ...world('import'), autoImportAll: true })).toBe(false)
  })

  it('carries on otherwise, importing only when asked to', async () => {
    const off = world(null)
    expect(await firstScan({ ...off, autoImportAll: false })).toBe(true)
    expect(off.service.importAllDiscovered).not.toHaveBeenCalled()
    const on = world(null)
    expect(await firstScan({ ...on, autoImportAll: true })).toBe(true)
    expect(on.service.importAllDiscovered).toHaveBeenCalled()
  })
})
