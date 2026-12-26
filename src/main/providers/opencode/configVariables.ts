/** The variables that say where OpenCode's configuration is, as the person's login shell has them: Apiary's own may differ. */
import type { LoginShellCommand } from '../../exec/loginShell'

export interface ConfigVariables {
  home: string
  /** `XDG_CONFIG_HOME`, `OPENCODE_CONFIG_DIR` and `OPENCODE_CONFIG`; null for one that is not set, or empty. */
  configHome: string | null
  configDir: string | null
  configFile: string | null
  /** `OPENCODE_CONFIG_CONTENT`, which may have keys in it: never logged or shown. '' for none. */
  content: string
  /** The person told OpenCode to leave a project's own configuration alone. */
  projectOff: boolean
}

const NAMES = ['HOME', 'XDG_CONFIG_HOME', 'OPENCODE_CONFIG_DIR', 'OPENCODE_CONFIG', 'OPENCODE_CONFIG_PROJECT_DISABLE', 'OPENCODE_DISABLE_PROJECT_CONFIG', 'OPENCODE_CONFIG_CONTENT'] as const
/** Around the answer, since a profile may print too. */
const MARK = 'apiary-opencode-variables'

/** Prints each as `=value`, or an empty field for one that is not set, with a NUL after it: no value can hold one. */
export const ASK_CONFIG_VARIABLES = {
  bin: '/bin/sh',
  flags: ['-c', [`printf '%s\\0' '${MARK}'`, ...NAMES.map((name) => `printf '%s\\0' "\${${name}+=}\${${name}-}"`), `printf '%s' '${MARK}'`].join('\n')],
} satisfies LoginShellCommand

const isOn = (value: string | undefined): boolean => value === '1' || value?.toLowerCase() === 'true'

/** Null when the answer did not come whole: where the configuration is cannot be told then. */
export function readConfigVariables(printed: string): ConfigVariables | null {
  const from = printed.indexOf(`${MARK}\0`)
  const to = printed.lastIndexOf(`\0${MARK}`)
  if (from === -1 || to <= from) return null
  const fields = printed.slice(from + MARK.length + 1, to).split('\0')
  if (fields.length !== NAMES.length || fields.some((f) => f !== '' && !f.startsWith('='))) return null
  const has = (name: (typeof NAMES)[number]): string | undefined => {
    const field = fields[NAMES.indexOf(name)] ?? ''
    return field === '' ? undefined : field.slice(1)
  }
  const orNull = (name: (typeof NAMES)[number]): string | null => { const value = has(name); return value === undefined || value === '' ? null : value }
  const home = orNull('HOME')
  if (home === null) return null
  return {
    home,
    configHome: orNull('XDG_CONFIG_HOME'), configDir: orNull('OPENCODE_CONFIG_DIR'), configFile: orNull('OPENCODE_CONFIG'),
    content: has('OPENCODE_CONFIG_CONTENT') ?? '',
    projectOff: isOn(has('OPENCODE_CONFIG_PROJECT_DISABLE') ?? has('OPENCODE_DISABLE_PROJECT_CONFIG')),
  }
}
