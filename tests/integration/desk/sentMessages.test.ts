import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { asSessionId } from '@shared/domain/ids'
import { createRecordedDriving } from '../../../src/main/app/regentRecordContainer'
import type { Services } from '../../../src/main/app/servicesContainer'
import { buildServices } from '../../fixtures/buildService'
import { CLAUDE_ANSWERS_MS } from '../../fixtures/fakeClaude'
import { makeSession } from '../../fixtures/makeSession'

/** The real services and driver around a temp folder, `claude` being the chat fixture. */
const FAKE = resolve(__dirname, '../../fixtures/fake-claude-chat.mjs')
const EXISTING = asSessionId('11111111-1111-4111-8111-111111111111')

let home: string
let workdir: string
let built: Services
let savedRoot: string | undefined
let stops: (() => void)[]

beforeEach(async () => {
  stops = []
  home = mkdtempSync(join(tmpdir(), 'apiary-sent-'))
  workdir = realpathSync(mkdtempSync(join(tmpdir(), 'apiary-sentwork-')))
  const configRoot = join(home, '.claude')
  mkdirSync(join(configRoot, 'projects'), { recursive: true })
  savedRoot = process.env.APIARY_CONFIG_ROOT
  process.env.APIARY_CONFIG_ROOT = configRoot
  built = buildServices({
    configRoot, dbPath: join(home, 'apiary.db'), detectLive: async () => new Map(), claudeBin: FAKE, homeDir: home,
    accountsOutside: { exec: async () => '', platform: 'linux' },
  })
  makeSession(join(configRoot, 'projects'), '-w', { sessionId: EXISTING, cwd: workdir, title: 'Existing work' })
  await built.service.refresh()
  await built.service.importSessions([EXISTING], [])
})
afterEach(async () => {
  for (const stop of stops) stop()
  await built.service.dispose()
  if (savedRoot === undefined) delete process.env.APIARY_CONFIG_ROOT
  else process.env.APIARY_CONFIG_ROOT = savedRoot
  rmSync(home, { recursive: true, force: true })
  rmSync(workdir, { recursive: true, force: true })
})

/** One run of the driver and its record; a second one reads the same file, as after a restart. */
function run() {
  const { driving, regentRecord } = createRecordedDriving({
    paths: { regentSessionsFile: join(home, 'regent-sessions.json') }, proactive: null, service: built.service, mayRead: () => true,
    store: built.store, git: built.git, catalog: built.catalog,
    tabMover: { recentFirst: () => [] }, virtualContents: { list: () => [] },
  })
  const notes: string[] = []
  let stopped = false
  const stopRecord = regentRecord.messages.start((_label, text) => { notes.push(text); return true })
  const stop = (): void => { if (!stopped) { stopped = true; stopRecord(); driving.dispose() } }
  stops.push(stop)
  const states = (): string[] => regentRecord.messages.shown().map((m) => `${m.line}: ${m.state}`)
  return { driving, notes, stop, states }
}

describe('what became of a message to a real session', () => {
  it('a message claude answers goes from sent to answered, and Regent is told nothing', async () => {
    const { driving, notes, states } = run()
    expect(await driving.send(EXISTING, 'hello there')).toBe('sent')
    expect(states()).toEqual([expect.stringMatching(/^hello there: (sent|received)$/)])
    await vi.waitFor(() => { expect(states()).toEqual(['hello there: answered']) }, { timeout: CLAUDE_ANSWERS_MS })
    expect(notes).toEqual([])
  }, 30_000)

  it('a message still waiting when claude ends was never received: Regent hears it once, and not again after a restart', async () => {
    const first = run()
    await first.driving.send(EXISTING, 'a slow one')
    await vi.waitFor(() => { expect(first.states()).toEqual(['a slow one: received']) }, { timeout: CLAUDE_ANSWERS_MS })
    expect(await first.driving.send(EXISTING, 'and then this')).toBe('queued')
    await built.service.chat.stop(EXISTING)
    await vi.waitFor(() => { expect(first.notes).toHaveLength(1) })
    expect(first.states()).toEqual(['and then this: notReceived', 'a slow one: received'])
    expect(first.notes[0]).toContain('and then this')
    expect(first.notes[0]).not.toContain('a slow one')
    first.stop()
    const second = run()
    await vi.waitFor(() => { expect(second.states()).toEqual(['and then this: notReceived', 'a slow one: received']) })
    expect(second.notes).toEqual([])
  }, 30_000)
})
