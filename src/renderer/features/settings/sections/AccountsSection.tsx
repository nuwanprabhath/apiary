import { type JSX, useState } from 'react'
import type { AccountInfo } from '@shared/domain/accounts'
import type { AccountId, ProviderId } from '@shared/domain/ids'
import type { NewSessionInfo } from '@shared/types'
import { errorMessage } from '@shared/errors'
import { PROVIDERS } from '@shared/providers'
import {
  addAccount, removeAccount, renameAccount, startAccountLogin, useAccounts,
} from '../../../state/accountsStore'
import { agentSection } from '../../../state/agentSection'
import { thisComputerName } from '../../../state/settingsStore'
import { ErrorBoundary } from '../../../ui/ErrorBoundary'
import { Modal } from '../../../ui/Modal'
import { SettingGroup, SettingRow } from '../../../ui/SettingRows'
import { focusAskedFor } from '../../../ui/focusUnlessTyping'
import { useProviderInfo } from '../../../state/providersStore'
import { DefaultAccountSelect } from '../controls/DefaultAccountSelect'
import { useOpenEdit } from '../openEdits'
import { SignInStatus, SignInTokenEditor } from './SignInToken'
import { NameText } from '../../../ui/NameText'

const MAX_LABEL = 40

/** The muted line under an account's label: whose login it is, or that it has none yet. */
const detail = (a: AccountInfo, agent: ProviderId): string => {
  const who = a.email ?? 'Not logged in'
  return a.isMain ? `${thisComputerName()}'s ${PROVIDERS[agent].text.label} login · ${who}` : who
}

function RemoveDialog({ label, onCancel, onConfirm }: { label: string; onCancel: () => void; onConfirm: () => void }): JSX.Element {
  return (
    <ErrorBoundary label="This dialog">
      <Modal
        testId="account-remove-dialog"
        titleId="account-remove-title"
        onClose={onCancel}
        // A destructive confirm lands on the safe answer, so a stray Enter removes nothing.
        initialFocusSelector='[data-testid="account-remove-cancel"]'
      >
        <h2 id="account-remove-title">Remove the account &apos;<NameText text={label} />&apos;?</h2>
        <p>Its login is deleted from this Mac. Its conversations stay.</p>
        <div className="modal-actions">
          <button className="btn" data-testid="account-remove-cancel" onClick={onCancel}>Cancel</button>
          <button className="btn danger" data-testid="account-remove-confirm" onClick={onConfirm}>Remove</button>
        </div>
      </Modal>
    </ErrorBoundary>
  )
}

interface Renaming { id: AccountId; label: string }

/** What the dialog's Save does with an open rename or an open "Add account" name. */
const commitRename = (r: Renaming): Promise<void> => renameAccount(r.id, r.label.trim())
const commitAdd = async (name: string): Promise<void> => { await addAccount(name.trim()) }

/** An account's name as an input, saved with Enter or Rename and dropped with Escape or Cancel. */
function RenameLine({ account, label, setLabel, onSave, onCancel }: {
  account: AccountInfo; label: string; setLabel: (label: string) => void; onSave: (label: string) => void; onCancel: () => void
}): JSX.Element {
  const save = (): void => { if (label.trim() !== '') onSave(label.trim()) }
  return (
    <span className="account-add-line account-rename">
      <input
        className="search account-add-input"
        data-testid={`account-rename-input-${account.id}`}
        aria-label={`New name for ${account.label}`}
        value={label}
        maxLength={MAX_LABEL}
        ref={focusAskedFor}
        onChange={(e) => { setLabel(e.target.value) }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') { e.preventDefault(); save() }
          if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onCancel() }
        }}
      />
      <button className="btn primary small" data-testid={`account-rename-save-${account.id}`} disabled={label.trim() === ''} onClick={save}>Rename</button>
      <button className="btn quiet small" onClick={onCancel}>Cancel</button>
    </span>
  )
}

/** "Add account…": a name, then Add starts the new account's login as a tab. */
function AddAccountRow({ section, onLoginStarted }: { section: string; onLoginStarted: (info: NewSessionInfo) => void }): JSX.Element {
  const addEdit = useOpenEdit<string>('account-add', section, commitAdd)
  const adding = addEdit.value !== null
  const name = addEdit.value ?? ''
  const setName = (next: string): void => { addEdit.hold(next, next.trim() !== '') }
  const [addError, setAddError] = useState<string | null>(null)
  const add = async (): Promise<void> => {
    const label = name.trim()
    if (label === '') return
    setAddError(null)
    try {
      const id = await addAccount(label)
      addEdit.drop()
      onLoginStarted(await startAccountLogin(id))
    } catch (e) { setAddError(errorMessage(e)) }
  }
  const cancelAdd = (): void => { addEdit.drop(); setAddError(null) }
  const failure = addError ?? addEdit.error
  return (
    <SettingRow
      label={adding ? <label htmlFor="account-name">Account name</label> : 'Another account'}
      help="Each account keeps its own config folder. Adding one opens its sign-in as a tab."
      control={!adding && <button className="btn" data-testid="account-add" onClick={() => { addEdit.hold('', false) }}>Add account…</button>}
    >
      {adding && (
        <div className="account-add-line" data-testid="account-add-row">
          <input
            id="account-name" className="search account-add-input"
            data-testid="account-name"
            value={name}
            maxLength={MAX_LABEL}
            placeholder="e.g. Work"
            ref={focusAskedFor}
            onChange={(e) => { setName(e.target.value) }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') { e.preventDefault(); void add() }
              if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancelAdd() }
            }}
          />
          <button className="btn primary" data-testid="account-add-confirm" disabled={name.trim() === ''} onClick={() => { void add() }}>Add</button>
          <button className="btn quiet" data-testid="account-add-cancel" onClick={cancelAdd}>Cancel</button>
        </div>
      )}
      {failure !== null && <span className="settings-help remote-pairing-error" role="alert" data-testid="account-add-error">{failure}</span>}
    </SettingRow>
  )
}

function AccountMore({ account, editingToken, onTokenDone, errors }: {
  account: AccountInfo; editingToken: boolean; onTokenDone: () => void; errors: string[]
}): JSX.Element {
  return (
    <>
      {editingToken && <SignInTokenEditor account={account} onDone={onTokenDone} />}
      {errors.filter((e) => e !== '').map((e) => (
        <span key={e} className="settings-help remote-pairing-error" role="alert" data-testid={`account-error-${account.id}`}>{e}</span>
      ))}
    </>
  )
}

/**
 * The accounts of one agent, on its page. Changes here are not part of the dialog's draft: main applies each at once
 * and every window hears `accountsChanged`, so an email appears by itself after a login.
 * `onLoginStarted` opens the login session as a tab, the way "New session" does. An open rename and
 * an open "Add account" name are open edits (`openEdits.ts`): the dialog's Save renames or adds
 * (without starting the login, which would open a tab as the dialog closes), its Cancel asks first.
 */
export function AccountsSection({ agent, onLoginStarted }: { agent: ProviderId; onLoginStarted: (info: NewSessionInfo) => void }): JSX.Element {
  const section = agentSection(agent)
  const { accounts } = useAccounts()
  const can = useProviderInfo(agent).capabilities.accounts
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [removing, setRemoving] = useState<AccountInfo | null>(null)
  const [tokenFor, setTokenFor] = useState<AccountId | null>(null)
  const [now] = useState(Date.now)
  const renameEdit = useOpenEdit<Renaming>('account-rename', section, commitRename)
  const renaming = renameEdit.value?.id ?? null
  const setRenaming = (id: AccountId | null): void => {
    const a = accounts.find((x) => x.id === id)
    if (a === undefined) renameEdit.drop(); else renameEdit.hold({ id: a.id, label: a.label }, false)
  }

  const fail = (key: string, e: unknown): void => { setErrors((prev) => ({ ...prev, [key]: errorMessage(e) })) }
  const clear = (key: string): void => { setErrors((prev) => ({ ...prev, [key]: '' })) }

  const login = async (id: AccountId): Promise<void> => {
    clear(id)
    try { onLoginStarted(await startAccountLogin(id)) } catch (e) { fail(id, e) }
  }
  const remove = async (a: AccountInfo): Promise<void> => {
    setRemoving(null)
    clear(a.id)
    try { await removeAccount(a.id) } catch (e) { fail(a.id, e) }
  }
  const rename = async (id: AccountId, label: string): Promise<void> => {
    setRenaming(null)
    clear(id)
    try { await renameAccount(id, label) } catch (e) { fail(id, e) }
  }

  return (
    <div className="settings-groups" data-testid="accounts-section">
      <SettingGroup title="Accounts" help="Run a session as another account without signing out of this one.">
        {accounts.map((a) => (
          <SettingRow
            key={a.id} testId={`account-${a.id}`}
            label={renaming === a.id
              ? <RenameLine
                  account={a} label={renameEdit.value?.label ?? a.label}
                  setLabel={(label) => { renameEdit.hold({ id: a.id, label }, label.trim() !== '' && label.trim() !== a.label) }}
                  onSave={(label) => { void rename(a.id, label) }} onCancel={() => { setRenaming(null) }} />
              : <span className="account-label">{a.label}</span>}
            help={<>{detail(a, agent)}<SignInStatus account={a} now={now} /></>}
            control={renaming !== a.id && (
              <span className="account-actions">
                {can.signInToken && tokenFor !== a.id && (
                  <button className="btn quiet small" data-testid={`account-token-${a.id}`} onClick={() => { setTokenFor(a.id) }}>
                    {a.signIn === null ? 'Add sign-in token…' : 'Change sign-in token…'}
                  </button>
                )}
                <button className="btn quiet small" data-testid={`account-rename-${a.id}`} onClick={() => { setRenaming(a.id) }}>Rename</button>
                <button className="btn quiet small" data-testid={`account-login-${a.id}`} onClick={() => { void login(a.id) }}>Log in</button>
                {!a.isMain && (
                  <button className="btn quiet small settings-destructive" data-testid={`account-remove-${a.id}`} onClick={() => { setRemoving(a) }}>Remove…</button>
                )}
              </span>
            )}
          >
            <AccountMore
              account={a} editingToken={tokenFor === a.id} onTokenDone={() => { setTokenFor(null) }}
              errors={[errors[a.id] ?? '', renaming === a.id ? renameEdit.error ?? '' : '']}
            />
          </SettingRow>
        ))}
        {can.customConfigDir && <AddAccountRow section={section} onLoginStarted={onLoginStarted} />}
        <SettingRow
          as="label" label="Default account" help="New sessions start in this account. Open sessions keep the account they started in."
          control={<DefaultAccountSelect onError={(error) => { setErrors((prev) => ({ ...prev, default: error ?? '' })) }} />}
        >
          {(errors.default ?? '') !== '' && (
            <span className="settings-help remote-pairing-error" role="alert">{errors.default}</span>
          )}
        </SettingRow>
      </SettingGroup>

      {removing !== null && (
        <RemoveDialog label={removing.label} onCancel={() => { setRemoving(null) }} onConfirm={() => { void remove(removing) }} />
      )}
    </div>
  )
}
