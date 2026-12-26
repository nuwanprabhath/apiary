import { describe, expect, it, vi } from 'vitest'
import type { ProviderId } from '@shared/domain/ids'
import { startProviderProbes, type LoadingWindow } from '../../src/main/app/providerProbes'

const turn = (): Promise<void> => new Promise((resolve) => { setImmediate(resolve) })

function world(loading: boolean | null = true) {
  const on = new Set<ProviderId>(['claude'])
  const paths: Partial<Record<ProviderId, string>> = {}
  const probed: ProviderId[] = []
  const changed = new Set<() => void>()
  let loaded = (): void => {}
  const window: LoadingWindow = { isLoading: () => loading === true, once: (_event, listener) => { loaded = listener } }
  const stop = startProviderProbes({
    registry: {
      probe: vi.fn((id: ProviderId) => { probed.push(id); return Promise.resolve() }),
      isEnabled: (id) => on.has(id),
      programPath: (id) => paths[id] ?? null,
    },
    onSettingsChanged: (listener) => { changed.add(listener); return () => { changed.delete(listener) } },
    window: loading === null ? undefined : window,
  })
  const save = async (): Promise<void> => { for (const l of changed) l(); await turn() }
  return { on, paths, probed, stop, save, loaded: () => { loaded() } }
}

describe('when the programs are looked for', () => {
  it('is never before the first window has loaded, a change of settings included', async () => {
    const w = world()
    await w.save()
    expect(w.probed).toEqual([])
    w.loaded()
    expect(w.probed).toEqual(['claude'])
  })

  it('is at once when the window has loaded already, or there is none', () => {
    expect(world(false).probed).toEqual(['claude'])
    expect(world(null).probed).toEqual(['claude'])
  })

  it('is again when an agent is switched on or given another path, and only then', async () => {
    const w = world(false)
    await w.save()
    w.on.add('antigravity')
    await w.save()
    w.paths.claude = '/opt/claude'
    await w.save()
    expect(w.probed).toEqual(['claude', 'antigravity', 'claude'])
  })

  it('is never again after it was told to stop', async () => {
    const w = world()
    w.stop()
    w.loaded()
    await w.save()
    expect(w.probed).toEqual([])
  })
})
