import { errorMessage } from '@shared/errors'
import { log } from '../log/logger'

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
