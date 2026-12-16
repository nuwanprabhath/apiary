import { describe, it, expect } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import type { LearnedRule } from '@shared/domain/proactive'
import { PROACTIVE_DEFAULTS, type ProactiveSettings } from '@shared/settings/proactiveSettings'
import { renderApp } from './renderApp'
import { nextFrames, until } from './helpers'
import type { FakeApiary } from './fakeApiary'
import { hideProactiveDisclosures, PROACTIVE_FEATURE_IDS, unlistFeature } from './proactivePrivacy'
import { ruleAction, saveProactive } from '../../src/renderer/state/proactiveCommands'


/** Settings → Regent → Proactive: every control saves at once; turning the mode on asks for consent. */
const el = (id: string): HTMLElement | null => document.querySelector<HTMLElement>(`[data-testid="${id}"]`)
const must = (id: string): HTMLElement => {
  const hit = el(id)
  if (hit === null) throw new Error(`no ${id}`)
  return hit
}
const saved = (fake: FakeApiary): ProactiveSettings => fake.state.settings.proactive

const FIVE = PROACTIVE_FEATURE_IDS

const rule: LearnedRule = {
  id: 'r1', group: 'ciWrite', mode: 'act', scope: { project: 'g/p', failureKind: 'timeout' }, source: 'suggested', createdAt: 1,
  evidence: { offerIds: ['o1', 'o2'], actionIds: ['a1'] },
}

async function open(proactive: Partial<ProactiveSettings> = {}, agentTokenSet = false): Promise<FakeApiary> {
  const { fake } = await renderApp({ settings: { proactive: { ...PROACTIVE_DEFAULTS, ...proactive } }, proactive: { agentTokenSet } })
  fake.emit('openSettingsDialog')
  await until(() => el('settings-dialog') !== null)
  await userEvent.click(page.getByTestId('settings-nav-residents'))
  await until(() => el('proactive-section') !== null)
  return fake
}

describe('Settings → Regent → Proactive', () => {
  it('turning the mode on lists five unticked boxes with recipient, what is sent and when', async () => {
    const fake = await open()
    await userEvent.click(page.getByRole('switch', { name: 'Proactive mode' }))
    await until(() => el('proactive-consent-dialog') !== null)
    for (const f of FIVE) {
      const box = must(`proactive-consent-${f}`) as HTMLInputElement
      expect(box.checked).toBe(false)
      const row = box.closest('label')?.textContent ?? ''
      expect(row).toContain('Recipient:')
      expect(row).toContain('Sends:')
      expect(row).toContain('When:')
    }
    expect(saved(fake).enabled).toBe(false)
  })

  it('Continue with one box ticked grants that one and switches the mode on', async () => {
    const fake = await open()
    await userEvent.click(page.getByRole('switch', { name: 'Proactive mode' }))
    await until(() => el('proactive-consent-dialog') !== null)
    await userEvent.click(must('proactive-consent-proactiveRegent'))
    await userEvent.click(must('proactive-consent-continue'))
    await until(() => saved(fake).enabled)
    expect(fake.callsTo('privacyGrant')).toEqual([['proactiveRegent']])
    expect(el('proactive-consent-dialog')).toBeNull()
  })

  it('Cancel leaves the mode off and grants nothing', async () => {
    const fake = await open()
    await userEvent.click(page.getByRole('switch', { name: 'Proactive mode' }))
    await until(() => el('proactive-consent-dialog') !== null)
    await userEvent.click(must('proactive-consent-proactiveRegent'))
    await userEvent.click(must('proactive-consent-cancel'))
    await until(() => el('proactive-consent-dialog') === null)
    expect(saved(fake).enabled).toBe(false)
    expect(fake.callsTo('privacyGrant')).toEqual([])
  })

  it('shows five groups with act, ask and off, and saves a change at once', async () => {
    const fake = await open()
    expect(document.querySelectorAll('[data-testid^="proactive-group-mode-"]')).toHaveLength(5)
    const select = must('proactive-group-mode-ciWrite') as HTMLSelectElement
    expect([...select.options].map((o) => o.value)).toEqual(['act', 'ask', 'off'])
    await userEvent.selectOptions(select, 'off')
    await until(() => saved(fake).groups.ciWrite === 'off')
    expect(saved(fake).groups.nudgeSession).toBe('ask')
  })

  it('lists both built-in routines; a time and instructions edit saves; Run now asks main to run it', async () => {
    const fake = await open()
    expect(el('proactive-routine-situation-review')).not.toBeNull()
    expect(el('proactive-routine-morning-triage')).not.toBeNull()
    await userEvent.selectOptions(must('proactive-routine-time-morning-triage'), '07:30')
    await until(() => saved(fake).routines.find((r) => r.id === 'morning-triage')?.time === '07:30')
    const box = must('proactive-routine-instructions-morning-triage') as HTMLTextAreaElement
    await userEvent.fill(box, 'Only the nightly on main.')
    box.blur()
    await until(() => saved(fake).routines.find((r) => r.id === 'morning-triage')?.instructions === 'Only the nightly on main.')
    expect(saved(fake).routines.find((r) => r.id === 'situation-review')?.time).toBe('08:30')
    await userEvent.click(must('proactive-routine-run-morning-triage'))
    await until(() => fake.callsTo('proactiveRunRoutine').length === 1)
    expect(fake.callsTo('proactiveRunRoutine')).toEqual([['morning-triage']])
  })

  it('a learned rule shows scope, mode and evidence; Delete sends the rule action', async () => {
    const fake = await open({ rules: [rule] })
    expect(must('proactive-rule-scope-r1').textContent).toContain('g/p')
    expect(must('proactive-rule-scope-r1').textContent).toContain('timeout')
    expect(must('proactive-rule-mode-r1').textContent).toContain('without asking')
    expect(must('proactive-rule-evidence-r1').textContent).toBe('Based on 3 answers')
    await userEvent.click(must('proactive-rule-delete-r1'))
    await until(() => fake.callsTo('proactiveRuleAction').length === 1)
    expect(fake.callsTo('proactiveRuleAction')).toEqual([['r1', { kind: 'delete' }]])
    await until(() => el('proactive-rule-mode-r1') === null)
    expect(saved(fake).rules).toEqual([])
  })

  it('a suggestion accepted elsewhere (the popup) shows in the open rules list as a rule', async () => {
    const { fake } = await renderApp({
      settings: { proactive: { ...PROACTIVE_DEFAULTS } },
      proactive: { suggestions: [{ id: 's1', question: 'Retry timeouts on g/p without asking?', rule: { group: 'ciWrite', mode: 'act', scope: { project: 'g/p' }, evidence: { offerIds: [], actionIds: [] } } }] },
    })
    fake.emit('openSettingsDialog')
    await until(() => el('settings-dialog') !== null)
    await userEvent.click(page.getByTestId('settings-nav-residents'))
    await until(() => el('proactive-section') !== null)
    expect(el('proactive-rule-mode-s1')).toBeNull()
    ruleAction('s1', { kind: 'acceptSuggestion', suggestionId: 's1' })
    await until(() => el('proactive-rule-mode-s1') !== null)
    expect(must('proactive-rule-mode-s1').textContent).toContain('without asking')
    expect(fake.state.proactive.suggestions).toEqual([])
  })

  it('away detection controls are disabled while its switch is off, and minutes stay within 5 to 240', async () => {
    const fake = await open()
    expect((must('proactive-away-minutes') as HTMLInputElement).disabled).toBe(true)
    expect((must('proactive-away-lock') as HTMLInputElement).disabled).toBe(true)
    await userEvent.click(page.getByRole('switch', { name: 'Detect when I am away' }))
    await until(() => saved(fake).awayDetection.enabled)
    const minutes = must('proactive-away-minutes') as HTMLInputElement
    await until(() => !minutes.disabled)
    await userEvent.fill(minutes, '900')
    await userEvent.keyboard('{Enter}')
    await until(() => saved(fake).awayDetection.awayAfterMinutes === 240)
    await userEvent.fill(minutes, '2')
    await userEvent.keyboard('{Enter}')
    await until(() => saved(fake).awayDetection.awayAfterMinutes === 5)
  })

  it('shadow mode says Regent only logs what it would have done, and which state it is in', async () => {
    const fake = await open()
    expect(must('proactive-shadow-help').textContent).toContain('only logs what it would have offered or done')
    await userEvent.click(page.getByRole('switch', { name: 'Shadow mode' }))
    await until(() => !saved(fake).shadow)
    expect(must('proactive-shadow-help').textContent).toContain('Shadow mode is off')
  })

  it('the token field says it is not set, sends the token on Set and never shows it back', async () => {
    const fake = await open()
    expect(must('proactive-token-state').textContent).toBe("Not set — investigation sessions' shells could still reach a GitLab write")
    await userEvent.fill(must('proactive-token-input'), 'glpat-abcdefghij')
    await userEvent.click(must('proactive-token-set'))
    await until(() => fake.callsTo('proactiveSetAgentToken').length === 1)
    expect(fake.callsTo('proactiveSetAgentToken')).toEqual([['glpat-abcdefghij']])
    await until(() => el('proactive-token-input') === null)
    expect(must('proactive-token').textContent).toBe('SetClear')
    expect(document.body.innerHTML).not.toContain('glpat-abcdefghij')
    await userEvent.click(must('proactive-token-clear'))
    await until(() => fake.callsTo('proactiveSetAgentToken').length === 2)
    expect(fake.callsTo('proactiveSetAgentToken')[1]).toEqual([null])
  })
})

describe('Proactive settings: review fixes', () => {
  it('two saves fired back to back on different fields both land', async () => {
    const fake = await open()
    saveProactive({ shadow: false })
    saveProactive({ unseenWaitMinutes: 45 })
    await until(() => saved(fake).unseenWaitMinutes === 45 && !saved(fake).shadow)
    expect(saved(fake).shadow).toBe(false)
  })

  it("editing a routine's instructions and toggling its day in one go keeps both", async () => {
    const fake = await open()
    await userEvent.fill(must('proactive-routine-instructions-morning-triage'), 'Only main.')
    await userEvent.click(must('proactive-routine-day-morning-triage-3'))
    await until(() => {
      const r = saved(fake).routines.find((x) => x.id === 'morning-triage')
      return r?.instructions === 'Only main.' && !r.days.includes(3)
    })
    expect(saved(fake).routines.find((x) => x.id === 'morning-triage')?.days).toEqual([1, 2, 4, 5])
  })

  it('without disclosures Continue is disabled, the dialog says so and nothing is saved', async () => {
    const restore = hideProactiveDisclosures()
    try {
      const fake = await open()
      await userEvent.click(page.getByRole('switch', { name: 'Proactive mode' }))
      await until(() => el('proactive-consent-dialog') !== null)
      expect((must('proactive-consent-continue') as HTMLButtonElement).disabled).toBe(true)
      expect(must('proactive-consent-dialog').textContent).toContain('cannot be turned on yet')
      expect(saved(fake).enabled).toBe(false)
      expect(fake.callsTo('privacyGrant')).toEqual([])
    } finally { restore() }
  })

  it('a grant that fails keeps the dialog open with the error and does not enable', async () => {
    const fake = await open()
    fake.override('privacyGrant', () => Promise.reject(new Error('the settings file is locked')))
    await userEvent.click(page.getByRole('switch', { name: 'Proactive mode' }))
    await until(() => el('proactive-consent-dialog') !== null)
    await userEvent.click(must('proactive-consent-proactiveRegent'))
    await userEvent.click(must('proactive-consent-continue'))
    const alert = (): Element | null => document.querySelector('[data-testid="proactive-consent-dialog"] [role="alert"]')
    await until(() => alert() !== null)
    expect(alert()?.textContent).toContain('the settings file is locked')
    expect(saved(fake).enabled).toBe(false)
  })

  it('a ticked feature the guard refuses is a failed grant: error shown, not enabled', async () => {
    const restore = unlistFeature('proactiveRegent')
    try {
      const fake = await open()
      await userEvent.click(page.getByRole('switch', { name: 'Proactive mode' }))
      await until(() => el('proactive-consent-dialog') !== null)
      await userEvent.click(must('proactive-consent-proactiveRegent'))
      await userEvent.click(must('proactive-consent-continue'))
      await until(() => document.querySelector('[data-testid="proactive-consent-dialog"] [role="alert"]') !== null)
      expect(saved(fake).enabled).toBe(false)
      expect(el('proactive-consent-dialog')).not.toBeNull()
    } finally { restore() }
  })

  it('in a remote window the token field says to set it on the work machine and has no Set control', async () => {
    history.replaceState(null, '', `${location.pathname}?chrome=custom&remote=work-box`)
    try {
      await open()
      expect(must('proactive-token').textContent).toContain('Set the agent token on the work machine.')
      expect(el('proactive-token-input')).toBeNull()
      expect(el('proactive-token-set')).toBeNull()
    } finally { history.replaceState(null, '', location.pathname) }
  })

  it('Continue with nothing ticked still switches the mode on', async () => {
    const fake = await open()
    await userEvent.click(page.getByRole('switch', { name: 'Proactive mode' }))
    await until(() => el('proactive-consent-dialog') !== null)
    await userEvent.click(must('proactive-consent-continue'))
    await until(() => saved(fake).enabled)
    expect(fake.callsTo('privacyGrant')).toEqual([])
  })

  it('away minutes are saved when Enter is pressed or the field is left, clamped, not per keystroke', async () => {
    const fake = await open({ awayDetection: { enabled: true, awayAfterMinutes: 30, lockCountsAsAway: true } })
    const minutes = must('proactive-away-minutes') as HTMLInputElement
    await userEvent.fill(minutes, '900')
    expect(saved(fake).awayDetection.awayAfterMinutes).toBe(30)
    await userEvent.keyboard('{Enter}')
    await until(() => saved(fake).awayDetection.awayAfterMinutes === 240)
    await userEvent.fill(minutes, '2')
    minutes.blur()
    await until(() => saved(fake).awayDetection.awayAfterMinutes === 5)
  })

  it('the holiday saves both dates, refuses an end before the start, and clears', async () => {
    const fake = await open()
    await userEvent.fill(must('proactive-away-from'), '2026-12-18')
    await userEvent.fill(must('proactive-away-to'), '2026-12-10')
    await until(() => el('proactive-away-error') !== null)
    expect(saved(fake).away).toBeNull()
    await userEvent.fill(must('proactive-away-to'), '2027-01-04')
    await until(() => saved(fake).away?.to === '2027-01-04')
    expect(saved(fake).away).toEqual({ from: '2026-12-18', to: '2027-01-04' })
    await until(() => el('proactive-away-summary')?.textContent === 'Away 18 Dec 2026 – 4 Jan 2027')
    await userEvent.click(must('proactive-away-clear'))
    await until(() => saved(fake).away === null)
  })

  it('a failed token save keeps what was typed', async () => {
    const fake = await open()
    fake.override('proactiveSetAgentToken', () => Promise.reject(new Error('cannot keep it')))
    await userEvent.fill(must('proactive-token-input'), 'glpat-abcdefghij')
    await userEvent.click(must('proactive-token-set'))
    await until(() => fake.callsTo('proactiveSetAgentToken').length === 1)
    await nextFrames(5)
    expect((must('proactive-token-input') as HTMLInputElement).value).toBe('glpat-abcdefghij')
  })
})
