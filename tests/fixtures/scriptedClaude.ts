import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import type { LoginShellSpawn } from '../../src/main/exec/spawnLoginShell'

type Json = Record<string, unknown>

/** Lets the streams of a `ScriptedClaude` deliver, whatever the test does to timers. */
const realSetImmediate = setImmediate
export async function settled(): Promise<void> {
  for (let i = 0; i < 5; i++) await new Promise((r) => realSetImmediate(r))
}

/**
 * A `claude` child whose every byte the test writes: for what a real process cannot be made to do on
 * cue (a line cut in two, an answer and a result in one chunk, a death with a request open).
 */
export class ScriptedClaude {
  readonly child
  /** The signals sent to it. */
  readonly signals: string[] = []
  /** Every line written to its stdin, parsed. */
  readonly heard: Json[] = []

  constructor(private readonly opts: { ignoresTerm?: boolean } = {}) {
    this.child = Object.assign(new EventEmitter(), {
      stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), pid: 4242,
      kill: (signal: NodeJS.Signals = 'SIGTERM'): boolean => { this.killed(signal); return true },
    })
    let rest = ''
    this.child.stdin.setEncoding('utf8').on('data', (chunk: string) => {
      const lines = (rest + chunk).split('\n')
      rest = lines.pop() ?? ''
      for (const line of lines) this.heard.push(JSON.parse(line) as Json)
    })
  }

  private killed(signal: NodeJS.Signals): void {
    this.signals.push(signal)
    // claude exits 143 on SIGTERM rather than dying of it.
    if (signal === 'SIGKILL') this.exit(null, 'SIGKILL')
    else if (this.opts.ignoresTerm !== true) this.exit(143)
  }

  /** One chunk of stdout, as given. */
  async raw(chunk: string | Buffer): Promise<void> { this.child.stdout.write(chunk); await settled() }
  /** The lines in one chunk of stdout. */
  async says(...lines: Json[]): Promise<void> { await this.raw(lines.map((l) => `${JSON.stringify(l)}\n`).join('')) }
  async complains(text: string): Promise<void> { this.child.stderr.write(text); await settled() }
  exit(code: number | null, signal: NodeJS.Signals | null = null): void { this.child.emit('exit', code, signal) }

  /** The control requests of `subtype` it was sent, oldest first. */
  asked(subtype: string): { id: string; request: Json }[] {
    return this.heard.flatMap((l) => {
      const request = l.request as Json | undefined
      return l.type === 'control_request' && request?.subtype === subtype ? [{ id: String(l.request_id), request }] : []
    })
  }

  /** The user messages it was sent, as text. */
  prompts(): string[] {
    return this.heard.filter((l) => l.type === 'user')
      .map((l) => (l.message as { content: { text?: string }[] }).content.map((b) => b.text ?? '').join(''))
  }

  /** claude's answer to the last control request of `subtype`. */
  answerTo(subtype: string, response: Json = {}): Json {
    return { type: 'control_response', response: { subtype: 'success', request_id: this.asked(subtype).at(-1)?.id, response } }
  }
}

/** A spawn that hands out `claudes` in order, and what each was started with. */
export function spawning(...claudes: ScriptedClaude[]): { spawn: LoginShellSpawn; started: { args: string[]; env: NodeJS.ProcessEnv; cwd: string }[] } {
  const started: { args: string[]; env: NodeJS.ProcessEnv; cwd: string }[] = []
  return {
    started,
    spawn: (_file, args, options) => {
      const next = claudes[started.length]
      if (next === undefined) throw new Error('no scripted claude left to start')
      started.push({ args, env: options.env ?? {}, cwd: String(options.cwd) })
      return next.child as never
    },
  }
}

/** What 2.1.355 prints on a resume for a background command the last run left unfinished, before it reads what was sent. */
export const NOTICE_RESULT = { type: 'result', subtype: 'success', is_error: false, num_turns: 0, duration_ms: 17, stop_reason: null, result: '', origin: { kind: 'task-notification' } }
export const RESULT = { type: 'result', subtype: 'success', is_error: false }
export const INTERRUPTED = { type: 'result', subtype: 'error_during_execution', is_error: true }
export const delta = (text: string): Json => ({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text } } })
export const messageStart: Json = { type: 'stream_event', event: { type: 'message_start' } }
export const replayOf = (text: string): Json => ({ type: 'user', uuid: `replay-${text}`, isReplay: true, message: { role: 'user', content: [{ type: 'text', text }] } })
export const canUseTool = (id: string, command: string): Json => ({
  type: 'control_request', request_id: id, request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command }, tool_use_id: `toolu_${id}` },
})
