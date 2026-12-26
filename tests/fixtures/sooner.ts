import { vi } from 'vitest'

/** Runs `run` with every wait of `ms` cut to `to`: a wait of the app's own that no case is about. */
export async function sooner<T>(ms: number, to: number, run: () => Promise<T>): Promise<T> {
  const real = globalThis.setTimeout
  const spy = vi.spyOn(globalThis, 'setTimeout').mockImplementation(((then: () => void, wait?: number, ...rest: unknown[]) =>
    real(then, wait === ms ? to : wait, ...rest)) as typeof setTimeout)
  try { return await run() } finally { spy.mockRestore() }
}
