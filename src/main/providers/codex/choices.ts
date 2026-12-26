/** The mode, model and effort of a chat. Codex takes them with a message, so this is what the next one says. */
import { CHAT_PERMISSION_MODE_LABELS, type ChatModel, type ChatModelInfo, type ChatPermissionMode, type EffortId } from '@shared/domain/chat'
import type { NormalizedChatEvent } from '@shared/domain/chatEvents'
import { PROVIDERS } from '@shared/providers'
import type { EngineState } from '../journal/types'
import type { ChatOptions } from '../types'
import type { OpenedThread, OpenRequest } from './opening'
import { isCodexMode, type CodexMode, type CodexModel } from './settings'
import type { TurnSettings } from './threads'

export class CodexChoices {
  private mode: CodexMode = 'manual'
  private model: string | null = null
  /** Null while it is Codex's own choice. */
  private effort: EffortId | null = null
  /** The one the conversation was opened with. */
  private openedEffort: EffortId | null = null
  private models: readonly CodexModel[] = []

  /** `keep`: what holds when the chat is opened again. */
  constructor(private readonly keep: (patch: Partial<EngineState>) => void) {}

  /** What a conversation is opened with: what was kept of it, else what it was started with. */
  opening(stored: EngineState | null, options: ChatOptions): Omit<OpenRequest, 'cwd'> {
    this.effort = stored?.effort ?? options.effort ?? null
    return { model: stored?.model ?? options.model ?? null, mode: stored?.permissionMode ?? options.permissionMode ?? null }
  }

  opened({ mode, taken }: OpenedThread): void {
    this.mode = mode
    this.model = taken.model
    this.openedEffort = taken.effort
    this.keep({ permissionMode: mode })
  }

  /** The models Codex lists, as a window is told of them. */
  offered(models: readonly CodexModel[]): ChatModelInfo[] {
    this.models = models
    return models.map(({ defaultEffort: _effort, isDefault: _default, ...model }) => model)
  }

  /** What the next turn is told. */
  get turn(): TurnSettings {
    const { mode, model, effort } = this
    return { mode, model, effort }
  }

  get shown(): NormalizedChatEvent {
    return { type: 'options', permissionMode: this.mode, model: this.model, effort: this.effort ?? this.openedEffort }
  }

  /** Each `pick` answers with what was picked, in words. */
  pickMode(mode: ChatPermissionMode): string {
    if (!isCodexMode(mode)) throw new Error(`${PROVIDERS.codex.text.label} has no such permission mode`)
    this.mode = mode
    this.keep({ permissionMode: mode })
    return `“${CHAT_PERMISSION_MODE_LABELS[mode]}”`
  }

  pickModel(model: ChatModel): string {
    this.model = model
    this.keep({ model })
    const entry = this.models.find((m) => m.value === model)
    const effort = this.effort ?? this.openedEffort
    // An effort the new model does not have would fail the turn.
    if (entry !== undefined && entry.defaultEffort !== null && !entry.efforts.some((e) => e.id === effort)) this.pickEffort(entry.defaultEffort)
    return entry?.displayName ?? model
  }

  pickEffort(effort: EffortId): string {
    this.effort = effort
    this.keep({ effort })
    return 'The new effort'
  }
}
