import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { claudeModelArg } from '@shared/domain/chat'
import type { SessionId } from '@shared/domain/ids'
import { CLAUDE_ENV } from '../exec/envRules'
import { spawnLoginShell, type NoStdinLoginShell } from '../exec/spawnLoginShell'
import type { ClaudeRuns } from './claudeRuns'

export interface OneShotRequest {
  prompt: string
  /** A `--model` alias (`haiku`, `sonnet`, `opus`), or none for claude's own default. */
  model?: string
  /**
   * A session whose conversation the question is asked in (`--resume` with `--fork-session`): it
   * reads the session and writes nothing back (`--no-session-persistence`), so the session's own
   * file and its chat are untouched. A side question (`/btw`).
   */
  resume?: SessionId
  /** The environment to run under for this call, over the runner's own (`env`): a session's account. */
  env?: Record<string, string>
  /** When given, the answer is structured output matching it (`--json-schema`). */
  jsonSchema?: object
  timeoutMs: number
  /** stdout beyond this is not an answer anyone asked for; the run is ended. */
  maxStdout?: number
  /** Short words for the errors: "a theme", "a pet". */
  what: string
  /** Prefix for the temporary directory, so a leftover one says whose it was. */
  tag: string
}

/** A run that did not answer; `message` is fit to show. */
export class OneShotError extends Error {
  constructor(message: string, readonly reason: 'timeout' | 'cancelled' | 'exit', /** What claude printed before it failed. */ readonly stdout = '') {
    super(message)
  }
}

/**
 * Asks the user's own `claude` one question — and gives it nothing to do but answer. Shared by the
 * theme designer and the pets.
 *
 * `--tools ""` leaves it no tools at all; `--safe-mode` and `--strict-mcp-config` drop the user's
 * CLAUDE.md, skills, hooks, plugins and MCP servers; `--no-session-persistence` keeps the
 * exchange out of ~/.claude/projects (and so out of Apiary's own sidebar). It runs in a fresh empty
 * directory that is removed afterwards, with another session's markers stripped (`childEnv`).
 *
 * It is launched through the login shell the way sessions are, because that is what puts an
 * nvm or Homebrew `claude` on PATH for an app started from the Dock. The shell is handed a fixed
 * command and every argument as its own positional parameter — nothing the user typed is ever
 * part of a command line a shell parses.
 *
 * One run at a time per instance; a caller that wants two at once makes two.
 */
export class ClaudeOneShot {
  private proc: NoStdinLoginShell | null = null
  private cancelled = false
  /** Settles the running call as cancelled, without waiting for the process to exit. */
  private abort: (() => void) | null = null

  constructor(private readonly opts: {
    claudeBin: () => string | null
    shell?: string
    /** The environment to run under, asked at each run: the default account's (`AccountService.envFor`). */
    env?: () => Record<string, string>
    /** Ends its program when Apiary quits. */
    runs?: ClaudeRuns
  }) {}

  get busy(): boolean { return this.proc !== null }

  cancel(): void {
    if (this.proc === null) return
    this.cancelled = true
    this.proc.signal()
    this.abort?.()
  }

  /** Resolves with claude's stdout (a `--output-format json` envelope); rejects with a message fit to show. */
  async run(req: OneShotRequest): Promise<string> {
    if (this.proc !== null) throw new Error(`Already working on ${req.what}.`)
    this.opts.runs?.requireOpen()
    const flags = [
      '-p', '--output-format', 'json',
      ...(req.model !== undefined ? ['--model', claudeModelArg(req.model)] : []),
      ...(req.resume !== undefined ? ['--resume', req.resume, '--fork-session'] : []),
      '--tools', '', '--safe-mode', '--strict-mcp-config', '--no-session-persistence',
      ...(req.jsonSchema !== undefined ? ['--json-schema', JSON.stringify(req.jsonSchema)] : []),
    ]
    const bin = this.opts.claudeBin() ?? 'claude'
    const cwd = mkdtempSync(join(tmpdir(), `apiary-${req.tag}-`))
    const maxStdout = req.maxStdout ?? 64 * 1024
    this.cancelled = false
    try {
      return await new Promise<string>((resolve, reject) => {
        // Its own process group (`detached`), so cancel and the timeout can end everything it
        // started: `claude` (or a wrapper script) may have children of its own, and one left
        // holding stdout would keep the call "running" until it finished by itself. Settles on
        // `close`, when stdout has drained, so the whole answer is in `out`.
        const proc = spawnLoginShell(
          { command: { bin, flags, positional: [req.prompt] }, cwd, stdin: 'ignore', detached: true, shell: this.opts.shell, settleOn: 'close', extraEnv: req.env ?? this.opts.env?.(), envRules: CLAUDE_ENV },
        )
        const { child } = proc
        this.proc = proc
        this.opts.runs?.add(proc)
        let out = ''
        let err = ''
        let settled = false
        const finish = (fn: () => void): void => { if (!settled) { settled = true; clearTimeout(timer); fn() } }
        this.abort = () => { finish(() => { reject(new OneShotError('Cancelled.', 'cancelled')) }) }
        const timer = setTimeout(() => {
          finish(() => { reject(new OneShotError('Claude took too long to answer. Try again, or a shorter description.', 'timeout')) })
          proc.signal()
        }, req.timeoutMs)
        child.stdout.on('data', (d: Buffer) => {
          out += d.toString('utf8')
          if (out.length > maxStdout) {
            finish(() => { reject(new Error(`Claude's reply was too large to be ${req.what}.`)) })
            proc.signal()
          }
        })
        child.stderr.on('data', (d: Buffer) => { if (err.length < 4096) err += d.toString('utf8') })
        void proc.exited.then(({ code, error }) => {
          finish(() => {
            if (error !== undefined) reject(new Error(`Claude could not be run: ${error.message}`))
            else if (this.cancelled) reject(new OneShotError('Cancelled.', 'cancelled'))
            else if (code !== 0) reject(new OneShotError(`Claude could not be run (exit ${String(code)}). ${err.trim().split('\n').slice(-1)[0] ?? ''}`.trim(), 'exit', out))
            else resolve(out)
          })
        })
      })
    } finally {
      this.proc = null
      this.abort = null
      rmSync(cwd, { recursive: true, force: true })
    }
  }
}

/** The plain-text answer of a `claude -p --output-format json` envelope, or null. */
export function extractText(stdout: string): string | null {
  try {
    const e = JSON.parse(stdout.trim()) as unknown
    if (typeof e !== 'object' || e === null) return null
    const r = e as Record<string, unknown>
    if (r.is_error === true || typeof r.result !== 'string') return null
    const s = r.result.trim()
    return s === '' ? null : s
  } catch {
    return null
  }
}
