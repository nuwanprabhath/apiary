import { isRecord } from '@shared/guards'
import type { Resident } from './residentStatus'

/** Runs an argv (after `{bin:…}` expansion) in the resident's space with its env; resolves to stdout. */
type RunIn = (argv: string[]) => Promise<string>

/**
 * Removes what the kind's program keeps that is older than `days` (the retention sweep). Returns how
 * many records went, 0 for a kind with no program data or output it cannot read.
 */
export async function pruneProgramData(r: Resident, days: number, run: RunIn): Promise<number> {
  const data = r.kind.programData
  if (data === undefined) return 0
  await r.ready
  let parsed: unknown
  try {
    parsed = JSON.parse(await run(data.pruneArgv(days)))
  } catch (e) {
    throw new Error(`pruning ${r.config.id}'s program data failed`, { cause: e })
  }
  return isRecord(parsed) && typeof parsed.removed === 'number' ? parsed.removed : 0
}

/** Everything the kind's program keeps, as the file the export writes, or null for a kind with none. */
export async function exportProgramData(r: Resident, run: RunIn): Promise<{ file: string; text: string } | null> {
  const data = r.kind.programData
  if (data === undefined) return null
  await r.ready
  return { file: data.exportFile, text: await run([...data.exportArgv]) }
}

/** Has the kind's program erase what it keeps; the folders it names are emptied by the purge regardless. */
export async function eraseProgramData(r: Resident, run: RunIn): Promise<void> {
  const data = r.kind.programData
  if (data === undefined) return
  await r.ready
  await run([...data.eraseArgv])
}

/** The space's folders that hold the kind's program data, for the purge to empty. */
export const programDataDirs = (r: Resident): string[] => r.kind.programData?.dirs(r.space.dir) ?? []

/** The privacy side's handle on every resident's program data, over the service's residents. */
export function programDataControl(residents: ReadonlyMap<string, Resident>, runIn: (r: Resident, argv: string[]) => Promise<string>): {
  pruneOlderThanDays: (days: number) => Promise<number>
  exportOf: (id: string) => Promise<{ file: string; text: string } | null>
  /** Has the program erase its data; throws when it could not (the purge empties `dirsOf` anyway). */
  erase: (id: string) => Promise<void>
  dirsOf: (id: string) => string[]
} {
  const runner = (r: Resident) => (argv: string[]): Promise<string> => runIn(r, argv)
  return {
    pruneOlderThanDays: async (days) => {
      let n = 0
      for (const r of residents.values()) n += await pruneProgramData(r, days, runner(r))
      return n
    },
    exportOf: async (id) => {
      const r = residents.get(id)
      return r === undefined ? null : exportProgramData(r, runner(r))
    },
    erase: async (id) => {
      const r = residents.get(id)
      if (r !== undefined) await eraseProgramData(r, runner(r))
    },
    dirsOf: (id) => {
      const r = residents.get(id)
      return r === undefined ? [] : programDataDirs(r)
    },
  }
}
