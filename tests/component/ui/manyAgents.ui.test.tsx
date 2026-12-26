/** Three and five agents: the meters, and every place one is chosen, with a preview among them. */
import { describe, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import type { ProviderId } from '@shared/domain/ids'
import type { ProviderReadiness } from '@shared/domain/provider'
import { STANDARD_SESSIONS as STD } from '../../fixtures/standard'
import { openFolderPlus, openWorktreeDialog, sidebarSession, until } from '../helpers'
import { agentInfo, fiveAgents, meterOf, withAgents } from '../moreAgents'
import { renderApp } from '../renderApp'
import { reviewUi } from './review'

const THREE: ProviderId[] = ['claude', 'antigravity', 'codex']
const there = (testId: string): boolean => document.querySelector(`[data-testid="${testId}"]`) !== null
const escape = (): Promise<void> => userEvent.keyboard('{Escape}')

const show = (agents: ProviderId[], o: { readiness?: Partial<Record<ProviderId, ProviderReadiness>>; hot?: ProviderId[] } = {}) => renderApp({
  settings: { transcriptChat: true },
  statusBar: agents.map((id) => meterOf(id, o.hot?.includes(id) === true ? { tone: 'warning', text: 'Weekly 93% (Wed 3:10 pm)', short: '93%' } : {})),
}, withAgents(agents.map((id) => agentInfo(id, { readiness: o.readiness?.[id] ?? 'ready' }))))

describe('UI: many agents', () => {
  it('meters: one in full, one that warns, the rest behind a button', async () => {
    await show(fiveAgents(), { hot: ['codex'] })
    await until(() => there('status-more-usage'))
    await reviewUi('many meters', {
      open: async () => { await userEvent.click(page.getByTestId('status-more-usage')); await until(() => there('more-usage-menu')) },
      close: escape,
    })
  })

  it('the menu of a folder\'s "+"', async () => {
    await show(fiveAgents(), { readiness: { antigravity: 'signed-out', codex: 'not-found' } })
    await reviewUi('many agents folder menu', { open: () => openFolderPlus('repo-c'), close: escape })
  })

  it('the worktree dialog with three', async () => {
    await show(THREE, { readiness: { antigravity: 'signed-out', codex: 'too-old' } })
    await openWorktreeDialog('repo-c')
    await reviewUi('many agents worktree three')
  })

  it('the worktree dialog with five', async () => {
    await show(fiveAgents(), { readiness: { antigravity: 'signed-out', codex: 'too-old' } })
    await openWorktreeDialog('repo-c')
    await reviewUi('many agents worktree five')
  })

  it('a tab\'s menu', async () => {
    const openMenu = async (): Promise<void> => {
      await userEvent.click(page.getByTestId('session-tab-label'), { button: 'right' })
      await until(() => there('tab-menu'))
    }
    await show(fiveAgents(), { readiness: { antigravity: 'signed-out' } })
    await userEvent.click(sidebarSession(STD.csv.title))
    await reviewUi('many agents tab menu five', {
      open: async () => { await openMenu(); await userEvent.hover(page.getByTestId('context-menu-switch')); await until(() => there('context-submenu')) },
      close: escape,
    })
  })

  it('a chat\'s agent menu', async () => {
    await show(fiveAgents(), { readiness: { antigravity: 'signed-out', codex: 'not-found' } })
    await userEvent.click(sidebarSession(STD.csv.title))
    await reviewUi('many agents chat menu', {
      open: async () => { await userEvent.click(page.getByTestId('composer-agent')); await until(() => there('composer-agent-menu')) },
      close: escape,
    })
  })
})
