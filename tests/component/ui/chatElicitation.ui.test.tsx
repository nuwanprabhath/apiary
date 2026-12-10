import { describe, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import type { ChatElicitation } from '@shared/domain/chat'
import { until } from '../helpers'
import { openChat, play } from '../questionFixture'
import { reviewUi } from './review'

/** An MCP server's form as a card in the conversation: one field, three with a long message, a narrow pane. */
const ONE: ChatElicitation = {
  requestId: 'e1', serverName: 'apiary-playbooks', message: 'Following "Run e2e after review": check the details.',
  fields: [{ name: 'runner', title: 'runner', default: 'nuwan-runner' }],
}

const THREE: ChatElicitation = {
  requestId: 'e2', serverName: 'apiary-playbooks',
  message: 'Start the playbook "After human reviewers approve the merge request, run the whole end-to-end suite on the shared runner and post the result to the thread" now? The values below were the ones you used last time.',
  fields: [
    { name: 'runner', title: 'runner', default: 'nuwan-runner' },
    { name: 'branch', title: 'Branch to test', default: 'feature/playbooks-elicitation-card-with-a-rather-long-branch-name' },
    { name: 'channel', title: 'channel', default: '' },
  ],
}

async function show(form: ChatElicitation): Promise<void> {
  const { fake, sessionId } = await openChat()
  play(fake, sessionId, { status: 'busy', elicitations: [form] })
  await until(() => document.querySelector('[data-testid="chat-elicitation"]') !== null)
}

describe('UI: the elicitation card', () => {
  it('one field', async () => {
    await show(ONE)
    await reviewUi('elicitation one field', { widths: [620, 1000] })
  })

  it('three fields and a long message', async () => {
    await show(THREE)
    await reviewUi('elicitation three fields', { widths: [620, 1000], height: 700 })
  })

  it('in a narrow pane', async () => {
    await show(THREE)
    await userEvent.click(page.getByTestId('session-tab-split').first())
    await until(() => document.querySelectorAll('[data-testid="chat-elicitation"]').length === 2)
    await reviewUi('elicitation narrow pane', { widths: [1000] })
  })
})
