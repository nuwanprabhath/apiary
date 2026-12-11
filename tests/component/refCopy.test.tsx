import { describe, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import type { ForgeRefDetails } from '@shared/domain/forgeRef'
import { renderApp } from './renderApp'
import { message, type FakeApiary, type FakeSession } from './fakeApiary'
import { mouse, sidebarSession, until } from './helpers'
import { must } from './must'
import { placeRefCopy } from '../../src/renderer/ui/message/mentionMarkup'

const TEXT = 'Review !1830 and close #2592 when it lands.'

const SESSION: FakeSession = {
  sessionId: '00000000-0000-4000-8000-0000000000f7',
  title: 'Reference copy',
  projectPath: '/fixture/work-a',
  gitBranch: 'main',
  messages: [message('u1', 'user', 'What is left?'), message('a1', 'assistant', TEXT)],
}

const MR: ForgeRefDetails = {
  kind: 'mr', iid: 1830, title: 'Trim oversized state dump', state: 'open', draft: false, author: 'nuwan',
  assignees: [], reviewers: [], labels: [], milestone: null, updatedAt: null, comments: null,
  sourceBranch: null, targetBranch: null, pipeline: null, summary: '',
}

const MR_URL = 'https://gitlab.com/group/project/-/merge_requests/1830'

async function openChat(chat = false): Promise<FakeApiary> {
  const { fake } = await renderApp({ settings: { transcriptChat: chat }, sessions: [SESSION], forgeRefs: [MR] }, (f) => {
    must(f.state.projects.find((p) => p.path === SESSION.projectPath)).webLocation = { forge: 'gitlab', webUrl: 'https://gitlab.com/group/project' }
  })
  await userEvent.click(sidebarSession('Reference copy'))
  await until(() => document.querySelectorAll('a.ref-link').length === 2)
  return fake
}

const link = (text: string): HTMLElement => must([...document.querySelectorAll<HTMLElement>('.ref-link-wrap > a')].find((a) => a.textContent === text))
const copyButton = (text: string): HTMLButtonElement => must(document.querySelector<HTMLButtonElement>(`button[aria-label="Copy ${text}"]`))
async function hover(el: Element): Promise<void> {
  const r = el.getBoundingClientRect()
  await mouse.move(r.x + r.width / 2, r.y + r.height / 2, 4)
}

/** Rests on the reference, then presses its copy button with the real mouse, as a person would. */
async function pressCopy(text: string): Promise<void> {
  await hover(link(text))
  await expect.poll(() => getComputedStyle(copyButton(text)).opacity).toBe('1')
  await hover(copyButton(text))
  await mouse.down()
  await mouse.up()
}

describe('the copy button beside a reference', () => {
  it('shows only while the reference is hovered or focused, and showing it does not move the line', async () => {
    await openChat()
    const button = copyButton('!1830')
    expect(button.tagName).toBe('BUTTON')
    expect(getComputedStyle(button).opacity).toBe('0')
    const paragraph = must(link('!1830').closest('p'))
    const before = paragraph.getBoundingClientRect()
    const nextWord = link('#2592').getBoundingClientRect()
    await hover(link('!1830'))
    await expect.poll(() => getComputedStyle(button).opacity).toBe('1')
    // The line does not reflow when it shows.
    expect(link('#2592').getBoundingClientRect().left).toBe(nextWord.left)
    expect(paragraph.getBoundingClientRect().height).toBe(before.height)
    // It floats just above the reference, its right edge on the reference's end, clear of the next word.
    const r = button.getBoundingClientRect()
    const l = link('!1830').getBoundingClientRect()
    expect(Math.abs(r.right - l.right)).toBeLessThanOrEqual(1)
    expect(Math.abs(r.bottom - l.top)).toBeLessThanOrEqual(1)
    expect(r.right).toBeLessThanOrEqual(link('#2592').getBoundingClientRect().left)
    await mouse.move(2, 2, 2)
    await expect.poll(() => getComputedStyle(button).opacity).toBe('0')
    button.focus()
    await expect.poll(() => getComputedStyle(button).opacity).toBe('1')
  })

  it('reserves nothing after the reference: the text after it starts flush, as without the button', async () => {
    await openChat()
    const a = link('!1830')
    const wrap = must(a.parentElement)
    expect(wrap.getBoundingClientRect().width).toBeCloseTo(a.getBoundingClientRect().width, 0)
    const after = must(wrap.nextSibling)
    const range = document.createRange()
    range.selectNodeContents(after)
    expect(range.getClientRects()[0]!.left).toBeCloseTo(a.getBoundingClientRect().right, 0)
  })

  it('flips below the reference when above would be cut off by the scroller it sits at the top of', async () => {
    await openChat()
    const scroller = document.createElement('div')
    scroller.style.cssText = 'position: fixed; left: 40px; top: 200px; width: 300px; height: 80px; overflow: auto'
    scroller.innerHTML = '<div class="markdown text-block"><p>' + link('!1830').parentElement!.outerHTML + ' first</p><p style="height: 200px"></p></div>'
    document.body.append(scroller)
    const wrap = must(scroller.querySelector<HTMLElement>('.ref-link-wrap'))
    placeRefCopy(wrap)
    expect(wrap.hasAttribute('data-below')).toBe(true)
    scroller.querySelector('p')!.style.paddingTop = '40px'
    placeRefCopy(wrap)
    expect(wrap.hasAttribute('data-below')).toBe(false)
    scroller.remove()
  })

  it('is never covered by the reference card, which leaves room for it on the side the button is on', async () => {
    // Later messages let the chat scroll the reference up to its top edge, where the button flips
    // below the link: the side the card opens on, where the two would meet.
    const later = Array.from({ length: 30 }, (_, i) => message(`l${String(i)}`, i % 2 === 0 ? 'user' : 'assistant', `Later message ${String(i)}.`))
    const long: FakeSession = { ...SESSION, sessionId: '00000000-0000-4000-8000-0000000000f9', title: 'Long chat', messages: [...(SESSION.messages ?? []), ...later] }
    await renderApp({ sessions: [long], forgeRefs: [MR] }, (f) => {
      must(f.state.projects.find((p) => p.path === SESSION.projectPath)).webLocation = { forge: 'gitlab', webUrl: 'https://gitlab.com/group/project' }
    })
    await userEvent.click(sidebarSession('Long chat'))
    await until(() => document.querySelectorAll('.ref-link-wrap > a').length === 2)
    let scroller: HTMLElement | null = link('!1830').parentElement
    while (scroller !== null && !['auto', 'scroll'].includes(getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement
    const box = must(scroller)
    box.scrollTop += link('!1830').getBoundingClientRect().top - box.getBoundingClientRect().top - 2
    await hover(link('!1830'))
    await expect.poll(() => link('!1830').closest('.ref-link-wrap')?.hasAttribute('data-below')).toBe(true)
    await expect.poll(() => document.querySelector('[data-testid="reference-card-title"]') !== null, { timeout: 5000 }).toBe(true)
    const r = copyButton('!1830').getBoundingClientRect()
    const card = must(document.querySelector('[data-testid="reference-card-title"]')?.closest<HTMLElement>('.hover-card')).getBoundingClientRect()
    expect(card.top >= r.bottom || card.bottom <= r.top).toBe(true)
    expect(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('button')).toBe(copyButton('!1830'))
  })

  it('is on a reference Claude wrote as a markdown link too, and copies the reference as written', async () => {
    const written: FakeSession = {
      ...SESSION, sessionId: '00000000-0000-4000-8000-0000000000f8', title: 'Written links',
      messages: [message('u1', 'user', 'Status?'), message('a1', 'assistant', `I approved [!1744](${MR_URL.replace('1830', '1744')}) at head cff88c5; see [the docs](https://example.com/docs).`)],
    }
    const { fake } = await renderApp({ sessions: [written], forgeRefs: [MR] }, (f) => {
      must(f.state.projects.find((p) => p.path === SESSION.projectPath)).webLocation = { forge: 'gitlab', webUrl: 'https://gitlab.com/group/project' }
    })
    await userEvent.click(sidebarSession('Written links'))
    await until(() => document.querySelector('button[aria-label="Copy !1744"]') !== null)
    expect(document.querySelectorAll('button[data-testid="ref-copy"]')).toHaveLength(1)
    await pressCopy('!1744')
    await expect.poll(() => fake.callsTo('copyToClipboard')).toEqual([['!1744']])
    expect(fake.callsTo('openTerminalLink')).toEqual([])
  })

  it('copies the reference as written and does not open the link', async () => {
    const fake = await openChat()
    await pressCopy('!1830')
    await expect.poll(() => fake.callsTo('copyToClipboard')).toEqual([['!1830']])
    expect(fake.callsTo('openTerminalLink')).toEqual([])
    expect(document.querySelector('[data-testid="ref-copy"][data-copied="true"]')).not.toBeNull()
    await pressCopy('#2592')
    await expect.poll(() => fake.callsTo('copyToClipboard')).toEqual([['!1830'], ['#2592']])
    expect(fake.callsTo('openTerminalLink')).toEqual([])
  })

  it('is left out when the message text is selected and copied', async () => {
    const fake = await openChat(true)
    const paragraph = must(link('!1830').closest('p'))
    expect(getComputedStyle(copyButton('!1830')).userSelect).toBe('none')
    const range = document.createRange()
    range.selectNodeContents(paragraph)
    window.getSelection()!.removeAllRanges()
    window.getSelection()!.addRange(range)
    expect(window.getSelection()!.toString()).toBe(TEXT)
    paragraph.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }))
    await expect.poll(() => fake.callsTo('copyToClipboard')).toEqual([[TEXT]])
  })
})

describe('the reference hover card', () => {
  it('has a Copy link action that copies the full URL', async () => {
    const fake = await openChat()
    await hover(link('!1830'))
    await until(() => document.querySelector('[data-testid="reference-card-title"]') !== null)
    const action = page.getByRole('button', { name: 'Copy link' })
    await userEvent.click(action)
    await expect.poll(() => fake.callsTo('copyToClipboard')).toEqual([[MR_URL]])
    expect(fake.callsTo('openTerminalLink')).toEqual([])
    await expect.element(page.getByTestId('reference-card-copy-link')).toHaveTextContent('Copied')
  })
})
