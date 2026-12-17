import { describe, it } from 'vitest'
import { userEvent } from 'vitest/browser'
import { renderApp } from '../renderApp'
import { until } from '../helpers'
import { message, withMrDesk } from '../residentFixtures'
import { reviewUi } from './review'

const tick = (s: string): string => '`' + s + '`'
const SHOT = "I approved !1968 at a41356f, so it now needs only Huy's approval. Review notes 1.1 and 1.2 are still unposted. Say " + tick('draft 1.1') + ' or ' + tick('draft 1.2') + ' if you want either written up for Luke.'
const MANY = 'Say any of these:\n' + [1, 2, 3, 4, 5, 6].flatMap((m) => [`### !${String(1900 + m)}`, ...Array.from({ length: m < 5 ? 7 : 6 }, (_, n) => `- ${tick(`draft ${String(m)}.${String(n + 1)}`)} note`)]).join('\n')

async function open(text: string): Promise<void> {
  await renderApp({}, (f) => { withMrDesk(f); f.state.residentHistory.set('mr-desk', [message('assistant', text)]) })
  await until(() => document.querySelector('[data-testid="resident-badge-mr-desk"]') !== null)
  await userEvent.click(document.querySelector('[data-testid="resident-badge-mr-desk"]')!)
  await until(() => document.querySelector('[data-testid="resident-reply-chip"]') !== null)
}

describe('UI: reply picker', () => {
  it('two suggestions, none picked', async () => {
    await open(SHOT)
    await reviewUi('reply picker none picked', { widths: [620, 1000] })
  })
  it('two suggestions, both picked', async () => {
    await open(SHOT)
    for (const chip of document.querySelectorAll<HTMLButtonElement>('[data-testid="resident-reply-chip"]')) await userEvent.click(chip)
    await reviewUi('reply picker both picked', { widths: [620, 1000] })
  })
  it('40 suggestions across 6 MRs: collapsed groups and filter', async () => {
    await open(MANY)
    await userEvent.click(document.querySelector<HTMLButtonElement>('[data-testid="reply-group"] .reply-link')!)
    await reviewUi('reply picker many', { widths: [620, 1000] })
  })
})
