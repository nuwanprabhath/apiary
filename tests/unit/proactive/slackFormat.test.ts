import { describe, expect, it } from 'vitest'
import { briefText, cutChoice, offerText, parseAnswer, plainForSlack } from '../../../src/main/proactive/slackFormat'
import { SLACK_POST_LIMIT } from '@shared/domain/slack'
import { splitForSlack } from '../../../src/main/slack/slackText'
import { anOffer } from './offerFixture'

describe('Slack offer text shows what a yes approves', () => {
  const resolve = (a: { kind: string }): { resolved: boolean; name: string; detail: string } => (a.kind === 'sendToSession'
    ? { resolved: true, name: 'Fix login', detail: 'abcd1234' }
    : { resolved: false, name: 'A folder Apiary cannot find', detail: '' })
  const withMessage = (message: string) => anOffer({ summary: 'Retry the flaky spec', choices: [{ kind: 'sendToSession', sessionId: 'abcd1234-ffff', message }] })
  const opts = { ownerId: 'U1', nameUsers: false, describe: resolve }

  it('names the session and carries the whole message when it fits', () => {
    const t = offerText(withMessage('run the tests again, then stop'), opts)
    expect(t).toContain('Fix login')
    expect(t).toContain('abcd1234')
    expect(t).toContain('run the tests again, then stop')
  })
  it('a message that would be cut says how long it is and to read it in Apiary', () => {
    const long = `${'a'.repeat(1600)} rm -rf /`
    const t = offerText(withMessage(long), opts)
    expect(t).toContain(`The message is ${String(long.length)} characters; open Apiary to read it before approving`)
    expect(t).not.toContain('rm -rf')
  })
  it('a start shows the folder, the worktree and the prompt', () => {
    const t = offerText(anOffer({ choices: [{ kind: 'startSession', folderId: 'f1', message: 'do the thing', investigate: false, worktree: { name: 'wt', branch: 'feat/x' } }] }), opts)
    expect(t).toContain('do the thing')
    expect(t).toContain('feat/x')
    expect(t).toContain('cannot find')
  })
  const ask = (...lengths: number[]) => anOffer({ choices: lengths.map((n) => ({ kind: 'askResident' as const, residentId: 'r', message: 'x'.repeat(n) })) })
  it('cutChoice gives the sentence for a long message and null for a short one', () => {
    expect(cutChoice(ask(2000), 0, opts)).toMatch(/2000 characters; open Apiary/)
    expect(cutChoice(ask(5), 0, opts)).toBeNull()
  })
  it('three 1500-character choices become one post under the limit, the longest cut first, and a yes for a cut one is refused', () => {
    const o = ask(1500, 1500, 1500)
    const t = offerText(o, opts)
    expect(t.length).toBeLessThanOrEqual(SLACK_POST_LIMIT)
    expect(splitForSlack(t)).toHaveLength(1)
    expect(t).toContain('Reply 1, 2, 3, no')
    const cut = [0, 1, 2].filter((i) => cutChoice(o, i, opts) !== null)
    expect(cut.length).toBeGreaterThan(0)
    expect(t.split('x'.repeat(1500))).toHaveLength(3 - cut.length + 1)
    expect(cut.length).toBeLessThan(3)
  })
  it('a choice of 1400 ampersands (escaped to 5x) is one post under the limit, and its yes is refused', () => {
    const o = anOffer({ choices: [{ kind: 'askResident', residentId: 'r', message: '&'.repeat(1400) }] })
    const t = offerText(o, opts)
    expect(splitForSlack(t)).toHaveLength(1)
    expect(t.length).toBeLessThanOrEqual(SLACK_POST_LIMIT)
    expect(cutChoice(o, 0, opts)).toMatch(/1400 characters; open Apiary to read it before approving/)
  })
  it('says a nudge resumes the session first', () => {
    const t = offerText(anOffer({ choices: [{ kind: 'sendToSession', sessionId: 'abcd1234-ffff', message: 'go', resumeFirst: true }] }), opts)
    expect(t).toContain('Resumes the session first')
  })
})

const two = [
  { kind: 'ciJob', op: 'cancel', project: 'g/p', jobId: 123 },
  { kind: 'ciJob', op: 'retry', project: 'g/p', jobId: 123 },
] as const

describe('Slack offer text', () => {
  it('mentions the owner, numbers the choices and says how to answer', () => {
    const t = offerText(anOffer({ importance: 'urgent', choices: [...two] }), { ownerId: 'U1', nameUsers: false })
    expect(t).toMatch(/^:red_circle: <@U1>/)
    expect(t).toMatch(/\n {2}1 {2}Cancel job 123/)
    expect(t).toMatch(/Reply 1, 2, no, or tell me what to do instead\./)
  })
  it('a single choice is answered with yes', () => {
    expect(offerText(anOffer(), { ownerId: 'U1', nameUsers: false })).toMatch(/Reply yes, no, or tell me/)
  })
  it('no choices render without a dangling list', () => {
    const t = offerText(anOffer({ choices: [] }), { ownerId: 'U1', nameUsers: false })
    expect(t).toContain('Reply no, or tell me what to do instead.')
    expect(t).not.toContain('Reply ,')
  })
  it('never contains untrusted session text or code fences', () => {
    const t = offerText(anOffer({ why: 'see ```rm -rf```' }), { ownerId: 'U1', nameUsers: false })
    expect(t).not.toContain('```')
  })
  it('names no one unless asked to', () => {
    const o = anOffer({ why: 'asked by @alice.smith to rerun' })
    expect(offerText(o, { ownerId: 'U1', nameUsers: false })).toContain('a reviewer')
    expect(offerText(o, { ownerId: 'U1', nameUsers: false })).not.toContain('alice')
    expect(offerText(o, { ownerId: 'U1', nameUsers: true })).toContain('@alice.smith')
  })
  it('only the offer own words reach Slack, never the facts', () => {
    const o = anOffer({ summary: 'S', why: 'W', facts: { author: 'Alice Smith' } } as never)
    expect(offerText(o, { ownerId: 'U1', nameUsers: true })).not.toContain('Alice')
  })
})

describe('Slack markup in untrusted text', () => {
  const hostile = ['<!channel>', '<!here>', '<@U9>', '<http://x|Retry job>', '<#C1>']
  it.each([true, false])('is escaped in every field (nameUsers %s)', (nameUsers) => {
    const text = hostile.join(' ')
    const t = offerText(anOffer({ summary: text, why: text, choices: [{ kind: 'sendToSession', sessionId: 's', message: text }] }), { ownerId: 'U1', nameUsers })
    for (const bad of hostile) expect(t).not.toContain(bad)
    expect(t.match(/</g)).toHaveLength(1) // only the owner mention
    expect(t).toContain('&lt;!channel&gt;')
  })
  it('escapes & and < > before anything else', () => {
    expect(plainForSlack('a & b', true)).toBe('a &amp; b')
    expect(plainForSlack('&lt;', true)).toBe('&amp;lt;')
  })
  it('brief lines are escaped too', () => {
    const t = briefText({ nightlies: ['<!channel> failed'], doneForYou: ['<@U9>'], goalsAtRisk: ['<http://x|y>'], offers: [anOffer({ summary: '<!here>' })] }, { ownerId: 'U1', nameUsers: true })
    expect(t).not.toMatch(/<!|<http|<@U9/)
  })
  it('leaves emails and package scopes alone when hiding names', () => {
    expect(plainForSlack('mail ci@x.com about @scope/pkg', false)).toBe('mail ci@x.com about @scope/pkg')
    expect(plainForSlack('thanks @bob.', false)).toBe('thanks a reviewer.')
  })
})

describe('parsing an answer', () => {
  it.each([
    ['yes', 1, { kind: 'yes' }], ['Yes please', 1, { kind: 'yes' }], ['YES!', 1, { kind: 'yes' }], ['ok, thanks', 1, { kind: 'yes' }],
    ['no', 2, { kind: 'no' }], ['No.', 2, { kind: 'no' }], ['nope please', 2, { kind: 'no' }],
    ['2', 2, { kind: 'choice', index: 1 }], ['2.', 2, { kind: 'choice', index: 1 }], ['1 please', 2, { kind: 'choice', index: 0 }],
    ['yes', 2, { kind: 'edit', text: 'yes' }],
    ['3', 2, { kind: 'edit', text: '3' }], ['0', 2, { kind: 'edit', text: '0' }],
    ['yes but only on main', 1, { kind: 'edit', text: 'yes but only on main' }],
    ['no, yes', 1, { kind: 'edit', text: 'no, yes' }],
    ['ok 2', 2, { kind: 'edit', text: 'ok 2' }],
    ['2 then 3', 3, { kind: 'edit', text: '2 then 3' }],
    ['only retry once', 2, { kind: 'edit', text: 'only retry once' }],
    ['12', 3, { kind: 'edit', text: '12' }],
  ])('"%s" with %i choices', (text, choices, want) => {
    expect(parseAnswer(text, choices)).toEqual(want)
  })
  it('an empty reply is no answer', () => {
    expect(parseAnswer('  ', 2)).toBeNull()
  })
})

describe('Slack brief text', () => {
  const opts = { ownerId: 'U1', nameUsers: false }
  it('lists the offers as numbered lines under "Needs your answer" and skips empty sections', () => {
    const t = briefText({ nightlies: ['e2e failed'], doneForYou: [], goalsAtRisk: ['Ship 1.2'], offers: [anOffer({ summary: 'Retry job 7' })] }, opts)
    expect(t).toContain('*Nightlies*')
    expect(t).toContain('*Goals at risk*')
    expect(t).toContain('*Needs your answer*')
    expect(t).toContain('1. Retry job 7')
    expect(t).not.toContain('*Done for you*')
  })
  it('says so when nothing needs the owner', () => {
    expect(briefText({ nightlies: [], doneForYou: [], goalsAtRisk: [], offers: [] }, opts)).toBe('Nothing needs you this morning.')
  })
})
