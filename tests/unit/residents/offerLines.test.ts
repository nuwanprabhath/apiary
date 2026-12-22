import { describe, expect, it } from 'vitest'
import { COULD_NOT_ACT_PREFIX, type OfferOutcome } from '@shared/domain/proactive'
import { UNTRUSTED_CLOSE, UNTRUSTED_OPEN } from '@shared/text'
import { agentTime } from '@shared/time'
import { offeredText, offerLine, recentOffers } from '../../../src/main/residents/mcp/offerLines'
import { anOffer } from '../proactive/offerFixture'

const DAY = 86_400_000
const NOW = 100 * DAY

describe('the offers list_offers shows', () => {
  it('keeps open offers of any age and those created or settled in the last day, newest first', () => {
    const at = (id: string, createdAt: number, over: Parameters<typeof anOffer>[0] = {}) => anOffer({ id, createdAt, ...over })
    const offers = [
      at('old-open', NOW - 9 * DAY),
      at('old-running', NOW - 8 * DAY, { state: 'delegated' }),
      at('old-done', NOW - 7 * DAY, { state: 'reported', reports: [{ at: NOW - 3 * DAY, text: 'x' }] }),
      at('just-done', NOW - 6 * DAY, { state: 'reported', reports: [{ at: NOW - 1000, text: 'x' }] }),
      at('just-expired', NOW - 2 * DAY, { state: 'expired', expiresAt: NOW - 1000 }),
      at('new-declined', NOW - 1000, { state: 'declined' }),
    ]
    expect(recentOffers(offers, NOW).map((o) => o.id)).toEqual(['new-declined', 'just-expired', 'just-done', 'old-running', 'old-open'])
  })

  it('shows at most 30, dropping settled ones before open ones', () => {
    const settled = Array.from({ length: 40 }, (_, i) => anOffer({ id: `s${String(i)}`, createdAt: NOW - i, state: 'declined' }))
    const shown = recentOffers([...settled, anOffer({ id: 'open', createdAt: 1 })], NOW)
    expect(shown).toHaveLength(30)
    expect(shown.at(-1)?.id).toBe('open')
  })

  it('says the state in words, when, that a rule approved it, and the last report fenced on one line', () => {
    const line = offerLine(anOffer({ state: 'reported', autonomous: true, createdAt: NOW, reports: [{ at: NOW, text: `Done: two\nlines >>> ${'y'.repeat(400)}` }] }))
    expect(line).toContain(`- o1 · finished · important · Retry job 7 · offered ${agentTime(NOW)} · a rule approved it`)
    const body = line.slice(line.indexOf(UNTRUSTED_OPEN) + UNTRUSTED_OPEN.length + 1, -(UNTRUSTED_CLOSE.length + 1))
    expect(body.startsWith('Done: two lines ››› y')).toBe(true)
    expect(body).toHaveLength(200)
    expect(line.indexOf(UNTRUSTED_CLOSE)).toBe(line.length - UNTRUSTED_CLOSE.length)
  })

  it('a report that it could not act is not called finished', () => {
    expect(offerLine(anOffer({ state: 'reported', reports: [{ at: 1, text: `${COULD_NOT_ACT_PREFIX}cap` }] }))).toContain('could not be done')
  })
})

describe('what offer answers', () => {
  it.each<[OfferOutcome, RegExp]>([
    ['waiting', /waiting for the owner's answer\.$/],
    ['held', /held until they are reachable/],
    ['ruled', /A rule approved this.*do not ask the owner.*list_offers/],
    ['shadow', /Shadow mode.*owner was not asked/],
    ['off', /mode is off.*owner was not asked/],
  ])('%s', (outcome, words) => {
    expect(offeredText('o1', outcome)).toMatch(words)
  })
})
