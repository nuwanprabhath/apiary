import { ESC } from '@shared/pasteSafe'

/**
 * A command-line sign-in driven without a person at the terminal, for signing in from Slack. The program
 * runs in a pseudo-terminal, prints its sign-in page's address, then waits for the code that page
 * shows; it exits 0 once signed in.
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
  /** The program's last line, for the owner: never the code, at most a sentence. */
  detail: string
}

/** The bell that ends an OSC sequence. */
const OSC_END = '\u0007'
/** An OSC sequence (a link's `ESC ] 8 ; ; url BEL`) or a CSI one (a colour), each whole. */
const ESCAPES = new RegExp(`${ESC}\\][^${OSC_END}${ESC}]*(?:${OSC_END}|${ESC}\\\\)|${ESC}\\[[0-9;?]*[A-Za-z]`, 'g')
/** What tells one program's sign-in from another's. */
export interface LoginProgram {
  /** The command, as the owner reads it. */
  command: string
  name: string
  /** The sign-in page's address, on the program's own site only: it becomes a link the owner opens. */
  page: RegExp
  /** What it prints when it waits for the code. */
  prompt: RegExp
  /** The version `page` and `prompt` were read from; said when no page is recognised, as a newer one may print another. */
  checkedVersion: string
}

/** Recorded from Claude Code (`tests/claude-compat/authLogin.compat.test.ts`); it reads the code with the terminal in raw mode. */
export const CLAUDE_LOGIN: LoginProgram = {
  command: 'claude auth login', name: 'Claude',
  page: /https:\/\/[a-z.]*claude\.(?:ai|com)\/oauth\/authorize\?\S+/, prompt: /Paste code here/, checkedVersion: '2.1.341',
}

/**
 * Anthropic's `ant auth login --no-browser`, read from ant's source and help: "Open this URL to
 * authorize:", the address, then "Paste it here:" and `Code: `. It reads one line and opens no local port.
 * Its `--timeout` (5 minutes) covers only the browser callback, so whoever runs it must end the wait.
 */
export const ANT_LOGIN: LoginProgram = {
  command: 'ant auth login', name: 'ant',
  page: /https:\/\/platform\.claude\.com\/oauth\/authorize\?\S+/, prompt: /^Code:/m, checkedVersion: '1.42.0',
}

const LOGIN_DETAIL_MAX = 200

/** Terminal output as plain text. */
export function plainTerminalText(raw: string): string {
  return raw.replace(ESCAPES, '').replace(/\r/g, '')
}

/** One login attempt. Every method settles: a terminal that exits or a wait that runs out ends it. */
export class TerminalLogin {
  private output = ''
  private exitCode: number | null = null
  private readonly changed = new Set<() => void>()

  constructor(private readonly term: LoginTerminal, private readonly program: LoginProgram) {
    term.onData((d) => { this.output += d; this.notify() })
    term.onExit((code) => { this.exitCode = code; this.notify() })
  }

  /** The sign-in page's address, once the program waits for the code; rejects when it exits first or `timeoutMs` passes. */
  async url(timeoutMs: number): Promise<string> {
    const found = await this.until(() => {
      const text = plainTerminalText(this.output)
      const page = this.program.page.exec(text)
      if (page !== null && this.program.prompt.test(text)) return page[0]
      return this.exitCode === null ? null : ''
    }, timeoutMs)
    if (found === null || found === '') {
      this.cancel()
      throw new Error(found === '' ? `${this.program.command} stopped before asking for a code${this.detail()}` : `${this.program.command} did not show a sign-in page in time (Apiary knows the one of version ${this.program.checkedVersion}).`)
    }
    return found
  }

  /** Types the code in and waits for the program to finish: signed in when it exits 0. */
  async submit(code: string, timeoutMs: number): Promise<LoginOutcome> {
    const before = this.output.length
    this.term.write(`${code}\r`)
    const exit = await this.until(() => this.exitCode, timeoutMs)
    const after = withoutCode(this.output.slice(before), code)
    if (exit === null) {
      this.cancel()
      return { ok: false, detail: `${this.program.name} did not finish signing in in time.` }
    }
    return { ok: exit === 0, detail: lastWordsLine(after) }
  }

  cancel(): void {
    if (this.exitCode === null) this.term.kill()
  }

  /** `: <the program's last line>`, or a full stop when it printed nothing. */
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

/** `raw` without the code the terminal echoed, nor its half before the `#`, which a program may quote alone. */
function withoutCode(raw: string, code: string): string {
  const [half = ''] = code.split('#')
  const whole = raw.split(code).join('')
  return half === '' ? whole : whole.split(half).join('')
}

/** The last line with words in it, trimmed to a sentence's length. */
function lastWordsLine(raw: string): string {
  const lines = plainTerminalText(raw).split('\n').map((l) => l.trim()).filter((l) => /[A-Za-z]/.test(l))
  return (lines.at(-1) ?? '').slice(0, LOGIN_DETAIL_MAX)
}
