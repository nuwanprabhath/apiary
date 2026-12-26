import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { asSessionId } from '@shared/domain/ids'
import { CLAUDE_ANSWERS_MS } from '../../fixtures/fakeClaude'
import { createDriving } from '../../../src/main/app/drivingContainer'
import type { SessionEvent } from '../../../src/main/driving/sessionDriver'
import { buildServices } from '../../fixtures/buildService'
import { looksOften } from '../../fixtures/looksOften'
import { makeSession } from '../../fixtures/makeSession'
import type { Services } from '../../../src/main/app/servicesContainer'

/** The real services around a temp folder, `claude` being the chat fixture. */
const FAKE = resolve(__dirname, '../../fixtures/fake-claude-chat.mjs')
const EXISTING = asSessionId('11111111-1111-4111-8111-111111111111')

let home: string
let workdir: string
let built: Services
let driver: ReturnType<typeof createDriving>
let events: SessionEvent[]
let savedRoot: string | undefined

beforeEach(async () => {
  home = mkdtempSync(join(tmpdir(), 'apiary-driving-'))
  workdir = realpathSync(mkdtempSync(join(tmpdir(), 'apiary-drivework-')))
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
  driver = looksOften(createDriving({
    store: built.store, chat: built.service.chat, git: built.git, catalog: built.catalog,
    tabMover: { recentFirst: () => [] }, virtualContents: { list: () => [] }, sendPrompt: (ptyId, text) => built.service.sendPrompt(ptyId, text),
  }))
  events = []
  driver.onEvent((e) => events.push(e))
})
afterEach(async () => {
  driver.dispose()
  await built.service.dispose()
  if (savedRoot === undefined) delete process.env.APIARY_CONFIG_ROOT
  else process.env.APIARY_CONFIG_ROOT = savedRoot
  rmSync(home, { recursive: true, force: true })
  rmSync(workdir, { recursive: true, force: true })
})

const turnEnds = (): string[] => events.flatMap((e) => (e.kind === 'turn-ended' ? [e.text] : []))

describe('driving real sessions', () => {
  it('a new session started with a message appears in the store with that first prompt and its turn end is reported', async () => {
    const folder = driver.folders().find((f) => f.name === basename(workdir))
    expect(folder).toBeDefined()
    const { sessionId } = await driver.startSession(folder?.id ?? '', 'build the thing')
    expect(built.store.getSession(sessionId)?.firstPrompt).toContain('build the thing')
    driver.watch(sessionId)
    built.service.chat.send(sessionId, 'and test it')
    await vi.waitFor(() => { expect(turnEnds()).toContain('You said: and test it') }, { timeout: CLAUDE_ANSWERS_MS })
  }, 30_000)

  it('a message sent to an existing session is answered and reported', async () => {
    driver.watch(EXISTING)
    expect(await driver.send(EXISTING, 'hello there')).toBe('sent')
    await vi.waitFor(() => { expect(turnEnds()).toContain('You said: [From Regent] hello there') }, { timeout: CLAUDE_ANSWERS_MS })
  }, 30_000)

  it('a message to a session whose terminal is mid-turn is pasted into that terminal at once, and the terminal keeps running', async () => {
    await built.service.resume(EXISTING)
    const [pty] = built.service.chat.terminalsOf(EXISTING)
    expect(pty).toBeDefined()
    const seen: string[] = []
    built.service.pty.onData((id, data) => { if (id === pty) seen.push(data) })
    vi.spyOn(built.service.chat, 'terminalBusy').mockResolvedValue({ busy: true, backgroundTasks: 0 })
    expect(await driver.send(EXISTING, 'while you work')).toBe('typed')
    await vi.waitFor(() => { expect(seen.join('')).toContain('[From Regent] while you work') }, { timeout: CLAUDE_ANSWERS_MS })
    expect(built.service.pty.has(pty ?? '')).toBe(true)
    expect(built.service.chat.state(EXISTING)).toBeNull()
  }, 30_000)
})
