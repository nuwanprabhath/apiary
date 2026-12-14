import { homedir } from 'node:os'
import * as pty from 'node-pty'
import { loginShellInvocation } from '../exec/loginShell'
import { log } from '../log/logger'

/** A terminal that is no screen: `claude auth login`, run for a person who is away, read and typed into by Apiary. */
export interface HeadlessTerminal {
  write(data: string): void
  onData(listener: (data: string) => void): void
  onExit(listener: (code: number) => void): void
  kill(): void
}

/**
 * Starts `claude auth login --claudeai` through the login shell in a pseudo-terminal of its own,
 * under `env` (the account's, without a sign-in token). Wide, so the sign-in address is on one line.
 * `BROWSER` is a no-op: the person is away, the address goes to them in Slack, and a browser opening on
 * this machine's screen would only be left there.
 */
export function startLoginPty(claudeBin: string | null, env: Record<string, string>): HeadlessTerminal {
  const shell = loginShellInvocation({ bin: claudeBin ?? 'claude', flags: ['auth', 'login', '--claudeai'] }, { extraEnv: { ...env, BROWSER: 'true' } })
  const child = pty.spawn(shell.file, shell.args, { name: 'xterm-256color', cwd: homedir(), cols: 400, rows: 24, env: shell.env })
  log.info('pty', 'claude auth login started', { pid: child.pid })
  return {
    write: (data) => { child.write(data) },
    onData: (listener) => { child.onData(listener) },
    onExit: (listener) => {
      child.onExit(({ exitCode }) => {
        log.info('pty', 'claude auth login exited', { exitCode })
        listener(exitCode)
      })
    },
    kill: () => { child.kill() },
  }
}
