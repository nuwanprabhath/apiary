/** The model, effort and permission mode chosen for one chat, and which of them its agent last took. */
import { isChatPermissionMode, type ChatPermissionMode } from '@shared/domain/chat'
import type { ProviderId, SessionId } from '@shared/domain/ids'
import { errorMessage } from '@shared/errors'
import { PROVIDERS } from '@shared/providers'
import { log } from '../../log/logger'
import type { EngineState, EngineStates } from '../journal/types'
import type { ChatOptions } from '../types'
import { AcpError } from './acpTypes'

type Setting = keyof ChatOptions

const SETTING_WORDS: Record<Setting, string> = { model: 'model', effort: 'effort', permissionMode: 'permission mode' }

interface AcpChoicesDeps {
  provider: ProviderId
  engine: Pick<EngineStates, 'of' | 'update'>
  /** Empty until a new chat has its session. */
  sessionId: () => SessionId
  tell: (text: string) => void
}

export class AcpChoices {
  private taken: Partial<EngineState> = {}

  constructor(private readonly deps: AcpChoicesDeps, private wanted: ChatOptions) {}

  /** What the chat was asked to start with, and what was chosen since. */
  get options(): ChatOptions { return this.wanted }

  /** The permission mode the person has chosen, whether or not the agent is in it yet. */
  get mode(): ChatPermissionMode {
    const id = this.deps.sessionId()
    const stored = id === '' ? null : this.deps.engine.of(id)?.permissionMode
    const mode = stored ?? this.wanted.permissionMode ?? 'manual'
    return isChatPermissionMode(mode) ? mode : 'manual'
  }

  /** Kept at once, so a chat still starting sends it with the rest. */
  choose(choice: ChatOptions): void {
    this.wanted = { ...this.wanted, ...choice }
    const id = this.deps.sessionId()
    if (id !== '') this.deps.engine.update(id, choice)
  }

  /** The agent took these for `id`. */
  took(id: SessionId, patch: Partial<EngineState>): void {
    this.taken = { ...this.taken, ...patch }
    this.deps.engine.update(id, patch)
  }

  /**
   * The agent did not take a choice made in a running chat. Refused, it gives way to the last one taken: kept,
   * it would be sent again at every start. With no answer it stays, for the next start.
   */
  notTaken(setting: Setting, value: string, error: unknown): void {
    const { provider, engine, sessionId, tell } = this.deps
    log.warn('chat', 'an agent did not take a setting', { provider, setting, error: errorMessage(error) })
    const id = sessionId()
    // Another was chosen since.
    if (!(error instanceof AcpError) || engine.of(id)?.[setting] !== value) return
    const before = this.taken[setting] ?? null
    engine.update(id, { [setting]: before })
    const { [setting]: _, ...others } = this.wanted
    this.wanted = before === null ? others : { ...others, [setting]: before }
    tell(`${PROVIDERS[provider].text.label} did not accept the ${SETTING_WORDS[setting]}, so the chat goes on with the one it had.`)
  }
}
