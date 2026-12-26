/** An `agy acp` in memory: it answers the start-up calls, and the test drives each turn. */
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { AcpStart } from '../../src/main/providers/acp/acpProcess'
import type { AgentProcess } from '../../src/main/providers/program/agentProgram'
import { createSessionJournal } from '../../src/main/providers/journal/journal'
import type { EngineState } from '../../src/main/providers/journal/types'
import type { ProviderReport } from '../../src/main/providers/types'
import type { AcpChatDeps } from '../../src/main/providers/acp/acpConversations'
import { sessionFileIn } from '../../src/main/sources/claudeProjects'
import { forEachMessageFrom } from '../../src/main/transcript/transcriptLines'
import type { TranscriptMessage } from '@shared/domain/transcript'
import type { SessionId } from '@shared/domain/ids'

export const AGY_ID = '00000000-0000-4000-8000-000000000004'

export type Message = Record<string, unknown> & { method?: string; id?: unknown; params?: Record<string, unknown>; result?: unknown }

export const configOptions = (model = 'gemini-a', mode = 'default', effort = 'high'): unknown[] => [
  { id: 'model', currentValue: model, options: [{ value: 'gemini-a', name: 'A' }, { value: 'gemini-b', name: 'B' }] },
  { id: 'thought_level', currentValue: effort, options: [{ value: 'low' }, { value: 'high' }] },
  { id: 'mode', currentValue: mode },
]

export class ScriptedAgy {
  readonly sent: Message[] = []
  stopped = false
  private line: (text: string) => void = () => {}
  private closed: (reason: Error) => void = () => {}
  /** Methods answered by hand; every other one is answered at once. */
  constructor(private readonly replies: Partial<Record<string, (message: Message, agy: ScriptedAgy) => unknown>> = {}) {}

  readonly process: AgentProcess = {
    transport: {
      send: (text) => {
        const message = JSON.parse(text) as Message
        this.sent.push(message)
        if (message.method !== undefined && message.id !== undefined) queueMicrotask(() => { this.answer(message) })
      },
      onLine: (listener) => { this.line = listener },
      onClose: (listener) => { this.closed = listener },
    },
    stop: () => {
      this.stopped = true
      this.closed(new Error('agy stopped (code null)'))
      return Promise.resolve()
    },
  }

  private answer(message: Message): void {
    const method = message.method ?? ''
    const own = this.replies[method]
    if (own !== undefined) { own(message, this); return }
    if (method === 'initialize') {
      this.result(message, { protocolVersion: 1, agentCapabilities: { loadSession: true, sessionCapabilities: { list: {} } }, agentInfo: { version: '1.6.3' } })
    } else if (method === 'session/new') this.result(message, { sessionId: AGY_ID, configOptions: configOptions() })
    else if (method === 'session/set_config_option' || method === 'session/set_mode' || method === 'session/load') this.result(message, {})
  }

  say(message: Record<string, unknown>): void { this.line(JSON.stringify({ jsonrpc: '2.0', ...message })) }
  result(to: Message, result: unknown): void { this.say({ id: to.id, result }) }
  error(to: Message, code: number, text: string): void { this.say({ id: to.id, error: { code, message: text } }) }
  update(update: Record<string, unknown>): void { this.say({ method: 'session/update', params: { sessionId: AGY_ID, update } }) }
  text(text: string, kind = 'agent_message_chunk'): void { this.update({ sessionUpdate: kind, content: { type: 'text', text } }) }
  die(reason = 'agy stopped (code 1)'): void { this.closed(new Error(reason)) }

  calls(method: string): Message[] { return this.sent.filter((m) => m.method === method) }
  /** The nth `session/prompt` still to be answered. */
  endTurn(n = 0, stopReason = 'end_turn'): void {
    const prompt = this.calls('session/prompt')[n]
    if (prompt === undefined) throw new Error('No such prompt')
    this.result(prompt, { stopReason })
  }
  /** What Apiary answered to the agent's request `id`. */
  answerTo(id: unknown): Message | undefined { return this.sent.find((m) => m.method === undefined && m.id === id) }

  /** The recorded replay of a load in `tests/fixtures/agy/acp-<sample>.jsonl`. */
  replay(sample: string): void {
    const file = fileURLToPath(new URL(`agy/acp-${sample}.jsonl`, import.meta.url))
    for (const line of readFileSync(file, 'utf8').split('\n').filter(Boolean)) {
      const { dir, msg } = JSON.parse(line) as { dir: string; msg: Message }
      if (dir === '<' && msg.method === 'session/update') this.say(msg)
    }
  }
}

/** The chat's dependencies over a real journal in a temporary folder; `agys` are started in order. */
export function antigravityDeps(...agys: ScriptedAgy[]) {
  const root = mkdtempSync(join(tmpdir(), 'agy-journal-'))
  const engines = new Map<SessionId, EngineState>()
  const ranInTerminal = new Set<SessionId>()
  const reports: ProviderReport[] = []
  const starts: AcpStart[] = []
  const updateEngine = (id: SessionId, patch: Partial<EngineState>): void => {
    engines.set(id, { ...engines.get(id) ?? { needsLoad: true, model: null, effort: null, permissionMode: null }, ...patch })
  }
  const kept = createSessionJournal({ root, updateEngine, textReplaced: () => {}, now: () => Date.now() })
  // A chat is idle before its last message is on disk, so `written` waits for that.
  let appending: Promise<unknown> = Promise.resolve()
  const journal: typeof kept = { ...kept, append: (...of) => {
    const appended = kept.append(...of)
    appending = Promise.allSettled([appending, appended])
    return appended
  } }
  const deps: AcpChatDeps = {
    binary: () => '/fake/agy', searchPath: false, journal, isolation: null, now: () => Date.now(),
    source: { transcriptPathFor: (cwd, id) => sessionFileIn(root, cwd, id) },
    engine: { of: (id) => engines.get(id) ?? null, update: updateEngine, ranInTerminal: (id) => ranInTerminal.has(id) },
    report: (seen) => { reports.push(seen) },
    start: (start) => {
      const agy = agys[starts.length]
      if (agy === undefined) throw new Error('No scripted agy left')
      starts.push(start)
      return agy.process
    },
  }
  const written = async (cwd: string, id: SessionId): Promise<TranscriptMessage[]> => {
    await appending
    const out: TranscriptMessage[] = []
    await forEachMessageFrom(sessionFileIn(root, cwd, id), 0, (m) => { out.push(m) })
    return out
  }
  return { deps, journal, engines, ranInTerminal, reports, starts, written }
}
