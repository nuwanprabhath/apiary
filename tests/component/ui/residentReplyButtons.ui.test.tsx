import { describe, it } from 'vitest'
import { userEvent } from 'vitest/browser'
import { renderApp } from '../renderApp'
import { until } from '../helpers'
import { message, withRegent } from '../residentFixtures'
import { reviewUi } from './review'

const popup = (): Element | null => document.querySelector('[data-testid="resident-popup"]')
const tick = (s: string): string => '`' + s + '`'

describe('UI: reply buttons', () => {
  it('two buttons under the newest message; the older ask has none', async () => {
    await renderApp({}, (f) => {
      withRegent(f, {
        history: [
          message('assistant', 'Reviewed !1922. To approve it, reply ' + tick('approve !1922') + '.'),
          message('assistant', 'Sign in again? Reply ' + tick('login') + ' in this thread, or reply ' + tick('skip') + '.'),
        ],
      })
    })
    await until(() => document.querySelector('[data-testid="resident-badge-regent"]') !== null)
    await userEvent.click(document.querySelector('[data-testid="resident-badge-regent"]')!)
    await until(() => document.querySelectorAll('[data-testid="resident-reply-button"]').length === 2)
    await reviewUi('resident reply buttons', { widths: [620, 1000], within: popup, themes: ['default', 'glass'] })
  })
})
