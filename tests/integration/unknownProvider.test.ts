/**
 * A session a newer Apiary wrote for an agent this build has never heard of, in a real database file and
 * the real services graph: it is shown and can be read and removed, its row is never rewritten as another
 * agent's, and nothing starts an agent on it.
 */
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { asSessionId } from '@shared/domain/ids'
import { UNKNOWN_AGENT_TEXT } from '@shared/domain/provider'
import { DEFAULT_PROVIDER_PREFS } from '@shared/settings/providers'
import { FRESH_CHOICES } from '../../src/main/app/providersContainer'
import { createSchedules } from '../../src/main/app/scheduleContainer'
import { createServices, type Services } from '../../src/main/app/servicesContainer'
import { PtyManager } from '../../src/main/pty/ptyManager'
import { sessionFileIn } from '../../src/main/sources/claudeProjects'
import { SessionStore } from '../../src/main/store/sessionStore'
import { bareAgent } from '../fixtures/bareAgent'
import { testAdapters } from '../fixtures/testAdapters'

const id = asSessionId('0dd00000-0000-4000-8000-000000000001')
const claudes = asSessionId('0dd00000-0000-4000-8000-000000000002')

let dir: string
let work: string
let dbPath: string
let journal: string
let services: Services
let spawns: Mock<() => never>

const line = (sessionId: string, text: string): string => `${JSON.stringify({
  type: 'user', uuid: sessionId, sessionId, cwd: work, timestamp: '2026-12-26T10:00:00.000Z', message: { role: 'user', content: text },
})}\n`

function put(file: string, text: string): string {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, text)
  return file
}

function raw<T>(use: (db: Database.Database) => T): T {
  const db = new Database(dbPath)
  try { return use(db) } finally { db.close() }
}

const storedRow = (): Record<string, unknown> => raw((db) => db.prepare('SELECT * FROM session WHERE session_id = ?').get(id)) as Record<string, unknown>

const open = (): Services => {
  const pty = new PtyManager()
  vi.spyOn(pty, 'spawn').mockImplementation(spawns)
  const codex = vi.fn(() => { throw new Error('Codex was started') })
  return createServices({
    configRoot: join(dir, 'claude'), dbPath, homeDir: dir, deps: { pty }, chatSpawn: spawns,
    providers: {
      ...FRESH_CHOICES, preview: true,
      settings: () => ({ ...FRESH_CHOICES.settings(), providers: { ...DEFAULT_PROVIDER_PREFS, codex: { enabled: true, binary: null, defaultModel: null } } }),
    },
    // Codex can chat here, so a session taken for one of its own would start.
    testAdapters: testAdapters({ codex: () => ({ ...bareAgent(), chat: { open: codex, create: codex } }) }),
  })
}

async function restart(): Promise<void> {
  await services.service.dispose()
  services = open()
  await services.service.refresh({ full: true })
}

beforeEach(async () => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'apiary-unknown-agent-')))
  work = join(dir, 'work')
  mkdirSync(work)
  dbPath = join(dir, 'apiary.db')
  spawns = vi.fn<() => never>(() => { throw new Error('Something was started') })
  journal = put(sessionFileIn(join(dir, 'journals', 'later-agent'), work, id), line(id, 'hello from the later one'))
  put(sessionFileIn(join(dir, 'claude', 'projects'), work, claudes), line(claudes, 'hello from claude'))
  new SessionStore(dbPath).close()
  raw((db) => {
    db.prepare('INSERT INTO project (path, repo_root) VALUES (?, ?)').run(work, work)
    db.prepare(`
      INSERT INTO session (session_id, project_path, title, cwd, last_active_ms, file_path, file_mtime_ms, file_size, imported, provider)
      VALUES (?, ?, 'Theirs', ?, 5, ?, 7, 9, 1, 'later-agent')
    `).run(id, work, work, journal)
  })
  services = open()
  await services.service.refresh({ full: true })
})
afterEach(async () => {
  await services.service.dispose()
  rmSync(dir, { recursive: true, force: true })
})

describe('a session of an agent this Apiary does not know', () => {
  it('is listed as unknown and can be read, beside the sessions of the agents it knows', async () => {
    const listed = (await services.service.discovered()).map((s) => [s.sessionId, s.provider])
    expect(listed).toEqual(expect.arrayContaining([[id, 'unknown'], [claudes, 'claude']]))
    expect(JSON.stringify(await services.service.tree())).toContain('"provider":"unknown"')
    expect(JSON.stringify(await services.service.transcript(id))).toContain('hello from the later one')
  })

  it('keeps its row as it was through full scans and restarts, also when Claude has a file of the same id', async () => {
    const before = storedRow()
    expect(before.provider).toBe('later-agent')
    put(sessionFileIn(join(dir, 'claude', 'projects'), work, id), line(id, 'not theirs'))
    await services.service.refresh({ full: true })
    await restart()
    expect(storedRow()).toEqual(before)
  })

  it('takes a new name and a note, and nothing else of its row changes', async () => {
    const before = storedRow()
    await services.service.renameSession(id, 'Mine now')
    await services.service.setSessionNote(id, 'look again')
    await restart()
    expect(storedRow()).toEqual({ ...before, custom_title: 'Mine now', note: 'look again' })
    expect(services.store.getSession(id)).toMatchObject({ provider: 'unknown', title: 'Mine now' })
  })

  it('stays where it is when moved to another folder, in words', async () => {
    const before = storedRow()
    const other = join(dir, 'other')
    mkdirSync(other)
    services.store.syncProject({ path: other, repoRoot: other, isWorktree: false, branch: null, exists: true })
    await expect(services.service.moveSession(id, other)).rejects.toThrow(UNKNOWN_AGENT_TEXT)
    expect(storedRow()).toEqual(before)
    expect(existsSync(journal)).toBe(true)
  })

  it('is left alone in the database of a newer Apiary, with the columns only that one has', async () => {
    const newer = raw((db) => {
      const version = Number(db.pragma('user_version', { simple: true })) + 1
      db.exec("ALTER TABLE session ADD COLUMN native_id TEXT; UPDATE session SET native_id = 'theirs-1' WHERE provider = 'later-agent'")
      db.pragma(`user_version = ${String(version)}`)
      return version
    })
    await restart()
    await services.service.renameSession(id, 'Renamed by the older one')
    await restart()
    expect(storedRow()).toMatchObject({ provider: 'later-agent', native_id: 'theirs-1', custom_title: 'Renamed by the older one' })
    expect(raw((db) => db.pragma('user_version', { simple: true }))).toBe(newer)
  })

  it('starts no agent, whichever way it is asked, and says why', async () => {
    const { service, terminals, store, accounts } = services
    const schedules = createSchedules({
      paths: { userData: dir, scheduledMessagesFile: join(dir, 'scheduled.json'), configRoot: join(dir, 'claude') }, os: null, store, accounts,
      chat: service.chat, service, model: undefined, isRestricted: () => false,
    })
    const ways: Record<string, () => Promise<unknown>> = {
      chat: () => service.chat.start(id, { takeOver: true }),
      'chat, opened anyway': () => service.chat.start(id, { takeOver: true, person: true }),
      terminal: () => service.resume(id),
      'terminal, opened anyway': () => service.resume(id, null, true),
      respawn: () => terminals.respawn(id),
      fork: () => service.forkSession(id),
      'fork as chat': () => service.chat.startFork(id),
      handover: () => service.providerSwitch.handover(id),
      switch: () => service.providerSwitch.switchProvider(id, { provider: 'claude', handover: null, agreedRecipient: 'claude', stopOld: false }),
      schedule: () => schedules.service.set({ id: null, sessionId: id, text: 'continue', at: Date.now() + 60_000 }),
    }
    const answers: [string, string][] = []
    // One at a time, or one start under way would refuse the next for its own reason.
    for (const [way, start] of Object.entries(ways)) {
      answers.push([way, await start().then(() => 'started', (e: unknown) => (e instanceof Error ? e.message : String(e)))])
    }
    schedules.service.dispose()
    expect(answers).toEqual(Object.keys(ways).map((way) => [way, UNKNOWN_AGENT_TEXT]))
    expect(spawns).not.toHaveBeenCalled()
    expect(service.chat.state(id)).toBeNull()
  })

  it('is removed with the text Apiary kept of it, and stays removed', async () => {
    await services.service.removeSession(id)
    expect(existsSync(journal)).toBe(false)
    await restart()
    expect(storedRow()).toMatchObject({ provider: 'later-agent', archived: 1 })
    expect(JSON.stringify(await services.service.tree())).not.toContain(id)
  })
})
