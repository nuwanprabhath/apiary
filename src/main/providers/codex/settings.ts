/** A chat's permission mode, model and effort, as Codex is told them and as it says it took them. Pure. */
import { effortLabel, isEffortId, type ChatModelInfo, type ChatPermissionMode, type EffortId } from '@shared/domain/chat'
import { isRecord } from '@shared/guards'
import { CODEX_EFFORTS } from '@shared/providers/codex'
import { codexRecords, codexText } from './fields'
import { CODEX_RPC, CodexError } from './rpc'

/** Plan is not here: Codex has it only behind its experimental interface, and a read-only sandbox is not planning. */
export const CODEX_MODES = ['manual', 'acceptEdits', 'auto'] as const satisfies readonly ChatPermissionMode[]
export type CodexMode = (typeof CODEX_MODES)[number]
export const isCodexMode = (mode: unknown): mode is CodexMode => CODEX_MODES.some((m) => m === mode)

/** `approvalsReviewer` is said every time: left out, Codex reviews its own requests and the person is never asked. */
export interface CodexPolicy { approvalPolicy: 'untrusted' | 'on-request'; approvalsReviewer: 'user' | 'auto_review' }
const POLICIES: Record<CodexMode, CodexPolicy> = {
  manual: { approvalPolicy: 'untrusted', approvalsReviewer: 'user' },
  acceptEdits: { approvalPolicy: 'on-request', approvalsReviewer: 'user' },
  auto: { approvalPolicy: 'on-request', approvalsReviewer: 'auto_review' },
}
export const policyOf = (mode: CodexMode): CodexPolicy => ({ ...POLICIES[mode] })

/** The mode Codex really runs in; null for one that is none of Apiary's, which may allow more than any of them. */
function modeTaken({ approvalPolicy, approvalsReviewer, sandbox }: Record<string, unknown>): CodexMode | null {
  const held = isRecord(sandbox) ? sandbox.type : null
  if (held !== 'workspaceWrite' && held !== 'readOnly') return null
  if (approvalPolicy !== 'untrusted' && approvalPolicy !== 'on-request') return null
  if (approvalsReviewer === 'auto_review') return 'auto'
  if (approvalsReviewer !== 'user') return null
  // With nothing writable, every change asks.
  return approvalPolicy === 'untrusted' || held === 'readOnly' ? 'manual' : 'acceptEdits'
}

export interface TakenSettings {
  model: string | null
  /** As Codex names it; Apiary may have no label for it. */
  effort: EffortId | null
  mode: CodexMode | null
}

/** The answer to `thread/start` and `thread/resume`. A managed policy can override what was asked, so this is what is shown. */
export function settingsTaken(answer: unknown): TakenSettings {
  if (!isRecord(answer)) return { model: null, effort: null, mode: null }
  return { model: codexText(answer.model) || null, effort: codexText(answer.reasoningEffort) || null, mode: modeTaken(answer) }
}

/** Whether Codex gave more freedom than was asked for, or a kind Apiary cannot name: such a chat does not start. */
export const tookMore = (asked: CodexMode, taken: CodexMode | null): boolean =>
  taken === null || CODEX_MODES.indexOf(taken) > CODEX_MODES.indexOf(asked)

/** Manual rests on a policy Codex is retiring. Once it is refused, the mode is hidden: no other stands in for it. */
export const refusesManual = (mode: CodexMode, error: unknown): boolean =>
  mode === 'manual' && error instanceof CodexError
  && (error.code === CODEX_RPC.invalidParams || error.code === CODEX_RPC.invalidRequest) && /untrusted|approval.?policy/i.test(error.message)

export interface CodexModel extends ChatModelInfo {
  defaultEffort: EffortId | null
  isDefault: boolean
}

/** One entry of `model/list`; none for a hidden one, or one without the name it is chosen by. */
export function readModel(entry: Record<string, unknown>): CodexModel[] {
  const value = codexText(entry.model)
  if (value === '' || entry.hidden === true) return []
  const efforts = codexRecords(entry.supportedReasoningEfforts).map((e) => e.reasoningEffort).filter(isEffortId)
    .map((id) => ({ id, label: effortLabel(id, CODEX_EFFORTS) }))
  return [{
    value, displayName: codexText(entry.displayName) || value, description: codexText(entry.description), efforts,
    defaultEffort: codexText(entry.defaultReasoningEffort) || null, isDefault: entry.isDefault === true,
  }]
}
