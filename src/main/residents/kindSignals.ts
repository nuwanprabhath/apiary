import { errorMessage } from '@shared/errors'
import { fireAndForget } from '../log/fireAndForget'
import { log } from '../log/logger'
import type { Resident } from './residentStatus'

/**
 * Runs a kind's `signals` command once and hands its stdout to `emit`. A failure is logged and
 * dropped: the next cycle reads the state again.
 */
export async function runKindSignals(
  residentId: string,
  argv: readonly string[],
  run: (argv: string[]) => Promise<string>,
  emit: (residentId: string, stdout: string) => void,
): Promise<void> {
  let stdout: string
  try {
    stdout = await run([...argv])
  } catch (e) {
    log.warn('residents', 'signals command failed', { id: residentId, error: errorMessage(e).split('\n')[0] ?? '' })
    return
  }
  emit(residentId, stdout)
}

/** Runs a set-up resident's kind `signals` command, if it has one, and hands its stdout on; failures are logged. */
export function readKindSignals(r: Resident, runIn: (argv: string[]) => Promise<string>, emit: (id: string, stdout: string) => void): void {
  const signals = r.kind.signals
  if (signals === undefined || r.kind.setup(r.config) !== null) return
  fireAndForget(runKindSignals(r.config.id, signals.argv, runIn, emit), 'residents')
}
