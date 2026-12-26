import { type JSX, use } from 'react'
import type { ProviderId, SessionId } from '@shared/domain/ids'
import { canStart, PROVIDER_TEXT, type ProviderInfo, type ProviderReadiness } from '@shared/domain/provider'
import { requestProviderSwitch, signInHint } from '../../state/providerSwitchStore'
import { useProviders, useSeveralProviders } from '../../state/providersStore'
import { Menu } from '../../ui/Menu'
import { AgentContext } from '../../ui/message/MessageRow'
import { ProviderBadge } from '../../ui/ProviderBadge'
import { usePopover } from './usePopover'

const UNREADY_REASON: Record<Exclude<ProviderReadiness, 'ready' | 'signed-out'>, string> = {
  off: 'Off in Settings',
  'not-found': 'Not found',
  'not-available': 'Not available',
}

function unreadyReason({ readiness, enabled }: ProviderInfo): string | null {
  if (!canStart(readiness)) return UNREADY_REASON[readiness]
  return enabled ? null : UNREADY_REASON.off
}

/**
 * Which agent the chat is with, before the model button, opening the others to carry on in. Absent
 * while there is only one to speak of.
 */
export function AgentChip({ sessionId }: { sessionId: SessionId }): JSX.Element | null {
  const { open, setOpen, root } = usePopover()
  const { provider } = use(AgentContext)
  const { providers } = useProviders()
  if (!useSeveralProviders()) return null
  const others = providers.filter((p) => p.id !== provider && p.capabilities.chat !== null)
  const name = PROVIDER_TEXT[provider].label
  return (
    <div className="chat-mode chat-agent" ref={root}>
      <button
        type="button"
        className="chat-mode-button"
        data-testid="composer-agent"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Agent: ${name}`}
        title={`${name}: continue in another agent`}
        onClick={() => { setOpen(!open) }}
      >
        {/* Not a span: a narrow pane hides the button's spans, and the badge stays. */}
        <data className="chat-agent-button-badge" value={provider}><ProviderBadge provider={provider} /></data>
        <span>{name}</span>
      </button>
      {open && (
        <Menu className="chat-menu chat-agent-menu" testId="composer-agent-menu">
          <div className="chat-menu-heading">Continue in</div>
          {others.map((p) => (
            <AgentOption
              key={p.id}
              provider={p.id}
              reason={unreadyReason(p)}
              hint={signInHint(p) ?? null}
              onPick={() => { setOpen(false); requestProviderSwitch(sessionId, p.id) }}
            />
          ))}
        </Menu>
      )}
    </div>
  )
}

function AgentOption(
  { provider, reason, hint, onPick }: { provider: ProviderId; reason: string | null; hint: string | null; onPick: () => void },
): JSX.Element {
  const under = reason ?? hint
  return (
    <button
      type="button"
      role="menuitem"
      className="chat-menu-option"
      data-testid={`composer-agent-${provider}`}
      disabled={reason !== null}
      onClick={onPick}
    >
      <span className="chat-menu-icon"><ProviderBadge provider={provider} /></span>
      <span className="chat-menu-option-text">
        <span>{PROVIDER_TEXT[provider].label}</span>
        {under !== null && <span className="chat-menu-option-desc">{under}</span>}
      </span>
    </button>
  )
}
