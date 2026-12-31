import { userEvent } from 'vitest/browser'
import { THIS_WINDOW } from '../contract/world'
import type { FakeApiary } from './fakeApiary'
import { until } from './helpers'
import { panes } from './paneFoldSetup'
import type { Rendered } from './renderApp'
import { paneOf, renderRestored } from './restored'
import type { SessionId } from '@shared/domain/ids'
import { STANDARD_SESSIONS } from '../fixtures/standard'

export const TITLES = ['Fix CSV export bug', 'Add worktree switcher', 'Repo root session', 'Worktree session']

export function railButton(pane: Element): HTMLElement | null {
  return pane.querySelector<HTMLElement>('[data-testid="pane-rail-collapse"]')
}

export function expandButton(pane: Element): HTMLElement | null {
  return pane.querySelector<HTMLElement>('[data-testid="pane-rail-expand"]')
}

export const card = (pane: Element): HTMLElement => pane.querySelector<HTMLElement>('[data-testid="session-card"]')!

const { csv, switcher, repoRoot, worktree } = STANDARD_SESSIONS

/** Columns side by side, each holding these sessions. */
async function renderColumns(preset: string, held: Record<string, readonly SessionId[]>): Promise<Rendered & { columns: HTMLElement[] }> {
  const wanted = Object.entries(held)
  const { fake } = await renderRestored({ preset, panes: wanted.map(([id, keys]) => paneOf(id, keys)) })
  await until(() => panes().length === wanted.length && panes().every((p) => p.getAttribute('data-placeholder') === 'false'))
  return { fake, columns: panes() }
}

/** Two columns, the first with three tabs. */
export const renderHalves = () => renderColumns('halves-h', { left: [switcher.id, repoRoot.id, worktree.id], right: [csv.id] })

/** Three columns, the first with two tabs. */
export const renderThirds = () => renderColumns('thirds-h', { left: [repoRoot.id, worktree.id], right: [csv.id], third: [switcher.id] })

export async function collapse(pane: HTMLElement): Promise<void> {
  await userEvent.click(railButton(pane)!)
  await until(() => pane.getAttribute('data-rail') === 'true')
}

/** Says the tab `key` is `status`, as main's activity broadcast would. */
export function markStatus(fake: FakeApiary, key: string, status: 'running' | 'waiting'): void {
  const others = fake.state.tabs.filter((t) => t.key !== key)
  fake.state.tabs = [...others, { windowNumber: THIS_WINDOW.number, key, view: 'transcript', status, provider: 'claude', label: null }]
  fake.emit('activeTabsChanged')
}
