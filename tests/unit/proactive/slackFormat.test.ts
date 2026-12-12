import { describe, expect, it } from 'vitest'
import { briefText, offerText, parseAnswer, plainForSlack } from '../../../src/main/proactive/slackFormat'
import { anOffer } from './offerFixture'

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
