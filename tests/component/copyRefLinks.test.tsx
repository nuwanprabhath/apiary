import { describe, it, expect, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { renderApp } from './renderApp'
import { message } from './fakeApiary'
import { sidebarSession } from './helpers'
import { must } from './must'

const GITLAB = { forge: 'gitlab', webUrl: 'https://gitlab.com/group/project' } as const

describe('Copy with formatting over reference links', () => {
  it('keeps each #N as a link to its issue, in the HTML and in the text', async () => {
    await renderApp({
      settings: { transcriptChat: true },
      sessions: [{
        sessionId: '00000000-0000-4000-8000-0000000000e1', title: 'Tickets', projectPath: '/fixture/repo-c',
        messages: [message('u1', 'user', 'File them'), message('a1', 'assistant', 'Filed:\n\n- #3273 parent: the plan\n- #3274 stop the skip\n\nDone.')],
      }],
    }, (f) => { must(f.state.projects.find((p) => p.path === '/fixture/repo-c')).webLocation = GITLAB })
    await userEvent.click(sidebarSession('Tickets'))
    await expect.poll(() => document.querySelectorAll('a.ref-link').length).toBe(2)
    const items = [...document.querySelectorAll('.markdown li')]
    const range = document.createRange()
    range.setStartBefore(must(items[0]))
    range.setEndAfter(must(items[1]))
    window.getSelection()!.removeAllRanges()
    window.getSelection()!.addRange(range)
    const written: ClipboardItem[][] = []
    const write = vi.spyOn(navigator.clipboard, 'write').mockImplementation(async (i) => { written.push([...i]) })
    try {
      must(items[0]).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 40, clientY: 40 }))
      await userEvent.click(page.getByTestId('context-menu-copy-formatted'))
      await expect.poll(() => written.length).toBe(1)
      const item = must(must(written[0])[0])
      const html = await (await item.getType('text/html')).text()
      const text = await (await item.getType('text/plain')).text()
      expect(html).toContain('<a href="https://gitlab.com/group/project/-/issues/3273">#3273</a>')
      expect(text).toContain('#3274 stop the skip')
    } finally { write.mockRestore() }
  })
})
