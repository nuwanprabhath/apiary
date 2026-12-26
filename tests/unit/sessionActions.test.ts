import { describe, it, expect, vi } from 'vitest'
import { SessionActions } from '../../src/main/sessions/sessionActions'
import type { SessionActionsDeps } from '../../src/main/sessions/sessionActions'

function make(over: { live?: boolean; ptyHas?: boolean; known?: boolean; provider?: 'claude' | 'antigravity' } = {}) {
  const store = {
    setNote: vi.fn(), setCustomTitle: vi.fn(), setArchived: vi.fn(),
    getSession: vi.fn(() => ({ note: 'n' })),
    getProject: vi.fn(),
  }
  const requireSession = vi.fn((id: string) => {
    if (over.known === false) throw new Error(`Unknown session: ${id}`)
    return { sessionId: id, filePath: '/nonexistent/x.jsonl', provider: over.provider ?? 'claude' }
  })
  const search = { putNoteIfEnabled: vi.fn() }
  const trimJournal = vi.fn(() => Promise.resolve())
  const deps = {
    store, search,
    source: {},
    resolver: { requireSession },
    catalog: { isLive: () => over.live === true },
    pty: { has: () => over.ptyHas === true },
    trimJournal,
  } as unknown as SessionActionsDeps
  return { actions: new SessionActions(deps), store, search, requireSession, trimJournal }
}

describe('SessionActions', () => {
  it('rename trims, clears on blank, and validates the session first', async () => {
    const { actions, store } = make()
    await actions.renameSession('s', '  Hi ')
    expect(store.setCustomTitle).toHaveBeenCalledWith('s', 'Hi')
    await actions.renameSession('s', '   ')
    expect(store.setCustomTitle).toHaveBeenLastCalledWith('s', null)
    const bad = make({ known: false })
    await expect(bad.actions.renameSession('s', 'x')).rejects.toThrow('Unknown session')
    expect(bad.store.setCustomTitle).not.toHaveBeenCalled()
  })

  it('setSessionNote stores the trimmed note and keeps the search index in step', async () => {
    const { actions, store, search } = make()
    await actions.setSessionNote('s', ' a note ')
    expect(store.setNote).toHaveBeenCalledWith('s', 'a note')
    expect(search.putNoteIfEnabled).toHaveBeenCalledWith('s', 'a note')
    await actions.setSessionNote('s', ' ')
    expect(search.putNoteIfEnabled).toHaveBeenLastCalledWith('s', null)
  })

  it('refuses to remove a live session and archives an idle one', async () => {
    const live = make({ live: true })
    await expect(live.actions.removeSession('s')).rejects.toThrow('still running')
    expect(live.store.setArchived).not.toHaveBeenCalled()
    const idle = make()
    await idle.actions.removeSession('s')
    expect(idle.store.setArchived).toHaveBeenCalledWith('s', true)
  })

  it('removing a session trims its journal, and a refused removal does not', async () => {
    const live = make({ live: true })
    await expect(live.actions.removeSession('s')).rejects.toThrow()
    expect(live.trimJournal).not.toHaveBeenCalled()
    const idle = make()
    await idle.actions.removeSession('s')
    expect(idle.trimJournal).toHaveBeenCalledWith('s')
  })

  it('refuses to move a session this process spawned even before a rescan saw it', async () => {
    const { actions } = make({ ptyHas: true })
    await expect(actions.moveSession('s', '/p')).rejects.toThrow('still running')
  })

  it('refuses to move a session of an agent that keeps its own conversations', async () => {
    const { actions, store } = make({ provider: 'antigravity' })
    await expect(actions.moveSession('s', '/p')).rejects.toThrow('Antigravity sessions cannot be moved to another folder.')
    expect(store.getProject).not.toHaveBeenCalled()
  })

  it('refuses to move a session the last scan saw running', async () => {
    const { actions } = make({ live: true })
    await expect(actions.moveSession('s', '/p')).rejects.toThrow('still running')
  })
})
