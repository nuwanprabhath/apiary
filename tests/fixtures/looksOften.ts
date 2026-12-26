import type { SessionDriver } from '../../src/main/driving/sessionDriver'

/** `driver`, looking for a session it started every 20 ms, not every second. */
export function looksOften(driver: SessionDriver): SessionDriver {
  const { sleep } = driver['deps']
  driver['deps'].sleep = (ms) => sleep(ms / 50)
  return driver
}
