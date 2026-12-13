import { describe, it } from 'vitest'
import { userEvent } from 'vitest/browser'
import type { Offer, ProactiveState } from '@shared/domain/proactive'
import { renderApp } from '../renderApp'
import { until } from '../helpers'
import { withRegent } from '../residentFixtures'
import { reviewUi } from './review'

const NOW = Date.now()
const LONG = `${'Please run the failing spec again with the debug flag and paste the full output here. '.repeat(12)}Then stop.`
const offer = (over: Partial<Offer>): Offer => ({
  id: 'o', createdAt: NOW, expiresAt: NOW + 3.6e6, group: 'nudgeSession', importance: 'important', signalIds: [], subject: { type: 'session', id: 's1' },
  summary: 'Retry the flaky spec', why: 'It failed twice.', choices: [], state: 'offered', chosen: null, answers: [], reports: [], autonomous: false, ...over,
})

const STATE: Partial<ProactiveState> = {
  enabled: true,
  offers: [
    offer({ id: 'send', choices: [{ kind: 'sendToSession', sessionId: 'abcd1234-0000', message: LONG }] }),
    offer({ id: 'start', createdAt: NOW - 1, choices: [{ kind: 'startSession', folderId: 'f1', message: 'Fix the type errors in the settings dialog.', investigate: false, worktree: { name: 'fix-types', branch: 'fix/settings-types' } }] }),
    offer({ id: 'ask', createdAt: NOW - 2, choices: [{ kind: 'askResident', residentId: 'r1', message: 'Which tickets are blocked this week?' }] }),
    offer({ id: 'ci', createdAt: NOW - 3, choices: [{ kind: 'ciJob', op: 'cancel', project: 'group/project', jobId: 9 }, { kind: 'ciJob', op: 'retry', project: 'group/project', jobId: 9 }] }),
    offer({ id: 'gone', createdAt: NOW - 4, summary: 'Nudge a session', choices: [{ kind: 'sendToSession', sessionId: 'ffff0000-1111', message: 'continue' }] }),
  ],
  targets: {
    send: [{ resolved: true, name: 'Fix the login bug in the settings dialog', detail: 'abcd1234' }],
    start: [{ resolved: true, name: 'apiary', detail: '' }],
    ask: [{ resolved: true, name: 'Scout', detail: '' }],
    ci: [{ resolved: true, name: 'group/project', detail: 'job 9' }, { resolved: true, name: 'group/project', detail: 'job 9' }],
    gone: [{ resolved: false, name: 'A session Apiary cannot find', detail: 'ffff0000' }],
  },
}

describe('offer cards show what a yes approves', () => {
  it('each choice kind, a long message, an unresolved session', async () => {
    await renderApp({ proactive: STATE }, (f) => { withRegent(f) })
    await until(() => document.querySelector('[data-testid="resident-badge-regent"]') !== null)
    await userEvent.click(document.querySelector('[data-testid="resident-badge-regent"]')!)
    await until(() => document.querySelector('[data-testid="resident-popup"]') !== null)
    await userEvent.click(document.querySelector('[data-testid="proactive-tab-offers"]')!)
    await until(() => document.querySelector('[data-testid="offer-send"]') !== null)
    const popup = (): Element | null => document.querySelector('[data-testid="resident-popup"]')
    await reviewUi('offers with each choice kind', { widths: [620, 1000], within: popup })
    const showAll = [...document.querySelectorAll<HTMLElement>('[data-testid="offer-send"] button')].find((b) => b.textContent.startsWith('Show all'))!
    await userEvent.click(showAll)
    await reviewUi('offers long message shown in full', { widths: [620, 1000], within: popup })
  })
})
