import { homedir } from 'node:os'
import { basename } from 'node:path'
import { CLAUDE_ENV, type EnvRules } from '../exec/envRules'
import { loginShellInvocation } from '../exec/loginShell'
import { log } from '../log/logger'
import { spawnPty } from './spawnPty'

/** A terminal that is no screen: a sign-in run for a person who is away, read and typed into by Apiary. */
export interface HeadlessTerminal {
  write(data: string): void
  onData(listener: (data: string) => void): void
  onExit(listener: (code: number) => void): void
  kill(): void
}

interface LoginCommand { bin: string; flags: readonly string[]; envRules: EnvRules | null }

export const claudeLoginCommand = (claudeBin: string | null): LoginCommand => ({ bin: claudeBin ?? 'claude', flags: ['auth', 'login', '--claudeai'], envRules: CLAUDE_ENV })

/** A plain login: with no `--profile`, `--scope` or `--admin`, it keeps the organisation and workspace the profile has. */
export const antLoginCommand = (antBin: string): LoginCommand => ({ bin: antBin, flags: ['auth', 'login', '--no-browser'], envRules: null })

/**
 * Starts a sign-in command through the login shell in a pseudo-terminal of its own, with `env` added
 * (for claude the account's, without a sign-in token). Wide, so the sign-in address is on one line.
 * `BROWSER` is a no-op: the person is away, the address goes to them in Slack, and a browser opening on
 * this machine's screen would only be left there. Only the start and the exit are logged, never the output.
 */
export function startLoginPty(command: LoginCommand, env: Record<string, string>): HeadlessTerminal {
  const shell = loginShellInvocation(command, { extraEnv: { ...env, BROWSER: 'true' }, envRules: command.envRules })
  const child = spawnPty(shell.file, shell.args, { name: 'xterm-256color', cwd: homedir(), cols: 400, rows: 24, env: shell.env })
  const program = basename(command.bin)
  log.info('pty', 'a sign-in started', { program, pid: child.pid })
  return {
    write: (data) => { child.write(data) },
    onData: (listener) => { child.onData(listener) },
    onExit: (listener) => {
      child.onExit(({ exitCode }) => {
        log.info('pty', 'a sign-in exited', { program, exitCode })
        listener(exitCode)
      })
    },
    kill: () => { child.kill() },
  }
}
