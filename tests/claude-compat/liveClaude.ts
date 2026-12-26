import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { spawn, type IPty } from 'node-pty'
import { Terminal } from '@xterm/headless'
import { vi } from 'vitest'
import type { TranscriptMessage } from '@shared/domain/transcript'
import { toMessage } from '../../src/main/transcript/transcriptReader'

/**
 * The installed `claude`, driven the way Apiary drives it: `-p` for one-shot work, and its terminal
 * program in a pty for what only the terminal does (a paste). Every session runs in a temp folder
 * under its own `--session-id`, and `cleanup` removes its file from ~/.claude/projects afterwards.
 */
export const MODEL = 'claude-haiku-5-5'
const PROJECTS = join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude'), 'projects')
const run = promisify(execFile)

export interface LiveSession { id: string; cwd: string }

const made: LiveSession[] = []

export function newSession(): LiveSession {
  const s = { id: randomUUID(), cwd: realpathSync(mkdtempSync(join(tmpdir(), 'apiary-claude-compat-'))) }
  made.push(s)
  return s
}

/** The session's file, wherever Claude Code filed it; null until it exists. */
export function sessionFile(id: string): string | null {
  if (!existsSync(PROJECTS)) return null
  for (const dir of readdirSync(PROJECTS)) {
    const file = join(PROJECTS, dir, `${id}.jsonl`)
    if (existsSync(file)) return file
  }
  return null
}

/** Every entry of the session's file, read as Apiary reads it. */
export function readSession(id: string): TranscriptMessage[] {
  const file = sessionFile(id)
  if (file === null) return []
  return readFileSync(file, 'utf8').split('\n').filter((l) => l.trim() !== '').flatMap((line) => {
    try {
      const m = toMessage(JSON.parse(line) as Record<string, unknown>)
      return m === null ? [] : [m]
    } catch {
      return [] // a line Claude Code is still writing
    }
  })
}

export async function claudePrint(s: LiveSession, prompt: string, extra: string[] = []): Promise<string> {
  const { stdout } = await run('claude', ['-p', '--model', MODEL, '--session-id', s.id, ...extra, '--', prompt], {
    cwd: s.cwd, timeout: 240_000, maxBuffer: 16 * 1024 * 1024, env: process.env,
  })
  return stdout
}

export function cleanup(): void {
  for (const s of made.splice(0)) {
    const file = sessionFile(s.id)
    if (file !== null) {
      rmSync(file, { force: true })
      rmSync(file.replace(/\.jsonl$/, ''), { recursive: true, force: true })
    }
    rmSync(s.cwd, { recursive: true, force: true })
  }
}

/** Claude Code's terminal program in a pty, with what it draws rendered as a person sees it. */
export class LiveTerminal {
  private readonly pty: IPty
  private raw = ''
  private lastOutputAt = Date.now()

  constructor(s: LiveSession, extra: string[] = []) {
    this.pty = spawn('claude', ['--model', MODEL, '--session-id', s.id, ...extra], {
      name: 'xterm-256color', cols: 120, rows: 40, cwd: s.cwd, env: process.env,
    })
    this.pty.onData((d) => { this.raw = (this.raw + d).slice(-512 * 1024); this.lastOutputAt = Date.now() })
  }

  async screen(): Promise<string> {
    const term = new Terminal({ cols: 120, rows: 40, scrollback: 0, allowProposedApi: true })
    await new Promise<void>((r) => { term.write(this.raw, r) })
    const b = term.buffer.active
    const lines: string[] = []
    for (let i = 0; i < term.rows; i += 1) lines.push(b.getLine(b.viewportY + i)?.translateToString(true) ?? '')
    term.dispose()
    return lines.join('\n')
  }

  async until(what: (screen: string) => boolean, label: string, timeoutMs = 120_000): Promise<void> {
    await vi.waitFor(async () => {
      const screen = await this.screen()
      if (!what(screen)) throw new Error(`waiting for ${label}; the screen:\n${screen}`)
    }, { timeout: timeoutMs, interval: 250 })
  }

  /** Until nothing has been drawn for `ms`; with `after`, not before something was drawn since that time. */
  async quiet(ms: number, after = 0): Promise<void> {
    await vi.waitFor(() => {
      if (this.lastOutputAt < after) throw new Error('nothing drawn yet')
      if (Date.now() - this.lastOutputAt < ms) throw new Error('still drawing')
    }, { timeout: 60_000, interval: 100 })
  }

  /** The folder-trust question a new folder gets, left unanswered. */
  async trustQuestion(): Promise<string> {
    await this.until((s) => /trust this folder[\s\S]*esc to cancel/i.test(s), 'the trust question')
    return this.screen()
  }

  /** Past the folder-trust question a new folder gets, if it asks. */
  async ready(): Promise<void> {
    await this.until((s) => /trust this folder|❯/.test(s), 'the prompt or the trust question')
    if (/trust this folder/.test(await this.screen())) {
      await this.quiet(1000)
      this.pty.write('\x1b[B') // the folder is ours: down from "No, exit" to "Yes, I trust this folder"
      await this.quiet(300)
      this.pty.write('\r')
      await this.until((s) => !/trust this folder/.test(s), 'the trust question to close')
    }
    await this.quiet(1500)
  }

  /** What the chat box does (`TerminalService.sendPrompt`): a bracketed paste, then Enter once Claude has drawn it.
   *  An Enter that arrives with the paste is taken as part of it, and the message stays unsent. */
  async sendAsApiary(text: string): Promise<void> {
    const pastedAt = Date.now()
    this.pty.write(`\x1b[200~${text}\x1b[201~`)
    await this.quiet(300, pastedAt)
    this.pty.write('\r')
  }

  write(data: string): void { this.pty.write(data) }

  stop(): void { this.pty.kill() }
}
