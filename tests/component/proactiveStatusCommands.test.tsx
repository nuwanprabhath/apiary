import { describe, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { PROACTIVE_DEFAULTS, type ProactiveSettings } from '@shared/settings/proactiveSettings'
import { renderApp } from './renderApp'
import { nextFrames, until } from './helpers'
import type { FakeApiary } from './fakeApiary'

/** Settings → Regent → Proactive → Status commands: the owner's list of what Regent may run. */
const DISK = { name: 'disk', command: 'df -h' }
const el = (id: string): HTMLElement | null => document.querySelector<HTMLElement>(`[data-testid="${id}"]`)
const saved = (fake: FakeApiary): ProactiveSettings['statusCommands'] => fake.state.settings.proactive.statusCommands
const error = (): string => el('proactive-status-error')?.textContent ?? ''

async function open(statusCommands: ProactiveSettings['statusCommands'] = []): Promise<FakeApiary> {
  const { fake } = await renderApp({ settings: { proactive: { ...PROACTIVE_DEFAULTS, statusCommands } } })
  fake.emit('openSettingsDialog')
  await until(() => el('settings-dialog') !== null)
  await userEvent.click(page.getByTestId('settings-nav-residents'))
  await until(() => el('proactive-status-card') !== null)
  return fake
}

async function add(name: string, command: string): Promise<void> {
  await userEvent.fill(page.getByTestId('proactive-status-name'), name)
  await userEvent.fill(page.getByTestId('proactive-status-command'), command)
  await userEvent.click(page.getByTestId('proactive-status-add'))
}

describe('Settings → Regent → Proactive → Status commands', () => {
  it('adds one, empties the fields, and removes it again', async () => {
    const fake = await open()
    expect(el('proactive-status-empty')).not.toBeNull()
    await add(' disk ', ' df -h ')
    await until(() => saved(fake).length === 1)
    expect(saved(fake)).toEqual([DISK])
    await until(() => el('proactive-status-item-disk') !== null)
    expect(el('proactive-status-item-disk')?.textContent).toContain('df -h')
    expect((el('proactive-status-name') as HTMLInputElement).value).toBe('')
    expect((el('proactive-status-command') as HTMLInputElement).value).toBe('')
    await userEvent.click(page.getByTestId('proactive-status-remove-disk'))
    await until(() => saved(fake).length === 0)
    await until(() => el('proactive-status-item-disk') === null)
  })

  it('Enter in the command field adds it', async () => {
    const fake = await open([DISK])
    await userEvent.fill(page.getByTestId('proactive-status-name'), 'up')
    await userEvent.fill(page.getByTestId('proactive-status-command'), 'uptime')
    await userEvent.keyboard('{Enter}')
    await until(() => saved(fake).length === 2)
    expect(saved(fake)).toEqual([DISK, { name: 'up', command: 'uptime' }])
  })

  it('says what is wrong, saves nothing and keeps what was typed', async () => {
    const fake = await open([DISK])
    const wrong: [string, string, RegExp][] = [
      ['Disk Space', 'df', /name/i], ['disk', 'df', /already/], ['other', '', /command/i], ['other', 'df "x', /quote/],
      ['other', 'df | tail', /without a shell/], ['other', 'x'.repeat(501), /500/],
    ]
    for (const [name, command, says] of wrong) {
      await add(name, command)
      await until(() => says.test(error()))
      expect((el('proactive-status-command') as HTMLInputElement).value).toBe(command)
    }
    await nextFrames(5)
    expect(saved(fake)).toEqual([DISK])
    expect(fake.callsTo('settingsSet')).toEqual([])
    await userEvent.fill(page.getByTestId('proactive-status-command'), 'uptime')
    await until(() => el('proactive-status-error') === null)
  })

  it('no error shows before the first try, and with 20 there is no room for another', async () => {
    await open(Array.from({ length: 20 }, (_, i) => ({ name: `c${String(i)}`, command: 'uptime' })))
    expect(el('proactive-status-error')).toBeNull()
    expect((el('proactive-status-add') as HTMLButtonElement).disabled).toBe(true)
    expect(el('proactive-status-card')?.textContent).toContain('20')
  })
})
