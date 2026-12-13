/**
 * Quit, in order: proactive mode stops first (its engine and timers, then the store flush), so no wake or
 * batch lands on a resident that is already disposed; the residents stop next; everything else after.
 */
export async function stopInOrder(steps: { proactive: () => void; residents: () => Promise<void>; rest: () => Promise<void> }): Promise<void> {
  steps.proactive()
  await steps.residents()
  await steps.rest()
}
