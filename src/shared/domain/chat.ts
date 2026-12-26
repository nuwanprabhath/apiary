import type { ProviderId, SessionId } from './ids'
import type { TranscriptMessage } from './transcript'
import type { BackgroundTask } from '../backgroundTasks'

/** Where a session runs that Apiary did not start. A person can also run an agent by hand in one of Apiary's shell tabs. */
export type SessionPlace = 'VS Code' | 'another terminal' | 'a shell tab in Apiary' | 'another program'
/** What its agent is doing there; `waiting` is a question or permission prompt, null is not known. */
export type ElsewhereStatus = 'idle' | 'busy' | 'waiting' | null
export interface OpenElsewhere { where: SessionPlace; status: ElsewhereStatus }

/**
 * What sending to a driven session did: `sent` reached an idle session; `queued` waits behind the
 * chat's running turn; `typed` was pasted into a terminal mid-turn; `blocked` is held behind the
 * named prompt (a terminal's text is not typed into it); `elsewhere` sent nothing, because the
 * session is open in a program Apiary does not own.
 */
export type SendResult = DeliveredResult | { elsewhere: OpenElsewhere }
export type DeliveredResult = 'sent' | 'queued' | 'typed' | { blocked: string }

/**
 * Chat mode: a session driven the way the VS Code extension drives Claude — `claude` reading and
 * writing JSON lines (`--input-format/--output-format stream-json`) rather than a terminal. Main
 * owns the process (`main/chat/`); the renderer sees one `ChatState` per session and draws it on top
 * of the transcript, which keeps reading the session's own JSONL exactly as before.
 */

/** The permission modes the composer offers, in the extension's order. The CLI accepts more
 *  (`dontAsk`, `bypassPermissions`); those are left to the terminal. */
export const CHAT_PERMISSION_MODES = ['auto', 'manual', 'acceptEdits', 'plan'] as const
export type ChatPermissionMode = (typeof CHAT_PERMISSION_MODES)[number]

export const CHAT_PERMISSION_MODE_LABELS: Record<ChatPermissionMode, string> = {
  auto: 'Auto',
  manual: 'Manual',
  acceptEdits: 'Edit automatically',
  plan: 'Plan',
}

/** A message sent to the chat that Claude has not read yet; `sentAt` is when it was sent (epoch ms). */
export interface QueuedMessage {
  id: string
  text: string
  sentAt: number
  /**
   * Set once its chat has ended. `unsent`: the program never got it, and the next chat on the session sends it.
   * `unsure`: the program got it and nobody knows whether it was read, so only the person sends it again.
   */
  left?: 'unsent' | 'unsure'
}

export function isChatPermissionMode(value: unknown): value is ChatPermissionMode {
  return typeof value === 'string' && (CHAT_PERMISSION_MODES as readonly string[]).includes(value)
}

/** A model by the id its agent knows it by (`opus`, `gpt-6.1-sol`, `vendor/model`). */
export type ChatModel = string

/** What any id that crosses IPC must be; whether an agent takes it is `shared/providers/accepts.ts`. */
const isPlainId = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= max && !value.startsWith('-') && !/\p{Cc}/u.test(value)
export const isModelId = (value: unknown): value is ChatModel => isPlainId(value, 200)

/** Claude's aliases, shown before a chat has run; a running one says its own list (`ChatState.models`). */
export const CHAT_MODELS: readonly ChatModelInfo[] = [
  { value: 'default', displayName: 'Default (recommended)', description: 'Claude Code’s own choice', efforts: [] },
  { value: 'opus', displayName: 'Opus', description: 'For complex work and everyday tasks', efforts: [] },
  { value: 'sonnet', displayName: 'Sonnet', description: 'Most efficient for simpler tasks', efforts: [] },
  { value: 'haiku', displayName: 'Haiku', description: 'Fastest for quick answers', efforts: [] },
]

/** What Claude's model ids and aliases look like, and nothing else: one reaches a command line, and `/model` typed in a terminal. */
export const MODEL_ID = /^[a-zA-Z0-9][\w.\-[\]]{0,79}$/
export const isClaudeModel = (value: unknown): value is ChatModel => typeof value === 'string' && MODEL_ID.test(value)

/** The value of every `--model` Apiary starts a `claude` with. */
export function claudeModelArg(model: string): string {
  if (!MODEL_ID.test(model)) throw new Error(`Invalid model: ${model}`)
  return model
}

/** How hard an agent thinks, by the id its program knows it by. */
export type EffortId = string
export const isEffortId = (value: unknown): value is EffortId => isPlainId(value, 64)
export interface ChatEffort { id: EffortId; label: string }

/** Claude's (`--effort`, `effortLevel`), lowest first. */
export const CLAUDE_EFFORTS: readonly ChatEffort[] = [
  { id: 'low', label: 'Low' }, { id: 'medium', label: 'Medium' }, { id: 'high', label: 'High' },
  { id: 'xhigh', label: 'Extra high' }, { id: 'max', label: 'Max' },
]

/** One not in `known` is called by its own id. */
export const effortLabel = (id: EffortId, known: readonly ChatEffort[]): string => known.find((e) => e.id === id)?.label ?? id

/** A background task's id as claude names it (`b9x2k`, an agent's hex id). */
export function isBackgroundTaskId(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(value)
}

/** One entry of claude's own model list (its `initialize` answer). */
export interface ChatModelInfo {
  value: string
  displayName: string
  description: string
  /** The model this entry runs, when claude says (`default` → `claude-opus-5-5`). */
  resolvedModel?: string
  /** Effort levels it supports, lowest first; empty when it has none (Haiku). */
  efforts: readonly ChatEffort[]
}

/** `unknown`: a kind Apiary has no word for. The person may choose it; nothing else ever does. */
export type PermissionOptionKind = 'allow-once' | 'allow-always' | 'reject-once' | 'reject-always' | 'unknown'
/** One choice of a permission card, as the agent words it. */
export interface PermissionOption { id: string; kind: PermissionOptionKind; label: string }

/** A tool Claude is waiting for permission to use. */
export interface ChatPermissionRequest {
  requestId: string
  toolName: string
  /** What Claude says the call is for (`description` on the request), or ''. */
  description: string
  input: unknown
  /** Claude offered a rule to stop asking (its `permission_suggestions`) — "Always allow" applies it. */
  canAlwaysAllow: boolean
  /** The agent's own choices, shown in place of Apiary's buttons. Left out: Apiary's, and always for a question, whose answer is words. */
  options?: readonly PermissionOption[]
  /** What the choices cover, a line each: how long "always" lasts, what a refusal ends. */
  terms?: readonly string[]
}

/** An answer in Apiary's words, from a button, from Regent or from Slack. */
export type PlainDecision =
  | { behavior: 'allow'; always?: boolean; /** AskUserQuestion: question text to chosen label(s) or typed text. */ answers?: Record<string, string> }
  | { behavior: 'deny'; message?: string }
/** One of the card's own `options`. */
export interface ChosenOption { behavior: 'choose'; optionId: string; message?: string }
export type ChatDecision = PlainDecision | ChosenOption

export const MAX_OPTION_ID = 200

function isAnswers(value: unknown): boolean {
  if (value === undefined) return true
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const entries = Object.entries(value)
  return entries.length <= 4 && entries.every(([k, a]) => k.length <= 2000 && typeof a === 'string' && a.length <= 2000)
}

export function isChatDecision(value: unknown): value is ChatDecision {
  if (value === null || typeof value !== 'object') return false
  const v = value as Record<string, unknown>
  if (v.behavior === 'allow') return (v.always === undefined || typeof v.always === 'boolean') && isAnswers(v.answers)
  if (v.behavior === 'choose' && (typeof v.optionId !== 'string' || v.optionId === '' || v.optionId.length > MAX_OPTION_ID)) return false
  if (v.behavior === 'deny' || v.behavior === 'choose') return v.message === undefined || (typeof v.message === 'string' && v.message.length <= 10_000)
  return false
}

/** One text field of an MCP server's form: the property's name, its label and the value it starts with. */
export interface ChatElicitationField {
  name: string
  title: string
  default: string
}

/**
 * An MCP server asking the person to fill in a form (an MCP `elicitation/create` in form mode,
 * which claude passes on as a `control_request` `elicitation`). Every field is a text field.
 */
export interface ChatElicitation {
  requestId: string
  serverName: string
  message: string
  fields: ChatElicitationField[]
}

/** The person's answer to a form: the values they accepted, or a decline. */
export type ChatElicitationAnswer =
  | { action: 'accept'; content: Record<string, string> }
  | { action: 'decline' }

const MAX_ELICITATION_FIELDS = 50

export function isChatElicitationAnswer(value: unknown): value is ChatElicitationAnswer {
  if (value === null || typeof value !== 'object') return false
  const v = value as Record<string, unknown>
  if (v.action === 'decline') return true
  if (v.action !== 'accept' || v.content === null || typeof v.content !== 'object' || Array.isArray(v.content)) return false
  const entries = Object.entries(v.content)
  return entries.length <= MAX_ELICITATION_FIELDS
    && entries.every(([k, a]) => k.length <= 200 && typeof a === 'string' && a.length <= 10_000)
}

export type ChatStatus = 'starting' | 'idle' | 'busy' | 'exited'
export type ChatStopReason = 'done' | 'interrupted' | 'denied' | 'quota' | 'length' | 'refused' | 'failed'
/** Why a chat stopped, where a window does more than show the words. */
export type ChatErrorCode = 'conversation-gone' | 'program-not-found'
/** How a turn ended. `resetsAtMs`: when a usage limit lifts, where the program says. */
export interface TurnEnd { reason: ChatStopReason; error: string | null; resetsAtMs: number | null }

/** The agent's last try failed and it makes another by itself. `nextAtMs`: when, where it says. */
export interface ChatRetry { nextAtMs: number | null; reason: string }

export interface ChatState {
  sessionId: SessionId
  provider: ProviderId
  /** Rises with every state a `ChatSession` emits; a `ChatPush` delta applies only onto the state it names. */
  seq: number
  status: ChatStatus
  /** The model the session is actually running (claude's `applied` setting), e.g.
   *  `claude-haiku-4-5-20251001` — not whatever the picker last asked for. */
  model: string | null
  /** The effort level in effect, when the model has one. */
  effort: EffortId | null
  /** Every model claude offers, with its effort levels; null until it has said. */
  models: ChatModelInfo[] | null
  permissionMode: string | null
  /**
   * Whole messages streamed this run, oldest first. Each is also written to the session's JSONL;
   * the transcript drops a live one as soon as it has read the same `uuid` from the file.
   */
  live: TranscriptMessage[]
  /** The reply being written right now, before its message is complete. While `thinking`, Claude
   *  is reasoning: `thinkingSince` is when it started, `thinkingTokens` its running estimate. */
  streaming: { text: string; thinking: boolean; thinkingSince: number | null; thinkingTokens: number | null } | null
  /** How long each finished thinking block took, by the uuid of the message that carries it —
   *  only known for thinking seen live; the session file keeps no timing. */
  thoughts: Record<string, { seconds: number; tokens: number | null }>
  /** When the turn in progress started, for the working line's clock; null when idle. */
  turnStartedAt: number | null
  permissions: ChatPermissionRequest[]
  /** Forms MCP servers are waiting on the person to fill in, oldest first. */
  elicitations: ChatElicitation[]
  /** Tokens in Claude's context after the latest reply, and the model's window. */
  contextUsed: number | null
  contextWindow: number | null
  /** Why the process stopped, when it stopped on its own. */
  error: string | null
  /** What `error` is, when it is one of these; null for any other. */
  errorCode: ChatErrorCode | null
  /** Set when Claude moved this chat onto a new session (`/clear`): the id it was before, so a
   *  window showing that session can follow it to `sessionId`. */
  previousSessionId: SessionId | null
  /** The slash commands claude offers (its `initialize` answer); null until it has said. */
  commands: ChatCommand[] | null
  /**
   * Messages sent and not yet read by Claude, oldest first. Sent mid-turn, a message waits until
   * Claude reaches a point it can take it (after the tool call in flight), then joins that same
   * turn — claude replays it then, which is when it leaves this list and enters the conversation.
   */
  queued: QueuedMessage[]
  /** The background tasks claude reports running (`background_tasks_changed`); null until it has. */
  backgroundTasks: BackgroundTask[] | null
  /** How long the latest finished turn took, and when it finished. */
  lastTurn: { durationMs: number; endedAt: number } | null
  /**
   * claude's guess at what you will ask next (`prompt_suggestion`, sent after a turn ends): shown
   * greyed in the empty message box, Tab takes it. Null when there is none, and from the moment a
   * new turn starts.
   */
  promptSuggestion: string | null
  /** Nothing heard since then, with no tool running and no card open; null otherwise. Claude's chat leaves it null. */
  quietSince: number | null
  /** The wait before an agent's next try, during a turn; null otherwise. Claude's chat leaves it null. */
  retry: ChatRetry | null
  /** Why the latest turn stopped. Claude's chat says it only for a usage limit. */
  ended: TurnEnd | null
}

/**
 * What every window hears about a chat, whether or not it shows that session (`chatLifecycle`).
 * `ChatState` goes only to attached windows (`chatAttach`) and changes about every 120 ms while a
 * reply streams; a background tab still has to learn that a chat took over or moved on (`/clear`).
 */
export interface ChatLifecycle {
  sessionId: SessionId
  /** Set when the chat moved onto `sessionId` from another session (`/clear`). */
  previousSessionId: SessionId | null
  /** Whether its `claude` process is still running. */
  running: boolean
}

export interface TerminalBusy {
  /** Claude is working, or waiting on a question, in the terminal. */
  busy: boolean
  /** Background tasks of that claude still running; they end with it. */
  backgroundTasks: number
}

export interface ChatCommand {
  name: string
  description: string
  /** What the command takes, e.g. `<phase> [instructions]`; '' when it takes nothing. */
  argumentHint: string
}

/**
 * What `chatChanged` carries: the whole state, or only the top-level fields that changed since the
 * push before it (`base`), so a streaming reply does not re-send 200 messages 8 times a second.
 * A window applies a delta only onto a snapshot whose `seq` is `base`, else it fetches again.
 */
export type ChatPush =
  | { kind: 'full'; state: ChatState }
  | { kind: 'delta'; sessionId: SessionId; previousSessionId: SessionId | null; base: number; seq: number; changes: Partial<ChatState> }

export function emptyChatState(sessionId: SessionId, provider: ProviderId = 'claude'): ChatState {
  return {
    sessionId,
    provider,
    seq: 0,
    status: 'starting',
    model: null,
    effort: null,
    models: null,
    permissionMode: null,
    live: [],
    streaming: null,
    thoughts: {},
    turnStartedAt: null,
    permissions: [],
    elicitations: [],
    contextUsed: null,
    contextWindow: null,
    error: null,
    errorCode: null,
    previousSessionId: null,
    commands: null,
    queued: [],
    backgroundTasks: null,
    lastTurn: null,
    promptSuggestion: null,
    quietSince: null,
    retry: null,
    ended: null,
  }
}

/**
 * The entry of claude's list that is the running model. claude reports a 1M-context model with a
 * bracketed suffix (`claude-opus-5-5[1m]`) that the list's ids lack, so the suffix is ignored. A
 * named entry wins over `default`, which runs the same model as one of them.
 */
export function runningModelEntry(model: string, models: readonly ChatModelInfo[] | null): ChatModelInfo | undefined {
  const id = model.replace(/\[[^\]]*\]$/, '')
  const matches = (m: ChatModelInfo): boolean => m.resolvedModel === id || m.value === id
  return models?.find((m) => m.value !== 'default' && matches(m)) ?? models?.find((m) => m.value === id)
}

/**
 * The name a model goes by, as the pill shows it: the agent's own `displayName`, else its id. Claude's
 * always comes with its version ("Opus 5.5"): some versions name an alias by family alone ("Opus"),
 * and then the version comes from the model the entry runs (`resolvedModel`), or its description
 * ("Opus 5.5 · Best for…"), or the id itself tidied up (`claude-haiku-4-5-20251001` → "Haiku 4.5").
 */
export function modelLabel(model: string | null, models: readonly ChatModelInfo[] | null): string {
  if (model === null) return 'Default model'
  const named = runningModelEntry(model, models)
  if (named === undefined) return tidyModelId(model)
  if (named.value !== 'default' && /\d/.test(named.displayName)) return named.displayName
  if (named.resolvedModel !== undefined) return tidyModelId(named.resolvedModel)
  const described = /^([A-Za-z]+ \d+(?:\.\d+)*) ·/.exec(named.description)
  return described?.[1] ?? (isClaudeName(model) ? tidyModelId(model) : named.displayName)
}

const isClaudeName = (model: string): boolean => model.startsWith('claude-') || CHAT_MODELS.some((m) => m.value === model)

/** Only Claude's ids are known well enough to be tidied; another agent's is shown as it is. */
function tidyModelId(model: string): string {
  if (!isClaudeName(model)) return model
  const parts = model.replace(/^claude-/, '').replace(/-\d{8}$/, '').replace(/\[.*\]$/, '').split('-')
  const name = parts.filter((p) => !/^\d+$/.test(p))
  const version = parts.filter((p) => /^\d+$/.test(p))
  const title = name.map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ')
  return version.length > 0 ? `${title} ${version.join('.')}` : title
}

/** One earlier exchange of a side question's thread (`/btw`), sent back so a follow-up has it. */
export interface AsideTurn {
  question: string
  answer: string
}

/** Messages Regent sends into a session start with this; the chat draws them as its own. */
const FROM_REGENT_PREFIX = '[From Regent]'
const PASTE_OPEN = '\u001b[200~'

/** The text after the `[From Regent]` prefix, or null when the message is not from Regent. */
export function textFromRegent(text: string): string | null {
  return text.startsWith(FROM_REGENT_PREFIX) ? text.slice(FROM_REGENT_PREFIX.length).trimStart() : null
}

/**
 * A person's text with a leading `[From Regent]` (after whitespace or a bracketed-paste start)
 * turned into `[From Regent?]`, so only Regent's own sends carry the label.
 */
export function neutraliseFromRegent(text: string): string {
  const paste = text.startsWith(PASTE_OPEN) ? PASTE_OPEN : ''
  const rest = text.slice(paste.length)
  const lead = rest.length - rest.trimStart().length
  const at = paste.length + lead
  return text.slice(at, at + FROM_REGENT_PREFIX.length).toLowerCase() === FROM_REGENT_PREFIX.toLowerCase()
    ? `${text.slice(0, at)}[From Regent?]${text.slice(at + FROM_REGENT_PREFIX.length)}`
    : text
}

/** `text` as Regent sends it into a session: the prefix, then the text with any prefix of its own made harmless. */
export function sentByRegent(text: string): string {
  return `${FROM_REGENT_PREFIX} ${neutraliseFromRegent(text)}`
}
