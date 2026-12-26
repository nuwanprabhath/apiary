import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildServices } from '../../fixtures/buildService'

/** Never settles, as a chat or an agent that will not end. */
const never = (): Promise<never> => new Promise<never>(() => {})

describe('AppService.dispose', () => {
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

  it('ends the terminals and closes the database when stopping the chats never finishes', async () => {
    const home = mkdtempSync(join(tmpdir(), 'apiary-dispose-'))
    const { service, store } = buildServices({ configRoot: join(home, '.claude'), dbPath: join(home, 'db.sqlite') })
    vi.spyOn(service.chat, 'stopAll').mockImplementation(never)
    const killed = vi.spyOn(service.pty, 'killAll')
    const closed = vi.spyOn(store, 'close')
    vi.useFakeTimers()

    let done = false
    void service.dispose().then(() => { done = true })
    await vi.advanceTimersByTimeAsync(30_000)

    expect(killed).toHaveBeenCalled()
    expect(closed).toHaveBeenCalled()
    expect(done).toBe(true)
  })
})
