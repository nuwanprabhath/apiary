/** Which `agy` to run, and how one run of it is asked for. */
import { agentProgram } from '../program/agentProgram'

export interface AgyProgram {
  /** The path set in Settings; null to find `agy` on the login shell's `PATH`. */
  binary: () => string | null
  /** Whether `agy` may be looked for on `PATH` when no path is set. */
  searchPath: boolean
}

/** What to run; throws when no path is set and none may be looked for. */
export function agyProgram(agy: AgyProgram): string {
  return agentProgram('antigravity', agy.binary(), agy.searchPath)
}
