import { type JSX, use } from 'react'
import type { ProviderId, SessionId } from '@shared/domain/ids'
import { canStart, type ProviderInfo, type ProviderReadiness, type StartableReadiness } from '@shared/domain/provider'
import { agentText, PROVIDERS } from '@shared/providers'
import { agentSection } from '../../state/agentSection'
import { requestProviderSwitch, signInHint, switchTargets } from '../../state/providerSwitchStore'
import { useProviders, useSeveralProviders } from '../../state/providersStore'
import { Menu } from '../../ui/Menu'
import { AgentContext } from '../../ui/message/MessageRow'
import { PreviewTag } from '../../ui/PreviewTag'
import { ProviderBadge } from '../../ui/ProviderBadge'
import { useDialogActions } from '../dialogs'
import { usePopover } from './usePopover'

/** Shorter than `NOT_READY_TEXT`: the agent's name stands above it. */
const UNREADY_REASON: Record<Exclude<ProviderReadiness, StartableReadiness>, string> = {
  off: 'Off in Settings',
  'not-found': 'Not found',
  'too-old': 'Too old: update it, then check it in Settings',
  'not-available': 'Not available',
}

const unreadyReason = ({ readiness }: ProviderInfo): string | null => (canStart(readiness) ? null : UNREADY_REASON[readiness])

/**
 * Which agent the chat is with, before the model button, opening the others to carry on in. Absent
 * while there is only one to speak of.
 */
export function AgentChip({ sessionId }: { sessionId: SessionId }): JSX.Element | null {
  const { open, setOpen, root } = usePopover()
  const { provider } = use(AgentContext)
  const state = useProviders()
  const { openSettings } = useDialogActions()
  if (!useSeveralProviders()) return null
  const others = switchTargets(state, provider)
  const [off, ...moreOff] = state.providers.filter((p) => p.readiness === 'off' && p.id !== provider)
  const name = agentText(provider).label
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
          {others.length > 0 && <div className="chat-menu-heading">Continue in</div>}
          {others.map((p) => (
            <AgentOption
              key={p.id}
              provider={p.id}
              reason={unreadyReason(p)}
              hint={signInHint(p) ?? null}
              onPick={() => { setOpen(false); requestProviderSwitch(sessionId, p.id) }}
            />
          ))}
          {off !== undefined && (
            <button
              type="button" role="menuitem" className="chat-menu-option" data-testid="composer-agent-more"
              onClick={() => { setOpen(false); openSettings(moreOff.length > 0 ? 'providers' : agentSection(off.id)) }}
            >
              <span className="chat-menu-option-text">Set up another agent…</span>
            </button>
          )}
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
        <span className="chat-agent-name">{PROVIDERS[provider].text.label}<PreviewTag provider={provider} /></span>
        {under !== null && <span className="chat-menu-option-desc">{under}</span>}
      </span>
    </button>
  )
}
