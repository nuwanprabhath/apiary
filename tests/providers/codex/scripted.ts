/** A `codex app-server` in memory: the test answers each request by its method, and speaks for it. */
import type { LineTransport } from '../../../src/main/providers/program/agentProgram'
import { CodexClient, type CodexClientDeps } from '../../../src/main/providers/codex/client'

export type Sent = Record<string, unknown> & { id?: unknown; method?: string; params?: Record<string, unknown> }
export type Answer = { result: unknown } | { error: { code: number; message: string; data?: unknown } }

export const GREETING = { userAgent: 'apiary/0.180.0 (Mac OS 27.3.0; arm64) unknown', codexHome: '/Users/me/.codex', platformFamily: 'unix', platformOs: 'macos' }

/** `answers`: what it says to each method, the next one each time; the last is repeated. `initialize` is answered by itself. */
export function scriptedServer(answers: Record<string, readonly Answer[]> = {}) {
  const sent: Sent[] = []
  const left = new Map(Object.entries({ initialize: [{ result: GREETING }], ...answers }).map(([method, list]) => [method, [...list]]))
  let line: (text: string) => void = () => {}
  let closed: (reason: Error) => void = () => {}
  let stopped = false
  const hear = (message: unknown): void => { line(typeof message === 'string' ? message : JSON.stringify(message)) }
  const end = (reason = 'codex stopped (code 1)'): void => { closed(new Error(reason)) }
  const transport: LineTransport = {
    send: (text) => {
      const message = JSON.parse(text) as Sent
      sent.push(message)
      const list = left.get(message.method ?? '')
      const answer = list !== undefined && list.length > 1 ? list.shift() : list?.[0]
      if (message.id !== undefined && answer !== undefined) queueMicrotask(() => { hear({ id: message.id, ...answer }) })
    },
    onLine: (listener) => { line = listener },
    onClose: (listener) => { closed = listener },
  }
  return {
    transport, sent, hear, end,
    /** What was asked by this method, in order. */
    asked: (method: string) => sent.filter((m) => m.method === method),
    /** What was answered to its own request `id`. */
    answerTo: (id: unknown) => sent.find((m) => m.method === undefined && m.id === id),
    stop: () => { stopped = true; end(); return Promise.resolve() },
    get stopped() { return stopped },
  }
}
export type ScriptedServer = ReturnType<typeof scriptedServer>

export function scriptedCodex(answers: Record<string, readonly Answer[]> = {}, deps: Partial<Omit<CodexClientDeps, 'transport'>> = {}) {
  const { transport, sent, hear, end, asked } = scriptedServer(answers)
  const dropped: string[] = []
  const client = new CodexClient({ transport, onDropped: (kind) => { dropped.push(kind) }, ...deps })
  return { client, sent, dropped, hear, end, asked }
}

/** One that has been greeted. */
export async function greetedCodex(...given: Parameters<typeof scriptedCodex>) {
  const codex = scriptedCodex(...given)
  await codex.client.initialize('2.1.0')
  return codex
}
