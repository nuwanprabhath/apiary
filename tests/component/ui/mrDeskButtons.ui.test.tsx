import { describe, it } from 'vitest'
import { userEvent } from 'vitest/browser'
import { renderApp } from '../renderApp'
import { until } from '../helpers'
import { message, withMrDesk } from '../residentFixtures'
import { reviewUi } from './review'

const BUSY = "MR desk 17:53: no changes (27 watched).\nStill waiting on you:\n\n1. [!1968](https://gitlab.example/g/p/-/merge_requests/1968) okay to approve since 17:26. That's 0 review blockers. Review notes 1.1 and 1.2 aren't posted.\n2. [!1971](https://gitlab.example/g/p/-/merge_requests/1971) okay to approve since 17:40.\n3. [!1975](https://gitlab.example/g/p/-/merge_requests/1975) okay to approve since 17:41. Review notes 3.1 aren't posted."

describe('UI: MR desk Approve and Publish notes buttons', () => {
  it('several MRs, with notes not posted', async () => {
    await renderApp({}, (f) => { withMrDesk(f); f.state.residentHistory.set('mr-desk', [message('assistant', BUSY)]) })
    await until(() => document.querySelector('[data-testid="resident-badge-mr-desk"]') !== null)
    await userEvent.click(document.querySelector('[data-testid="resident-badge-mr-desk"]')!)
    await until(() => document.querySelectorAll('[data-testid="resident-reply-button"]').length === 5)
    await reviewUi('mr desk approve and publish buttons', { widths: [620, 1000] })
  })
})
