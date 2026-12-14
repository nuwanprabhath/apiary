import { ESC } from '@shared/pasteSafe'

/**
 * `claude auth login` driven without a person at the terminal, for signing in again from Slack. It
 * runs in a pseudo-terminal (it reads the code with the terminal in raw mode), prints the sign-in page's
 * address, then waits at "Paste code here if prompted >" for the code that page shows; it exits 0 once
 * signed in. Recorded from Claude Code 2.1.341 (`tests/claude-compat/authLogin.compat.test.ts`).
 */

/** The pseudo-terminal the login runs in; `pty/loginPty.ts` starts the real one. */
export interface LoginTerminal {
  write(data: string): void
  onData(listener: (data: string) => void): void
  onExit(listener: (code: number) => void): void
  kill(): void
}

export interface LoginOutcome {
  ok: boolean
  /** Claude's last line, for the owner: never the code, at most a sentence. */
  detail: string
}

/** The bell that ends an OSC sequence. */
const OSC_END = '\u0007'
/** An OSC sequence (a link's `ESC ] 8 ; ; url BEL`) or a CSI one (a colour), each whole. */
const ESCAPES = new RegExp(`${ESC}\\][^${OSC_END}${ESC}]*(?:${OSC_END}|${ESC}\\\\)|${ESC}\\[[0-9;?]*[A-Za-z]`, 'g')
const SIGN_IN_PAGE = /https:\/\/[a-z.]*claude\.(?:ai|com)\/oauth\/authorize\?\S+/
const CODE_PROMPT = /Paste code here/
const LOGIN_DETAIL_MAX = 200

/** Terminal output as plain text. */
export function plainTerminalText(raw: string): string {
  return raw.replace(ESCAPES, '').replace(/\r/g, '')
}

/** One login attempt. Every method settles: a terminal that exits or a wait that runs out ends it. */
export class ClaudeLogin {
  private output = ''
  private exitCode: number | null = null
  private readonly changed = new Set<() => void>()

  constructor(private readonly term: LoginTerminal) {
    term.onData((d) => { this.output += d; this.notify() })
    term.onExit((code) => { this.exitCode = code; this.notify() })
  }

  /** The sign-in page's address, once claude waits for the code; rejects when it exits first or `timeoutMs` passes. */
  async url(timeoutMs: number): Promise<string> {
    const found = await this.until(() => {
      const text = plainTerminalText(this.output)
      const page = SIGN_IN_PAGE.exec(text)
      if (page !== null && CODE_PROMPT.test(text)) return page[0]
      return this.exitCode === null ? null : ''
    }, timeoutMs)
    if (found === null || found === '') {
      this.cancel()
      throw new Error(found === '' ? `claude auth login stopped before asking for a code${this.detail()}` : 'claude auth login did not show a sign-in page in time.')
    }
    return found
  }

  /** Types the code in and waits for claude to finish: signed in when it exits 0. */
  async submit(code: string, timeoutMs: number): Promise<LoginOutcome> {
    const before = this.output.length
    this.term.write(`${code}\r`)
    const exit = await this.until(() => this.exitCode, timeoutMs)
    const after = this.output.slice(before).split(code).join('')
    if (exit === null) {
      this.cancel()
      return { ok: false, detail: 'Claude did not finish signing in in time.' }
    }
    return { ok: exit === 0, detail: lastWordsLine(after) }
  }

  cancel(): void {
    if (this.exitCode === null) this.term.kill()
  }

  /** `: <claude's last line>`, or a full stop when it printed nothing. */
  private detail(): string {
    const line = lastWordsLine(this.output)
    return line === '' ? '.' : `: ${line}`
  }

  private notify(): void { for (const l of [...this.changed]) l() }

  private until<T>(read: () => T | null, timeoutMs: number): Promise<T | null> {
    return new Promise((resolve) => {
      const check = (): void => {
        const value = read()
        if (value === null) return
        done(value)
      }
      const done = (value: T | null): void => {
        clearTimeout(timer)
        this.changed.delete(check)
        resolve(value)
      }
      const timer = setTimeout(() => { done(null) }, timeoutMs)
      this.changed.add(check)
      check()
    })
  }
}

/** The last line with words in it, trimmed to a sentence's length. */
function lastWordsLine(raw: string): string {
  const lines = plainTerminalText(raw).split('\n').map((l) => l.trim()).filter((l) => /[A-Za-z]/.test(l))
  return (lines.at(-1) ?? '').slice(0, LOGIN_DETAIL_MAX)
}
