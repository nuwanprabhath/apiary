import type { WindowMemory } from '@shared/domain/log'
import { heldNow } from './heldMemory'
import { logLine } from './log'
import { background } from './policy'

const EVERY_MS = 60_000
/** A steady window writes one line per this many samples. */
const STEADY_EVERY = 5
/** A change this large since the last line is written at once, so the line before it shows what was held then. */
const CHANGE_KB = 64 * 1024

const mb = (kb: number): number => Math.round(kb / 1024)
/** The figure a change is judged by: the process's own, else the two heaps it can always read. */
const sizeKb = (m: WindowMemory): number => m.privateKb ?? m.heapHeldKb + m.pageHeldKb

/**
 * Writes where this window's memory is, once every five minutes and at once when it grew or shrank
 * by 64 MB: the process, each heap as used and as held (memory freed but not given back is the gap),
 * and what the stores, transcripts and terminals keep. Returns how to stop.
 */
export function startWindowMemoryLog(): () => void {
  let count = 0
  let loggedKb: number | null = null
  const sample = async (): Promise<void> => {
    const memory = await window.apiary.windowMemory()
    const size = sizeKb(memory)
    const changed = loggedKb === null ? 0 : size - loggedKb
    const jumped = Math.abs(changed) >= CHANGE_KB
    if (count++ % STEADY_EVERY !== 0 && !jumped) return
    loggedKb = size
    logLine('info', 'memory', jumped ? (changed > 0 ? 'window grew' : 'window shrank') : 'window', {
      pid: memory.pid, changedMb: mb(changed),
      privateMb: memory.privateKb === null ? null : mb(memory.privateKb),
      heapUsedMb: mb(memory.heapUsedKb), heapHeldMb: mb(memory.heapHeldKb),
      pageUsedMb: mb(memory.pageUsedKb), pageHeldMb: mb(memory.pageHeldKb),
      elements: document.getElementsByTagName('*').length, images: document.images.length,
      hidden: document.hidden, ...heldNow(),
    })
  }
  const timer = setInterval(() => { background(sample(), 'memory') }, EVERY_MS)
  return () => { clearInterval(timer) }
}
