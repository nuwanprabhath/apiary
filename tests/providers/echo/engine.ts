/** One chat with `echo`: its lines to chat events, and the chat's actions to its verbs. */
import { ECHO } from '../../fixtures/echoProvider'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { createInterface } from 'node:readline'
import { ASK_USER_QUESTION } from '@shared/askQuestion'
import { foldChatEvent } from '@shared/chatFold'
import { conversationGoneText } from '@shared/providers'
import { emptyChatState, type ChatDecision, type ChatErrorCode, type ChatState, type PermissionOption, type PlainDecision, type TurnEnd } from '@shared/domain/chat'
import type { NormalizedChatEvent } from '@shared/domain/chatEvents'
import { asSessionId, type SessionId } from '@shared/domain/ids'
import type { TranscriptBlock, TranscriptMessage } from '@shared/domain/transcript'
import { isRecord } from '@shared/guards'
import { plainAnswer } from '@shared/permissionOptions'
import { spawnLoginShell, type PipedLoginShell } from '../../../src/main/exec/spawnLoginShell'
import type { ChatEngine, ChatSink, ProviderContext } from '../../../src/main/providers/types'
import type { ToolCall } from '../../conformance/kit'

/** What a card of it offers, in its own words. */
const CHOICES: readonly PermissionOption[] = [
  { id: 'go', kind: 'allow-once', label: 'Go on' }, { id: 'free', kind: 'allow-always', label: 'Do as you like' }, { id: 'no', kind: 'reject-once', label: 'Better not' },
]
const MEANS: Partial<Record<string, string>> = { go: 'allow', free: 'always', no: 'deny' }
const NOT_FOUND = 'Echo was not found'

/** All it may see of the environment it is started from. */
const OWN = /^(PATH|HOME|SHELL|TERM|TMPDIR|USER|LANG|PWD|SHLVL|_|ECHO_.*)$/
/** Starts `echo` with no variable of any other program. */
export const launchEcho = (bin: string, flags: string[], cwd: string): PipedLoginShell =>
  spawnLoginShell({ command: { bin, flags }, cwd, detached: true, settleOn: 'close', envRules: null }, (file, args, options) =>
    spawn(file, args, { ...options, env: Object.fromEntries(Object.entries(options.env ?? {}).filter(([name]) => OWN.test(name))) }))

const TOOL_NAMES: Record<ToolCall['does'], string> = { run: 'Bash', edit: 'Edit', read: 'Read' }

const inputOf = ({ does, subject }: ToolCall): unknown => (does === 'run' ? { command: subject } : { file_path: subject })
const callOf = (v: unknown): ToolCall => (isRecord(v) ? v as unknown as ToolCall : { does: 'run', subject: '' })

export interface EchoTurn { you: string; agent: string }

/** What it keeps of a conversation, as messages. */
export const messagesOf = (turns: readonly EchoTurn[]): TranscriptMessage[] => turns.flatMap(({ you, agent }) =>
  ([['user', you], ['assistant', agent]] as const).map(([role, text]) => ({ uuid: randomUUID(), role, timestampMs: null, isSidechain: false, blocks: [{ type: 'text' as const, text }] })))

export interface EchoAt {
  sessionId: SessionId | null
  nativeId: string | null
  cwd: string
  named: (nativeId: string) => SessionId
  /** Its conversations may also be used in a terminal, so opening one reads what was said there. */
  readsBack: boolean
}

type Card = { kind: 'permission' } | { kind: 'question'; text: string }

const questionAnswer = (question: string, answer: PlainDecision): string => (answer.behavior === 'allow' ? answer.answers?.[question] ?? '' : '')

/** A plain answer comes as the one choice it stands for, but for a refusal, which always goes through. */
function choiceIn(answer: ChatDecision): string {
  if (answer.behavior === 'deny') return 'deny'
  const given = answer.behavior === 'choose' ? MEANS[answer.optionId] : undefined
  if (given === undefined) throw new Error('That choice was not offered.')
  return given
}

export class EchoEngine implements ChatEngine {
  sessionId: SessionId
  readonly pid = null
  private state: ChatState
  private shell: PipedLoginShell | null = null
  private stopped = false
  private text = ''
  private thought = ''
  /** Something was dropped, and nothing has been shown, in this turn. */
  private unread = false
  private shown = false
  private readonly cards = new Map<string, Card>()
  private opened: { resolve: (opened: { id: string; turns: EchoTurn[] }) => void; reject: (e: Error) => void } | null = null
  private written: Promise<unknown> = Promise.resolve()

  constructor(private readonly context: ProviderContext, private readonly at: EchoAt, private readonly sink: ChatSink) {
    this.sessionId = at.sessionId ?? asSessionId('')
    this.state = emptyChatState(this.sessionId, ECHO)
  }

  get current(): ChatState { return this.state }
  get running(): boolean { return this.state.status !== 'exited' }

  /** Rejects, with the process ended, when the conversation cannot be opened. */
  async begin(): Promise<void> {
    const binary = this.context.binary()
    if (binary === null) { this.exit(NOT_FOUND); throw new Error(NOT_FOUND) }
    const shell = launchEcho(binary, [], this.at.cwd)
    this.shell = shell
    shell.child.stdin.on('error', () => {})
    shell.child.stderr.resume()
    createInterface({ input: shell.child.stdout }).on('line', (line) => { this.hear(JSON.parse(line) as Record<string, unknown>) })
    void shell.exited.then(({ code, programMissing }) => { this.exit(this.stopped ? null : programMissing === true ? NOT_FOUND : `Echo stopped (code ${String(code)})`) })
    const { id, turns } = await new Promise<{ id: string; turns: EchoTurn[] }>((resolve, reject) => {
      this.opened = { resolve, reject }
      this.tell({ open: this.at.nativeId })
    }).catch(async (e: unknown) => { await this.stop(); throw e })
    this.sessionId = this.at.named(id)
    this.state = { ...this.state, sessionId: this.sessionId }
    await this.context.journal.create({ sessionId: this.sessionId, cwd: this.at.cwd, title: null, startedAtMs: this.context.now() })
    if (this.at.readsBack) {
      if (this.at.nativeId !== null) await this.context.journal.reconcile(this.sessionId, messagesOf(turns), this.context.now())
      this.context.engine.update(this.sessionId, { needsLoad: false })
    }
    this.context.report({ readiness: 'ready' })
    this.emit({ type: 'ready' })
    this.sendNext()
  }

  private tell(line: Record<string, unknown>): void { this.shell?.child.stdin.write(`${JSON.stringify(line)}\n`) }

  private emit(event: NormalizedChatEvent): void {
    const next = foldChatEvent(this.state, event)
    if (next === this.state) return
    this.state = { ...next, seq: this.state.seq + 1 }
    this.sink.changed(this.state)
  }

  private message(role: 'user' | 'assistant', blocks: TranscriptBlock[], kept = true): void {
    const message: TranscriptMessage = { uuid: randomUUID(), role, timestampMs: this.context.now(), isSidechain: false, blocks }
    this.emit({ type: 'message', message })
    if (kept) this.written = Promise.all([this.written, this.context.journal.append(this.sessionId, [message])])
  }

  /** What was streaming, as a whole message. */
  private flush(): void {
    const blocks: TranscriptBlock[] = [
      ...(this.thought === '' ? [] : [{ type: 'thinking' as const, text: this.thought }]),
      ...(this.text === '' ? [] : [{ type: 'text' as const, text: this.text }]),
    ]
    this.thought = ''
    this.text = ''
    if (blocks.length > 0) this.message('assistant', blocks)
  }

  private hear(line: Record<string, unknown>): void {
    if (typeof line.opened === 'string') this.opened?.resolve({ id: line.opened, turns: line.turns as EchoTurn[] })
    else if (typeof line.error === 'string') this.exit(conversationGoneText(ECHO), 'conversation-gone')
    else if (typeof line.piece === 'string') {
      this.shown = true
      this.text += line.piece
      this.emit({ type: 'text-delta', text: line.piece })
    } else if (typeof line.thought === 'string') {
      this.thought += line.thought
      this.emit({ type: 'thinking-delta', at: this.context.now() })
    } else if (typeof line.ran === 'string') {
      this.flush()
      this.shown = true
      const id = randomUUID()
      this.message('assistant', [{ type: 'tool_use', id, name: TOOL_NAMES[callOf(line.of).does], input: inputOf(callOf(line.of)) }])
      this.message('user', [{ type: 'tool_result', toolUseId: id, content: line.ran, isError: line.failed === true }])
    } else if (typeof line.ask === 'number') {
      this.cards.set(String(line.ask), { kind: 'permission' })
      const options = CHOICES.filter((c) => c.kind !== 'allow-always' || line.always === true)
      this.emit({ type: 'permission-asked', request: { requestId: String(line.ask), toolName: TOOL_NAMES[callOf(line).does], description: '', input: inputOf(callOf(line)), canAlwaysAllow: line.always === true, options: [...options] } })
    } else if (typeof line.choose === 'number') {
      const question = String(line.text)
      this.cards.set(String(line.choose), { kind: 'question', text: question })
      const options = (line.choices as string[]).map((label) => ({ label, description: '' }))
      this.emit({ type: 'permission-asked', request: { requestId: String(line.choose), toolName: ASK_USER_QUESTION, description: '', input: { questions: [{ question, header: '', multiSelect: false, options }] }, canAlwaysAllow: false } })
    } else if (typeof line.end === 'string') this.ended(line.end, typeof line.until === 'number' ? line.until : null)
    else this.unread = true
  }

  private ended(how: string, until: number | null): void {
    const ends: Record<string, TurnEnd> = {
      done: { reason: 'done', error: null, resetsAtMs: null },
      stopped: { reason: 'interrupted', error: null, resetsAtMs: null },
      limit: { reason: 'quota', error: 'echo has no more answers for now', resetsAtMs: until },
      refused: { reason: 'denied', error: null, resetsAtMs: null },
      'signed-out': { reason: 'failed', error: 'echo is signed out', resetsAtMs: null },
    }
    const end = ends[how]
    if (how === 'signed-out') this.context.report({ readiness: 'signed-out' })
    this.flush()
    if (!this.shown && (this.unread || end === undefined)) this.message('assistant', [{ type: 'recap', text: 'echo answered in a way Apiary cannot read, so nothing is shown.' }], false)
    this.cards.clear()
    this.emit({ type: 'turn-ended', at: this.context.now(), ...(end ?? { reason: 'done', error: null, resetsAtMs: null }) })
    this.sendNext()
  }

  /** It takes one message at a time, so what is sent meanwhile waits here. */
  send(text: string): void {
    if (!this.running) throw new Error('This chat has stopped')
    this.emit({ type: 'queued', message: { id: randomUUID(), text, sentAt: this.context.now() } })
    this.sendNext()
  }

  private sendNext(): void {
    const next = this.state.queued[0]
    if (next === undefined || this.state.status !== 'idle') return
    this.emit({ type: 'taken', queuedId: next.id })
    this.unread = false
    this.shown = false
    this.emit({ type: 'turn-started', at: this.context.now() })
    this.message('user', [{ type: 'text', text: next.text }])
    this.tell({ say: next.text })
  }

  interrupt(): void {
    if (this.state.status === 'busy') this.tell({ stop: true })
  }

  respond(requestId: string, answer: ChatDecision): void {
    const card = this.cards.get(requestId)
    if (card === undefined) return
    const given = card.kind === 'question' ? questionAnswer(card.text, plainAnswer(answer)) : choiceIn(answer)
    this.cards.delete(requestId)
    this.tell({ answer: Number(requestId), with: given })
    this.emit({ type: 'permission-closed', requestId })
  }

  answerElicitation(): void { throw new Error('Echo asks for no forms') }
  setPermissionMode(): void { throw new Error('Echo has no permission modes') }
  setModel(): void { throw new Error('Echo has one model') }
  setEffort(): void { throw new Error('Echo has no effort levels') }

  private exit(error: string | null, code: ChatErrorCode | null = null): void {
    if (!this.running) return
    this.opened?.reject(new Error(error ?? 'The chat was stopped'))
    this.flush()
    this.emit({ type: 'exited', error, code })
  }

  async stop(): Promise<void> {
    this.stopped = true
    await this.shell?.stop()
    this.exit(null)
    await this.written
  }
}
