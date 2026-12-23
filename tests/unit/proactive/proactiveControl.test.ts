import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { OfferAction } from '@shared/domain/proactive'
import { WHOLE_ANSWER } from '@shared/answerPart'
import type { GitlabReadRequest } from '@shared/gitlabReads'
import { agentTime } from '@shared/time'
import { PROACTIVE_DEFAULTS, isProactiveSettings, type ProactiveSettings } from '@shared/settings/proactiveSettings'
import { deskControl, proactiveControl } from '../../../src/main/app/proactiveControl'
import { AgentToken } from '../../../src/main/proactive/agentToken'
import { learnedOutcome } from '../../../src/main/proactive/learning'
import { ProactiveService } from '../../../src/main/proactive/proactiveService'
import { ProactiveStore } from '../../../src/main/proactive/proactiveStore'
import { anOffer } from './offerFixture'

let gitlabAnswer: unknown = null
const ask = (path: string, part: Partial<GitlabReadRequest> = {}): GitlabReadRequest => ({ path, fromLine: null, search: null, fields: null, maxChars: null, ...part })
const RETRY: OfferAction = { kind: 'ciJob', op: 'retry', project: 'g/p', jobId: 7 }

function build(settings: Partial<ProactiveSettings>, stale: string | null | Error = null, consent = { given: true }, routineAllowsInvestigate = false, watching = { given: true }) {
  vi.useFakeTimers()
  const dir = mkdtempSync(join(tmpdir(), 'pcontrol-'))
  const store = new ProactiveStore({ main: join(dir, 'p.json'), actions: join(dir, 'a.json') })
  let merged: ProactiveSettings = { ...PROACTIVE_DEFAULTS, enabled: true, shadow: false, ...settings }
  const service = new ProactiveService({ store, settings: () => merged, saveSettings: () => {}, now: () => 1, emit: () => {}, agentToken: new AgentToken(store, { ready: async () => true, available: async () => false, encrypt: async (t) => t, decrypt: async (e) => ({ text: e, stale: false }) }) })
  const release = vi.fn()
  const control = proactiveControl({
    service, settings: () => merged, saveSettings: (next) => { merged = next }, goals: {} as never, checkBacks: { add: (at, about) => ({ id: 'c', at, about }), list: () => [], done: () => {} },
    engine: { offered: () => 'waiting', currentRoutine: () => (routineAllowsInvestigate ? { id: 'r', name: 'R', enabled: true, days: [1], time: '06:00', instructions: 'x', allowsInvestigate: true } : null), brief: async () => {}, reachFor: () => 'slack' },
    queue: { agentGet: async () => gitlabAnswer, ciJob: async () => '', job: async () => null },
    executor: { reserve: () => ({ release }), preflight: async () => { if (stale instanceof Error) throw stale; return stale } },
    askCard: async () => 'deny', now: () => 1, consented: () => consent.given, watchingConsented: () => watching.given, investigations: null,
  })
  return { service, control, release, settings: () => merged }
}
afterEach(() => { vi.useRealTimers() })

describe('gitlab_read', () => {
  it('in any turn but the person\'s own, reads only with the GitLab watching consent', async () => {
    const watching = { given: false }
    const { control } = build({}, null, { given: true }, false, watching)
    for (const origin of ['proactive', 'note', 'cycle', 'own'] as const) await expect(control.gitlabRead(ask('/projects/1/runners'), origin)).rejects.toThrow(/watching/i)
    await expect(control.gitlabRead(ask('/projects/1/runners'), 'user')).resolves.toBe('null')
    await expect(control.gitlabRead(ask('/projects/1/runners'), 'slack')).resolves.toBe('null')
    watching.given = true
    await expect(control.gitlabRead(ask('/projects/1/runners'), 'proactive')).resolves.toBe('null')
  })

  it('hands the agent local times, never a UTC timestamp', async () => {
    const { control } = build({})
    const at = Date.UTC(2026, 11, 15, 7, 4, 25)
    gitlabAnswer = { status: 'failed', finished_at: '2026-12-15T07:04:25.962Z', jobs: [{ created_at: '2026-12-15T07:04:25.962Z' }] }
    try {
      const read = JSON.parse(await control.gitlabRead(ask('/projects/1/pipelines/2'), 'user')) as { status: string; finished_at: string; jobs: { created_at: string }[] }
      expect(read.finished_at).toBe(agentTime(at))
      expect(read.jobs[0]?.created_at).toBe(agentTime(at))
      expect(read.status).toBe('failed')
    } finally { gitlabAnswer = null }
  })

  it('hands a job trace over as plain text, keeping its end', async () => {
    const { control } = build({})
    gitlabAnswer = `${'x'.repeat(40000)}\nlast line: FAIL qselect`
    try {
      const read = await control.gitlabRead(ask('/projects/1/jobs/2/trace'), 'user')
      expect(read.endsWith('last line: FAIL qselect')).toBe(true)
      expect(read).not.toContain('\\n')
      expect(read).toMatch(/^\[cut: the last 20000 of 40024 characters/)
    } finally { gitlabAnswer = null }
  })

  it('hides the values of a schedule\'s variables, and keeps its inputs', async () => {
    const { control } = build({})
    gitlabAnswer = { id: 7, inputs: [{ name: 'CLAUDE_MODEL', value: 'claude-opus-5-5' }], variables: [{ key: 'DEPLOY_KEY', value: 's3cret', raw: false }] }
    try {
      const read = await control.gitlabRead(ask('/projects/1/pipeline_schedules/7'), 'user')
      expect(read).toContain('claude-opus-5-5')
      expect(read).toContain('DEPLOY_KEY')
      expect(read).not.toContain('s3cret')
    } finally { gitlabAnswer = null }
  })

  it('says when an answer was cut and how to read the rest, and adds nothing to a whole one', async () => {
    const { control } = build({})
    const path = '/projects/1/merge_requests/2/diffs'
    try {
      gitlabAnswer = [{ new_path: 'a.ts', diff: 'x'.repeat(40000) }]
      const cut = await control.gitlabRead(ask(path), 'user')
      expect(cut).toMatch(/^\[cut: the first 20000 of \d+ characters; read on with fromLine, [^\]]+ per_page and page\]\n\[\{"new_path":"a\.ts"/)
      gitlabAnswer = [{ new_path: 'a.ts', diff: 'x' }]
      expect(await control.gitlabRead(ask(path), 'user')).toBe('[{"new_path":"a.ts","diff":"x"}]')
    } finally { gitlabAnswer = null }
  })
})

describe('the proactiveRegent consent', () => {
  it('withdrawn mid-turn, an act-group call, a rule-covered call and a routine investigation are refused; the person\'s own calls are not', () => {
    const consent = { given: true }
    const rule = { id: 'r1', group: 'ciWrite' as const, mode: 'act' as const, scope: { project: 'g/p' }, source: 'suggested' as const, createdAt: 0, evidence: { offerIds: [], actionIds: [] } }
    const { control } = build({ groups: { ...PROACTIVE_DEFAULTS.groups, nudgeSession: 'act' }, rules: [rule] }, null, consent, true)
    const nudge: OfferAction = { kind: 'sendToSession', sessionId: 's', message: 'go on' }
    const investigate: OfferAction = { kind: 'startSession', folderId: 'f', message: 'look', investigate: true }
    expect(control.gate({ action: nudge, offerId: null, origin: 'proactive' }).ok).toBe(true)
    consent.given = false
    for (const action of [nudge, RETRY, investigate]) {
      for (const origin of ['proactive', 'note', 'own', 'cycle'] as const) {
        const verdict = control.gate({ action, offerId: null, origin })
        expect(verdict.ok).toBe(false)
        expect(verdict.ok === false && verdict.why).toMatch(/consent/i)
      }
    }
    expect(control.gate({ action: nudge, offerId: null, origin: 'user' }).ok).toBe(true)
    expect(control.gate({ action: RETRY, offerId: null, origin: 'slack' }).ok).toBe(true)
  })
})

describe('a write an approved offer allowed', () => {
  it('moves the offer to superseded with the reason when the pre-flight finds it stale', async () => {
    const { service, control, release } = build({ groups: { ...PROACTIVE_DEFAULTS.groups, ciWrite: 'ask' } }, 'The job already passed.')
    service.addOffer(anOffer({ state: 'approved', chosen: 0 }))
    const verdict = control.gate({ action: RETRY, offerId: 'o1', origin: 'proactive' })
    expect(verdict.ok).toBe(true)
    expect(service.offers.get('o1')?.state).toBe('delegated')
    const held = await control.guard(RETRY, 'o1')
    expect(held).toEqual({ ok: false, why: 'The job already passed.', settled: true })
    expect(service.offers.get('o1')).toMatchObject({ state: 'superseded', reports: [{ text: 'The job already passed.' }] })
    expect(release).toHaveBeenCalledTimes(1)
  })

  it('a pre-flight that throws frees the slot and reports on the offer that it could not act, so learning never counts it as approved', async () => {
    const { service, control, release } = build({ groups: { ...PROACTIVE_DEFAULTS.groups, ciWrite: 'ask' } }, new Error('GitLab answered 502'))
    service.addOffer(anOffer({ state: 'approved', chosen: 0 }))
    expect(control.gate({ action: RETRY, offerId: 'o1', origin: 'proactive' }).ok).toBe(true)
    const held = await control.guard(RETRY, 'o1')
    expect(held).toMatchObject({ ok: false, settled: true })
    expect(release).toHaveBeenCalledTimes(1)
    const offer = service.offers.get('o1')
    expect(offer).toMatchObject({ state: 'reported', reports: [{ text: 'Could not act: The check before acting failed: GitLab answered 502' }] })
    expect(offer === null ? null : learnedOutcome(offer)).toBe('withdrawn')
  })

  it('leaves a call no offer covered with nothing to settle', async () => {
    const { control } = build({}, 'The job already passed.')
    expect(await control.guard(RETRY, null)).toEqual({ ok: false, why: 'The job already passed.', settled: false })
  })
})

describe('shadow mode', () => {
  const noted = (service: ProactiveService): number => service.state().activity.filter((a) => a.kind === 'shadow').length

  it('notes "Would have run" only for a call the gate would otherwise have allowed', () => {
    const refused = build({ shadow: true, groups: { ...PROACTIVE_DEFAULTS.groups, ciWrite: 'ask' } })
    const verdict = refused.control.gate({ action: RETRY, offerId: null, origin: 'proactive' })
    expect(verdict.ok).toBe(false)
    expect(verdict.ok === false && verdict.why).not.toMatch(/shadow/i)
    expect(noted(refused.service)).toBe(0)
  })

  it('notes it, and refuses with the shadow sentence, when a rule would have allowed the call', () => {
    const { service, control } = build({ shadow: true, groups: { ...PROACTIVE_DEFAULTS.groups, ciWrite: 'act' } })
    const verdict = control.gate({ action: RETRY, offerId: null, origin: 'proactive' })
    expect(verdict.ok === false && verdict.why).toMatch(/shadow mode is on/i)
    expect(noted(service)).toBe(1)
  })
})

describe("the desk's record of an offer's Slack post", () => {
  it('keeps the first post: a later one for the same offer changes nothing', () => {
    const { service } = build({})
    service.addOffer(anOffer({ id: 'o1' }))
    const desk = deskControl({ service, settings: () => PROACTIVE_DEFAULTS, saveSettings: () => {}, engine: { brief: async () => {}, pause: () => {}, resume: () => {} }, now: () => 1 })
    desk.recordPost('o1', 'C1', '5.1', { shown: [0], cut: [] })
    desk.recordPost('o1', 'C1', '9.9', { shown: [], cut: [0] })
    expect(service.offers.get('o1')?.slack).toEqual({ channel: 'C1', ts: '5.1', shown: [0], cut: [] })
    expect(desk.offerByThread('5.1')?.id).toBe('o1')
    expect(desk.offerByThread('9.9')).toBeNull()
  })
})

describe('routines', () => {
  const input = { name: 'Friday wrap', days: [5], time: '16:30', instructions: 'Wrap up' }

  it('adds a routine that passes the settings guard, enabled and not investigating by default', () => {
    const { control, settings } = build({})
    expect(typeof control.setRoutine(input)).toBe('object')
    expect(settings().routines.at(-1)).toMatchObject({ ...input, enabled: true, allowsInvestigate: false })
    expect(isProactiveSettings(settings())).toBe(true)
    expect(control.routines().map((x) => x.name)).toContain('Friday wrap')
  })

  it('replacing a routine keeps the allowsInvestigate Settings gave it, whatever the input says', () => {
    const investigating = { id: 'inv1', name: 'Nightly look', enabled: true, days: [1], time: '06:00', instructions: 'Look', allowsInvestigate: true }
    const { control, settings } = build({ routines: [investigating] })
    const turnOff = { ...input, id: 'inv1', allowsInvestigate: false }
    expect(control.setRoutine(turnOff)).toMatchObject({ id: 'inv1', allowsInvestigate: true })
    const turnOn = { ...input, allowsInvestigate: true }
    const made = control.setRoutine(turnOn)
    if (typeof made === 'string') throw new Error(made)
    expect(settings().routines.find((r) => r.id === made.id)?.allowsInvestigate).toBe(false)
  })

  it('replaces by id keeping enabled, and refuses a built-in, a missing id and a 31st routine', () => {
    const { control, settings } = build({})
    const builtin = settings().routines.find((x) => x.builtin !== undefined)
    if (builtin === undefined) throw new Error('no built-in routine in the defaults')
    expect(control.setRoutine({ ...input, id: builtin.id })).toBe('built-in routines are edited in Settings.')
    expect(control.setRoutine({ ...input, id: 'nope' })).toMatch(/no routine/i)
    const made = control.setRoutine(input)
    if (typeof made === 'string') throw new Error(made)
    expect(control.setRoutine({ ...input, id: made.id, name: 'Renamed' })).toMatchObject({ id: made.id, name: 'Renamed', enabled: true, allowsInvestigate: false })
    expect(isProactiveSettings(settings())).toBe(true)
    while (settings().routines.length < 30) control.setRoutine(input)
    expect(control.setRoutine(input)).toBe('at most 30 routines')
  })
})

describe('status commands', () => {
  const statusCommands = [{ name: 'node-version', command: `'${process.execPath}' --version` }]

  it('withdrawn consent holds them back in every turn but the person\'s own', async () => {
    const consent = { given: true }
    const { control } = build({ statusCommands }, null, consent)
    expect((await control.statusCommand('node-version', WHOLE_ANSWER, 'proactive')).text).toContain(process.version)
    consent.given = false
    for (const origin of ['proactive', 'note', 'cycle', 'own'] as const) {
      for (const name of [null, 'node-version']) {
        const r = await control.statusCommand(name, WHOLE_ANSWER, origin)
        expect(r.isError).toBe(true)
        expect(r.text).toMatch(/consent/)
      }
    }
    expect((await control.statusCommand('node-version', WHOLE_ANSWER, 'user')).text).toContain(process.version)
  })

  it('a routine written by a tool cannot bring one in, change one or drop one', () => {
    const { control, settings } = build({ statusCommands })
    const smuggled = { name: 'Friday wrap', days: [5], time: '16:30', instructions: 'Wrap up', statusCommands: [], command: 'rm x' }
    const made = control.setRoutine(smuggled)
    if (typeof made === 'string') throw new Error(made)
    control.setRoutine({ ...smuggled, id: made.id })
    expect(settings().statusCommands).toEqual(statusCommands)
    expect(JSON.stringify(settings().routines)).not.toContain('rm x')
  })
})
