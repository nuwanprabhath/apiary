import { describe, expect, it } from 'vitest'
import { userEvent } from 'vitest/browser'
import { until } from './helpers'
import { renderApp } from './renderApp'
import { message, withRegent } from './residentFixtures'

const DIGEST = '## 8. Probably fixed\n\n**8.1** [#2534](https://g/2534) **Queue once**\n`assigned` `fix` · weight 95\n> code check: it is fixed (`tka show 2534`)\n'

describe('a ticket digest', () => {
  it('keeps its facts as code, drawn as plain text, and its code check as a blockquote', async () => {
    await renderApp({}, (f) => { withRegent(f, { history: [message('assistant', DIGEST)] }) })
    await until(() => document.querySelector('[data-testid="resident-badge-regent"]') !== null)
    await userEvent.click(document.querySelector<HTMLElement>('[data-testid="resident-badge-regent"]')!)
    await until(() => document.querySelector('.resident-msg-assistant blockquote') !== null)
    const chips = [...document.querySelectorAll('.resident-msg-assistant .markdown > p code')].map((c) => c.textContent)
    expect(chips).toEqual(['assigned', 'fix'])
    const fact = document.querySelector('.resident-msg-assistant .markdown > p code')!
    expect(getComputedStyle(fact).backgroundColor).toBe('rgba(0, 0, 0, 0)')
    expect(document.querySelector('.resident-msg-assistant blockquote')?.textContent).toContain('code check: it is fixed')
  })

  it('draws every rank number of a ranked list alike, the first in the text colour like the rest', async () => {
    const ranked = 'Top of the ready list:\n\n**1.1** [#1989](https://g/1989) Refactor\n**1.2** [#2270](https://g/2270) Autosave\n**1.3** [#2460](https://g/2460) Cypress'
    await renderApp({}, (f) => { withRegent(f, { history: [message('assistant', ranked)] }) })
    await until(() => document.querySelector('[data-testid="resident-badge-regent"]') !== null)
    await userEvent.click(document.querySelector<HTMLElement>('[data-testid="resident-badge-regent"]')!)
    await until(() => document.querySelectorAll('.resident-msg-assistant strong').length === 3)
    const ranks = [...document.querySelectorAll('.resident-msg-assistant strong')]
    const text = getComputedStyle(document.querySelector('.resident-msg-assistant .markdown p')!).color
    expect(ranks.map((r) => getComputedStyle(r).color)).toEqual([text, text, text])
  })
})
