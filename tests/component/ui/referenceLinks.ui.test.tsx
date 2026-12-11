import { describe, it } from 'vitest'
import { userEvent } from 'vitest/browser'
import { renderApp } from '../renderApp'
import { message } from '../fakeApiary'
import { mouse, sidebarSession, until } from '../helpers'
import { must } from '../must'
import { message as residentMessage, withRegent } from '../residentFixtures'
import { reviewUi } from './review'

const TEXT = 'Add "Script error." to `dev/1.0.13` under #3202.\n\nPort !1713 plus that change, then close other/project#12. '
  + 'The fix is in src/app.ts.'

async function open(chat: boolean): Promise<void> {
  await renderApp({
    settings: { transcriptChat: chat },
    vsCode: true,
    sessions: [{
      sessionId: 'refs',
      title: 'Reference links',
      projectPath: '/fixture/repo-c',
      messages: [message('u1', 'user', 'What next?'), message('a1', 'assistant', TEXT)],
    }],
  }, (fake) => {
    must(fake.state.projects.find((p) => p.path === '/fixture/repo-c')).webLocation = { forge: 'gitlab', webUrl: 'https://gitlab.com/group/project' }
  })
  await userEvent.click(sidebarSession('Reference links'))
  await until(() => document.querySelectorAll('a.ref-link').length === 3)
}

const transcript = (): Element | null => document.querySelector('[data-testid="transcript"]')

/** Rests the pointer on a reference, so its copy button shows beside it. */
async function hoverRef(text: string): Promise<void> {
  const a = must([...document.querySelectorAll<HTMLElement>('a.ref-link')].find((l) => l.textContent === text))
  const r = a.getBoundingClientRect()
  await mouse.move(r.x + r.width / 2, r.y + r.height / 2, 4)
  const button = must(document.querySelector<HTMLElement>(`button[aria-label="Copy ${text}"]`))
  await until(() => getComputedStyle(button).opacity === '1')
}

/** Regent's chat, which has no project of its own, with references Claude wrote both ways. */
async function openRegent(): Promise<void> {
  await renderApp({}, (fake) => {
    must(fake.state.projects.find((p) => p.path === '/fixture/work-a')).webLocation = { forge: 'gitlab', webUrl: 'https://gitlab.com/group/project' }
    withRegent(fake, { history: [residentMessage('assistant', 'Review [!1744](https://gitlab.com/group/project/-/merge_requests/1744) first, then other/project#12 and !1830.')] })
  })
  await userEvent.click(must(document.querySelector<HTMLElement>('[data-testid="resident-badge-regent"]')))
  await until(() => document.querySelector('[data-testid="resident-popup"] .ref-link-wrap') !== null)
}

const popup = (): Element | null => document.querySelector('[data-testid="resident-popup"]')

describe('reference links', () => {
  it('reference links in Regent\'s chat, a markdown reference hovered and its copy button showing', async () => {
    await openRegent()
    await reviewUi('reference links regent hovered', {
      within: popup,
      open: async () => {
        const a = must(document.querySelector<HTMLElement>('[data-testid="resident-popup"] .ref-link-wrap a'))
        const r = a.getBoundingClientRect()
        await mouse.move(r.x + r.width / 2, r.y + r.height / 2, 4)
        const button = must(document.querySelector<HTMLElement>('[data-testid="resident-popup"] button[aria-label="Copy !1744"]'))
        await until(() => getComputedStyle(button).opacity === '1')
      },
      close: () => mouse.move(2, 2),
    })
  })

  it('reference links chat, a reference hovered and its copy button showing', async () => {
    await open(true)
    await reviewUi('reference links chat hovered', { within: transcript, open: async () => { await hoverRef('!1713') }, close: () => mouse.move(2, 2) })
  })

  it('reference links transcript, a copy button reached with Tab', async () => {
    await open(false)
    await reviewUi('reference links transcript copy focused', {
      within: transcript,
      open: async () => {
        const button = must(document.querySelector<HTMLElement>('button[aria-label="Copy #3202"]'))
        button.focus()
        await until(() => getComputedStyle(button).opacity === '1')
      },
    })
  })

  it('reference links chat', async () => {
    await open(true)
    await reviewUi('reference links chat', { within: () => document.querySelector('[data-testid="transcript"]') })
  })

  it('reference links transcript', async () => {
    await open(false)
    await reviewUi('reference links transcript', { within: () => document.querySelector('[data-testid="transcript"]') })
  })
})
