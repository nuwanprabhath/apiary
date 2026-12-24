import type { JSX } from 'react'
import { flushSync } from 'react-dom'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, it, expect } from 'vitest'
import { fenceLine } from '@shared/text'
import { MarkdownText } from '../../src/renderer/ui/message/MarkdownText'
import { TextBlock } from '../../src/renderer/ui/message/MessageRow'

const mounted: Array<{ root: Root; host: HTMLElement }> = []
afterEach(() => {
  for (const { root, host } of mounted.splice(0)) {
    root.unmount()
    host.remove()
  }
})

function draw(element: JSX.Element): HTMLElement {
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  mounted.push({ root, host })
  flushSync(() => { root.render(element) })
  return host
}

const shown = (text: string): HTMLElement => draw(<MarkdownText text={text} />)

describe('text shaped like an HTML tag', () => {
  it.each([
    'Returns Array<string> or Map<SessionId, Row>.',
    'run it with <name> and <branch-name>',
    `- stopped: ${fenceLine('Build stream A: Claude behind the provider adapter', 300)}`.slice(2),
    '<UNTRUSTED at the start of a line> and after it',
    'closing </thing> too',
  ])('is shown as it was written: %s', (text) => {
    expect(shown(text).textContent.trim()).toBe(text)
  })

  it('keeps its lines and the markdown beside it', () => {
    const el = shown('<config>\n**bold** text\n</config>')
    expect(el.querySelector('strong')?.textContent).toBe('bold')
    expect(el.querySelectorAll('br')).toHaveLength(2)
    expect(el.textContent).toContain('<config>')
  })

  it('still formats what is HTML, and still runs none of it', () => {
    const formatted = shown('one<br>two and H<sub>2</sub>O and <b>bold</b>')
    expect(formatted.querySelectorAll('br')).toHaveLength(1)
    expect(formatted.textContent).toContain('H2O and bold')
    const hostile = shown('a <img src=x onerror="window.hit = 1"> b\n\n<script>window.hit = 1</script>\n\n<iframe src="https://example.com"></iframe>')
    expect(hostile.querySelector('img, script, iframe')).toBeNull()
    expect(hostile.textContent).toContain('<img src=x')
    expect('hit' in window).toBe(false)
  })
})

describe("Apiary's note to a session it carried on", () => {
  const note = [
    '[Apiary update] Apiary was updated from 1.0.0 to 1.0.1 and restarted at noon, which stopped:',
    `- background subagent: ${fenceLine('Review the *whole* diff', 300)}`,
    `- background shell task: ${fenceLine('Wake-up', 300)} (${fenceLine('sleep 5; echo `date` *', 300)})`,
    '',
    'Check what each left behind.',
  ].join('\n')

  it('shows what stopped without the marks meant for Claude, a command as code, and the end outside the list', () => {
    const el = draw(<TextBlock text={note} onOpenImage={() => {}} />)
    expect(el.textContent).not.toMatch(/UNTRUSTED|<<<|>>>/)
    const items = [...el.querySelectorAll('li')].map((li) => li.textContent.trim())
    expect(items).toEqual(['background subagent: Review the *whole* diff', 'background shell task: Wake-up (sleep 5; echo `date` *)'])
    expect(el.querySelector('li code')?.textContent).toBe('sleep 5; echo `date` *')
    expect([...el.querySelectorAll('p')].at(-1)?.textContent).toBe('Check what each left behind.')
  })

  it('leaves the marks in any other message, where they are what was written', () => {
    const text = `look at ${fenceLine('this', 300)}`
    const el = draw(<TextBlock text={text} onOpenImage={() => {}} />)
    expect(el.textContent.trim()).toBe(text)
  })
})
