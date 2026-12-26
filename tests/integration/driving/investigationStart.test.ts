import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { CLAUDE_ANSWERS_MS } from '../../fixtures/fakeClaude'
import { createDriving } from '../../../src/main/app/drivingContainer'
import { wireInvestigations } from '../../../src/main/app/proactiveContainer'
import { createSchedules, RESTRICTED_NOTE } from '../../../src/main/app/scheduleContainer'
import { parseLibraryState } from '@shared/libraryState'
import type { AgentToken } from '../../../src/main/proactive/agentToken'
import { writeInvestigationGuard } from '../../../src/main/proactive/investigationGuard'
import { turnGuardSettings } from '../../../src/main/residents/claudeSettings'
import { INVESTIGATION_DISALLOWED, Investigations, startInvestigation } from '../../../src/main/proactive/investigations'
import { ProactiveStore } from '../../../src/main/proactive/proactiveStore'
import { buildServices } from '../../fixtures/buildService'
import { initRepo } from '../../fixtures/gitRepo'
import { looksOften } from '../../fixtures/looksOften'
import { makeSession } from '../../fixtures/makeSession'
import { asSessionId } from '@shared/domain/ids'
import type { Services } from '../../../src/main/app/servicesContainer'

const FAKE = resolve(__dirname, '../../fixtures/fake-claude-chat.mjs')
const token = { env: () => Promise.resolve({ GITLAB_TOKEN: 'glpat-fake-token' }) } satisfies Pick<AgentToken, 'env'>
const HOOK = resolve(__dirname, '../../../resources/residents/regent/turn-guard.mjs')

let home: string
let workdir: string
let built: Services
let driver: ReturnType<typeof createDriving>
let launches: string
let savedRoot: string | undefined

const EXISTING = asSessionId('11111111-1111-4111-8111-111111111111')

beforeEach(async () => {
  home = mkdtempSync(join(tmpdir(), 'apiary-invest-'))
  workdir = realpathSync(mkdtempSync(join(tmpdir(), 'apiary-investwork-')))
  const configRoot = join(home, '.claude')
  mkdirSync(join(configRoot, 'projects'), { recursive: true })
  savedRoot = process.env.APIARY_CONFIG_ROOT
  process.env.APIARY_CONFIG_ROOT = configRoot
  launches = join(home, 'launches.log')
  // Records each launch's argv and token, then becomes the chat fixture.
  const wrapper = join(home, 'claude-wrapper.sh')
  writeFileSync(wrapper, `#!/bin/sh\necho "ARGS $* TOKEN=$GITLAB_TOKEN CWD=$(pwd)" >>'${launches}'\nexec node '${FAKE}' "$@"\n`)
  chmodSync(wrapper, 0o755)
  const investigations = new Investigations(new ProactiveStore({ main: join(home, 'p.json'), actions: join(home, 'a.json') }), token, {
    guardSettingsFile: () => writeInvestigationGuard(join(home, 'guard'), HOOK, turnGuardSettings),
  })
  built = buildServices({
    configRoot, dbPath: join(home, 'apiary.db'), detectLive: async () => new Map(), claudeBin: wrapper, homeDir: home,
    accountsOutside: { exec: async () => '', platform: 'linux' },
    launchPolicy: (id) => investigations.launchPolicy(id),
  })
  makeSession(join(configRoot, 'projects'), '-w', { sessionId: EXISTING, cwd: workdir, title: 'Existing work' })
  await built.service.refresh()
  await built.service.importSessions([EXISTING], [])
  driver = looksOften(createDriving({
    store: built.store, chat: built.service.chat, git: built.git, catalog: built.catalog,
    tabMover: { recentFirst: () => [] }, virtualContents: { list: () => [] }, sendPrompt: (ptyId, text) => built.service.sendPrompt(ptyId, text),
  }))
  investigated = investigations
})
let investigated: Investigations
afterEach(async () => {
  driver.dispose()
  await built.service.dispose()
  if (savedRoot === undefined) delete process.env.APIARY_CONFIG_ROOT
  else process.env.APIARY_CONFIG_ROOT = savedRoot
  rmSync(home, { recursive: true, force: true })
  rmSync(workdir, { recursive: true, force: true })
})

const lines = (): string[] => readFileSync(launches, 'utf8').trim().split('\n')

describe('an investigation session', () => {
  it('launches without the write tools and with the token, and keeps both when restarted', async () => {
    const folder = driver.folders().find((f) => f.name === basename(workdir))
    const action = { kind: 'startSession' as const, folderId: folder?.id ?? '', message: 'look into it', investigate: true }
    const { sessionId, text } = await startInvestigation(driver, investigated, action, { id: 'offer-1' })
    expect(text).toMatch(/is not a git repository, so it runs in the folder itself/)
    await vi.waitFor(() => { expect(lines()).toHaveLength(1) }, { timeout: CLAUDE_ANSWERS_MS })
    for (const tool of INVESTIGATION_DISALLOWED) expect(lines()[0]).toContain(tool)
    expect(lines()[0]).toContain('TOKEN=glpat-fake-token')
    expect(lines()[0]).toContain('--session-id')
    expect(lines()[0]).toContain(`--settings ${join(home, 'guard', 'claude-settings.json')}`)
    expect(lines()[0]).toContain('--permission-mode default')

    for (const mode of ['auto', 'acceptEdits'] as const) {
      expect(() => { built.service.chat.setPermissionMode(asSessionId(sessionId), mode) }).toThrow('must ask before it acts')
    }
    await vi.waitFor(() => { expect(built.service.chat.state(asSessionId(sessionId))?.status).toBe('idle') }, { timeout: CLAUDE_ANSWERS_MS })
    await built.service.chat.reload(asSessionId(sessionId), null)
    await vi.waitFor(() => { expect(lines()).toHaveLength(2) }, { timeout: CLAUDE_ANSWERS_MS })
    expect(lines()[1]).toContain('--resume')
    expect(lines()[1]).toContain('Bash(git push:*)')
    expect(lines()[1]).toContain('--permission-mode default')
    expect(lines()[1]).toContain('claude-settings.json')
    expect(lines()[1]).toContain('TOKEN=glpat-fake-token')
  }, 40_000)

  it('runs in default mode when the user\'s own settings would skip the prompts', async () => {
    writeFileSync(join(home, '.claude', 'settings.json'), JSON.stringify({ permissions: { defaultMode: 'bypassPermissions' } }))
    const folder = driver.folders().find((f) => f.name === basename(workdir))
    const action = { kind: 'startSession' as const, folderId: folder?.id ?? '', message: 'look into it', investigate: true }
    await startInvestigation(driver, investigated, action, { id: 'offer-2' })
    await vi.waitFor(() => { expect(lines()).toHaveLength(1) }, { timeout: CLAUDE_ANSWERS_MS })
    expect(lines()[0]).toContain('--permission-mode default')
  }, 40_000)

  it('runs in a new worktree when the folder is a git repository, leaving the checkout alone', async () => {
    const repo = initRepo(join(workdir, 'repo'))
    makeSession(join(home, '.claude', 'projects'), '-r', { sessionId: asSessionId('22222222-2222-4222-8222-222222222222'), cwd: repo, title: 'Repo work' })
    await built.service.refresh()
    await built.service.importSessions([asSessionId('22222222-2222-4222-8222-222222222222')], [])
    const folder = driver.folders().find((f) => f.name === 'repo')
    expect(folder?.isRepo).toBe(true)
    const action = { kind: 'startSession' as const, folderId: folder?.id ?? '', message: 'look into it', investigate: true }
    const { text } = await startInvestigation(driver, investigated, action, { id: 'abcdef12-offer' })
    expect(text).toMatch(/in a new worktree, repo-investigate-abcdef12/)
    await vi.waitFor(() => { expect(lines()).toHaveLength(1) }, { timeout: CLAUDE_ANSWERS_MS })
    expect(lines()[0]).toContain('CWD=')
    expect(lines()[0]).toContain('repo-investigate-abcdef12')
    expect(lines()[0]).not.toMatch(/CWD=\S*\/repo$/)
  }, 40_000)

  it('stays restricted when archived, through a restart of Apiary, and once restored', async () => {
    investigated.mark(EXISTING, 'offer-3')
    built.store.setArchived(EXISTING, true)
    const wire = (): void => {
      wireInvestigations({
        investigations: investigated, chat: built.service.chat, tracker: { subscribe: () => () => {} }, store: built.store,
        library: { snapshot: () => ({ state: parseLibraryState({}), seeded: true }), set: () => ({ state: parseLibraryState({}), seeded: true }) },
      })
    }
    wire()
    built.store.setArchived(EXISTING, false)
    expect(await investigated.launchPolicy(EXISTING)).not.toBeNull()
    expect(investigated.isInvestigation(EXISTING)).toBe(true)
  })

  it('refuses a scheduled message into an investigation session, and into an ordinary one it accepts', async () => {
    const schedules = createSchedules({
      paths: { userData: home, scheduledMessagesFile: join(home, 'scheduled-messages.json'), configRoot: join(home, '.claude') },
      os: null, store: built.store, accounts: built.accounts, chat: built.service.chat, service: built.service, model: undefined,
      isRestricted: (id) => investigated.isInvestigation(id),
    })
    const request = { id: null, sessionId: EXISTING, text: 'later', at: Date.now() + 3_600_000 }
    await expect(schedules.service.set(request)).resolves.toMatchObject({ sessionId: EXISTING })
    investigated.mark(EXISTING, 'offer-4')
    await expect(schedules.service.set({ ...request, id: null })).rejects.toThrow(RESTRICTED_NOTE)
  })
})
