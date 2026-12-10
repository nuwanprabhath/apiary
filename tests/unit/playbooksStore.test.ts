import { beforeEach, describe, expect, it, vi } from 'vitest'
import { asSessionId } from '@shared/domain/ids'
import type { PlaybookDraft, PlaybookListItem } from '@shared/playbooks/types'
import { deletePlaybook, playbooksStore, savePlaybook, setPlaybooksPaused } from '../../src/renderer/state/playbooksStore'

// The stores read `window.apiary` to notice a component test's new bridge; give Node one before they load.
const g = vi.hoisted(() => {
  const holder = globalThis as unknown as { window: Record<string, unknown> }
  holder.window = { apiary: {} }
  return holder
})

const item = (name: string): PlaybookListItem => ({
  id: `id-${name}`, name, when: 'w', text: 't', mode: 'follow', projects: [], enabled: true, fillIns: {},
  updatedAt: '2026-12-10T10:00:00.000Z', follows: { count: 0, last: null, sessionIds: [] },
})

let answer: PlaybookListItem[]
let signal: (() => void) | null
const api = {
  playbooksList: vi.fn(async () => answer),
  onPlaybooksChanged: vi.fn((cb: () => void) => { signal = cb; return () => { signal = null } }),
  playbooksSave: vi.fn(async () => answer),
  playbooksDelete: vi.fn(async () => answer),
  playbooksSetPaused: vi.fn(async () => {}),
}

beforeEach(() => {
  answer = [item('one')]
  signal = null
  g.window = { apiary: api }
})

describe('playbooksStore', () => {
  it('is null until main answers, then holds the list, and reads it again on playbooksChanged', async () => {
    expect(playbooksStore.getSnapshot()).toBeNull()
    const off = playbooksStore.subscribe(() => {})
    await vi.waitFor(() => { expect(playbooksStore.getSnapshot()?.map((p) => p.name)).toEqual(['one']) })
    answer = [item('one'), item('two')]
    signal?.()
    await vi.waitFor(() => { expect(playbooksStore.getSnapshot()?.map((p) => p.name)).toEqual(['one', 'two']) })
    off()
  })

  it('its commands go to main as given', async () => {
    const d: PlaybookDraft = { id: null, name: 'n', when: 'w', text: 't', mode: 'ask', projects: ['g/r'], enabled: true }
    await expect(savePlaybook(d)).resolves.toEqual(answer)
    expect(api.playbooksSave).toHaveBeenLastCalledWith(d)
    await deletePlaybook('id-one')
    expect(api.playbooksDelete).toHaveBeenLastCalledWith('id-one')
    setPlaybooksPaused(asSessionId('s-1'), true)
    expect(api.playbooksSetPaused).toHaveBeenLastCalledWith('s-1', true)
  })
})
