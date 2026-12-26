/** Choosing an agent when there are more than a few, and when one is a preview. */
import { describe, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import type { ProviderId } from '@shared/domain/ids'
import { STANDARD_SESSIONS as STD } from '../fixtures/standard'
import { openFolderPlus, openWorktreeDialog, sidebarSession, until } from './helpers'
import { agentInfo, fiveAgents, withAgents } from './moreAgents'
import { renderApp } from './renderApp'

const THREE: ProviderId[] = ['claude', 'antigravity', 'codex']
const all = (selector: string): HTMLElement[] => [...document.querySelectorAll<HTMLElement>(selector)]
const texts = (selector: string): string[] => all(selector).map((el) => el.textContent)
const start = (agents: ProviderId[]) => renderApp({ settings: { transcriptChat: true } }, withAgents(agents.map((id) => agentInfo(id))))
const previews = (selector: string): string[] => texts(selector).filter((t) => t.includes('Preview'))

const openTabMenu = async (): Promise<void> => {
  await userEvent.click(sidebarSession(STD.csv.title))
  await userEvent.click(page.getByTestId('session-tab-label'), { button: 'right' })
  await until(() => texts('[role="menuitem"]').includes('Rename…'))
}

describe('an agent that is a preview', () => {
  it('says so wherever a session can be started with it', async () => {
    await start(THREE)
    await openFolderPlus('repo-c')
    await until(() => previews('[role="menuitem"]').length > 0)
    expect(previews('[role="menuitem"]')).toEqual(['New Codex session herePreview'])
    await userEvent.click(page.getByRole('menuitem', { name: 'New worktree…' }))
    await expect.element(page.getByRole('group', { name: 'Agent' })).toBeVisible()
    expect(previews('.provider-choice button')).toEqual(['CodexPreview'])
  })

  it('says so wherever a chat can be continued in it', async () => {
    await start(THREE)
    await openTabMenu()
    expect(previews('[role="menuitem"]')).toEqual(['Continue in Codex…Preview'])
    await userEvent.keyboard('{Escape}')
    await userEvent.click(page.getByTestId('composer-agent'))
    await until(() => texts('[role="menuitem"]').length > 0)
    expect(previews('[role="menuitem"]')).toEqual(['CXCodexPreview'])
  })
})

describe('five agents', () => {
  it('are a list in the worktree dialog, each with its own reason, and one is chosen by key', async () => {
    const agents = fiveAgents()
    await renderApp({}, withAgents(agents.map((id) => agentInfo(id, id === 'codex' ? { readiness: 'not-found' } : id === 'antigravity' ? { readiness: 'signed-out' } : {}))))
    await openWorktreeDialog('repo-c')
    const group = page.getByRole('group', { name: 'Agent' })
    const lefts = new Set(all('.provider-choice button').map((b) => Math.round(b.getBoundingClientRect().left)))
    expect(all('.provider-choice button')).toHaveLength(5)
    expect(lefts.size).toBe(1)
    await expect.element(group.getByRole('button', { name: /^Codex/ })).toBeDisabled()
    await expect.element(group.getByRole('button', { name: /^Codex/ })).toMatchTextContent('Codex was not found')
    await expect.element(group.getByRole('button', { name: /^Antigravity/ })).toMatchTextContent('Signed out: agy will ask you to sign in')
    group.getByRole('button', { name: /^OpenCode/ }).element().focus()
    await userEvent.keyboard('{Enter}')
    await expect.element(group.getByRole('button', { name: /^OpenCode/ })).toHaveAttribute('aria-pressed', 'true')
    await expect.element(group.getByRole('button', { name: /^Claude/ })).toHaveAttribute('aria-pressed', 'false')
  })

  it('take one line of a tab\'s menu, and open beside it', async () => {
    await start(fiveAgents())
    await openTabMenu()
    expect(texts('[role="menuitem"]').filter((t) => t.startsWith('Continue in'))).toEqual(['Continue in'])
    await userEvent.hover(page.getByTestId('context-menu-switch'))
    await until(() => texts('[data-testid="context-submenu"] [role="menuitem"]').length === 4)
    expect(texts('[data-testid="context-submenu"] [role="menuitem"]')).toEqual(['Antigravity…', 'Codex…Preview', 'OpenCode…', 'Fifth Agent…Preview'])
    await userEvent.click(page.getByTestId('context-menu-switch-opencode'))
    await expect.element(page.getByTestId('provider-switch-dialog')).toBeVisible()
  })
})
