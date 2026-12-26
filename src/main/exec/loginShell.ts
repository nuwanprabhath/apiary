import { basename } from 'node:path'
import { childEnv } from './childEnv'
import { stripThenRun, withoutStripped, type EnvRules } from './envRules'

export type { EnvRules } from './envRules'

/** The user's shell, from `$SHELL`; `/bin/bash` when it is unset or blank. */
export function loginShell(env: NodeJS.ProcessEnv = process.env): string {
  return env.SHELL && env.SHELL.trim() !== '' ? env.SHELL : '/bin/bash'
}

/**
 * What the login shell runs. A string is a ready-made shell command (`exec claude --resume …`,
 * built and quoted by `pty/resumeCommand.ts`). `{ bin, flags, positional }` is a binary plus
 * arguments handed over as positional parameters (`exec "$0" "$@"`), so nothing in them — a prompt,
 * a path — is ever parsed by the shell.
 *
 * In the `{ bin }` form, `flags` is fixed options the app wrote and `positional` is text that may
 * come from a user (a prompt). The invocation puts `--` between them, so a value starting with "-"
 * is never read as an option; there is no way to pass user text without it.
 */
export type LoginShellCommand =
  | string
  | { bin: string; flags: readonly string[]; positional?: readonly string[] }

export interface LoginShellInvocation {
  file: string
  args: string[]
  env: Record<string, string>
}

function binArgs(command: { flags: readonly string[]; positional?: readonly string[] }): string[] {
  const positional = command.positional ?? []
  return positional.length === 0 ? [...command.flags] : [...command.flags, '--', ...positional]
}

/** The shell text that becomes the program named by the arguments after it. fish has no `$0` or `$@`. */
function runArguments(shell: string): string {
  return basename(shell) === 'fish' ? 'exec $argv' : 'exec "$0" "$@"'
}

/**
 * The one recipe for starting something through the user's login shell: `$SHELL -l -c <command>`
 * with the parent's environment minus another Claude session's markers (`childEnv`). A login shell
 * is what puts an nvm or Homebrew `claude` on PATH for an app started from the Dock, and it
 * behaves the same on macOS and Ubuntu.
 *
 * `envRules` are the agent's (`ProviderBase.env`), null for a program that is no agent's. They remove variables twice: from what the login shell inherits, and again after it, since
 * the person's profile can export them. They win over `extraEnv`: a variable the launch itself sets
 * and a rule matches belongs in `keep`. A ready-made command is then read by `/bin/sh`.
 *
 * Shared by `spawnLoginShell` (a `child_process` child) and `pty/ptyManager.ts` (a node-pty
 * terminal), so the two cannot drift apart.
 */
export function loginShellInvocation(
  command: LoginShellCommand,
  opts: { envRules: EnvRules | null; shell?: string; parentEnv?: NodeJS.ProcessEnv; extraEnv?: Record<string, string> },
): LoginShellInvocation {
  const parentEnv = opts.parentEnv ?? process.env
  const file = opts.shell ?? loginShell(parentEnv)
  const env = childEnv(parentEnv, opts.extraEnv)
  const rules = opts.envRules
  if (rules !== null && rules.strip.length > 0) {
    const program = typeof command === 'string' ? command : [command.bin, ...binArgs(command)]
    return { file, args: ['-l', '-c', runArguments(file), '/bin/sh', ...stripThenRun(rules, program)], env: withoutStripped(env, rules) }
  }
  const tail = typeof command === 'string' ? [command] : [runArguments(file), command.bin, ...binArgs(command)]
  return { file, args: ['-l', '-c', ...tail], env }
}
