/** A session of an agent this Apiary does not know: shown, read, renamed and removed, and never started. */
import { describe, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { UNKNOWN_AGENT_TEXT } from '@shared/domain/provider'
import { STANDARD_SESSIONS as STD } from '../fixtures/standard'
import { renderApp, type Rendered } from './renderApp'
import { clickRowAction, sidebarSession, until } from './helpers'
import { must } from './must'
import { withUnknownAgent } from './unknownAgent'

const at = (testId: string): HTMLElement | null => document.querySelector(`[data-testid="${testId}"]`)
const badge = (inside: string): string | undefined => document.querySelector(`${inside} .provider-badge`)?.textContent

/** With Claude alone on: the badge must show although no second agent is. */
async function open(): Promise<Rendered> {
  const rendered = await renderApp({}, withUnknownAgent({}, [STD.csv.id]))
  await userEvent.click(sidebarSession(STD.csv.title))
  await userEvent.hover(page.getByTestId('session-title'))
  await until(() => at('unknown-agent-note') !== null)
  return rendered
}

describe('a session of an agent this Apiary does not know', () => {
  it('can be read, is marked "?" wherever it is listed, and says why it cannot go on', async () => {
    await open()
    await expect.element(page.getByTestId('transcript')).toBeVisible()
    await until(() => document.querySelectorAll('[data-testid="transcript"] .message').length > 0)
    expect(at('unknown-agent-note')?.textContent).toBe(UNKNOWN_AGENT_TEXT)
    for (const where of [`.session-row-wrap[data-session-id="${STD.csv.id}"]`, '.session-header', '[data-testid="session-tab"]']) expect(badge(where)).toBe('?')
    await until(() => badge('[data-testid="active-tab-row"]') === '?')
    expect(at('session-tab-label')?.getAttribute('aria-label')).toContain('Unknown agent')
  })

  it('has nothing to type into and no terminal to open', async () => {
    const { fake } = await open()
    expect(at('composer-input')).toBeNull()
    expect(at('view-toggle')).toBeNull()
    expect(at('resume-button')).toBeNull()
    for (const call of ['resume', 'chatStart'] as const) expect(fake.callsTo(call)).toEqual([])
  })

  it('offers no start in its menus, and is not picked up to be moved', async () => {
    await open()
    const items = (): string[] => [...document.querySelectorAll('[role="menuitem"]')].map((el) => el.textContent)
    const starts = /Fork|Reload|Schedule|Continue in|Account/
    await userEvent.click(page.getByTestId('session-tab-label'), { button: 'right' })
    await until(() => items().length > 0)
    expect(items()).toContain('Rename…')
    expect(items().filter((label) => starts.test(label))).toEqual([])
    await userEvent.keyboard('{Escape}')
    await until(() => items().length === 0)
    await userEvent.click(sidebarSession(STD.csv.title), { button: 'right' })
    await until(() => items().length > 0)
    expect(items()).toContain('Pin')
    expect(items().filter((label) => starts.test(label))).toEqual([])
    await userEvent.keyboard('{Escape}')
    expect(must(sidebarSession(STD.csv.title).element().closest('.session-row-wrap')).getAttribute('draggable')).toBe('false')
  })

  it('can be removed, by a dialog that says what is deleted and names no other agent', async () => {
    await open()
    await clickRowAction(STD.csv.title, 'delete-session-button')
    const dialog = page.getByTestId('delete-session-dialog')
    await expect.element(dialog).toMatchTextContent('that copy is deleted and cannot be brought back')
    expect(dialog.element().textContent).not.toMatch(/Claude|\.claude|Codex/)
    await userEvent.click(page.getByTestId('delete-session-confirm'))
    await expect.element(sidebarSession(STD.csv.title)).not.toBeInTheDocument()
  })
})
