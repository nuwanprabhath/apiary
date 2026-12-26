/** How OpenCode is started: its command lines and its environment, as data. Nothing here starts it. */
import type { EnvRules, LoginShellCommand } from '../../exec/loginShell'
import type { TerminalLaunch } from '../types'

/**
 * The person's provider keys (`ANTHROPIC_API_KEY` among them) and OpenCode's own settings stay: that is how many sign
 * in. What goes is Claude Code's, and what an OpenCode around Apiary set for its own children.
 */
export const OPENCODE_ENV: EnvRules = {
  strip: [/^CLAUDE/, /^OPENCODE_(SESSION_ID|TERMINAL|CLIENT|PASSWORD|SERVER_PASSWORD|PRINT_LOGS)$/],
  keep: [],
}

/** Runs that give one answer, start no session and call no model. Without `--standalone` they would leave a shared server behind. */
export const OPENCODE_ASKS = {
  version: ['--version'],
  /** Experimental: OpenCode asks its own Console, with its own sign-in. */
  limits: ['api', 'GET', '/api/experimental/usage/limits', '--standalone'],
} as const satisfies Record<string, readonly string[]>

const PROFILE_SETS_CONFIG_TEXT = 'Your shell profile sets OPENCODE_CONFIG_CONTENT, which would undo the rules that make OpenCode ask. '
  + 'Move what it holds to your OpenCode configuration file, then try again.'

/**
 * Run after the login shell, whose profile could replace the variable and with it every rule: then nothing would ask.
 * So the value travels under a name of Apiary's, and nothing starts when it did not arrive or the profile set another.
 */
const WITH_CONFIG = [
  `if [ "\${OPENCODE_CONFIG_CONTENT-}" != "\${APIARY_OPENCODE_SEEN-}" ]; then echo '${PROFILE_SETS_CONFIG_TEXT}' >&2; exit 1; fi`,
  `if [ -z "\${APIARY_OPENCODE_CONFIG-}" ]; then echo 'Apiary could not hand OpenCode its rules, so it started nothing.' >&2; exit 1; fi`,
  'OPENCODE_CONFIG_CONTENT=$APIARY_OPENCODE_CONFIG',
  'export OPENCODE_CONFIG_CONTENT',
  'unset APIARY_OPENCODE_CONFIG APIARY_OPENCODE_SEEN',
  'exec "$@"',
].join('\n')

export interface OpenCodeStart {
  /** The path set in Settings, or `opencode`. */
  program: string
  /** The value `openCodeConfig` gave. */
  config: string
  /** The person's own `OPENCODE_CONFIG_CONTENT` that `config` was built from; '' for none. */
  seen: string
}

/**
 * `env` holds the person's configuration: it is never logged. A chat's one argument is the dialect's to give, since
 * lint keeps the protocol's name to the place that starts it (`agy-acp-via-acp-process`).
 */
export function openCodeLaunch({ program, config, seen }: OpenCodeStart, args: readonly string[]): TerminalLaunch {
  const command: LoginShellCommand = { bin: '/bin/sh', flags: ['-c', WITH_CONFIG, 'apiary-opencode', program, ...args] }
  return { command, env: { APIARY_OPENCODE_CONFIG: config, APIARY_OPENCODE_SEEN: seen, OPENCODE_CONFIG_CONTENT: seen } }
}

/** New or resumed alike: a session that does not exist is created under `nativeId` by its first message. */
export function openCodeTerminal(start: OpenCodeStart, nativeId: string): TerminalLaunch {
  return openCodeLaunch(start, ['--standalone', '--session', nativeId])
}
