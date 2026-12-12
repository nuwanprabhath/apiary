import { describe, expect, it } from 'vitest'
import { briefText, offerText, parseAnswer } from '../../../src/main/proactive/slackFormat'
import { anOffer } from './offerFixture'

describe('Slack offer text', () => {
  it('mentions the owner, numbers the choices and says how to answer', () => {
    const t = offerText(anOffer({ importance: 'urgent', choices: [
      { kind: 'ciJob', op: 'cancel', project: 'g/p', jobId: 123 },
      { kind: 'ciJob', op: 'retry', project: 'g/p', jobId: 123 },
    ] }), { ownerId: 'U1', nameUsers: false })
    expect(t).toMatch(/^:red_circle: <@U1>/)
    expect(t).toMatch(/\n {2}1 {2}Cancel job 123/)
    expect(t).toMatch(/Reply 1, 2, no, or tell me what to do instead\./)
  })
  it('a single choice is answered with yes', () => {
    expect(offerText(anOffer(), { ownerId: 'U1', nameUsers: false })).toMatch(/Reply yes, no, or tell me/)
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
  it.each([
    ['yes', { kind: 'yes' }], ['Yes please', { kind: 'yes' }], ['no', { kind: 'no' }],
    ['2', { kind: 'choice', index: 1 }], ['only retry once', { kind: 'edit', text: 'only retry once' }],
  ])('"%s" parses', (text, want) => {
    expect(parseAnswer(text, 2)).toEqual(want)
  })
  it('a number past the choices is an edit for Regent to read, not a choice', () => {
    expect(parseAnswer('3', 2)).toEqual({ kind: 'edit', text: '3' })
  })
  it('an empty reply is no answer', () => {
    expect(parseAnswer('  ', 2)).toBeNull()
  })
})

describe('Slack brief text', () => {
  const opts = { ownerId: 'U1', nameUsers: false }
  it('renders the sections that have lines and skips the rest', () => {
    const t = briefText({ nightlies: ['e2e failed'], doneForYou: [], goalsAtRisk: ['Ship 1.2'], offers: [] }, opts)
    expect(t).toContain('*Nightlies*')
    expect(t).toContain('e2e failed')
    expect(t).toContain('*Goals at risk*')
    expect(t).not.toContain('*Done for you*')
    expect(t).not.toContain('*Waiting for you*')
  })
  it('says so when nothing needs the owner', () => {
    expect(briefText({ nightlies: [], doneForYou: [], goalsAtRisk: [], offers: [] }, opts)).toBe('Nothing needs you this morning.')
  })
})
