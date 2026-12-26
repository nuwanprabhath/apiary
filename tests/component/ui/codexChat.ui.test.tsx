/** Codex as the agent: where it is started, its chat with a card, its limit, and its meter. The words of the cards are those `codex/approvals.ts` gives. */
import { describe, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import type { ChatPermissionRequest } from '@shared/domain/chat'
import type { StatusBarItem } from '@shared/domain/statusBar'
import { PROVIDERS } from '@shared/providers'
import { readLimits, usageWindows } from '../../../src/main/providers/codex/limits'
import { meterItem } from '../../../src/main/statusBar/usageMeter/present'
import { openAgentChat } from '../agentWorld'
import { openFolderPlus, until } from '../helpers'
import { meterOf } from '../moreAgents'
import { arrangeProviders } from '../providersKit'
import { renderApp } from '../renderApp'
import { reviewUi } from './review'

const shown = (testId: string): Promise<void> => expect.element(page.getByTestId(testId)).toBeVisible()
const there = (testId: string): boolean => document.querySelector(`[data-testid="${testId}"]`) !== null
const escape = (): Promise<void> => userEvent.keyboard('{Escape}')

const ONCE = { id: 'accept', kind: 'allow-once', label: 'Allow once' } as const
const SESSION = { id: 'acceptForSession', kind: 'allow-always', label: 'Allow for this session' } as const
const DENY = { id: 'decline', kind: 'reject-once', label: 'Deny' } as const

const COMMAND: ChatPermissionRequest = {
  requestId: 'c1', toolName: 'Bash', description: 'The tests need the packages', canAlwaysAllow: true, input: { command: 'npm ci', cwd: '/work' }, options: [ONCE, SESSION, DENY],
  terms: ['For this session: Codex does not ask about this command again until this chat is closed or reloaded.'],
}
const NETWORK: ChatPermissionRequest = {
  requestId: 'c2', toolName: 'Network access', description: 'Codex wants to reach registry.npmjs.org', canAlwaysAllow: false, input: { host: 'registry.npmjs.org', protocol: 'https' },
  options: [ONCE, { id: 'cancel', kind: 'reject-once', label: 'Deny and stop' }], terms: ['Denying this ends what Codex is doing now.'],
}

/** As the app draws it from what Codex answers: one limit without a name of its own, so no column for the model group. */
function meter(): StatusBarItem {
  const now = Date.now()
  const window = (usedPercent: number, windowDurationMins: number, hours: number) => ({ usedPercent, windowDurationMins, resetsAt: Math.round(now / 1000) + hours * 3600 })
  const windows = usageWindows(readLimits({ rateLimits: { limitId: 'codex', limitName: null, primary: window(62, 300, 3), secondary: window(40, 10_080, 90) } }))
  const { label, command } = PROVIDERS.codex.text
  return { pluginId: 'codex-usage', provider: 'codex', ...meterItem({ label, command }, { usage: { windows, fetchedAtMs: now }, error: undefined }, { warn: 80, danger: 95 }, now) }
}

describe('UI: Codex', () => {
  it('a folder\'s "+" with Codex switched on', async () => {
    await renderApp({}, (fake) => { arrangeProviders(fake, { codex: { enabled: true, readiness: 'ready' } }) })
    await reviewUi('codex start menu', { open: () => openFolderPlus('repo-c'), close: escape })
  })

  it('a chat that asks to run a command, then to reach the network', async () => {
    const { play } = await openAgentChat({ provider: 'codex' })
    play({ status: 'busy', turnStartedAt: Date.now(), permissions: [COMMAND] })
    await shown('chat-permission')
    await reviewUi('codex command card', {})
    play({ permissions: [NETWORK] })
    await until(() => document.body.textContent.includes('Deny and stop'))
    await reviewUi('codex network card', {})
  })

  it('a chat stopped at the usage limit, with the time it lifts', async () => {
    const { play } = await openAgentChat({ provider: 'codex', settings: { autoContinue: true } })
    const now = Date.now()
    play({ status: 'idle', ended: { reason: 'quota', error: 'You’ve hit your usage limit. Try again at 4:05 PM.', resetsAtMs: now + 3 * 3_600_000 }, lastTurn: { durationMs: 9_000, endedAt: now } })
    await shown('chat-turn-ending')
    await reviewUi('codex limit', {})
  })

  it('its meter beside Claude\'s, with its limits', async () => {
    await renderApp({ statusBar: [meterOf('claude'), meter()] }, (fake) => { arrangeProviders(fake, { codex: { enabled: true, readiness: 'ready' } }) })
    await until(() => there('status-item-codex-usage-usage'))
    await reviewUi('codex meter', {
      open: async () => { await userEvent.hover(page.getByTestId('status-item-codex-usage-usage')); await until(() => document.body.textContent.includes('Codex Usage')) },
      close: () => userEvent.unhover(page.getByTestId('status-item-codex-usage-usage')),
    })
  })
})
