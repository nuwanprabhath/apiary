import { ignoreErrorsAsync } from '@shared/ignoreErrors'
import { log } from '../log/logger'
import { isNewer } from './versions'

/** How long an old version that starts during an update's swap waits for it to finish. */
export const SWAP_WAIT_MS = 30_000
/** An update restart marked longer ago than this is not one in progress. */
export const SWAP_FRESH_MS = 2 * 60_000
const SWAP_POLL_MS = 250

const realSleep = (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms) })

export interface ReplacedAtStartDeps {
  currentVersion: string
  /** Whether an older Apiary already started this one in its place (`HANDED_OVER_SWITCH`). */
  handedOver: boolean
  /** The version on disk where this process was started from; null when it cannot be read. */
  installedVersion: () => Promise<string | null>
  /** What the macOS helper said of the last install, without taking it from the start that shows it. */
  lastInstall: () => { version: string; ok: boolean } | null
  /** The update a quitting Apiary marked last, which no start has taken yet. */
  pendingRestart: () => { to: string; at: number } | null
  /** The clock, for a test; the real one by default. */
  now?: () => number
  sleep?: (ms: number) => Promise<void>
}

/**
 * Whether this process is an old Apiary whose newer version is on disk, so it must start that one
 * instead of itself. Asked before any window or session is restored, and never later.
 *
 * Opened between the old version's quit and the helper's swap, the disk still holds this version: the
 * restart marked before that quit says a newer one is coming, so this waits for the swap (or for the
 * helper's word that it failed), bounded by `SWAP_WAIT_MS`.
 */
export async function replacedAtStart(deps: ReplacedAtStartDeps): Promise<boolean> {
  const { currentVersion, now = Date.now, sleep = realSleep } = deps
  if (deps.handedOver) return false
  const until = now() + SWAP_WAIT_MS
  for (;;) {
    const last = deps.lastInstall()
    const installed = await ignoreErrorsAsync(deps.installedVersion, 'a bundle being swapped has no Info.plist for a moment') ?? null
    // The disk decides; the helper's word counts only where the disk cannot be read, since starting
    // the same old bundle again would change nothing.
    const newest = installed ?? (last?.ok === true ? last.version : null)
    if (newest !== null && isNewer(currentVersion, newest)) {
      log.info('update', 'replaced by a newer version while starting; starting that one', { running: currentVersion, installed: newest })
      return true
    }
    const pending = deps.pendingRestart()
    const swapping = last === null && pending !== null && isNewer(currentVersion, pending.to)
      && Math.abs(now() - pending.at) < SWAP_FRESH_MS
    if (!swapping || now() >= until) return false
    await sleep(SWAP_POLL_MS)
  }
}
