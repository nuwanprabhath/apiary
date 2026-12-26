/** What Settings → Privacy and the erase dialog say of each agent, made from what the agents are. */
import { describe, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { PROVIDERS } from '@shared/providers'
import { STANDARD_SESSIONS as STD } from '../fixtures/standard'
import { renderApp } from './renderApp'
import { until } from './helpers'
import type { FakeApiary } from './fakeApiary'
import { neverReadBy } from './moreAgents'
import { AGY_OFF, AGY_ON, arrangeProviders, type Changes } from './providersKit'

const q = (testId: string): HTMLElement | null => document.querySelector(`[data-testid="${testId}"]`)
const text = (testId: string): string => q(testId)?.textContent ?? ''

async function openSettings(arrange: (fake: FakeApiary) => void): Promise<FakeApiary> {
  const { fake } = await renderApp({}, arrange)
  fake.emit('openSettingsDialog')
  await until(() => q('settings-dialog') !== null)
  return fake
}

async function openSection(id: string, marker: string): Promise<void> {
  await userEvent.click(page.getByTestId(`settings-nav-${id}`))
  await until(() => q(marker) !== null)
}

describe('Settings → Privacy: what each agent sends', () => {
  const openPrivacy = async (changes: Changes): Promise<void> => {
    await openSettings((f) => { arrangeProviders(f, changes) })
    await openSection('privacy', 'privacy-section')
  }

  it('has a row for each agent that is on, with who receives the text and what else is asked', async () => {
    await openPrivacy({ antigravity: AGY_ON })
    expect(text('privacy-row-sessions-claude')).toContain('Sent to Anthropic when you send a message.')
    // Claude's meter waits for a consent, which has a row of its own.
    expect(text('privacy-row-sessions-claude')).not.toContain('usage')
    expect(text('privacy-row-sessions-antigravity')).toContain('Sent to Google when you send a message.')
    expect(text('privacy-row-sessions-antigravity')).toContain('Apiary asks agy for your usage every few minutes')
    expect(q('privacy-row-sessions-codex')).toBeNull()
  })

  it('has none for an agent that is off', async () => {
    await openPrivacy({ antigravity: AGY_OFF })
    expect(q('privacy-row-sessions-claude')).not.toBeNull()
    expect(q('privacy-row-sessions-antigravity')).toBeNull()
  })

  it('says one clean-up holds for the chats of every agent, and names none', async () => {
    await openPrivacy({ antigravity: AGY_ON })
    const row = q('privacy-retention')?.closest('.settings-row')?.textContent ?? ''
    expect(row).toContain('Apiary’s copies of chats, whichever agent they are with')
    expect(row).toContain('may be the only one left')
    expect(row).not.toMatch(/Claude|Antigravity/)
  })

  it('erasing leaves what the agents keep themselves, and says where that is', async () => {
    await openPrivacy({ antigravity: AGY_ON })
    await userEvent.click(page.getByTestId('privacy-purge'))
    await expect.poll(() => text('privacy-purge-dialog')).toContain('What an agent keeps itself is not touched, such as Claude’s sessions in ~/.claude/projects.')
  })
})

describe('whether the helpers may read an agent’s sessions, on its page', () => {
  it('says what was agreed to, and leads to Privacy, where it is changed', async () => {
    const fake = await openSettings((f) => { arrangeProviders(f, { antigravity: AGY_ON }) })
    await openSection('provider-antigravity', 'agent-helpers-read-antigravity')
    expect(text('agent-helpers-read-antigravity')).toContain('Not allowed')
    await fake.privacyGrant('helpersReadAntigravity')
    await expect.poll(() => text('agent-helpers-read-antigravity')).toContain('Allowed on')
    await userEvent.click(page.getByTestId('agent-privacy-antigravity'))
    await expect.element(page.getByTestId('privacy-row-helpersReadAntigravity')).toBeVisible()
  })

  it('says never where they cannot, and nothing on the page of the agent they run on', async () => {
    neverReadBy('codex')
    await openSettings((f) => { arrangeProviders(f, { codex: { enabled: true, readiness: 'ready', capabilities: PROVIDERS.antigravity.capabilities } }) })
    await openSection('provider-codex', 'agent-helpers-read-codex')
    expect(text('agent-helpers-read-codex')).toContain('Never')
    expect(q('agent-privacy-codex')).toBeNull()
    await openSection('provider-claude', 'provider-block-claude')
    expect(q('agent-helpers-read-claude')).toBeNull()
  })
})

describe('Settings → Privacy: the helpers’ consent and the copies of chats', () => {
  async function openPrivacy(changes: Changes, sessions = false): Promise<FakeApiary> {
    const fake = await openSettings((f) => {
      arrangeProviders(f, changes)
    })
    if (sessions) {
      const projects = await fake.tree()
      const first = projects[0]?.sessions[0]
      if (first === undefined) throw new Error('no session to hand to Antigravity')
      first.provider = 'antigravity'
      fake.override('tree', async () => projects)
      fake.emit('treeChanged', { sessions: null })
    }
    await openSection('privacy', 'privacy-section')
    return fake
  }

  it('show nothing while Antigravity is off and has no sessions', async () => {
    await openPrivacy({ antigravity: AGY_OFF })
    expect(q('privacy-row-helpersReadAntigravity')).toBeNull()
    await userEvent.click(page.getByTestId('privacy-purge'))
    await until(() => q('privacy-purge-dialog') !== null)
    expect(q('privacy-purge-providerJournals')).toBeNull()
  })

  it('show once Antigravity has sessions, even when off, and erasing says the copy may be the only one', async () => {
    const fake = await openPrivacy({ antigravity: AGY_OFF }, true)
    await until(() => q('privacy-row-helpersReadAntigravity') !== null)
    await userEvent.click(page.getByTestId('privacy-purge'))
    await until(() => q('privacy-purge-providerJournals') !== null)
    const box = q('privacy-purge-providerJournals')
    expect(box instanceof HTMLInputElement && box.checked).toBe(false)
    expect(box?.closest('label')?.textContent).toContain('For some chats Apiary’s copy may be the only one left.')
    await userEvent.click(page.getByTestId('privacy-purge-providerJournals'))
    await userEvent.click(page.getByTestId('privacy-purge-confirm'))
    await until(() => fake.callsTo('privacyPurge').length === 1)
    expect(fake.callsTo('privacyPurge')[0]?.[0]).toMatchObject({ providerJournals: true })
  })

  it('show for sessions of Antigravity that are only in a worktree under its repository', async () => {
    await openSettings((f) => {
      arrangeProviders(f, { antigravity: AGY_OFF })
      for (const s of f.state.sessions) if (s.sessionId === STD.worktree.id) s.provider = 'antigravity'
    })
    await openSection('privacy', 'privacy-section')
    await until(() => q('privacy-row-helpersReadAntigravity') !== null)
    await userEvent.click(page.getByTestId('privacy-purge'))
    await expect.element(page.getByTestId('privacy-purge-providerJournals')).toBeVisible()
  })

  it('show once Antigravity is on', async () => {
    await openPrivacy({ antigravity: AGY_ON })
    await expect.element(page.getByTestId('privacy-row-helpersReadAntigravity')).toBeVisible()
  })
})
