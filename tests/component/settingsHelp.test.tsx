import { describe, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { renderApp } from './renderApp'
import { until } from './helpers'
import { AGY_ON, arrangeProviders } from './providersKit'
import { asLinux } from './platform'
import { SECTIONS } from '../../src/renderer/features/settings/registry'
import { entryOwns, SEARCH_ENTRIES } from '../../src/renderer/features/settings/settingsIndex'
import { SETTINGS } from '@shared/settings/schema'

const helpText = (el: Element): string => [...el.querySelectorAll('.settings-help:not([role="alert"])')].map((h) => h.textContent.trim()).join('')

/** The control an entry points at: the first of its test ids that is on screen. */
const controlOf = (pane: HTMLElement, testIds: readonly string[]): HTMLElement | null => {
  for (const id of testIds) {
    const sel = id.endsWith('*') ? `[data-testid^="${id.slice(0, -1)}"]` : `[data-testid="${id}"]`
    const hit = pane.querySelector<HTMLElement>(sel)
    if (hit !== null) return hit
  }
  return null
}

/**
 * The widest ancestor of the control (below the pane) that holds no control of another entry:
 * its own row or card. A help line anywhere in it counts, as does one in the settings row it is in.
 */
const rowOf = (pane: HTMLElement, control: HTMLElement, ownId: string, section: string): HTMLElement => {
  const all = SEARCH_ENTRIES.filter((e) => e.section === section)
  const own = all.find((e) => e.id === ownId)
  const others = all.filter((e) => e.id !== ownId)
  const foreign = (el: HTMLElement): boolean =>
    [...el.querySelectorAll<HTMLElement>('[data-testid]')].some((c) => {
      const id = c.dataset.testid ?? ''
      return (own === undefined || !entryOwns(own, id)) && others.some((e) => entryOwns(e, id))
    })
  let row = control
  while (row.parentElement !== null && row.parentElement !== pane && !foreign(row.parentElement)) row = row.parentElement
  return row
}

describe('every setting says what it does', () => {
  it('has a help line in the row or card of every control', async () => {
    asLinux()
    // Providers is a section only once there is a second one to choose.
    const { fake } = await renderApp({}, (f) => { arrangeProviders(f, { antigravity: AGY_ON }) })
    for (const [key, def] of Object.entries(SETTINGS)) {
      if (typeof def.default === 'boolean') (fake.state.settings as unknown as Record<string, unknown>)[key] = true
    }
    fake.state.settings.autoImportIntervalMinutes = 5
    fake.emit('openSettingsDialog')
    await until(() => document.querySelector('[data-testid="settings-dialog"]') !== null)
    const missing: string[] = []
    for (const section of SECTIONS) {
      if (section.id === 'plugins') continue
      await userEvent.click(page.getByTestId(`settings-nav-${section.id}`))
      await until(() => document.querySelector('[data-testid="settings-pane"] .empty') === null)
      const pane = document.querySelector<HTMLElement>('[data-testid="settings-pane"]')
      if (pane === null) throw new Error('no pane')
      for (const e of SEARCH_ENTRIES.filter((x) => x.section === section.id)) {
        const control = controlOf(pane, e.testIds)
        if (control === null) continue
        const ownRow = control.closest('.settings-row')
        if (helpText(rowOf(pane, control, e.id, section.id)) === '' && (ownRow === null || helpText(ownRow) === '')) missing.push(e.id)
      }
      for (const card of pane.querySelectorAll<HTMLElement>('section.settings-group[data-testid^="proactive-"]')) {
        if (card.querySelector(':scope > .settings-group-head .settings-help') === null) missing.push(`proactive card ${card.dataset.testid ?? ''}`)
      }
      const shadow = pane.querySelector('[data-testid="proactive-shadow-help"]')
      if (shadow !== null && !/log/i.test(shadow.textContent)) missing.push('proactive-shadow-help does not say what shadow mode is')
    }
    expect(missing, 'a setting with no .settings-help line in its row or card').toEqual([])
  })
})
