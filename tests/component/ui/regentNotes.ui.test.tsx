import { describe, expect, it } from 'vitest'
import { userEvent } from 'vitest/browser'
import type { ActivityEntry, ProactiveState } from '@shared/domain/proactive'
import type { ResidentMessage } from '@shared/domain/residents'
import { renderApp } from '../renderApp'
import { until } from '../helpers'
import { message, withRegent } from '../residentFixtures'
import { reviewUi } from './review'

const NOW = Date.now()
const note = (text: string, at: number, quiet = false): ResidentMessage => ({ ...message('user', text), at, note: true, ...(quiet ? { quiet: true as const } : {}) })
const quietAnswer = (at: number): ResidentMessage => ({ ...message('assistant', 'Quiet.'), at, quiet: true })
const quietEntry = (id: string, text: string, ago: number): ActivityEntry => ({ id, at: NOW - ago, kind: 'report', text, undoable: false })

const HISTORY: ResidentMessage[] = [
  message('user', 'What happened overnight?'),
  message('assistant', 'The nightly pipeline is green again.'),
  note('Check-back: Morning nightly bug check', NOW - 9e5),
  message('assistant', 'The nightly run found no new failures.'),
  note('3 check-backs: Morning nightly bug check, #3332 watch, #3334 watch', NOW - 6e5),
  message('assistant', 'Both watched pipelines passed.'),
  note('Looked at !1948 !1951 #3332 hotfix and #3334: Use this context to keep the review going and a very long title', NOW - 3e5),
  message('assistant', 'The session finished its review.'),
  note('Checked signals (Slack)', NOW - 2e5, true), quietAnswer(NOW - 2e5),
  note('Checked signals (in app)', NOW - 1e5, true), quietAnswer(NOW - 1e5),
]
const STATE: Partial<ProactiveState> = {
  enabled: true,
  activity: [quietEntry('q1', 'Checked signals (Slack) · nothing to do', 2e5), quietEntry('q2', 'Checked signals (in app) · nothing to do', 1e5)],
}
const popup = (): Element | null => document.querySelector('[data-testid="resident-popup"]')

async function open(): Promise<void> {
  await renderApp({ proactive: STATE }, (f) => { withRegent(f, { history: HISTORY }) })
  await until(() => document.querySelector('[data-testid="resident-badge-regent"]') !== null)
  await userEvent.click(document.querySelector('[data-testid="resident-badge-regent"]')!)
  await until(() => popup() !== null)
  await until(() => popup()!.textContent.includes('Both watched pipelines passed.'))
}

describe("Regent's chat notes", () => {
  it('shows short human chips with the time, and hides the quiet turns', async () => {
    await open()
    const chips = [...document.querySelectorAll('[data-testid="resident-note"]')].map((c) => c.textContent)
    expect(chips).toHaveLength(3)
    const all = popup()!.textContent
    expect(all).toContain('3 check-backs: Morning nightly bug check')
    expect(all).not.toContain('Checked signals')
    expect(all).not.toContain('Quiet.')
    expect(/[0-9a-f]{8}-[0-9a-f]{4}/.test(all)).toBe(false)
    await reviewUi('regent chat notes', { widths: [620, 1000], within: popup })
  })

  it('lists the quiet turns in Activity', async () => {
    await open()
    await userEvent.click(document.querySelector('[data-testid="proactive-tab-activity"]')!)
    await until(() => document.querySelector('[data-testid="activity-tab"]') !== null)
    expect(document.querySelector('[data-testid="activity-tab"]')!.textContent).toContain('Checked signals (Slack) · nothing to do')
    await reviewUi('regent activity quiet turns', { widths: [620, 1000], within: popup })
  })
})
