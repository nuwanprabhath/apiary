// Starting a brand-new session in the fake, as main's `TerminalService` does for both surfaces: the
// provider asked for or the default one, refused when it is off; a terminal is only a pending pty,
// a chat has its session id at once.
import { asPtyId, asSessionId } from '@shared/domain/ids'
import { opensNewInChat } from '@shared/settings/providerOptions'
import { notFoundText, providersStateOf, requireEnabled } from './providers'
import type { Env, FakeChats } from './state'

export function newSessions(env: Omit<Env, 'newSession'>, chats: FakeChats): Env['newSession'] {
  const { state, pendingPtys } = env
  let made = 0
  return (cwd, start = {}) => {
    const provider = start.provider ?? providersStateOf(state).defaultProvider
    requireEnabled(state, provider)
    // As main: an agent whose terminal has its session from the start has no tab waiting for a first message.
    const inChat = start.surface === 'chat' || (start.surface === undefined && provider === 'opencode' && opensNewInChat(state.settings, provider))
    if (state.programs[provider].readiness === 'not-found') throw new Error(notFoundText(provider))
    made += 1
    const ptyId = asPtyId(`new:fake-${String(made)}`)
    const label = cwd.split('/').pop() ?? cwd
    if (inChat) {
      const sessionId = asSessionId(`f0000000-0000-4000-8000-${String(made).padStart(12, '0')}`)
      chats.open({ sessionId, title: '', projectPath: cwd, provider, lastActiveAtMs: Date.now() })
      return { ptyId, cwd, label, provider, sessionId }
    }
    pendingPtys.set(ptyId, cwd)
    env.ptyProviders.set(ptyId, provider)
    return { ptyId, cwd, label, provider, sessionId: null }
  }
}
