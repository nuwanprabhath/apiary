import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { PtyManager } from '../../src/main/pty/ptyManager'
import { createServices } from '../../src/main/app/servicesContainer'
import { createSessionJournal } from '../../src/main/providers/journal/journal'
import { sessionFileIn } from '../../src/main/sources/claudeProjects'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { asSessionId, type ProviderId } from '@shared/domain/ids'
import { SessionStore } from '../../src/main/store/sessionStore'

let dir: string
let store: SessionStore
const id = asSessionId('11111111-1111-1111-1111-111111111111')
const from = asSessionId('22222222-2222-2222-2222-222222222222')

const row = (provider?: ProviderId): void => {
  store.syncProject({ path: '/p', repoRoot: '/p', isWorktree: false, branch: null, exists: true })
  store.syncSessions('/p', [{
    sessionId: id, filePath: '/p/a.jsonl', fileMtimeMs: 1, fileSize: 1, cwd: '/p', gitBranch: null, title: 't',
    firstPrompt: null, startedAtMs: 1, lastActiveAtMs: 1, messageCount: null, ...(provider ? { provider } : {}),
  }])
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'apiary-providers-'))
  store = new SessionStore(join(dir, 'apiary.db'))
})
afterEach(() => { store.close(); rmSync(dir, { recursive: true, force: true }) })

describe('ProviderStore', () => {
  it('knows the provider of a stored session, and nothing of one it does not have', () => {
    expect(store.providers.providerOf(id)).toBeNull()
    expect(store.providers.isUnknownProvider(id)).toBe(false)
    row('antigravity')
    expect(store.providers.providerOf(id)).toBe('antigravity')
    expect(store.providers.isUnknownProvider(id)).toBe(false)
  })

  it('says a row written by a newer Apiary is of an unknown provider', () => {
    row()
    const db = new Database(join(dir, 'apiary.db'))
    db.prepare("UPDATE session SET provider = 'gemini'").run()
    db.close()
    expect(store.providers.isUnknownProvider(id)).toBe(true)
    expect(store.providers.providerOf(id)).toBeNull()
    expect(store.getSession(id)?.provider).not.toBe('claude')
    expect(store.removeMissing('claude', new Set()).removed).toEqual([])
  })

  it('refuses to start a row of a provider it does not know', async () => {
    row()
    store.setImported([id], true)
    const db = new Database(join(dir, 'apiary.db'))
    db.prepare("UPDATE session SET provider = 'gemini', cwd = ?").run(dir)
    db.close()
    const pty = new PtyManager()
    const spawn = vi.spyOn(pty, 'spawn').mockImplementation(() => {})
    const services = createServices({ configRoot: join(dir, 'config'), homeDir: dir, dbPath: join(dir, 'apiary.db'), deps: { store, pty } })
    await expect(services.terminals.resume(id)).rejects.toThrow('does not know')
    await expect(services.terminals.respawn(id)).rejects.toThrow('does not know')
    expect(spawn).not.toHaveBeenCalled()
  })

  it('reads a journal that was rewritten longer from the top, not from the offsets of the old one', async () => {
    const root = join(dir, 'journals', 'antigravity')
    const journal = createSessionJournal({ root, textReplaced: () => {}, updateEngine: () => {}, now: () => 1 })
    await journal.create({ sessionId: id, cwd: dir, title: 't', startedAtMs: 1 })
    const said = (text: string) => ({ uuid: '', role: 'user' as const, timestampMs: null, isSidechain: false, blocks: [{ type: 'text' as const, text }] })
    await journal.append(id, [said('one'), said('two')])
    const services = createServices({ configRoot: join(dir, 'config'), homeDir: dir, dbPath: join(dir, 'apiary.db'), deps: { store } })
    row('antigravity')
    store.recordSessionMove(id, '/p', dir, sessionFileIn(root, dir, id))
    expect((await services.service.transcript(id)).messages).toHaveLength(2)
    expect(await journal.reconcile(id, [said('zero, said elsewhere'), said('one'), said('two')], 5)).toBe('rewritten')
    // Read from the middle: an offset kept from the shorter file would start inside a line.
    const page = await services.service.transcriptAfter(id, 1)
    expect(page.messages.map((m) => [m.index, m.blocks[0]])).toEqual([
      [2, { type: 'text', text: 'one' }], [3, { type: 'text', text: 'two' }],
    ])
    expect(page.skippedLines).toBe(0)
  })

  it('remembers a switch before the new session has a row, and the row then says where it came from', () => {
    store.providers.setLink(id, from)
    row()
    expect(store.getSession(id)?.continuedFrom).toBe(from)
  })

  it('starts an engine state as needing a load, and keeps the fields an update leaves out', () => {
    expect(store.providers.engine(id)).toBeNull()
    store.providers.updateEngine(id, { model: 'm1' })
    expect(store.providers.engine(id)).toEqual({ needsLoad: true, model: 'm1', effort: null, permissionMode: null })
    store.providers.updateEngine(id, { needsLoad: false, effort: 'high', permissionMode: 'plan' })
    store.providers.updateEngine(id, { model: null })
    expect(store.providers.engine(id)).toEqual({ needsLoad: false, model: null, effort: 'high', permissionMode: 'plan' })
  })

  it('a removed row loses its link and engine state', () => {
    row()
    store.providers.setLink(id, from)
    store.providers.updateEngine(id, { model: 'm' })
    store.removeMissing('claude', new Set())
    row()
    expect(store.getSession(id)?.continuedFrom).toBeNull()
    expect(store.providers.engine(id)).toBeNull()
  })
})
