import { quitStep } from '../log/quitStep'

/**
 * Stops the background work, in the order written: proactive mode first (its engine and timers, then the store
 * flush), so no wake or batch lands on a resident that is already disposed; the residents next; everything else
 * after. Each step has a time limit, so one that hangs or throws does not skip the rest.
 */
export async function stopInOrder(steps: { proactive: () => void; residents: () => Promise<void> } & Record<string, () => unknown>): Promise<void> {
  for (const [name, stop] of Object.entries(steps)) await quitStep(name, stop)
}
