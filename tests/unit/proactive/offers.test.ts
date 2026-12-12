import { describe, expect, it } from 'vitest'
import type { Offer } from '@shared/domain/proactive'
import { OfferBook, transition } from '../../../src/main/proactive/offers'

const base = (over: Partial<Offer> = {}): Offer => ({
  id: 'o1', createdAt: 1000, expiresAt: 10_000, group: 'ciWrite', importance: 'important', signalIds: ['s1'],
  subject: { type: 'job', project: 'g/p', id: 7 }, summary: 'Retry job 7', why: 'timeout',
  choices: [{ kind: 'ciJob', op: 'retry', project: 'g/p', jobId: 7 }], state: 'offered', chosen: null,
  answers: [], reports: [], autonomous: false, ...over,
})

describe('offer transitions', () => {
  it('yes approves choice 0 and asks to execute', () => {
    const t = transition(base(), { kind: 'answer', via: 'slack', answer: { kind: 'yes' } }, 2000)
    expect(t.offer.state).toBe('approved')
    expect(t.offer.chosen).toBe(0)
    expect(t.effect).toBe('execute')
  })
  it('a second answer changes nothing and says who answered first', () => {
    const first = transition(base(), { kind: 'answer', via: 'apiary', answer: { kind: 'yes' } }, 2000).offer
    const second = transition(first, { kind: 'answer', via: 'slack', answer: { kind: 'yes' } }, 2001)
    expect(second.effect).toBe('none')
    expect(second.offer).toBe(first)
    expect(second.reply).toMatch(/Already approved in Apiary/)
  })
  it('a choice out of range is refused without a state change', () => {
    const t = transition(base(), { kind: 'answer', via: 'slack', answer: { kind: 'choice', index: 2 } }, 2000)
    expect(t.offer.state).toBe('offered')
    expect(t.reply).toMatch(/1/)
  })
  it('no declines; edit hands the text to Regent', () => {
    expect(transition(base(), { kind: 'answer', via: 'slack', answer: { kind: 'no' } }, 2000).offer.state).toBe('declined')
    const e = transition(base(), { kind: 'answer', via: 'slack', answer: { kind: 'edit', text: 'only once' } }, 2000)
    expect(e.offer.state).toBe('edited')
    expect(e.effect).toBe('toRegent')
  })
  it('expiry, withdrawal and supersession only leave open states', () => {
    expect(transition(base(), { kind: 'expire' }, 20_000).offer.state).toBe('expired')
    expect(transition(base({ state: 'reported' }), { kind: 'withdraw' }, 2000).offer.state).toBe('reported')
    expect(transition(base({ state: 'approved', chosen: 0 }), { kind: 'supersede', why: 'retried by you' }, 2000).offer.state).toBe('superseded')
    expect(transition(base({ state: 'delegated', chosen: 0 }), { kind: 'supersede', why: 'retried by you' }, 2000).offer).toMatchObject({ state: 'superseded', reports: [{ text: 'retried by you' }] })
  })
  it('the book keeps one copy per id and refuses an unknown id', () => {
    const book = new OfferBook([base()])
    expect(book.apply('nope', { kind: 'expire' }, 1).reply).toMatch(/no offer/i)
    expect(book.apply('o1', { kind: 'answer', via: 'slack', answer: { kind: 'yes' } }, 2).effect).toBe('execute')
    expect(book.get('o1')?.state).toBe('approved')
  })
})
