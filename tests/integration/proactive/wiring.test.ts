import { afterEach, describe, expect, it, vi } from 'vitest'
import { PROACTIVE_DEFAULTS } from '@shared/settings/proactiveSettings'
import { PresenceProbes } from '../../../src/main/app/proactiveProbes'
import { stays } from '../../fixtures/stays'
import { buildWorld, PROJECT, type World } from './support'

const SLOW = { timeout: 30_000 }
let world: World | null = null
afterEach(async () => { await world?.stop(); world = null })

const REGENT_OFFERS_A_CANCEL = {
  '[Proactive signals': [{
    mcp: 'offer',
    args: {
      group: 'ciWrite', importance: 'important', subject: { type: 'job', project: PROJECT, id: 7 },
      summary: 'Job e2e has waited an hour for a runner', why: 'No runner picked it up.',
      choices: [{ kind: 'ciJob', op: 'cancel', project: PROJECT, jobId: 7 }], signalIds: [],
    },
  }, { text: 'Offered.' }],
}

/** Puts a pipeline on the goal board, so the watcher polls it. */
function watchPipeline(w: World): void {
  w.runtime.control.goals.track({ title: 'Ship the release', sources: [], watching: [{ type: 'pipeline', project: PROJECT, id: 5 }], inferred: false })
}
const askedGraphql = (w: World): number => w.glabCalls().filter((c) => c[0] === 'api' && c[1] === 'graphql').length
const ciCalls = (w: World): string[][] => w.glabCalls().filter((c) => c[0] === 'ci')

describe('proactive Regent as the app wires it', () => {
  it('a stuck pipeline becomes an offer, posted to Slack, and replying 1 in its thread cancels the job once', async () => {
    world = await buildWorld()
    const w = world
    w.script(REGENT_OFFERS_A_CANCEL)
    watchPipeline(w)
    await w.runtime.pipelines.tick()
    await vi.waitFor(() => { expect(w.slack.posts().filter((p) => p.thread === null && p.text.includes('waited an hour'))).toHaveLength(1) }, SLOW)
    const post = w.slack.posts().find((p) => p.text.includes('waited an hour'))
    expect(post?.text).toContain('Reply yes, no')
    expect(w.proactive.service.offers.all()).toHaveLength(1)
    expect(post?.ts).toBe(w.proactive.service.offers.all()[0]?.slack?.ts)

    w.slack.ownerSays('1', { thread: post?.ts ?? '' })
    await vi.waitFor(() => { w.poll(); expect(ciCalls(w)).toEqual([['ci', 'cancel', '7', '-R', PROJECT]]) }, { timeout: 30_000, interval: 200 })
    await vi.waitFor(() => { expect(w.proactive.service.offers.all()[0]?.state).toBe('reported') }, SLOW)
    await stays(() => { w.poll(); return ciCalls(w).length === 1 }, 600, 'the job is cancelled once')
  }, 90_000)

  it('shadow mode records the offer and sends nothing', async () => {
    world = await buildWorld({ shadow: true })
    const w = world
    w.script(REGENT_OFFERS_A_CANCEL)
    watchPipeline(w)
    await w.runtime.pipelines.tick()
    await vi.waitFor(() => { expect(w.proactive.service.offers.all()).toHaveLength(1) }, SLOW)
    await stays(() => w.slack.posts().length === 0, 500, 'no Slack post in shadow mode')
  }, 60_000)

  it('without the GitLab consent no glab process starts', async () => {
    world = await buildWorld({ revoke: ['gitlabWatching'] })
    const w = world
    watchPipeline(w)
    await w.runtime.pipelines.tick()
    await stays(() => w.glabCalls().length === 0, 500, 'no glab call')
  }, 60_000)

  it('without the Regent consent Regent is not woken', async () => {
    world = await buildWorld({ revoke: ['proactiveRegent'] })
    const w = world
    w.script(REGENT_OFFERS_A_CANCEL)
    watchPipeline(w)
    await w.runtime.pipelines.tick()
    await vi.waitFor(() => { expect(askedGraphql(w)).toBeGreaterThan(0) }, SLOW)
    await stays(() => w.residents.history('regent').length === 0 && w.proactive.service.offers.all().length === 0, 800, 'Regent heard nothing')
  }, 60_000)

  it('without the Slack consent the offer is made but not posted', async () => {
    world = await buildWorld({ revoke: ['proactiveSlack'] })
    const w = world
    w.script(REGENT_OFFERS_A_CANCEL)
    watchPipeline(w)
    await w.runtime.pipelines.tick()
    await vi.waitFor(() => { expect(w.proactive.service.offers.all()).toHaveLength(1) }, SLOW)
    await stays(() => w.slack.posts().length === 0, 500, 'no Slack post')
  }, 60_000)

})

describe('presence probes', () => {
  function probes(allowed: boolean, away = { on: true }): { probes: PresenceProbes; reads: () => number; tick: () => void; listeners: () => number } {
    let reads = 0, listeners = 0
    let timer: (() => void) | null = null
    const p = new PresenceProbes({
      powerMonitor: { getSystemIdleTime: () => { reads += 1; return 0 }, on: () => { listeners += 1 }, off: () => { listeners -= 1 } },
      focus: { focused: () => true, frontSessionId: () => 's1', onChange: () => () => {} },
      gate: { allows: () => allowed, onChange: () => () => {} },
      settings: () => ({ ...PROACTIVE_DEFAULTS, awayDetection: { ...PROACTIVE_DEFAULTS.awayDetection, enabled: away.on } }),
      now: () => new Date(2026, 9, 30, 12).getTime(), setTimer: (fn) => { timer = fn; return 1 }, clearTimer: () => { timer = null },
      onChange: () => {},
    })
    p.start()
    return { probes: p, reads: () => reads, tick: () => { timer?.() }, listeners: () => listeners }
  }

  it('reads the idle time and listens for lock and sleep while allowed', () => {
    const t = probes(true)
    t.tick()
    expect(t.reads()).toBe(1)
    expect(t.listeners()).toBe(4)
    expect(t.probes.seenAt('s1')).not.toBeNull()
  })

  it('registers the lock and sleep listeners when away detection is switched on after start', () => {
    const away = { on: false }
    const t = probes(true, away)
    expect(t.listeners()).toBe(0)
    away.on = true
    t.probes.refresh()
    expect(t.listeners()).toBe(4)
    away.on = false
    t.probes.refresh()
    expect(t.listeners()).toBe(0)
  })

  it('registers them at the next probe too, when nothing told it', () => {
    const away = { on: false }
    const t = probes(true, away)
    away.on = true
    t.tick()
    expect(t.listeners()).toBe(4)
    expect(t.reads()).toBe(1)
  })

  it('reads nothing, listens to nothing and remembers nothing without the consent', () => {
    const t = probes(false)
    t.tick()
    expect(t.reads()).toBe(0)
    expect(t.listeners()).toBe(0)
    expect(t.probes.seenAt('s1')).toBeNull()
  })
})
