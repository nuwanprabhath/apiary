import { errorMessage } from '@shared/errors'
import { within } from '@shared/within'
import { log } from './logger'

/** How long quit waits for one step. */
export const QUIT_STEP_MS = 5000

/** One step of quit: one that throws or never settles is logged and left behind, so the next still runs. */
export async function quitStep(step: string, run: () => unknown, limitMs = QUIT_STEP_MS): Promise<void> {
  let done = false
  try {
    await within(Promise.resolve(run()).finally(() => { done = true }), limitMs)
    if (!done) log.warn('app', 'a quit step did not finish', { step })
  } catch (error) {
    log.warn('app', 'a quit step failed', { step, error: errorMessage(error) })
  }
}
