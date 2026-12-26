import { isProviderId, type ProviderId, type SessionId } from '../../domain/ids'
import { isProviderSwitch, type HandoverDraft, type HandoverNote, type ProviderSwitch, type ProvidersState, type SwitchResult } from '../../domain/provider'
import { sessionIdArg } from '../argGuards'
import { event, invoke } from '../define'
import { tuple } from '../guards'

export const PROVIDERS_IPC = {
  providersState: invoke<[], ProvidersState>('apiary:providers-state', tuple()),
  /** Looks for the program again; what Settings shows after a path is typed. */
  providersProbe: invoke<[provider: ProviderId], ProvidersState>('apiary:providers-probe', tuple(isProviderId)),
  providersChanged: event<[state: ProvidersState]>('apiary:providers-changed'),
  /** A draft made on this machine from the session's last messages. No model is asked. */
  sessionHandover: invoke<[sessionId: SessionId], HandoverDraft>('apiary:session-handover', tuple(sessionIdArg)),
  /** The old provider's own note. A failure is an answer, not an error: the draft stays. */
  sessionHandoverNote: invoke<[sessionId: SessionId], HandoverNote>('apiary:session-handover-note', tuple(sessionIdArg)),
  /** The popup closed or was confirmed: stop writing. */
  sessionHandoverCancel: invoke<[sessionId: SessionId], void>('apiary:session-handover-cancel', tuple(sessionIdArg)),
  /** Starts the linked session; the old one is left as it is. A second call for it while one runs is refused. */
  sessionSwitchProvider: invoke<[sessionId: SessionId, to: ProviderSwitch], SwitchResult>(
    'apiary:session-switch-provider', tuple(sessionIdArg, isProviderSwitch),
  ),
} as const
