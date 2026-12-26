import { describe, it, expect } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { signInInfo } from '@shared/domain/accounts'
import { renderApp } from './renderApp'
import { until } from './helpers'
import { must } from './must'
import type { FakeApiary } from './fakeApiary'

const TOKEN = 'sk-ant-oat01-componentcomponentcomponent_-0123'
const DAY = 24 * 60 * 60 * 1000

/** Settings → Claude → Accounts, with main's sign-in set as `setAt` says (null: none). */
async function openSignIns(setAt: number | null = null): Promise<FakeApiary> {
  const { fake } = await renderApp({}, (f) => {
    const main = must(f.state.accounts.accounts[0])
    f.state.accounts = { ...f.state.accounts, accounts: [{ ...main, signIn: setAt === null ? null : signInInfo(setAt) }] }
  })
  fake.emit('openSettingsDialog')
  await until(() => document.querySelector('[data-testid="settings-dialog"]') !== null)
  await userEvent.click(page.getByTestId('settings-nav-provider-claude'))
  await until(() => document.querySelector('[data-testid="account-main"]') !== null)
  return fake
}
const el = (id: string): HTMLElement | null => document.querySelector(`[data-testid="${id}"]`)

describe('Settings → Claude → Accounts: sign-in token', () => {
  it('a pasted token is saved for the account, hidden as it is typed, and the row then says until when', async () => {
    const fake = await openSignIns()
    await userEvent.click(page.getByTestId('account-token-main'))
    expect(el('account-token-input-main')?.getAttribute('type')).toBe('password')
    expect(document.activeElement).toBe(el('account-token-input-main'))
    await userEvent.fill(page.getByTestId('account-token-input-main'), `  ${TOKEN}  `)
    await userEvent.click(page.getByTestId('account-token-save-main'))
    await until(() => el('account-token-editor-main') === null)
    expect(fake.callsTo('accountsSetSignIn')).toEqual([['main', TOKEN]])
    expect(el('account-sign-in-main')?.textContent).toMatch(/^Signs in with a token until \d{1,2} \w{3} \d{4}$/)
    expect(document.body.textContent).not.toContain(TOKEN)
  })

  it('text that is not a setup-token token is refused in place, and nothing is sent', async () => {
    const fake = await openSignIns()
    await userEvent.click(page.getByTestId('account-token-main'))
    await userEvent.fill(page.getByTestId('account-token-input-main'), 'sk-ant-api03-an-api-key')
    await userEvent.keyboard('{Enter}')
    await until(() => el('account-token-error-main') !== null)
    expect(el('account-token-error-main')?.textContent).toContain('claude setup-token')
    expect(fake.callsTo('accountsSetSignIn')).toEqual([])
  })

  it('Remove token takes the stored one away, and is offered only when there is one', async () => {
    const fake = await openSignIns(Date.now())
    await userEvent.click(page.getByTestId('account-token-main'))
    await userEvent.click(page.getByTestId('account-token-remove-main'))
    await until(() => el('account-sign-in-main') === null)
    expect(fake.callsTo('accountsSetSignIn')).toEqual([['main', null]])
    await userEvent.click(page.getByTestId('account-token-main'))
    expect(el('account-token-remove-main')).toBeNull()
  })

  it('in its last two weeks the row warns how many days are left and how to make a new one', async () => {
    await openSignIns(Date.now() - 360 * DAY)
    const warning = must(el('account-sign-in-main'))
    expect(warning.textContent).toBe('The sign-in token stops working in 5 days. Run claude setup-token and paste the new one.')
    expect(warning.classList.contains('account-sign-in-warning')).toBe(true)
  })
})
