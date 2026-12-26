import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { vi } from 'vitest'
import { asSessionId } from '@shared/domain/ids'
import { sessionTitle } from '@shared/sessionTitle'
import { PRIVACY_FEATURES, type PrivacyFeature } from '@shared/domain/privacy'
import { REGENT_KIND } from '@shared/domain/residents'
import { PROACTIVE_DEFAULTS } from '@shared/settings/proactiveSettings'
import { createDriving } from '../../../src/main/app/drivingContainer'
import { createRegentRecord } from '../../../src/main/app/regentRecordContainer'
import { createEscalations, type EscalationsParts } from '../../../src/main/app/escalationsContainer'
import { parseLibraryState } from '@shared/libraryState'
import { createProactive, createProactiveRuntime, wireInvestigations, type ProactiveRuntime } from '../../../src/main/app/proactiveContainer'
import { investigationStarter } from '../../../src/main/app/proactiveStarts'
import type { Investigations } from '../../../src/main/proactive/investigations'
import type { ProactiveControlParts } from '../../../src/main/app/proactiveControl'
import { createSlack } from '../../../src/main/app/slackContainer'
import { startDesk } from '../../../src/main/desk/desk'
import { createPrivacyGate } from '../../../src/main/privacy/privacyGate'
import { kindOf, newResident } from '../../../src/main/residents/kinds'
import { ResidentService } from '../../../src/main/residents/residentService'
import { SettingsService } from '../../../src/main/settings/settingsService'
import type { SlackBridge } from '../../../src/main/slack/slackBridge'
import { buildServices } from '../../fixtures/buildService'
import { fakeSlack, type FakeSlack } from '../../fixtures/fakeSlack'
import { initRepo } from '../../fixtures/gitRepo'
import { looksOften } from '../../fixtures/looksOften'
import { makeSession } from '../../fixtures/makeSession'
import { memoryCipher } from '../../fixtures/memoryCipher'

const CHAT_CLAUDE = resolve(__dirname, '../../fixtures/fake-claude-chat.mjs')
const RESOURCES = resolve(__dirname, '../../../resources')
const RESIDENT_CLAUDE = resolve(__dirname, '../../fixtures/fake-claude-resident.mjs')
export const EXISTING = asSessionId('11111111-1111-4111-8111-111111111111')
export const PROJECT = 'g/p'
/** A Saturday at 03:00: outside work hours, so Regent reaches the person on Slack. */
export const NIGHT = new Date(2026, 9, 31, 3, 0)

/** A `glab` that records every call and answers the few the feature makes: a pending job queued for an hour, its REST twin, the user. */
const FAKE_GLAB = (log: string): string => `#!/bin/sh
FAKE_GLAB_LOG=${JSON.stringify(log)} exec node ${JSON.stringify(resolve(__dirname, '../../fixtures/fake-glab.mjs'))} "$@"
`

export interface World {
  home: string
  repo: string
  slack: FakeSlack
  bridge: SlackBridge
  residents: ResidentService
  settings: SettingsService
  runtime: ProactiveRuntime
  proactive: ReturnType<typeof createProactive>
  /** Escalations from worker sessions, wired to Regent as the app wires them. */
  escalations: EscalationsParts
  driver: ReturnType<typeof createDriving>
  chat: ReturnType<typeof buildServices>['service']['chat']
  /** Polls Slack once. */
  poll: () => void
  /** Every chat claude launched, one line each: `ARGS <argv> TOKEN=<GITLAB_TOKEN> CWD=<folder>`. */
  launches: () => string[]
  /** Every glab call, as argv. */
  glabCalls: () => string[][]
  /** The `GITLAB_TOKEN` each glab call ran with (null when it had none). */
  glabTokens: () => (string | null)[]
  /** How many power-monitor listeners the presence probes hold now. */
  powerListeners: () => number
  /** What the counting probe was asked: idle-time reads. */
  idleReads: () => number
  /** Scripts the fake Regent claude; `fold` makes it take a message that arrives mid-turn into that turn. */
  script: (scenarios: Record<string, unknown[]>, fold?: boolean) => void
  stop: () => Promise<void>
}

/** The consents proactive mode and the Slack bridge need, minus what a test revokes. */
export function consents(except: PrivacyFeature[] = []): Partial<Record<PrivacyFeature, { grantedAt: number; source: 'user' }>> {
  const all: PrivacyFeature[] = [...PRIVACY_FEATURES]
  return Object.fromEntries(all.filter((f) => !except.includes(f)).map((f) => [f, { grantedAt: 1, source: 'user' as const }]))
}

/**
 * The app's own proactive wiring over real services (store, driver, chats, residents with their MCP
 * server, the Slack bridge and desk); the claudes, Slack and glab are stand-ins.
 */
export async function buildWorld(o: { revoke?: PrivacyFeature[]; shadow?: boolean } = {}): Promise<World> {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'apiary-proactive-')))
  const repo = initRepo(join(home, 'work-repo'))
  const configRoot = join(home, '.claude')
  mkdirSync(join(configRoot, 'projects'), { recursive: true })
  const savedRoot = process.env.APIARY_CONFIG_ROOT
  process.env.APIARY_CONFIG_ROOT = configRoot
  const later: { investigations: Investigations | null } = { investigations: null }
  // Records each chat launch's argv, token and folder, then becomes the chat fixture.
  const launchLog = join(home, 'launches.log')
  const chatBin = join(home, 'chat-claude.sh')
  writeFileSync(chatBin, `#!/bin/sh\necho "ARGS $* TOKEN=$GITLAB_TOKEN CWD=$(pwd)" >> ${JSON.stringify(launchLog)}\nexec node ${JSON.stringify(CHAT_CLAUDE)} "$@"\n`)
  chmodSync(chatBin, 0o755)
  const built = buildServices({
    configRoot, dbPath: join(home, 'apiary.db'), detectLive: async () => new Map(), claudeBin: chatBin, homeDir: home,
    launchPolicy: async (id) => (await later.investigations?.launchPolicy(id)) ?? null,
    accountsOutside: { exec: async () => '', platform: 'linux' },
  })
  makeSession(join(configRoot, 'projects'), '-w', { sessionId: EXISTING, cwd: repo, title: 'Existing work' })
  await built.service.refresh()
  await built.service.importSessions([EXISTING], [])
  const driver = looksOften(createDriving({
    store: built.store, chat: built.service.chat, git: built.git, catalog: built.catalog,
    tabMover: { recentFirst: () => [] }, virtualContents: { list: () => [] }, sendPrompt: (ptyId, text) => built.service.sendPrompt(ptyId, text),
  }))
  // As container.ts wires it: Regent is built below, so the escalations reach it late.
  let residentsLate: ResidentService | null = null
  const escalations = createEscalations({
    paths: { escalationsFile: join(home, 'escalations.json') }, titleOf: (id) => built.store.getSession(asSessionId(id))?.title ?? null,
    residents: () => { if (residentsLate === null) throw new Error('residents not built yet'); return residentsLate },
    send: (id, text) => driver.send(asSessionId(id), text),
  })

  const bin = join(home, 'claude')
  writeFileSync(bin, `#!/bin/sh\nexec node ${JSON.stringify(RESIDENT_CLAUDE)} "$@"\n`)
  chmodSync(bin, 0o755)
  const scenarioFile = join(home, 'scenarios.json')
  const script = (scenarios: Record<string, unknown[]>, fold = false): void => { writeFileSync(scenarioFile, JSON.stringify({ path: '', fold, scenarios })) }
  script({})
  const glabLog = join(home, 'glab.log')
  // The fake logs only into a log that exists, so a `glab` that starts after the world is removed does not bring the folder back.
  writeFileSync(glabLog, '')
  const glab = join(home, 'glab')
  writeFileSync(glab, FAKE_GLAB(glabLog))
  chmodSync(glab, 0o755)

  const settings = new SettingsService(join(home, 'settings.json'))
  const schedule = { days: [1, 2, 3, 4, 5], start: '09:00', end: '18:00' }
  const regent = { ...newResident(kindOf(REGENT_KIND), new Set()), enabled: true, schedule }
  settings.patch({
    residents: [regent], gdprStrictMode: true, privacyConsents: consents(o.revoke ?? []),
    // The clock stands at 03:00, outside work hours; quiet hours elsewhere let an important offer reach Slack.
    proactive: { ...PROACTIVE_DEFAULTS, enabled: true, shadow: o.shadow ?? false, quietHours: { start: '22:00', end: '23:00' } },
  })
  const gate = createPrivacyGate(settings)
  let control: ProactiveControlParts | null = null
  const residents = new ResidentService({
    settings: { get: () => settings.get().residents, set: (l) => { settings.patch({ residents: l }) }, onChange: () => () => {} },
    root: join(home, 'residents'), knowledge: built.knowledge.service, digest: null, usagePercent: () => null, weeklyUsagePercent: () => null,
    writeTurnOrigin: () => undefined, claudeBin: () => bin, launchEnv: () => ({ FAKE_RESIDENT_SCENARIOS: scenarioFile }),
    tools: {
      session: (id) => { const s = built.store.getSession(id); return s === null || s.archived ? null : { title: sessionTitle(s) } },
      openSession: () => {}, openTabs: () => [], focusedWindow: () => null, proactive: () => control, ciJobs: () => runtime.ciJobs,
      escalations: () => escalations.control,
    },
    onChanged: () => {}, onMessage: () => {}, version: '0.0.0', now: () => NIGHT,
  })
  residentsLate = residents
  residents.start()

  const slack = fakeSlack()
  let poll = (): void => {}
  const bridge = createSlack({
    paths: { slackFile: join(home, 'slack.json'), slackFilesDir: join(home, 'slack-files') }, env: { slackApi: undefined }, cipher: memoryCipher(),
    onResume: (p) => { poll = p; return () => {} }, api: slack, privacyGate: gate,
  })
  await bridge.configure({ token: 'xoxb-test-token', channel: 'work', ownerId: slack.owner, enabled: true })

  const proactive = createProactive({
    paths: { proactiveFile: join(home, 'proactive.json'), proactiveActionsFile: join(home, 'proactive-actions.json'), investigationGuardDir: join(home, 'investigation-guard') },
    settings, cipher: memoryCipher(), resourcesDir: RESOURCES, now: () => NIGHT.getTime(),
  })
  later.investigations = proactive.investigations
  wireInvestigations({
    investigations: proactive.investigations, chat: built.service.chat, tracker: { subscribe: () => () => {} }, store: built.store,
    library: { snapshot: () => ({ state: parseLibraryState({}), seeded: true }), set: () => ({ state: parseLibraryState({}), seeded: true }) },
  })
  const runtime = createProactiveRuntime(proactive, {
    settings, privacyGate: gate, residents, setControl: (c) => { control = c }, driver, bridge, chat: built.service.chat, sessions: built.store, mayRead: () => true,
    investigations: investigationStarter(driver, proactive.investigations),
    frontSession: () => null, usagePercent: () => null, glabPath: glab, now: () => NIGHT.getTime(),
    // The batch waits 30 s in the app; here it waits 50 ms, and the 60 s tick is left alone.
    engineTimers: { setTimer: (fn, ms) => setTimeout(fn, ms === 30_000 ? 50 : ms), clearTimer: (h) => { clearTimeout(h as ReturnType<typeof setTimeout>) } },
  })
  const stopDesk = startDesk({
    bridge, driver, residents,
    repos: { ofSession: () => Promise.resolve(null), mrDesk: () => null },
    record: createRegentRecord({
      paths: { regentSessionsFile: join(home, 'regent-sessions.json') }, store: built.store, chat: built.service.chat,
      transcript: (id) => built.service.transcript(id), proactive: null, mayRead: () => true,
    }),
    reading: { may: () => true, onChange: () => () => {} },
    escalated: (id) => escalations.takeRecent(id),
    proactive: runtime.desk,
    login: null, antLogin: null,
    memory: { onKilled: () => () => {}, onPressure: () => () => {}, previousRun: () => Promise.resolve(null) },
  })
  let idle = 0
  let power = 0
  const stopRuntime = runtime.start({
    powerMonitor: { getSystemIdleTime: () => { idle += 1; return 0 }, on: () => { power += 1 }, off: () => { power -= 1 } },
    focus: { focused: () => false, frontSessionId: () => null, onChange: () => () => {} },
    notify: null,
  })
  await vi.waitFor(() => { if ((slack.calls().history ?? 0) === 0) throw new Error('Slack has not been polled yet') })

  const glabLines = (): { args: string[]; token: string | null }[] => {
    try { return readFileSync(glabLog, 'utf8').split('\n').filter((l) => l !== '').map((l) => JSON.parse(l) as { args: string[]; token: string | null }) } catch { return [] }
  }

  return {
    home, repo, slack, bridge, residents, settings, runtime, proactive, escalations, driver, chat: built.service.chat, script,
    poll: () => { poll() },
    launches: () => { try { return readFileSync(launchLog, 'utf8').split('\n').filter((l) => l !== '') } catch { return [] } },
    glabCalls: () => glabLines().map((l) => l.args),
    glabTokens: () => glabLines().map((l) => l.token),
    powerListeners: () => power,
    idleReads: () => idle,
    stop: async () => {
      stopRuntime()
      await stopDesk()
      runtime.dispose()
      await residents.dispose()
      driver.dispose()
      await built.service.dispose()
      if (savedRoot === undefined) delete process.env.APIARY_CONFIG_ROOT
      else process.env.APIARY_CONFIG_ROOT = savedRoot
      // Something it started may still be writing its last file.
      rmSync(home, { recursive: true, force: true, maxRetries: 5 })
    },
  }
}
