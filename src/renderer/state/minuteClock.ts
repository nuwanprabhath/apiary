import { useEffect } from 'react'
import { createLocalStore } from './createLocalStore'

const clock = createLocalStore(Date.now())
let readers = 0
let timer: ReturnType<typeof setInterval> | null = null

/**
 * The current time, to the minute, for words that change with it ("wed" becomes "7:29 pm"): one
 * timer for the window, and only while something reads it. `useSecondsClock` is for counters.
 */
export function useMinuteClock(): number {
  useEffect(() => {
    readers += 1
    clock.set(Date.now())
    timer ??= setInterval(() => { clock.set(Date.now()) }, 60_000)
    return () => {
      readers -= 1
      if (readers === 0 && timer !== null) { clearInterval(timer); timer = null }
    }
  }, [])
  return clock.useStore()
}
