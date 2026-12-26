/** What Codex asks leave for (a command, a change, more access), and what each button answers. Pure. */
import type { ChatElicitation, ChatElicitationAnswer, ChatPermissionRequest, PermissionOption, PlainDecision } from '@shared/domain/chat'
import { isRecord } from '@shared/guards'
import { codexText } from './fields'
import { changesShown, shownCommand } from './items'

/** The result Codex gets, or why this answer cannot be sent. */
export type Reply = { result: unknown } | { problem: string }

/** One button of a card, and what Codex is answered for it. */
export interface Choice extends PermissionOption { result: unknown }

type Shown = Omit<ChatPermissionRequest, 'requestId'>
export type CodexAsk =
  | { kind: 'permission'; request: Shown; choices: readonly Choice[]; onStop: unknown }
  | { kind: 'question'; request: Shown; reply: (decision: PlainDecision) => Reply; onStop: unknown }
  | { kind: 'form'; form: Omit<ChatElicitation, 'requestId'>; reply: (answer: ChatElicitationAnswer) => unknown; onStop: unknown }
  /** Refused at once, with the reason in the chat: nobody can agree to what cannot be shown. */
  | { kind: 'refused'; note: string; result: unknown }

export function permission(request: Pick<Shown, 'toolName' | 'input' | 'description'>, choices: readonly Choice[], onStop: unknown, terms: readonly string[] = []): CodexAsk {
  return {
    kind: 'permission', choices, onStop,
    request: { ...request, canAlwaysAllow: choices.some((c) => c.kind === 'allow-always'), options: choices.map(({ id, kind, label }) => ({ id, kind, label })), terms },
  }
}

type Params = Record<string, unknown>

const DECLINED = { decision: 'decline' }
const STOPPED = { decision: 'cancel' }

/** What an approval may hold (`v2/item.rs`). Anything else could change what a yes means. */
const READ = new Set([
  'kind', 'threadId', 'turnId', 'itemId', 'startedAtMs', 'approvalId', 'environmentId', 'reason', 'command', 'cwd', 'commandActions',
  'networkApprovalContext', 'proposedExecpolicyAmendment', 'availableDecisions', 'grantRoot', 'permissions',
])
const unreadFields = (params: Params): string[] => Object.keys(params).filter((key) => !READ.has(key) && params[key] !== null && params[key] !== false)

/** Codex's reason, and a warning when it sent something that is not shown. */
function described(params: Params, ...more: string[]): string {
  const unread = unreadFields(params)
  const warning = unread.length === 0 ? '' : `Codex also sent something Apiary cannot read (${unread.join(', ')})`
  return [...more, codexText(params.reason), warning].filter((part) => part !== '').join('. ')
}

/** How long "for this session" lasts: Codex forgets it with its process. */
const untilClosed = (what: string): string => `For this session: Codex does not ask about ${what} again until this chat is closed or reloaded.`

const DECISIONS: readonly (Omit<Choice, 'result'>)[] = [
  { id: 'accept', kind: 'allow-once', label: 'Allow once' }, { id: 'acceptForSession', kind: 'allow-always', label: 'Allow for this session' },
  { id: 'decline', kind: 'reject-once', label: 'Deny' },
]
const DENY_AND_STOP: Omit<Choice, 'result'> = { id: 'cancel', kind: 'reject-once', label: 'Deny and stop' }

/** `same`: what Codex stops asking about. `availableDecisions` narrows what may be answered, where it is given. */
function approval(params: Params, shown: { name: string; input: unknown }, same: string, ...more: string[]): CodexAsk {
  const { availableDecisions } = params
  const offered = (id: string): boolean => !Array.isArray(availableDecisions) || availableDecisions.includes(id)
  // What cannot be read is never agreed to for longer than once.
  const usable = DECISIONS.filter(({ id, kind }) => offered(id) && (kind !== 'allow-always' || unreadFields(params).length === 0))
  const choices = (offered('decline') || !offered('cancel') ? usable : [...usable, DENY_AND_STOP]).map((c) => ({ ...c, result: { decision: c.id } }))
  return permission(
    { toolName: shown.name, input: shown.input, description: described(params, ...more) }, choices, STOPPED,
    [...(choices.some((c) => c.kind === 'allow-always') ? [untilClosed(same)] : []), ...(choices.some((c) => c.id === 'cancel') ? ['Denying this ends what Codex is doing now.'] : [])],
  )
}

const refusedApproval = (what: string): CodexAsk => ({ kind: 'refused', note: `Codex asked for ${what} in a way Apiary cannot show, so it was refused.`, result: DECLINED })

export function commandApproval(params: Params): CodexAsk {
  const network = params.networkApprovalContext
  if (network !== undefined && network !== null) {
    // The command is not what is agreed to here, so the host stands alone.
    if (!isRecord(network) || codexText(network.host) === '') return refusedApproval('network access')
    return approval(params, { name: 'Network access', input: { host: network.host, protocol: codexText(network.protocol) } }, `reaching ${codexText(network.host)}`, `Codex wants to reach ${codexText(network.host)}`)
  }
  const command = codexText(params.command)
  const kind = params.kind ?? 'command'
  if (command === '' || (kind !== 'command' && kind !== 'writeStdin')) return refusedApproval('a command')
  const input = { command: shownCommand(command), cwd: codexText(params.cwd) }
  return approval(params, { name: 'Bash', input }, 'this command', ...(kind === 'command' ? [] : ['Input for a command that is already running']))
}

/** `changes` are those of the `fileChange` item it is about: the request itself does not say them. */
export function changeApproval(params: Params, changes: unknown): CodexAsk {
  const shown = changesShown(changes)
  if (shown === null) return refusedApproval('a file change')
  const root = codexText(params.grantRoot)
  return approval(params, shown, root === '' ? 'changes to the same files' : `changes in ${root}`, ...(root === '' ? [] : [`This also allows changes in ${root}`]))
}

const GRANTS = ['network', 'fileSystem'] as const

/** Only what was asked and can be shown is granted, as it was sent. */
export function accessApproval(params: Params): CodexAsk {
  const asked = isRecord(params.permissions) ? params.permissions : {}
  const granted = Object.fromEntries(GRANTS.flatMap((key) => (isRecord(asked[key]) ? [[key, asked[key]]] : [])))
  const unread = Object.keys(asked).filter((key) => !GRANTS.some((g) => g === key) && asked[key] !== null)
  const nothing = { permissions: {} }
  if (Object.keys(granted).length === 0 || unread.length > 0) {
    return { kind: 'refused', note: 'Codex asked for more access in a way Apiary cannot show, so it was refused.', result: nothing }
  }
  const grant = (scope: string): unknown => ({ permissions: granted, scope })
  const choices: Choice[] = [
    { id: 'turn', kind: 'allow-once', label: 'Allow for this answer', result: grant('turn') },
    ...(unreadFields(params).length === 0 ? [{ id: 'session', kind: 'allow-always', label: 'Allow for this session', result: grant('session') } as const] : []),
    { id: 'none', kind: 'reject-once', label: 'Deny', result: nothing },
  ]
  return permission(
    { toolName: 'More access', input: { ...granted, cwd: codexText(params.cwd) }, description: described(params) }, choices, nothing,
    ['For this answer: Codex has the access until it has finished answering.', ...(choices.length > 2 ? ['For this session: it keeps the access until this chat is closed or reloaded.'] : [])],
  )
}
