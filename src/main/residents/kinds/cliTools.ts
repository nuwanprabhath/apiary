import { shellQuote } from '../../exec/shellQuote'

/** A command a kind's claude may never run (`tool`, a `--disallowedTools` entry), and what it uses instead. */
export interface BlockedCommand {
  tool: string
  command: string
  instead: string
}

/** The prompt's lines naming each blocked command and its replacement, so a block always explains itself. */
export function blockedLines(table: readonly BlockedCommand[]): string[] {
  return [
    'These are blocked for you (a blocked command fails with "permission denied"); use what follows the arrow instead:',
    ...table.map((b) => `- \`${b.command}\` → ${b.instead}`),
  ]
}

/** Every distinct `<bin> <sub>` named in backticks in `text`, in order of first mention. */
export function subcommandsIn(text: string, bin: string): string[] {
  return [...new Set([...text.matchAll(new RegExp(`\`${bin} ([a-z][a-z-]*)`, 'g'))].map((m) => m[1] ?? ''))]
}

/** The subcommands argparse lists in `<bin> --help` (`{poll,stats,…}`), or none when it lists none. */
export function subcommandsFromHelp(help: string): string[] {
  const list = /\{([a-z][a-z,-]*)\}/.exec(help)?.[1]
  return list === undefined ? [] : list.split(',')
}

/** A `<space>/bin/<name>` script running a bundled Python program, so a prompt's commands run as written in the resident's shell. */
export function pythonWrapper(script: string): string {
  return `#!/bin/sh\nexec python3 ${shellQuote(script)} "$@"\n`
}
