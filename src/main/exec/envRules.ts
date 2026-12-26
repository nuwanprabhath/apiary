/** Which environment variables a program may not see: every name `strip` matches, except those in `keep`. */
export interface EnvRules { strip: readonly RegExp[]; keep: readonly string[] }

/** What only Claude's programs may see. */
export const CLAUDES_VARIABLES = /^(CLAUDE|ANTHROPIC)/

/** Claude sees everything: what another Claude session left behind is taken out by `childEnv`, and the rest is the person's own. */
export const CLAUDE_ENV: EnvRules = { strip: [], keep: [] }

const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/

/** What JavaScript and every awk (BSD, GNU, mawk) read alike, once `(?:` is `(`. */
const SHARED_SYNTAX = /^[A-Za-z0-9_^$().|*+?[\]-]+$/
/** Lazy or stacked quantifiers, lookarounds, empty or nested brackets, empty alternatives. */
const READ_DIFFERENTLY = /[*+?]{2}|\(\?|\[\^?\]|\[\^?\[|(^|[(|])([|)]|$)/

/** The same pattern for awk. Throws on one awk could read differently, so a rule never silently removes less. */
function toAwk(rule: RegExp): string {
  const source = rule.source.replaceAll('(?:', '(')
  if (rule.flags !== '' || !SHARED_SYNTAX.test(source) || READ_DIFFERENTLY.test(source)) {
    throw new Error(`Environment rule ${String(rule)} must be plain: letters, digits, _ ^ $ . ( ) | [ ] * + ? and no flags`)
  }
  return `/${source}/`
}

/** `env` without what the rules remove. */
export function withoutStripped(env: Record<string, string>, { strip, keep }: EnvRules): Record<string, string> {
  return Object.fromEntries(Object.entries(env).filter(([name]) => keep.includes(name) || !strip.some((rule) => rule.test(name))))
}

/**
 * Arguments for `/bin/sh` that remove the variables, then become the program (same pid, stdin and
 * terminal). A shell of its own, because the login shell may be one with another syntax, and its
 * profile can make a variable read-only or redefine `unset`.
 *
 * awk lists names, never values, and a last `.` that shows it ran: without it the program is not
 * started. The list is held in `$1`, since a variable of ours could be one the person exports.
 */
export function stripThenRun(rules: EnvRules, command: string | readonly string[]): string[] {
  const badName = rules.keep.find((name) => !NAME.test(name))
  if (badName !== undefined) throw new Error(`Environment rule keeps "${badName}", which is not a variable name`)
  const kept = rules.keep.length === 0 ? '' : ` && n !~ /^(${rules.keep.join('|')})$/`
  const names = `BEGIN { for (n in ENVIRON) if (n ~ ${String(NAME)} && (${rules.strip.map((rule) => `n ~ ${toAwk(rule)}`).join(' || ')})${kept}) print n; print "." }`
  const script = [
    `set -- "$(PATH=/usr/bin:/bin:$PATH; awk '${names}' </dev/null)" "$@"`,
    `case "$1" in *.) ;; *) echo 'Apiary could not check the environment, so it started nothing.' >&2; exit 1 ;; esac`,
    // One name that is never set, because some shells refuse an `unset` of nothing.
    'unset -v APIARY_NONE ${1%.}',
    'shift',
    typeof command === 'string' ? 'eval "$1"' : 'exec "$@"',
  ].join('\n')
  return ['-c', script, 'apiary', ...(typeof command === 'string' ? [command] : command)]
}
