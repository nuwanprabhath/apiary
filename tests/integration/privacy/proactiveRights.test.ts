import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Offer, Signal } from '@shared/domain/proactive'
import type { PrivacyConsents, PrivacyFeature } from '@shared/domain/privacy'
import { PROACTIVE_DEFAULTS, type ProactiveSettings } from '@shared/settings/proactiveSettings'
import { ActionLog } from '../../../src/main/proactive/actionLog'
import { Engine } from '../../../src/main/proactive/engine'
import { Executor } from '../../../src/main/proactive/executor'
import { GoalBoardImpl } from '../../../src/main/proactive/goals'
import { compact } from '../../../src/main/proactive/compaction'
import { ProactiveService } from '../../../src/main/proactive/proactiveService'
import { ProactiveStore } from '../../../src/main/proactive/proactiveStore'
import { deleteRecentPosts, watchProactiveConsent } from '../../../src/main/proactive/proactiveRights'
import { createExportService } from '../../../src/main/privacy/exportService'
import { createPurgeService, type PurgeTarget } from '../../../src/main/privacy/purgeService'
import { createRetentionSweeper } from '../../../src/main/privacy/retentionSweeper'
import { anOffer } from '../../unit/proactive/offerFixture'

const NOW = new Date(2026, 11, 16, 12, 0).getTime()
const DAY = 24 * 60 * 60 * 1000
const readJson = (file: string): Record<string, unknown> => JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
const secs = (ms: number): string => `${String(Math.floor(ms / 1000))}.000100`

let dir: string
let settings: ProactiveSettings
let store: ProactiveStore
let service: ProactiveService
let main: string
let actions: string

const seed = (): void => {
  store.update((d) => ({
    ...d,
    goals: [{ id: 'g1', title: 'Ship it', status: 'confirmed', createdAt: NOW, sources: [], watching: [{ type: 'pipeline', project: 'g/p', id: 1 }] }],
    activity: [{ id: 'a1', at: NOW, kind: 'autonomous', text: 'did a thing', undoable: false }],
    agentToken: 'sealed-token',
  }))
  store.updateActions((a) => ({ ...a, events: [{ id: 'e1', at: NOW, kind: 'openedItem', subject: { type: 'session', id: 's1' } }] }))
  service.addOffer(anOffer({ id: 'o1', createdAt: NOW, expiresAt: NOW + DAY, state: 'offered' }))
  service.saveRules([{ id: 'r1', group: 'ciWrite', mode: 'act', scope: { project: 'g/p' }, source: 'suggested', createdAt: NOW, evidence: { offerIds: [], actionIds: [] } }])
  settings = { ...settings, routines: [...settings.routines, { id: 'mine', name: 'Mine', enabled: true, days: [1], time: '09:00', instructions: 'x', allowsInvestigate: false }] }
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'apiary-proactive-rights-'))
  main = join(dir, 'proactive.json')
  actions = join(dir, 'proactive-actions.json')
  settings = { ...PROACTIVE_DEFAULTS, enabled: true }
  store = new ProactiveStore({ main, actions })
  service = new ProactiveService({
    store, settings: () => settings, saveSettings: (s) => { settings = s }, now: () => NOW, emit: () => {},
    agentToken: { set: async () => {}, clear: () => {}, isSet: () => false },
  })
})
afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

const purgeTarget = (): PurgeTarget => ({ paths: [main, actions], run: async () => { service.forgetAll() } })
const purgeAll = (): ReturnType<ReturnType<typeof createPurgeService>['purge']> => createPurgeService({
  roots: [dir],
  targets: {
    searchIndex: null, digests: null, logs: null, residentHistory: null, slackMessages: null, pastedImages: null,
    scheduledLogs: null, sessionMetadata: null, proactiveData: purgeTarget(),
  },
}).purge({
  searchIndex: false, digests: false, logs: false, residentHistory: false, slackMessages: false, pastedImages: false,
  scheduledLogs: false, sessionMetadata: false, proactiveData: true,
})

describe('purging the proactive data', () => {
  it('empties both files, removes the token, resets rules and routines, and leaves a key it does not know', async () => {
    writeFileSync(main, JSON.stringify({ offers: [], investigations: { sessions: ['s1'] } }))
    store = new ProactiveStore({ main, actions })
    service = new ProactiveService({
      store, settings: () => settings, saveSettings: (s) => { settings = s }, now: () => NOW, emit: () => {},
      agentToken: { set: async () => {}, clear: () => {}, isSet: () => false },
    })
    seed()
    store.flush()
    expect(readJson(main).offers).toHaveLength(1)

    expect((await purgeAll()).failed).toEqual([])

    const disk = readJson(main)
    expect(disk).toMatchObject({ offers: [], evidence: [], goals: [], checkBacks: [], activity: [], routineRuns: {}, agentToken: null })
    expect(disk.investigations).toEqual({ sessions: ['s1'] })
    expect(readJson(actions)).toMatchObject({ events: [] })
    expect(service.offers.all()).toEqual([])
    expect(settings.rules).toEqual([])
    expect(settings.routines).toEqual(PROACTIVE_DEFAULTS.routines)
  })
})

describe('exporting the proactive data', () => {
  it('writes offers, goals, events, rules and routines, and never the agent token', async () => {
    seed()
    const parent = join(dir, 'out')
    mkdirSync(parent)
    const exporter = createExportService({
      pickFolder: async () => parent, now: () => NOW, digests: null, residents: () => [], settings: () => ({}),
      proactive: () => service.exportable(),
    })
    const target = await exporter.export()
    const proactiveDir = join(target ?? '', 'proactive')
    expect(readdirSync(proactiveDir).sort()).toEqual(['proactive-actions.json', 'proactive.json', 'settings.json'])
    const main1 = readJson(join(proactiveDir, 'proactive.json'))
    expect(main1).not.toHaveProperty('agentToken')
    expect((main1.offers as Offer[]).map((o) => o.id)).toEqual(['o1'])
    expect((main1.goals as { id: string }[]).map((g) => g.id)).toEqual(['g1'])
    expect(readJson(join(proactiveDir, 'proactive-actions.json')).events).toHaveLength(1)
    const exported = JSON.parse(readFileSync(join(proactiveDir, 'settings.json'), 'utf8')) as { rules: { id: string }[]; routines: { id: string }[] }
    expect(exported.rules.map((r) => r.id)).toEqual(['r1'])
    expect(exported.routines.map((r) => r.id)).toContain('mine')
    expect(JSON.stringify(exported)).not.toContain('sealed-token')
    expect(existsSync(join(target ?? '', 'README.txt'))).toBe(true)
  })
})

describe('withdrawing a proactive consent', () => {
  const stamps = new Date(NOW).getTime()
  let consents: PrivacyConsents
  let listeners: (() => void)[]
  let timers: { fn: () => void; at: number }[]
  let woken: string[]
  let engine: Engine

  beforeEach(() => {
    vi.useFakeTimers()
    consents = { proactiveRegent: { grantedAt: stamps, source: 'user' }, proactiveSlack: { grantedAt: stamps, source: 'user' } }
    listeners = []
    timers = []
    woken = []
    const executor = new Executor({
      service, settings: () => settings, now: () => NOW, onUserSuperseded: () => {}, ownerGitlab: () => null, isOwnRetry: () => false,
      runner: { run: async () => 'done' },
      pipelines: { job: async (_p, id) => ({ id, name: 'j', status: 'failed', userName: null, pipelineId: 1 }) },
      sessions: { exists: () => true, lastTurnAt: () => null },
    })
    engine = new Engine({
      service, executor, goals: new GoalBoardImpl(store, () => NOW, () => {}), actions: new ActionLog(store, () => NOW, () => true),
      presence: () => ({ kind: 'inApiary', idleSeconds: 0 }), seenAt: () => null, settings: () => settings,
      wake: async (text) => { woken.push(text) },
      deliver: { inApp: () => {}, slack: async () => {}, slackBatch: async () => {}, brief: async () => {}, awayCard: () => {} },
      itemStates: () => [], sessions: () => [], allows: () => true, usagePaused: () => false, now: () => NOW,
      setTimer: (fn, ms) => { const t = { fn, at: ms }; timers.push(t); return t },
      clearTimer: (h) => { const i = timers.indexOf(h as { fn: () => void; at: number }); if (i >= 0) timers.splice(i, 1) },
    })
    watchProactiveConsent({
      settings: { get: () => ({ gdprStrictMode: true, privacyConsents: consents }), onChange: (fn) => { listeners.push(fn); return () => {} } },
      service, engine,
    })
  })
  afterEach(() => { engine.dispose(); vi.useRealTimers() })

  const revoke = (f: PrivacyFeature): void => {
    const { [f]: _gone, ...rest } = consents
    consents = rest
    for (const l of listeners) l()
  }

  it('turns every live offer to withdrawn and leaves a finished one alone', () => {
    for (const [id, state] of [['a', 'offered'], ['b', 'approved'], ['c', 'delegated'], ['d', 'reported']] as const) {
      service.addOffer(anOffer({ id, state, createdAt: NOW, expiresAt: NOW + DAY }))
    }
    revoke('proactiveRegent')
    expect(service.offers.all().map((o) => [o.id, o.state])).toEqual([['a', 'withdrawn'], ['b', 'withdrawn'], ['c', 'withdrawn'], ['d', 'reported']])
  })

  it('does nothing when a consent that is not proactive goes', () => {
    service.addOffer(anOffer({ id: 'a', state: 'offered', createdAt: NOW, expiresAt: NOW + DAY }))
    revoke('backgroundDigest')
    expect(service.offers.get('a')?.state).toBe('offered')
  })

  it('stops the engine: nothing wakes Regent after the revoke', async () => {
    const signal: Signal = { id: 's1', kind: 'pipelineFailed', at: NOW, subject: { type: 'pipeline', project: 'g/p', id: 1 }, baseImportance: 'minor', facts: {} }
    engine.ingest(signal)
    revoke('proactiveSlack')
    for (const t of [...timers]) t.fn()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(woken).toEqual([])
  })
})

describe('deleting Regent’s recent Slack posts', () => {
  const offerAt = (id: string, ageDays: number | null): Offer => anOffer({
    id, ...(ageDays === null ? {} : { slack: { channel: 'C1', ts: secs(NOW - ageDays * DAY) } }),
  })

  it('deletes each post newer than 7 days, never an older one or an offer with no post', async () => {
    const calls: [string, string][] = []
    const deleted = await deleteRecentPosts({
      offers: [offerAt('new', 1), offerAt('edge', 6.9), offerAt('old', 8), offerAt('none', null)],
      days: 7, now: NOW, deletePost: async (c, ts) => { calls.push([c, ts]) },
    })
    expect(deleted).toBe(2)
    expect(calls.map(([, ts]) => ts)).toEqual([secs(NOW - DAY), secs(NOW - 6.9 * DAY)])
  })

  it('keeps going when one deletion fails, and says so', async () => {
    const calls: string[] = []
    await expect(deleteRecentPosts({
      offers: [offerAt('a', 1), offerAt('b', 2)], days: 7, now: NOW,
      deletePost: async (_c, ts) => { calls.push(ts); if (calls.length === 1) throw new Error('ratelimited') },
    })).rejects.toThrow(/1 of 2/)
    expect(calls).toHaveLength(2)
  })
})

describe('the retention sweep', () => {
  it('compacts the proactive files with the current dataRetentionDays', async () => {
    let days = 30
    store = new ProactiveStore({ main, actions }, { compact: (d, a) => { compact(d, a, NOW, days) } })
    service = new ProactiveService({
      store, settings: () => settings, saveSettings: (s) => { settings = s }, now: () => NOW, emit: () => {},
      agentToken: { set: async () => {}, clear: () => {}, isSet: () => false },
    })
    store.updateActions((a) => ({ ...a, events: [{ id: 'e2', at: NOW - 10 * DAY, kind: 'openedItem', subject: { type: 'session', id: 's1' } }, { id: 'e3', at: NOW - DAY, kind: 'openedItem', subject: { type: 'session', id: 's1' } }] }))
    store.flush()
    const sweeper = createRetentionSweeper({
      settings: () => ({ dataRetentionDays: days, residents: [] }), knowledge: null, liveSessionIds: () => new Set(),
      images: { pruneOlderThan: async () => 0 }, referencedImages: async () => new Set(), scheduled: { pruneFinished: () => 0 },
      residentsDir: dir, residentSpace: { pruneHistoryOlderThan: () => 0, removeOrphans: async () => [] },
      residentPrograms: { pruneOlderThanDays: async () => 0 }, slackAwaiting: null,
      proactive: { compact: () => service.compactNow() },
      now: () => NOW, setTimer: () => 0, clearTimer: () => {},
    })
    expect((await sweeper.runOnce()).proactiveData).toBe(0)
    days = 7
    expect((await sweeper.runOnce()).proactiveData).toBe(1)
    expect(readJson(actions).events).toHaveLength(1)
  })
})
