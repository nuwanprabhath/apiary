import { describe, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { renderApp } from '../renderApp'
import { nextFrames, until } from '../helpers'
import type { FakeApiary } from '../fakeApiary'
import { MAIN_ACCOUNT_ID, signInInfo, type AccountInfo } from '@shared/domain/accounts'
import { asAccountId } from '@shared/domain/ids'
import { reviewUi, type UiWidth } from './review'
import { must } from '../must'

const MAIN: AccountInfo = { id: MAIN_ACCOUNT_ID, label: 'Main', email: 'me@example.com', isMain: true, signIn: null }
const added = (id: string, label: string, email: string | null): AccountInfo => ({ id: asAccountId(id), label, email, isMain: false, signIn: null })

/** Settings → Claude → Accounts with `accounts` already in main's list. */
async function openAccounts(accounts: AccountInfo[], arrange: (fake: FakeApiary) => void = () => undefined): Promise<FakeApiary> {
  const { fake } = await renderApp()
  fake.state.accounts = { accounts, defaultId: MAIN_ACCOUNT_ID }
  arrange(fake)
  fake.emit('accountsChanged', fake.state.accounts)
  fake.emit('openSettingsDialog')
  await until(() => document.querySelector('[data-testid="settings-dialog"]') !== null)
  await userEvent.click(page.getByTestId('settings-nav-provider-claude'))
  await until(() => document.querySelector(`[data-testid="account-${must(accounts[accounts.length - 1]).id}"]`) !== null)
  return fake
}

const WIDTHS: UiWidth[] = [620, 1000]
/** They are at the end of a page longer than the dialog. */
const inView = {
  open: async (): Promise<void> => {
    document.querySelector('[data-testid="accounts-section"]')?.scrollIntoView({ block: 'start' })
    await nextFrames(2)
  },
}

describe('UI: Settings → Claude → Accounts', () => {
  it('accounts: only main, logged in', async () => {
    await openAccounts([MAIN])
    await reviewUi('accounts only main', { widths: WIDTHS, ...inView })
  })

  it('accounts: three accounts, one not logged in', async () => {
    await openAccounts([MAIN, added('work', 'Work', 'work@example.com'), added('side', 'Side project', null)])
    await reviewUi('accounts three', { widths: WIDTHS, ...inView })
  })

  it('accounts: the add row open with a long name', async () => {
    await openAccounts([MAIN])
    await userEvent.click(page.getByTestId('account-add'))
    await userEvent.fill(page.getByTestId('account-name'), 'A very long account name for the work')
    await reviewUi('accounts add row', { widths: WIDTHS, ...inView })
  })

  it('accounts: renaming main', async () => {
    await openAccounts([MAIN, added('work', 'Work', 'work@example.com')])
    await userEvent.click(page.getByTestId('account-rename-main'))
    await userEvent.fill(page.getByTestId('account-rename-input-main'), 'Personal account on this Mac')
    await reviewUi('accounts rename row', { widths: WIDTHS, ...inView })
  })

  it('accounts: the sign-in token editor open on an account that has one, with a refusal', async () => {
    await openAccounts([{ ...MAIN, signIn: signInInfo(Date.now()) }, added('work', 'Work', 'work@example.com')])
    await userEvent.click(page.getByTestId('account-token-main'))
    await userEvent.fill(page.getByTestId('account-token-input-main'), 'not-a-token')
    await userEvent.click(page.getByTestId('account-token-save-main'))
    await until(() => document.querySelector('[data-testid="account-token-error-main"]') !== null)
    await reviewUi('accounts sign-in token editor', { widths: WIDTHS, ...inView })
  })

  it('accounts: one token in its last days, one well within its year', async () => {
    await openAccounts([
      { ...MAIN, signIn: signInInfo(Date.now() - 362 * 24 * 60 * 60 * 1000) },
      { ...added('work', 'Work', 'work@example.com'), signIn: signInInfo(Date.now()) },
    ])
    await reviewUi('accounts sign-in expiry', { widths: WIDTHS, ...inView })
  })

  it('accounts: a refused remove', async () => {
    const fake = await openAccounts([MAIN, added('work', 'Work', 'work@example.com')])
    fake.override('accountsRemove', async () => { throw new Error('Close the sessions using Work first') })
    await userEvent.click(page.getByTestId('account-remove-work'))
    await userEvent.click(page.getByTestId('account-remove-confirm'))
    await until(() => document.querySelector('[data-testid="account-error-work"]') !== null)
    await reviewUi('accounts refused remove', { widths: WIDTHS, ...inView })
  })
})
