import { describe, it } from 'vitest'
import { userEvent } from 'vitest/browser'
import type { ActivityEntry, Goal, Offer, ProactiveState } from '@shared/domain/proactive'
import type { RegentMessage } from '@shared/domain/regentMessages'
import { asSessionId } from '@shared/domain/ids'
import { renderApp } from '../renderApp'
import { until } from '../helpers'
import { message, withRegent } from '../residentFixtures'
import { reviewUi } from './review'

const NOW = Date.now()
const offer = (over: Partial<Offer>): Offer => ({
  id: 'o1', createdAt: NOW, expiresAt: NOW + 3.6e6, group: 'ciWrite', importance: 'important', signalIds: [], subject: { type: 'job', project: 'g/p', id: 7 },
  summary: 'Retry job 7 (the nightly e2e timed out twice on the same runner)', why: 'The same job timed out on the same runner twice today.',
  choices: [{ kind: 'ciJob', op: 'retry', project: 'g/p', jobId: 7 }], state: 'offered', chosen: null, answers: [], reports: [], autonomous: false, ...over,
})
const goal = (over: Partial<Goal>): Goal => ({ id: 'g1', title: 'Get the nightly pipeline green before Friday', status: 'inferred', createdAt: NOW, sources: [], watching: [], ...over })
const entry = (over: Partial<ActivityEntry>): ActivityEntry => ({ id: 'a1', at: NOW, kind: 'autonomous', text: 'Retried job 7 on g/p', undoable: true, ...over })
const sent = (over: Partial<RegentMessage>): RegentMessage => ({
  id: 'm1', sessionId: asSessionId('11111111-1111-4111-8111-111111111111'), title: 'Fix the login form', at: NOW, line: 'Run the login tests again and push when they pass', state: 'sent', why: null, ...over,
})

const STATE: Partial<ProactiveState> = {
  enabled: true,
  offers: [
    offer({ id: 'u', importance: 'urgent', summary: 'Pipeline 4012 is blocked: cancel it or retry the failed job?', choices: [{ kind: 'ciJob', op: 'cancel', project: 'g/p', jobId: 9 }, { kind: 'ciJob', op: 'retry', project: 'g/p', jobId: 9 }] }),
    offer({ id: 'd', state: 'approved', chosen: 0, answers: [{ at: NOW, via: 'slack', answer: { kind: 'yes' } }], summary: 'Nudge the stalled session' }),
    offer({ id: 'm', importance: 'minor', state: 'expired', summary: 'Look at the old draft' }),
  ],
  suggestions: [{ id: 's1', question: 'Retry timeouts on g/p without asking from now on?', rule: { group: 'ciWrite', mode: 'act', scope: {}, evidence: { offerIds: [], actionIds: [] } } }],
  goals: [goal({}), goal({ id: 'g2', title: 'Ship 1.109.0', status: 'confirmed', deadline: NOW + 864e5 * 3 })],
  activity: [entry({}), entry({ id: 'a2', at: NOW - 6e4, kind: 'shadow', text: 'Would have retried job 12 (shadow mode)', undoable: false })],
}

async function open(tab: string, state: Partial<ProactiveState> = STATE): Promise<void> {
  await renderApp({ proactive: state }, (f) => { withRegent(f) })
  await until(() => document.querySelector('[data-testid="resident-badge-regent"]') !== null)
  await userEvent.click(document.querySelector('[data-testid="resident-badge-regent"]')!)
  await until(() => document.querySelector('[data-testid="resident-popup"]') !== null)
  await userEvent.click(document.querySelector(`[data-testid="proactive-tab-${tab}"]`)!)
}
const popup = (): Element | null => document.querySelector('[data-testid="resident-popup"]')

describe("Regent's popup tabs", () => {
  it('Offers: urgent two-choice, approved on Slack, expired and a suggestion', async () => {
    await open('offers')
    await until(() => document.querySelector('[data-testid="offer-u"]') !== null)
    await reviewUi('regent offers tab', { widths: [620, 1000], within: popup })
  })

  it('Offers: Why open and Edit… field', async () => {
    await open('offers')
    await until(() => document.querySelector('[data-testid="offer-u"]') !== null)
    const buttons = [...document.querySelectorAll<HTMLElement>('[data-testid="offer-u"] button')]
    await userEvent.click(buttons.find((b) => b.textContent.startsWith('Edit'))!)
    await userEvent.click([...document.querySelectorAll<HTMLElement>('[data-testid="offer-u"] button')].find((b) => b.textContent.startsWith('Why'))!)
    await reviewUi('regent offers tab editing', { widths: [620, 1000], within: popup })
  })

  it('Chat tab with messages, one long, beside the offers badge', async () => {
    const long = 'The nightly pipeline failed in three places. '.repeat(12) + 'https://gitlab.example.com/group/project/-/pipelines/4012/with/a/very/long/path/that/cannot/wrap'
    await renderApp({ proactive: STATE }, (f) => {
      withRegent(f, { history: [message('user', 'What happened overnight?'), message('assistant', long), message('user', 'Retry the first one.'), message('assistant', 'Done: **job 7** is running again.')] })
    })
    await until(() => document.querySelector('[data-testid="resident-badge-regent"]') !== null)
    await userEvent.click(document.querySelector('[data-testid="resident-badge-regent"]')!)
    await until(() => document.querySelector('[data-testid="resident-popup"]') !== null)
    await until(() => popup()!.textContent.includes('Done: '))
    await reviewUi('regent chat tab', { widths: [620, 1000], within: popup })
  })

  it('the info card of the tab in front', async () => {
    await open('goals')
    const info = (): HTMLElement => document.querySelector<HTMLElement>('[data-testid="proactive-tab-info"]')!
    const hover = async (): Promise<void> => {
      await userEvent.hover(info())
      await until(() => document.querySelector('[data-testid="proactive-tab-info-goals"]') !== null)
    }
    await reviewUi('regent tab info card', { widths: [620, 1000], within: popup, open: hover, close: async () => { await userEvent.unhover(info()) } })
  })

  it('nothing offered, no goals', async () => {
    await open('offers', { enabled: true })
    await until(() => document.querySelector('.proactive-empty') !== null)
    await reviewUi('regent offers tab empty', { widths: [620], within: popup })
  })

  it('Goals: inferred and confirmed', async () => {
    await open('goals')
    await until(() => document.querySelector('[data-testid="goals-tab"]') !== null)
    await reviewUi('regent goals tab', { widths: [620, 1000], within: popup })
  })

  it('Activity: refused calls above the entries, one with a long wording', async () => {
    await renderApp({ proactive: STATE }, (f) => {
      withRegent(f)
      f.state.residentRefusals.set('regent', [
        { tool: 'mcp__apiary__offer', reason: 'offer says: subject is not one of session, routine, checkBack, goal, pipeline, job, schedule, mr; give its type and id', count: 4, lastAt: NOW - 6e4 },
        { tool: 'Bash', reason: 'Proactive turns act only through Apiary tools', count: 1, lastAt: NOW - 36e5 },
      ])
    })
    await until(() => document.querySelector('[data-testid="resident-badge-regent"]') !== null)
    await userEvent.click(document.querySelector('[data-testid="resident-badge-regent"]')!)
    await until(() => document.querySelector('[data-testid="resident-popup"]') !== null)
    await userEvent.click(document.querySelector('[data-testid="proactive-tab-activity"]')!)
    await until(() => document.querySelector('[data-testid="activity-refusals"]') !== null)
    await reviewUi('regent activity tab with refused calls', { widths: [620, 1000], within: popup })
  })

  it('Activity: autonomous with Undo and a shadow entry', async () => {
    await open('activity')
    await until(() => document.querySelector('[data-testid="activity-tab"]') !== null)
    await reviewUi('regent activity tab', { widths: [620, 1000], within: popup })
  })

  it('Activity: messages to sessions, sent, received, answered under a long title, and not received', async () => {
    await open('activity', {
      ...STATE, messages: [
        sent({}), sent({ id: 'm2', at: NOW - 6e4, state: 'received', line: 'What is left before the release?' }),
        sent({ id: 'm3', at: NOW - 12e4, state: 'answered', title: 'Move the nightly end-to-end suite to the new runners and keep the old ones until every flaky spec is fixed' }),
        sent({ id: 'm4', at: NOW - 18e4, state: 'notReceived', line: 'Stop after this step. '.repeat(9).trim() }),
      ],
    })
    await until(() => document.querySelector('[data-testid="sent-messages"]') !== null)
    await reviewUi('regent activity tab with messages to sessions', { widths: [620, 1000], within: popup })
  })

  it('Activity: a message not sent and one whose session is gone, above the entries', async () => {
    await open('activity', {
      ...STATE, messages: [
        sent({ state: 'refused', why: 'open in VS Code' }),
        sent({ id: 'm2', at: NOW - 864e5, state: 'answered', title: null, line: 'https://gitlab.example.com/group/project/-/pipelines/4012/with/a/very/long/path/that/cannot/wrap' }),
      ],
    })
    await until(() => document.querySelector('[data-testid="sent-messages"]') !== null)
    await reviewUi('regent activity tab with a message not sent', { widths: [620, 1000], within: popup })
  })
})
