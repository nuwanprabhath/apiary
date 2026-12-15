import { describe, expect, it, vi } from 'vitest'
import type { ResidentProgress } from '@shared/domain/residents'
import { at } from '../../contract/must'
import { FRIDAY, build, regent } from './support'

describe('a resident that reports progress', () => {
  it('while it works, its progress is re-read every two seconds and pushed when it moves; idle, it is not read', async () => {
    vi.setSystemTime(FRIDAY(12))
    let reading: ResidentProgress | null = { label: 'Reading tickets', done: 1, total: 10, etaMs: null }
    let reads = 0
    let finish: (out: string) => void = () => {}
    const { service, changes } = build([regent({ enabled: true })], {
      kinds: {
        digests: false,
        quickActions: [{ id: 'sync', label: 'Sync', description: '', doing: 'Syncing tickets', opensPopup: false, run: { kind: 'command', argv: ['true'] } }],
        progress: () => { reads += 1; return reading },
      },
      run: () => new Promise((resolve) => { finish = resolve }),
    })
    service.start()
    await vi.advanceTimersByTimeAsync(100)
    expect(at(service.list(), 0)).toMatchObject({ state: 'idle', progress: null })
    const readsIdle = reads
    await vi.advanceTimersByTimeAsync(10_000)
    expect(reads).toBe(readsIdle)

    const running = service.quickAction('regent', 'sync')
    await vi.advanceTimersByTimeAsync(100)
    expect(changes.at(-1)?.[0]).toMatchObject({ state: 'working', progress: { done: 1, total: 10 } })
    reading = { label: 'Reading tickets', done: 6, total: 10, etaMs: 40_000 }
    await vi.advanceTimersByTimeAsync(2100)
    expect(changes.at(-1)?.[0]).toMatchObject({ state: 'working', progress: { done: 6, etaMs: 40_000 } })

    reading = null
    finish('done')
    await running
    await vi.advanceTimersByTimeAsync(2100)
    expect(changes.at(-1)?.[0]).toMatchObject({ state: 'idle', progress: null })
    const readsAfter = reads
    await vi.advanceTimersByTimeAsync(10_000)
    expect(reads).toBe(readsAfter)
  })

  it('the list follows the residents setting\'s order, so a reorder moves the badges', () => {
    vi.setSystemTime(FRIDAY(12))
    const { service, settings } = build([regent(), regent({ id: 'second', name: 'Second' })])
    service.start()
    expect(service.list().map((s) => s.id)).toEqual(['regent', 'second'])
    settings.change([...settings.list].reverse())
    expect(service.list().map((s) => s.id)).toEqual(['second', 'regent'])
  })
})
