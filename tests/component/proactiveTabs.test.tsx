import { describe, expect, it, vi } from 'vitest'
import { userEvent } from 'vitest/browser'
import type { ActivityEntry, Goal, Offer, ProactiveState } from '@shared/domain/proactive'
import { asSessionId } from '@shared/domain/ids'
import type { RegentMessage } from '@shared/domain/regentMessages'
import { formatMessageTime } from '@shared/time'
import { renderApp } from './renderApp'
import { until } from './helpers'
import { withMrDesk, withRegent } from './residentFixtures'
import type { FakeApiary } from './fakeApiary'

const offer = (over: Partial<Offer> = {}): Offer => ({
  id: 'o1', createdAt: 1000, expiresAt: 9e12, group: 'ciWrite', importance: 'important', signalIds: [], subject: { type: 'job', project: 'g/p', id: 7 },
  summary: 'Retry job 7', why: 'It timed out twice on the runner.', choices: [{ kind: 'ciJob', op: 'retry', project: 'g/p', jobId: 7 }], state: 'offered', chosen: null,
  answers: [], reports: [], autonomous: false, ...over,
})
const goal = (over: Partial<Goal> = {}): Goal => ({ id: 'g1', title: 'Ship the release', status: 'inferred', createdAt: 1, sources: [], watching: [], ...over })
const entry = (over: Partial<ActivityEntry> = {}): ActivityEntry => ({ id: 'a1', at: 1000, kind: 'autonomous', text: 'Retried job 7', undoable: true, ...over })

const popup = (): HTMLElement | null => document.querySelector('[data-testid="resident-popup"]')
const byText = (selector: string, text: string): HTMLElement => {
  const hit = [...document.querySelectorAll<HTMLElement>(selector)].find((el) => el.textContent.trim().startsWith(text))
  if (hit === undefined) throw new Error(`no ${selector} starting "${text}"`)
  return hit
}
const tab = (id: string): HTMLElement => document.querySelector<HTMLElement>(`[data-testid="proactive-tab-${id}"]`)!

async function open(proactive: Partial<ProactiveState>, arrange: (f: FakeApiary) => void = (f) => { withRegent(f) }): Promise<FakeApiary> {
  const { fake } = await renderApp({ proactive: { enabled: true, ...proactive } }, arrange)
  await until(() => document.querySelector('[data-testid="resident-badge-regent"]') !== null)
  await userEvent.click(document.querySelector('[data-testid="resident-badge-regent"]')!)
  await until(() => popup() !== null)
  return fake
}

describe("Regent's popup tabs", () => {
  it('Regent has Chat, Offers (with a count), Goals and Activity; the MR desk has none', async () => {
    await open({ offers: [offer(), offer({ id: 'o2', state: 'declined' })] }, (f) => { withRegent(f); withMrDesk(f) })
    expect([...popup()!.querySelectorAll('[role="tab"]')].map((t) => t.textContent)).toEqual(['Chat', 'Offers1', 'Goals', 'Activity'])
    await userEvent.click(document.querySelector('[data-testid="resident-popup-close"]')!)
    await until(() => popup() === null)
    await userEvent.click(document.querySelector('[data-testid="resident-badge-mr-desk"]')!)
    await until(() => popup() !== null)
    expect(popup()!.querySelector('[role="tablist"]')).toBeNull()
  })

  it('one info button after the tabs says what the tab in front is, on hover and on keyboard focus', async () => {
    await open({})
    const info = (): HTMLElement => document.querySelector<HTMLElement>('[data-testid="proactive-tab-info"]')!
    const card = (id: string): string | undefined => document.querySelector(`[data-testid="proactive-tab-info-${id}"]`)?.textContent
    expect(popup()!.querySelectorAll('[role="tab"] svg')).toHaveLength(0)
    await userEvent.click(tab('offers'))
    expect(info().getAttribute('aria-label')).toBe('About Offers')
    await userEvent.hover(info())
    await until(() => card('offers') === 'Things Regent offers to do for you. Nothing happens until you choose.')
    await userEvent.unhover(info())
    await until(() => card('offers') === undefined)
    await userEvent.click(tab('activity'))
    await userEvent.keyboard('{Tab}')
    expect(document.activeElement).toBe(info())
    await until(() => card('activity') === 'What Regent did on its own, and what it held back.')
    // The other tabs' words are on the tabs themselves for a screen reader.
    expect(tab('goals').getAttribute('aria-description')).toBe('What you asked Regent to watch for, and how far each has got.')
  })

  it('tabs that do not fit scroll, with the one in front in view', async () => {
    await open({})
    const row = document.querySelector<HTMLElement>('[data-testid="proactive-tabs"]')!
    const inView = (el: HTMLElement): boolean => {
      const [box, view] = [el.getBoundingClientRect(), row.getBoundingClientRect()]
      return box.left >= view.left - 1 && box.right <= view.right + 1
    }
    await userEvent.click(tab('activity'))
    row.style.maxWidth = '140px'
    await until(() => row.scrollWidth > row.clientWidth && inView(tab('activity')))
    expect(inView(tab('chat'))).toBe(false)
    tab('activity').focus()
    await userEvent.keyboard('{Home}')
    await until(() => inView(tab('chat')))
  })

  it('the offer count is amber only when an open offer matters', async () => {
    const fake = await open({ offers: [offer({ importance: 'minor' })] })
    const count = (): HTMLElement => document.querySelector<HTMLElement>('[data-testid="proactive-offer-count"]')!
    expect(count().dataset.needs).toBe('false')
    fake.seedProactive({ offers: [offer()] })
    await until(() => count().dataset.needs === 'true')
  })

  it('an offer shows its summary, Yes, No, Edit… and a Why that opens', async () => {
    await open({ offers: [offer()] })
    await userEvent.click(tab('offers'))
    const card = await vi.waitFor(() => document.querySelector<HTMLElement>('[data-testid="offer-o1"]')!)
    expect(card.textContent).toContain('Retry job 7')
    for (const label of ['Yes', 'No', 'Edit…']) expect(byText('[data-testid="offer-o1"] button', label)).toBeTruthy()
    expect(card.textContent).not.toContain('timed out twice')
    await userEvent.click(byText('[data-testid="offer-o1"] button', 'Why'))
    expect(card.textContent).toContain('timed out twice')
  })

  it('Yes sends the answer and the card then says Approved', async () => {
    const fake = await open({ offers: [offer()] })
    await userEvent.click(tab('offers'))
    await until(() => document.querySelector('[data-testid="offer-o1"]') !== null)
    await userEvent.click(byText('[data-testid="offer-o1"] button', 'Yes'))
    expect(fake.callsTo('proactiveAnswer')).toEqual([['o1', { kind: 'yes' }]])
    await until(() => document.querySelector('[data-testid="offer-o1"]')!.textContent.includes('Approved'))
    expect(document.querySelector('[data-testid="offer-o1"] .btn')).toBeNull()
  })

  it('two choices are two numbered buttons; the second sends choice index 1', async () => {
    const choices: Offer['choices'] = [{ kind: 'ciJob', op: 'cancel', project: 'g/p', jobId: 7 }, { kind: 'ciJob', op: 'retry', project: 'g/p', jobId: 7 }]
    const fake = await open({ offers: [offer({ choices })] })
    await userEvent.click(tab('offers'))
    await until(() => document.querySelector('[data-testid="offer-o1"]') !== null)
    expect(byText('[data-testid="offer-o1"] button', '1 Cancel')).toBeTruthy()
    await userEvent.click(byText('[data-testid="offer-o1"] button', '2 Retry'))
    expect(fake.callsTo('proactiveAnswer')).toEqual([['o1', { kind: 'choice', index: 1 }]])
  })

  it('Edit… opens a focused field and Enter sends the text', async () => {
    const fake = await open({ offers: [offer()] })
    await userEvent.click(tab('offers'))
    await until(() => document.querySelector('[data-testid="offer-o1"]') !== null)
    await userEvent.click(byText('[data-testid="offer-o1"] button', 'Edit…'))
    await until(() => document.activeElement?.classList.contains('proactive-input') === true)
    await userEvent.keyboard('cancel it instead{Enter}')
    expect(fake.callsTo('proactiveAnswer')).toEqual([['o1', { kind: 'edit', text: 'cancel it instead' }]])
  })

  it('an offer answered on Slack says when and has no buttons', async () => {
    const at = new Date(2026, 11, 12, 7, 2).getTime()
    await open({ offers: [offer({ state: 'approved', chosen: 0, answers: [{ at, via: 'slack', answer: { kind: 'yes' } }] })] })
    await userEvent.click(tab('offers'))
    await until(() => document.querySelector('[data-testid="offer-o1"]') !== null)
    const card = document.querySelector('[data-testid="offer-o1"]')!
    expect(card.querySelector('.proactive-offer-state')?.textContent).toBe(`Approved on Slack ${formatMessageTime(at)}`)
    expect(card.querySelector('.btn')).toBeNull()
  })

  it('an inferred goal can be confirmed', async () => {
    const fake = await open({ goals: [goal()] })
    await userEvent.click(tab('goals'))
    await until(() => document.querySelector('[data-testid="goal-g1"]') !== null)
    for (const label of ['Confirm', 'Edit', 'Dismiss']) expect(byText('[data-testid="goal-g1"] button', label)).toBeTruthy()
    await userEvent.click(byText('[data-testid="goal-g1"] button', 'Confirm'))
    expect(fake.callsTo('proactiveGoalAction')).toEqual([['g1', { kind: 'confirm' }]])
  })

  it('Activity lists newest first; Undo shows main\'s sentence; an entry that cannot be undone has no button', async () => {
    const fake = await open({
      activity: [entry({ id: 'old', at: 1000, text: 'Older thing' }), entry({ id: 'new', at: 5000, text: 'Newer thing' }), entry({ id: 'fixed', at: 3000, text: 'Cannot undo', undoable: false })],
    })
    fake.override('proactiveUndo', async () => 'Cancelled the retry.')
    await userEvent.click(tab('activity'))
    await until(() => document.querySelector('[data-testid="activity-tab"]') !== null)
    expect([...document.querySelectorAll('.proactive-entry-text')].map((e) => e.textContent)).toEqual(['Newer thing', 'Cannot undo', 'Older thing'])
    expect(document.querySelector('[data-testid="activity-fixed"] button')).toBeNull()
    await userEvent.click(byText('[data-testid="activity-new"] button', 'Undo'))
    await until(() => document.querySelector('[data-testid="activity-new"]')!.textContent.includes('Cancelled the retry.'))
    expect(fake.callsTo('proactiveUndo')).toEqual([['new']])
  })

  it('Activity shows the calls Regent made that came back refused, above what it did, and nothing of them when there are none', async () => {
    await open({ activity: [entry({ text: 'Retried job 7' })] }, (f) => {
      withRegent(f)
      f.state.residentRefusals.set('regent', [{ tool: 'mcp__apiary__offer', reason: 'offer says: importance must be minor, important or urgent', count: 3, lastAt: 5000 }])
    })
    await userEvent.click(tab('activity'))
    await until(() => document.querySelector('[data-testid="activity-refusals"]') !== null)
    const card = document.querySelector('[data-testid="activity-refusal"]')!
    expect(card.querySelector('.proactive-entry-kind')!.textContent).toBe('Refused: offer, 3 times')
    expect(card.querySelector('.proactive-entry-text')!.textContent).toBe('offer says: importance must be minor, important or urgent')
    expect([...document.querySelectorAll('[data-testid="activity-tab"] .proactive-entry-text')].map((e) => e.textContent)).toEqual([
      'offer says: importance must be minor, important or urgent', 'Retried job 7',
    ])
  })

  it('Activity with no refusals shows no refusals section', async () => {
    await open({ activity: [] })
    await userEvent.click(tab('activity'))
    await until(() => document.querySelector('[data-testid="activity-tab"]') !== null)
    expect(document.querySelector('[data-testid="activity-refusals"]')).toBeNull()
    expect(document.querySelector('[data-testid="activity-tab"]')!.textContent).toContain('Nothing yet.')
  })

  it('Activity lists the messages Regent sent to sessions with what became of each, and a title opens its session', async () => {
    const title = 'Fix CSV export bug'
    await open({}, (f) => {
      withRegent(f)
      const { sessionId } = f.state.sessions.find((s) => s.title === title)!
      const sent = (over: Partial<RegentMessage>): RegentMessage => ({ id: 'm1', sessionId: asSessionId(sessionId), title, at: 1000, line: 'Run the tests again', state: 'sent', why: null, ...over })
      f.state.proactive = {
        ...f.state.proactive, messages: [
          sent({ id: 'waits' }), sent({ id: 'taken', state: 'received' }), sent({ id: 'done', state: 'answered' }), sent({ id: 'lost', state: 'notReceived' }),
          sent({ id: 'refused', state: 'refused', why: 'open in VS Code' }), sent({ id: 'gone', title: null, state: 'answered' }),
        ],
      }
    })
    await userEvent.click(tab('activity'))
    await until(() => document.querySelector('[data-testid="sent-messages"]') !== null)
    const row = (id: string): HTMLElement => document.querySelector<HTMLElement>(`[data-testid="sent-message-${id}"]`)!
    const states = ['waits', 'taken', 'done', 'lost', 'refused'].map((id) => row(id).querySelector('.proactive-offer-state')!.textContent)
    expect(states).toEqual(['Sent', 'Received', 'Answered', 'Not received', 'Not sent: open in VS Code'])
    expect(row('waits').querySelector('.proactive-entry-text')!.textContent).toBe('Run the tests again')
    expect(row('waits').querySelector('time')!.textContent).toBe(formatMessageTime(1000))
    expect(row('gone').querySelector('button')).toBeNull()
    expect(row('gone').textContent).toContain('A session no longer in Apiary')
    await userEvent.click(row('waits').querySelector('button')!)
    await until(() => document.querySelector('[data-testid="session-tab"]')?.textContent.includes(title) === true)
  })

  it('Activity with no messages to sessions shows no such section', async () => {
    await open({ activity: [entry()] })
    await userEvent.click(tab('activity'))
    await until(() => document.querySelector('[data-testid="activity-tab"]') !== null)
    expect(document.querySelector('[data-testid="sent-messages"]')).toBeNull()
  })

  it('a suggestion accepts or rejects', async () => {
    const rule = { group: 'ciWrite' as const, mode: 'act' as const, scope: {}, evidence: { offerIds: [], actionIds: [] } }
    const fake = await open({ suggestions: [{ id: 's1', rule, question: 'Retry timeouts without asking from now on?' }] })
    await userEvent.click(tab('offers'))
    await until(() => document.querySelector('[data-testid="suggestion-s1"]') !== null)
    await userEvent.click(byText('[data-testid="suggestion-s1"] button', 'Yes'))
    expect(fake.callsTo('proactiveRuleAction')).toEqual([['s1', { kind: 'acceptSuggestion', suggestionId: 's1' }]])
    await until(() => document.querySelector('[data-testid="suggestion-s1"]') === null)
  })

  it('No on a suggestion rejects it', async () => {
    const rule = { group: 'ciWrite' as const, mode: 'act' as const, scope: {}, evidence: { offerIds: [], actionIds: [] } }
    const fake = await open({ suggestions: [{ id: 's2', rule, question: 'Retry timeouts without asking from now on?' }] })
    await userEvent.click(tab('offers'))
    await until(() => document.querySelector('[data-testid="suggestion-s2"]') !== null)
    await userEvent.click(byText('[data-testid="suggestion-s2"] button', 'No'))
    expect(fake.callsTo('proactiveRuleAction')).toEqual([['s2', { kind: 'rejectSuggestion', suggestionId: 's2' }]])
  })

  it('Home and End move the tab selection to the first and last tab', async () => {
    await open({})
    tab('chat').focus()
    await userEvent.keyboard('{End}')
    await until(() => tab('activity').getAttribute('aria-selected') === 'true' && document.activeElement === tab('activity'))
    await userEvent.keyboard('{Home}')
    await until(() => tab('chat').getAttribute('aria-selected') === 'true' && document.activeElement === tab('chat'))
    expect(tab('activity').getAttribute('aria-selected')).toBe('false')
  })

  it('a failed Undo shows the error and keeps the Undo button for a retry', async () => {
    const fake = await open({ activity: [entry({ id: 'x' })] })
    fake.override('proactiveUndo', async () => { throw new Error('Could not reach GitLab') })
    await userEvent.click(tab('activity'))
    await until(() => document.querySelector('[data-testid="activity-x"]') !== null)
    await userEvent.click(byText('[data-testid="activity-x"] button', 'Undo'))
    await until(() => document.querySelector('[data-testid="activity-x"]')!.textContent.includes('Could not reach GitLab'))
    expect(byText('[data-testid="activity-x"] button', 'Undo')).toBeTruthy()
  })

  it('the badge shows the open-offer count and the most urgent importance', async () => {
    const { fake } = await renderApp({ proactive: { enabled: true, offers: [offer(), offer({ id: 'o2', importance: 'urgent' })] } }, (f) => { withRegent(f); withMrDesk(f) })
    await until(() => document.querySelector('[data-testid="resident-badge-regent"] [data-testid="resident-offers"]') !== null)
    const badge = document.querySelector<HTMLElement>('[data-testid="resident-badge-regent"]')!
    expect(badge.querySelector('[data-testid="resident-offers"]')?.textContent).toBe('2')
    expect(badge.dataset.importance).toBe('urgent')
    expect(document.querySelector('[data-testid="resident-badge-mr-desk"] [data-testid="resident-offers"]')).toBeNull()
    fake.seedProactive({ offers: [] })
    await until(() => badge.querySelector('[data-testid="resident-offers"]') === null)
  })
})
