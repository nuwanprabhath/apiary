/** Opens a conversation in a mode Codex really took: none starts in more freedom than was asked for. */
import { CHAT_PERMISSION_MODE_LABELS } from '@shared/domain/chat'
import type { ProviderCapabilities } from '@shared/domain/provider'
import { conversationGoneText, PROVIDERS } from '@shared/providers'
import { ChatStopError } from '../program/chatStop'
import type { CodexClient } from './client'
import { isCodexMode, refusesManual, settingsTaken, tookMore, type CodexMode, type TakenSettings } from './settings'
import { isThreadGone, isThreadHeldElsewhere, openThread, resumeThread, threadIdOf } from './threads'

export interface OpenRequest {
  cwd: string
  model: string | null
  /** Null when nobody chose one: it is then the one that asks most. */
  mode: string | null
}

export interface OpenedThread {
  id: string
  mode: CodexMode
  taken: TakenSettings
  /** Something about the start the person should read. */
  note: string | null
}

const { label } = PROVIDERS.codex.text
const modeNamed = (mode: CodexMode): string => `“${CHAT_PERMISSION_MODE_LABELS[mode]}”`
const NO_MANUAL = `${label} no longer has ${modeNamed('manual')}`

/** What Codex can do once it refuses Manual. */
export function withoutManual(): ProviderCapabilities {
  const { capabilities } = PROVIDERS.codex
  const { chat } = capabilities
  return { ...capabilities, chat: chat === null ? null : { ...chat, permissionModes: chat.permissionModes.filter((m) => m !== 'manual') } }
}

/** The answer to a start or a resume; throws when Codex would act more freely than `asked`. */
function openedAs(answer: unknown, asked: CodexMode, note: string | null = null): OpenedThread {
  const taken = settingsTaken(answer)
  if (taken.mode === null || tookMore(asked, taken.mode)) {
    const runs = taken.mode === null ? 'in a way Apiary has no name for' : `in ${modeNamed(taken.mode)}`
    throw new Error(`${label} would have run ${runs} instead of ${modeNamed(asked)}, so the chat was stopped before anything ran.`)
  }
  return { id: threadIdOf(answer), mode: taken.mode, taken, note }
}

const refusedManual = (cause: unknown): Error =>
  new Error(`${NO_MANUAL}, so the chat was stopped before anything ran. Start a new chat to work in another mode.`, { cause })

/** `manualRefused` hears that Manual is gone, so that it is offered no more. */
export async function openNew(client: CodexClient, { cwd, model, mode: chosen }: OpenRequest, manualRefused: () => void): Promise<OpenedThread> {
  const mode = isCodexMode(chosen) ? chosen : 'manual'
  try {
    return openedAs(await openThread(client, { cwd, model, mode }), mode)
  } catch (e) {
    if (!refusesManual(mode, e)) throw e
    manualRefused()
    if (chosen !== null) throw refusedManual(e)
    const note = `${NO_MANUAL}, so this chat runs in ${modeNamed('acceptEdits')}: it changes files in this folder and runs commands there without asking, and asks for anything beyond.`
    return openedAs(await openThread(client, { cwd, model, mode: 'acceptEdits' }), 'acceptEdits', note)
  }
}

export async function openKept(client: CodexClient, threadId: string, { cwd, model, mode: chosen }: OpenRequest, manualRefused: () => void): Promise<OpenedThread> {
  const mode = isCodexMode(chosen) ? chosen : 'manual'
  try {
    return openedAs(await resumeThread(client, threadId, { cwd, model, mode }), mode)
  } catch (e) {
    if (refusesManual(mode, e)) { manualRefused(); throw refusedManual(e) }
    if (isThreadGone(e)) throw new ChatStopError('conversation-gone', conversationGoneText('codex'), { cause: e })
    if (isThreadHeldElsewhere(e)) throw new Error(`This conversation is open in another ${label}. Close it there, then open it here again.`, { cause: e })
    throw e
  }
}
