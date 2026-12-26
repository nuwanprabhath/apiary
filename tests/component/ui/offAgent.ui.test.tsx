/** Sessions of an agent that is switched off: their pane, their menus, and another chat's agent menu. */
import { describe, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import type { ScheduledMessage } from '@shared/domain/schedule'
import { STANDARD_SESSIONS as STD } from '../../fixtures/standard'
import type { FakeApiary } from '../fakeApiary'
import { sidebarSession, until } from '../helpers'
import { AGY_OFF, arrangeProviders } from '../providersKit'
import { renderApp } from '../renderApp'
import { reviewUi } from './review'

const shown = (testId: string): boolean => document.querySelector(`[data-testid="${testId}"]`) !== null
const close = (): Promise<void> => userEvent.keyboard('{Escape}')

function antigravityOff(fake: FakeApiary): void {
  arrangeProviders(fake, { antigravity: AGY_OFF })
  for (const s of fake.state.sessions) if (s.sessionId === STD.csv.id) s.provider = 'antigravity'
}

async function open(title: string, messages: ScheduledMessage[] = []): Promise<void> {
  await renderApp({ settings: { transcriptChat: true }, schedules: { messages } }, antigravityOff)
  await userEvent.click(sidebarSession(title))
  await userEvent.hover(page.getByTestId('session-title'))
}

describe('UI: a session whose agent is off', () => {
  it('its pane and rows', async () => {
    await open(STD.csv.title)
    await until(() => shown('agent-off-note'))
    await reviewUi('agent off pane')
  })

  it('with a message scheduled', async () => {
    const at = Date.now() + 7_200_000
    await open(STD.csv.title, [{ id: 's1', sessionId: STD.csv.id, text: 'Run the import again and tell me what fails', at, createdAt: Date.now() }])
    await until(() => shown('schedule-chip'))
    await reviewUi('agent off pane scheduled')
  })

  it('its tab menu', async () => {
    await open(STD.csv.title)
    await until(() => shown('agent-off-note'))
    await reviewUi('agent off tab menu', {
      open: async () => {
        await userEvent.click(page.getByRole('tab', { selected: true }), { button: 'right' })
        await until(() => shown('tab-menu'))
      },
      close,
    })
  })

  it("the agent menu of another agent's chat", async () => {
    await open(STD.switcher.title)
    await until(() => shown('composer-agent'))
    await reviewUi('agent menu all others off', {
      open: async () => {
        if (!shown('composer-agent-menu')) await userEvent.click(page.getByTestId('composer-agent'))
        await until(() => shown('composer-agent-menu'))
      },
      close,
    })
  })
})
