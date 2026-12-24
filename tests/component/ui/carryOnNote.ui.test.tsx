import { describe, it } from 'vitest'
import { userEvent } from 'vitest/browser'
import { CARRY_ON_UPDATE } from '@shared/carryOnNote'
import { fenceLine } from '@shared/text'
import { renderApp } from '../renderApp'
import { message } from '../fakeApiary'
import { sidebarSession, until } from '../helpers'
import { reviewUi } from './review'

const NOTE = [
  `${CARRY_ON_UPDATE} Apiary was updated from 1.125.0 to 1.125.7 and restarted at 2026-12-24 16:26 +10:30 Thu, which stopped:`,
  `- background subagent: ${fenceLine('Review the storage layer', 300)}`,
  `- background shell task: ${fenceLine('Re-arm the 40-minute fallback wake-up', 300)} (${fenceLine('sleep 2400; echo "resume-check: run status.sh and SendMessage any stopped agent"', 300)})`,
  `- background shell task: ${fenceLine('Wait for both runs', 300)} (${fenceLine('for id in 51517178040 51517177871; do until [ "$(gh run view $id --json status -q .status 2>/dev/null)" = completed ]; do sleep 30; done; done', 300)})`,
  '',
  'Check what each left behind, rerun what still needs doing, and carry on where you left off.',
  'Apiary sent this for the person, who turned on carrying on interrupted sessions (Settings → Updates).',
].join('\n')

describe('the note of a session carried on after an update', () => {
  it.each([true, false])('names what stopped (chat view: %s)', async (chat) => {
    await renderApp({
      settings: { transcriptChat: chat },
      sessions: [{
        sessionId: 'carried', title: 'Carried on session', projectPath: '/fixture/repo-c',
        messages: [message('u1', 'user', NOTE), message('a1', 'assistant', 'Two of them had finished. `load()` returns Array<string>, so plain Array<string> is right too.')],
      }],
    })
    await userEvent.click(sidebarSession('Carried on session'))
    await until(() => document.body.textContent.includes('Review the storage layer'))
    await reviewUi(chat ? 'carry on note chat' : 'carry on note transcript')
  })
})
