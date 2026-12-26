import type { JSX } from 'react'
import { hasSeveralAccounts, useAccounts, useSessionAccount } from '../../state/accountsStore'
import { pickAccount, sessionOfTabKey } from '../../state/sessionBusy'
import { ContextMenu } from '../../ui/ContextMenu'
import { previewTag } from '../../ui/PreviewTag'
import type { ContextMenuItem } from '../../ui/contextMenuItem'
import { useNotifications } from '../../ui/notifications'
import { reloadSession } from '../../state/sessions'
import { useDialogActions } from '../dialogs'
import { useWorkspaceSelector } from '../workspace'
import { scheduleMenuItem } from '../../state/scheduleStore'
import { requestTitleEdit } from '../../state/titleEdit'
import type { ProviderId } from '@shared/domain/ids'
import { canStart, type ProviderInfo } from '@shared/domain/provider'
import { agentText, canFork, PROVIDERS } from '@shared/providers'
import { useCapabilities, useOffAgent, useProviders } from '../../state/providersStore'
import { notReadyReason, requestProviderSwitch, signInHint, switchTargets } from '../../state/providerSwitchStore'
import { switchOnItems } from '../../state/switchOnAgent'
import { tabProvider } from './paneTypes'

interface Props {
  /** The tab the menu was opened on and where; null: closed. */
  menu: { key: string; x: number; y: number } | null
  /** Whether a tab has no session id yet (so it cannot be forked or detached). */
  isPending: (key: string) => boolean
  pinnedKeys: Set<string>
  onClose: (key: string) => void
  onTogglePin: (key: string) => void
  onFork: (key: string) => void
  onDetach: (key: string, at: { x: number; y: number }) => void
  /** Opens the layout picker for the tab, at a point. */
  onArrange: (key: string, at: { x: number; y: number }) => void
  /** Brings the tab to the front, so its title is the one in the header. */
  onActivate: (key: string) => void
  onDismiss: () => void
}

/** A line for each agent the session can go on in, or one that opens on them when they are many. */
function continueItems(targets: readonly ProviderInfo[], onPick: (to: ProviderId) => void): ContextMenuItem[] {
  const beside = targets.length > 2
  const items = targets.map((p, i): ContextMenuItem => {
    const name = `${PROVIDERS[p.id].text.label}…`
    return {
      id: `switch-${p.id}`,
      label: beside ? name : `Continue in ${name}`,
      tag: previewTag(p.id),
      separator: !beside && i === 0,
      detail: signInHint(p),
      disabled: !canStart(p.readiness),
      disabledReason: notReadyReason(p),
      run: () => { onPick(p.id) },
    }
  })
  return beside ? [{ id: 'switch', label: 'Continue in', separator: true, submenu: items }] : items
}

/** The right-click menu of a session tab. */
export function TabContextMenu(
  { menu, isPending, pinnedKeys, onClose, onTogglePin, onFork, onDetach, onArrange, onActivate, onDismiss }: Props,
): JSX.Element {
  const accounts = useAccounts()
  // Which `new:` pty a tab's session started on (`ptyOverrides`), for Reload.
  const ptyOverrides = useWorkspaceSelector((s) => s.ptyOverrides)
  const { notify, notifyError } = useNotifications()
  // A session tab's key is its session id; a new session has none yet, so it has nothing to switch.
  const sessionId = menu === null || isPending(menu.key) ? null : sessionOfTabKey(menu.key)
  const currentId = useSessionAccount(sessionId)
  const provider = useWorkspaceSelector((s) => (menu === null ? 'claude' : tabProvider(s, menu.key)))
  const { label } = agentText(provider)
  const can = useCapabilities(provider)
  const off = useOffAgent(provider)
  const { openSettings } = useDialogActions()
  const targets = switchTargets(useProviders(), provider)
  const switchItems = sessionId === null ? [] : continueItems(targets, (to) => { requestProviderSwitch(sessionId, to) })
  const accountItem: ContextMenuItem[] = sessionId === null || off !== null || !can.accounts.customConfigDir || !hasSeveralAccounts(accounts) ? [] : [{
    id: 'account',
    label: 'Account',
    submenu: accounts.accounts.map((a) => ({
      id: `account-${a.id}`,
      label: a.label,
      checked: a.id === currentId,
      run: () => { if (a.id !== currentId) pickAccount(sessionId, a.id) },
    })),
  }]
  return (
    <ContextMenu
      testId="tab-menu"
      position={menu === null ? null : { x: menu.x, y: menu.y }}
      onClose={onDismiss}
      items={menu === null ? [] : [
        {
          id: 'rename',
          label: 'Rename…',
          run: () => { onActivate(menu.key); requestTitleEdit(menu.key) },
        },
        ...switchOnItems(off, openSettings),
        ...(off !== null || !canFork(can) ? [] : [{
          id: 'fork',
          label: 'Fork session',
          // A session that has not written its JSONL yet has no id to fork from — Claude mints
          // that when it first saves, and `--resume` needs one.
          disabled: isPending(menu.key),
          disabledReason: 'Available once the session has started — send it a message first',
          run: () => onFork(menu.key),
        }]),
        ...(off !== null || provider === 'unknown' ? [] : [{
          id: 'reload',
          label: 'Reload session',
          // Claude reads its settings and MCP servers when it starts: a server added since is
          // reached only by starting it again, on the same conversation.
          disabled: sessionId === null,
          disabledReason: 'Available once the session has started — send it a message first',
          run: () => {
            if (sessionId === null) return
            const ptyId = ptyOverrides.get(menu.key) ?? null
            reloadSession(sessionId, ptyId).then((what) => {
              notify({
                kind: what === 'none' ? 'info' : 'success',
                message: what === 'none'
                  ? `${label} is not running for this session. It loads your MCP servers and settings when it next starts.`
                  : `Session reloaded: ${label} started again on the same conversation, with your current MCP servers and settings.`,
              })
            }, (e: unknown) => { notifyError(e, 'Could not reload this session') })
          },
        }]),
        ...accountItem,
        ...switchItems,
        ...(off !== null || can.sessions.schedule === 'never' ? [] : [scheduleMenuItem(sessionId)]),
        {
          id: 'detach',
          label: 'Move into New Window',
          // Same reason as forking: the new window opens a *session*, and a tab that has not
          // written its JSONL yet has no session id to open — detaching one would leave an
          // empty window and take the tab out of this one on the way.
          disabled: isPending(menu.key),
          disabledReason: 'Available once the session has started — send it a message first',
          run: () => onDetach(menu.key, { x: menu.x, y: menu.y }),
        },
        {
          id: 'arrange',
          label: 'Arrange…',
          run: () => { onArrange(menu.key, { x: menu.x, y: menu.y }) },
        },
        {
          id: 'pin',
          separator: true,
          label: pinnedKeys.has(menu.key) ? 'Unpin from sidebar' : 'Pin to sidebar',
          run: () => onTogglePin(menu.key),
        },
        { id: 'close', label: 'Close', separator: true, run: () => onClose(menu.key) },
      ]}
    />
  )
}
