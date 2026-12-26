import { describe, it, expect, vi, afterEach } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SessionActions } from '../../src/main/sessions/sessionActions'
import { capabilitiesOf } from '@shared/providers'
import { asSessionId } from '@shared/domain/ids'
import { runningNow, runs } from '../fixtures/running'
import type { SessionActionsDeps } from '../../src/main/sessions/sessionActions'

function make(over: { inUse?: string; journalsDir?: string; filePath?: string; live?: boolean; ptyHas?: boolean; known?: boolean; untold?: boolean; provider?: 'claude' | 'antigravity' } = {}) {
  const store = {
    setNote: vi.fn(), setCustomTitle: vi.fn(), setArchived: vi.fn(),
    getSession: vi.fn(() => ({ note: 'n' })),
    getProject: vi.fn(),
  }
  const requireSession = vi.fn((id: string) => {
    if (over.known === false) throw new Error(`Unknown session: ${id}`)
    return { sessionId: id, filePath: over.filePath ?? '/nonexistent/x.jsonl', provider: over.provider ?? 'claude' }
  })
  const search = { putNoteIfEnabled: vi.fn() }
  const trimJournal = vi.fn(() => Promise.resolve(false))
  const deps = {
    store, search, providers: { capabilities: capabilitiesOf },
    running: { look: async () => runningNow(over.untold === true ? null : over.live === true ? [runs(asSessionId('s'))] : []) },
    source: {},
    resolver: { requireSession },
    pty: { has: () => over.ptyHas === true },
    trimJournal,
    journalsDir: over.journalsDir ?? '/nonexistent/journals',
    keptBy: (_id: string, anyway: boolean) => Promise.resolve(over.untold === true && !anyway ? { why: 'Nobody can tell.', unknown: 'failed' }
      : over.inUse !== undefined ? { why: over.inUse, unknown: null }
        : over.live === true ? { why: 'Claude is still running this conversation.', unknown: null } : null),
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

  it('refuses with the sentence that says what has the conversation', async () => {
    const { actions, store, trimJournal } = make({ inUse: 'This conversation is open in an Apiary chat with Antigravity.' })
    await expect(actions.removeSession('s')).rejects.toThrow('chat with Antigravity')
    expect(store.setArchived).not.toHaveBeenCalled()
    expect(trimJournal).not.toHaveBeenCalled()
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

  it('moves no session that a program has open now, and asks about one nobody can tell about', async () => {
    const heldNow = make({ live: true })
    await expect(heldNow.actions.moveSession('s', '/p')).rejects.toThrow('still running')
    const untold = make({ untold: true })
    expect((await untold.actions.moveSession('s', '/p'))?.notChecked).toContain('could not check just now whether Claude')
    expect(await untold.actions.removeSession('s')).toEqual({ notChecked: 'Nobody can tell.' })
    expect(untold.store.getProject).not.toHaveBeenCalled()
    expect(untold.store.setArchived).not.toHaveBeenCalled()
  })
})

describe('removing a session of an agent this build keeps no journal for', () => {
  let root = ''
  afterEach(() => { rmSync(root, { recursive: true, force: true }) })

  const place = (name: string): { journalsDir: string; file: string } => {
    root = mkdtempSync(join(tmpdir(), 'apiary-stray-'))
    const journalsDir = join(root, 'journals')
    mkdirSync(join(journalsDir, 'newagent', '-w'), { recursive: true })
    const file = join(root, name)
    mkdirSync(join(file, '..'), { recursive: true })
    writeFileSync(file, 'a wombat')
    return { journalsDir, file }
  }

  it('erases its journal file inside Apiary\'s journals folder', async () => {
    const { journalsDir, file } = place('journals/newagent/-w/s.jsonl')
    await make({ journalsDir, filePath: file }).actions.removeSession('s')
    expect(existsSync(file)).toBe(false)
  })

  it('never touches a transcript outside it, a link out of it included', async () => {
    const { journalsDir, file } = place('claude/projects/-w/s.jsonl')
    await make({ journalsDir, filePath: file }).actions.removeSession('s')
    const link = join(journalsDir, 'newagent', '-w', 's.jsonl')
    symlinkSync(file, link)
    await make({ journalsDir, filePath: link }).actions.removeSession('s')
    expect(existsSync(file)).toBe(true)
  })
})
