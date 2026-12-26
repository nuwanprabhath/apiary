import { describe, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { DAYLIGHT_MODES } from '@shared/theme/state'
import { SECTION_GROUPS } from '../../src/renderer/features/settings/registry'
import { must } from './must'
import { AGY_ON, arrangeProviders } from './providersKit'
import { renderApp } from './renderApp'
import { until } from './helpers'
import { listedSections } from './settingsPages'
import type { FakeApiary } from './fakeApiary'

const LISTED = listedSections({ antigravity: AGY_ON })

const el = (testId: string): HTMLElement | null => document.querySelector<HTMLElement>(`[data-testid="${testId}"]`)
const activeSection = (): string | undefined => must(document.querySelector<HTMLElement>('.settings-nav-item[data-active="true"]')).dataset.testid

async function openSettings(): Promise<FakeApiary> {
  const { fake } = await renderApp({}, (f) => { arrangeProviders(f, { antigravity: AGY_ON }) })
  fake.emit('openSettingsDialog')
  await until(() => document.querySelector('.settings-nav-item[data-active="true"]') !== null)
  // Measured where it comes to rest, not while it arrives.
  await Promise.all(must(el('settings-dialog')).getAnimations().map((a) => a.finished))
  return fake
}

describe('the settings page', () => {
  it('is one size, with its nav, title and footer still, whatever section is open', async () => {
    await page.viewport(1100, 800)
    await openSettings()
    const box = (sel: string): string => JSON.stringify(must(document.querySelector(sel)).getBoundingClientRect())
    const frame = (): string[] => ['.settings-dialog', '.settings-side', '.settings-foot'].map(box)
    const first = frame()
    const dialog = must(el('settings-dialog')).getBoundingClientRect()
    expect([dialog.width, dialog.height]).toEqual([860, 640])
    for (const { id } of LISTED) {
      await userEvent.click(page.getByTestId(`settings-nav-${id}`))
      await until(() => activeSection() === `settings-nav-${id}`)
      expect({ id, frame: frame() }).toEqual({ id, frame: first })
      expect(must(el('settings-dialog')).scrollHeight).toBeLessThanOrEqual(640)
    }
  })

  it('keeps a margin to the edge of a small window', async () => {
    await page.viewport(620, 500)
    await openSettings()
    const box = must(el('settings-dialog')).getBoundingClientRect()
    expect(Math.min(box.left, box.top, 620 - box.right, 500 - box.bottom)).toBeGreaterThanOrEqual(23.5)
  })

  it('lists every section once, under the headings of its groups', async () => {
    await openSettings()
    const groups = [...document.querySelectorAll('.settings-nav-group')]
    expect(groups.map((g) => g.querySelector('.settings-nav-heading')?.textContent)).toEqual(SECTION_GROUPS.map((g) => g.label))
    expect(groups.flatMap((g) => [...g.querySelectorAll('button')].map((b) => b.querySelector('.settings-nav-name')?.lastChild?.textContent))).toEqual(LISTED.map((s) => s.label))
  })

  it('moves through the sections with the arrow keys, and shows a focus ring only from then on', async () => {
    await openSettings()
    const ring = (): string => getComputedStyle(must(document.activeElement)).outlineStyle
    expect((document.activeElement as HTMLElement).dataset.testid).toBe('settings-nav-sessions')
    expect(ring()).toBe('none')
    await userEvent.keyboard('{ArrowDown}')
    expect((document.activeElement as HTMLElement).dataset.testid).toBe('settings-nav-playbooks')
    expect(ring()).not.toBe('none')
    await userEvent.keyboard('{End}')
    expect((document.activeElement as HTMLElement).dataset.testid).toBe('settings-nav-diagnostics')
  })
})

describe('Settings → Themes → Light', () => {
  const openThemes = async (): Promise<FakeApiary> => {
    const fake = await openSettings()
    await userEvent.click(page.getByTestId('settings-nav-themes'))
    await until(() => el('theme-animated') !== null)
    return fake
  }

  it('is offered only while the theme in use has the light of the day behind it', async () => {
    await openThemes()
    expect(el('theme-daylight')).toBeNull()
    await userEvent.click(must(document.querySelector('[data-theme-id="builtin:glass"]')))
    await until(() => el('theme-daylight') !== null)
    await userEvent.click(must(document.querySelector('[data-theme-id="builtin:paper"]')))
    await until(() => el('theme-daylight') === null)
  })

  it('saves the moment picked, and shows it', async () => {
    const fake = await openThemes()
    await userEvent.click(must(document.querySelector('[data-theme-id="builtin:glass"]')))
    await until(() => el('theme-daylight') !== null)
    const select = el('theme-daylight') as HTMLSelectElement
    expect([...select.options].map((o) => o.value)).toEqual([...DAYLIGHT_MODES])
    expect(select.value).toBe('follow')
    await userEvent.selectOptions(select, 'Dusk')
    await until(() => fake.state.theme.options.daylight === 'dusk')
    await until(() => (el('theme-daylight') as HTMLSelectElement).value === 'dusk')
  })
})
