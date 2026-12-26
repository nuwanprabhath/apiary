/** Which `agy` to run, and how one run of it is asked for. */
import { NOT_FOUND } from '../acp/acpProcess'

export interface AgyProgram {
  /** The path set in Settings; null to find `agy` on the login shell's `PATH`. */
  binary: () => string | null
  /** Whether `agy` may be looked for on `PATH` when no path is set. */
  searchPath: boolean
}

/** What to run; throws when no path is set and none may be looked for. */
export function agyProgram(agy: AgyProgram): string {
  const binary = agy.binary()
  if (binary === null && !agy.searchPath) throw new Error(NOT_FOUND)
  return binary ?? 'agy'
}

/** Runs the program and answers with its output (`ShortLivedAgy.run`). */
export type AgyRun = (program: string, args: readonly string[]) => Promise<string>
