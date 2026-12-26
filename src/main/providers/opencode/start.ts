/** What every start of OpenCode is given: the rules that make it ask, built anew from what the person's configuration says now. */
import type { ChatPermissionMode } from '@shared/domain/chat'
import { PROVIDERS } from '@shared/providers'
import { agentProgram } from '../program/agentProgram'
import type { ProgramRuns } from '../program/programRuns'
import type { OpenCodeStart } from './command'
import { readPersonsConfig, systemConfigFolder } from './configFiles'
import { ASK_CONFIG_VARIABLES, readConfigVariables } from './configVariables'
import { isOpenCodeMode, openCodeConfig } from './rules'

export interface OpenCodeProgram {
  /** The path set in Settings; null to find `opencode` on the login shell's `PATH`. */
  binary: () => string | null
  /** Whether it may be looked for there. */
  searchPath: boolean
  runs: ProgramRuns
}

/** What to run; throws when no path is set and none may be looked for. */
export const openCodeProgram = ({ binary, searchPath }: OpenCodeProgram): string => agentProgram('opencode', binary(), searchPath)

const SHELL_TIMEOUT_MS = 10_000

const NO_VARIABLES_TEXT = 'Apiary could not ask your login shell where your OpenCode configuration is, so it did not start OpenCode: its own rules could undo something you denied.'

export interface OpenCodeStarts {
  /** Throws, in words for the person, when the rules cannot be made to hold: then nothing starts. */
  rulesFor(mode: ChatPermissionMode, cwd: string): Promise<Pick<OpenCodeStart, 'config' | 'seen'>>
}

export function openCodeStarts({ runs }: Pick<OpenCodeProgram, 'runs'>): OpenCodeStarts {
  return {
    rulesFor: async (mode, cwd) => {
      if (!isOpenCodeMode(mode)) throw new Error(`${PROVIDERS.opencode.text.label} has no such permission mode`)
      const { bin, flags } = ASK_CONFIG_VARIABLES
      // What a failed run wrote may have the person's keys in it, so it is not passed on.
      const variables = readConfigVariables(await runs.run(SHELL_TIMEOUT_MS, cwd)(bin, flags).then((out) => out, () => ''))
      if (variables === null) throw new Error(NO_VARIABLES_TEXT)
      const made = openCodeConfig(mode, await readPersonsConfig({ cwd, variables, system: systemConfigFolder(process.platform) }))
      if (made.kind === 'refused') throw new Error(made.why)
      return { config: made.value, seen: variables.content }
    },
  }
}
